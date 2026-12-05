'use strict';

/* ========= K线视图：#/kline/:symbol（价格头部 + 周期条 + 指标 + 图表 + 币种切换） =========
 *
 * 契约（router.js）：
 *   ROUTE.register('kline', Views.kline)
 *   render(params, root)   params.symbol 来自 hash；渲染进 #view-root
 *   destroy()              关 WS、清定时器、移除图表、摘弹层文档级监听（router 切走时调用；
 *                          已在 kline 页时切币/切周期会先 destroy 旧流旧图再重建）
 *
 * 数据：
 *   API.fetchKlines(sym, itv, 500)   首屏 500 根；首帧只显示该周期默认跨度（INIT_BARS）；
 *                                    失败进错误态可重试
 *   API.fetchKlines(sym, '1d', 366)  涨跌统计条日线（今日~1年六档），一次拉取，会话内静态
 *   API.fetch24hr(sym)               24h 高/低/量/额（头部统计行），30s 定时刷新
 *   API.openWS([sym@kline_itv])      增量更新最后一根蜡烛 + 头部现价（重连退避在 api.js）；
 *                                    断线重连成功后整段重拉，避免漏根蜡烛残留旧图
 *   IND.*                            主图/副图指标计算（js/indicators.js）
 *   STORE('indicatorCfg')            指标配置 { main, subs }，即存即渲染全局生效
 *   STORE('watchlist')               自选星标增删
 *   API.fetchPrices()                币种切换弹层搜索源（USDT 对全量，懒加载，会话内缓存）
 *   schemechange 事件                设置页切涨跌色后通知本页重建图表（canvas 色换方案）
 *
 * 指标：
 *   主图单选 MA/EMA/BOLL/SAR/AVL/VWAP → pane0 线组；图上方币安样式值域标签（颜色随线）
 *   副图 VOL 固定 pane1；MACD/RSI/KDJ/OBV/WR/StochRSI/ATR/CCI 各占独立 pane（上限 4 个）
 *   分时（1m）主图指标非 AVL/VWAP 时自动叠加 AVL 金色均价线（保留分时体验）
 *   WS 增量：每 tick 重算激活指标并只 update 尾点；切周期/改配置整图重建后全量重算
 *
 * CNY 折算：open.er-api.com 汇率，localStorage 缓存 1 小时（key: cnyRate，存 {rate, ts}），
 *           失败 / 拉不到则隐藏折算行，绝不报错阻断页面。
 */

(function (global) {

  var API = global.API;
  var FMT = global.FMT;
  var IND = global.IND;
  var STORE = global.STORE;

  /* 红涨绿跌：与 style.css 的 --up/--down 同值（canvas 取不到 CSS 变量） */
  var UP_COLOR = '#F6465D';
  var DOWN_COLOR = '#0ECB81';
  function rgba(hex, a) {
    return 'rgba(' + parseInt(hex.slice(1, 3), 16) + ',' + parseInt(hex.slice(3, 5), 16) + ',' +
      parseInt(hex.slice(5, 7), 16) + ',' + a + ')';
  }
  var UP_BAR = rgba(UP_COLOR, 0.5);
  var DOWN_BAR = rgba(DOWN_COLOR, 0.5);
  var VWAP_COLOR = '#F0B90B';   // 分时均价线：--accent 金

  /* 币安指标配色：黄 / 白 / 紫 三色族 */
  var C_YELLOW = '#F0B90B';
  var C_WHITE = '#EAECEF';
  var C_PURPLE = '#B37FEB';

  /* ---------- 涨跌色方案（值唯一定义在 settings.js 的 ColorScheme） ---------- */

  /* 设置页切色后派发 schemechange 事件：canvas 配色认不到 CSS 变量，
   * 必须整图重建（rebuildChart）才能换色；进入本页时也先按存储方案取色再建图。 */
  function applyScheme() {
    var cs = global.ColorScheme;
    if (!cs || typeof cs.get !== 'function') return;
    var c = cs.get();
    if (!c || !c.up || !c.down) return;
    UP_COLOR = c.up;
    DOWN_COLOR = c.down;
    UP_BAR = rgba(UP_COLOR, 0.5);
    DOWN_BAR = rgba(DOWN_COLOR, 0.5);
  }

  function onSchemeChange() {
    var s = state;
    if (!s || !s.alive) return;
    applyScheme();
    rebuildChart();   // 同指标配置变化路径：保留视区原地重建，不重拉网络
  }

  var CNY_KEY = 'cnyRate';
  var CNY_TTL = 60 * 60 * 1000;
  var STATS_MS = 30 * 1000;
  var KL_LIMIT = 500;

  /* 首帧可视跨度（可见 bar 数）：对齐币安 App 各周期默认视区
   *   1m 3h→180 · 5m 12h→144 · 15m 48h→192 · 30m 6d→288 · 1h 4d→96
   *   4h 20d→120 · 6h 20d→80 · 12h 30d→60 · 1d 130d→130 · 1w 830d≈119
   * 表外周期用兜底值；fitContent 会把 500 根全塞进一屏，首帧不用。 */
  var INIT_BARS = {
    '1m': 180,
    '5m': 144,
    '15m': 192,
    '30m': 288,
    '1h': 96,
    '4h': 120,
    '6h': 80,
    '12h': 60,
    '1d': 130,
    '1w': 119
  };
  var INIT_BARS_DEFAULT = 120;   // 表外周期兜底（与 4h 同档）
  var INIT_PAD_RATIO = 0.15;     // 右端留白：占可见 bar 数的 15%

  var MAIN_INTERVALS = [
    { label: '分时', itv: '1m', vwap: true },
    { label: '15分', itv: '15m' },
    { label: '1小时', itv: '1h' },
    { label: '4小时', itv: '4h' },
    { label: '日线', itv: '1d' }
  ];
  var MORE_INTERVALS = [
    { label: '5分', itv: '5m' },
    { label: '30分', itv: '30m' },
    { label: '6小时', itv: '6h' },
    { label: '12小时', itv: '12h' },
    { label: '1周', itv: '1w' }
  ];
  var ITV_LABEL = {};
  var IS_MAIN = {};
  MAIN_INTERVALS.concat(MORE_INTERVALS).forEach(function (m) { ITV_LABEL[m.itv] = m.label; });
  MAIN_INTERVALS.forEach(function (m) { IS_MAIN[m.itv] = true; });

  /* 涨跌统计条六档：今日随 WS 现价 vs 昨收实时刷，其余按日线数据会话内静态 */
  var PCHG_DAYS = [
    { days: 0, label: '今日' },
    { days: 7, label: '7天' },
    { days: 30, label: '30天' },
    { days: 90, label: '90天' },
    { days: 180, label: '180天' },
    { days: 365, label: '1年' }
  ];

  /* ---------- 指标定义 ---------- */

  var MAX_SUBS = 4;                       // 副图指标上限（不含固定的 VOL）
  var MAIN_ORDER = ['MA', 'EMA', 'BOLL', 'SAR', 'AVL', 'VWAP'];
  var SUB_ORDER = ['VOL', 'MACD', 'RSI', 'KDJ', 'OBV', 'WR', 'StochRSI', 'ATR', 'CCI'];
  var VOL_PANE_H = 100;
  var SUB_PANE_H = 80;
  var VWAP_WINDOW = 20;                   // 主图 VWAP：滚动窗口均价

  /* cfg.subs 形态：['VOL', ...勾选的副图]；VOL 恒在首位 */
  function readCfg() {
    var raw = (STORE && typeof STORE.get === 'function') ? STORE.get('indicatorCfg') : null;
    var cfg = raw && typeof raw === 'object' ? raw : {};
    var main = MAIN_ORDER.indexOf(cfg.main) >= 0 ? cfg.main : 'MA';
    var subs = ['VOL'];
    var list = Array.isArray(cfg.subs) ? cfg.subs : [];
    for (var i = 0; i < list.length; i++) {
      var k = list[i];
      if (k === 'VOL' || SUB_ORDER.indexOf(k) < 0) continue;
      if (subs.indexOf(k) < 0 && subs.length - 1 < MAX_SUBS) subs.push(k);
    }
    return { main: main, subs: subs };
  }

  function persistCfg() {
    var s = state;
    if (!s || !(STORE && typeof STORE.set === 'function')) return;
    STORE.set('indicatorCfg', { main: s.cfg.main, subs: s.cfg.subs.slice() });
  }

  /* 指标值格式：价格族走 fmtPrice，OBV 压缩，其余自适应小数
   * 'MA(' 带括号起步，避免误匹配副图 'MACD'（其值走自适应小数） */
  var PRICE_LG = /^(MA\(|EMA|BOLL|SAR|AVL|VWAP|ATR)/;
  function fmtIndVal(label, v) {
    if (v == null || !isFinite(v)) return '--';
    if (label === 'OBV') return FMT.fmtCompact(v);
    if (PRICE_LG.test(label)) return FMT.fmtPrice(v);
    var a = Math.abs(v);
    if (a >= 1e9) return FMT.fmtCompact(v);
    if (a >= 1) return v.toFixed(2);
    if (a === 0) return '0.00';
    return v.toFixed(4);
  }

  /* 滚动窗口 VWAP（主图 VWAP 用；窗口 [i-win+1, i] 的 Σ(pv)/Σ(v)） */
  function rollingVWAP(arr, win) {
    var pts = new Array(arr.length);
    var pv = 0, v = 0;
    for (var i = 0; i < arr.length; i++) {
      var row = arr[i];
      pv += row.volume * row.close;
      v += row.volume;
      if (i >= win) {
        var old = arr[i - win];
        pv -= old.volume * old.close;
        v -= old.volume;
      }
      pts[i] = { time: row.time, value: i >= win - 1 && v > 0 ? pv / v : null };
    }
    return pts;
  }

  /* 取指标序列最后一个有效值（legend 用） */
  function lastVal(pts) {
    if (!pts || !pts.length) return null;
    for (var i = pts.length - 1; i >= 0; i--) {
      if (pts[i].value != null) return pts[i].value;
    }
    return null;
  }

  var state = null;
  var cnyCache = null;   // { rate, ts } 会话内缓存（localStorage 为跨会话缓存）
  var symList = null;    // fetchPrices 的 USDT 对缓存（币种切换弹层搜索用，会话内复用）

  /* 时间标签统一 Asia/Shanghai（Intl 格式化，不位移时间戳） */
  var FMT_HM = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false });
  var FMT_MD = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' });
  var FMT_FULL = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

  /* ---------- 小工具 ---------- */

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function baseOf(sym) { return sym.replace(/USDT$/, ''); }

  function isUSDT(sym) {
    return typeof sym === 'string' && sym.slice(-4) === 'USDT';
  }

  function isIntraday(itv) { return itv !== '1d' && itv !== '1w'; }

  /* ---------- 骨架 ---------- */

  function statCell(parent, label) {
    var cell = el('div', 'kl-stat');
    cell.appendChild(el('span', 'kl-stat-name', label));
    var val = el('span', 'kl-stat-val', '--');
    cell.appendChild(val);
    parent.appendChild(cell);
    return val;
  }

  function buildShell(root) {
    var s = state;
    root.innerHTML = '';

    var wrap = el('div', 'kl');

    /* 顶栏：返回 / 币对名 / 自选星标 */
    var top = el('div', 'kl-top');
    var back = el('button', 'kl-back');
    back.type = 'button';
    back.setAttribute('aria-label', '返回');
    back.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">' +
      '<path d="M15 5l-7 7 7 7" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
    back.addEventListener('click', goBack);
    top.appendChild(back);

    s.symEl = el('div', 'kl-sym');
    s.symEl.setAttribute('role', 'button');
    s.symEl.setAttribute('aria-label', '切换币种');
    s.symEl.addEventListener('click', openSymSheet);
    top.appendChild(s.symEl);

    s.starBtn = el('button', 'kl-star');
    s.starBtn.type = 'button';
    s.starBtn.addEventListener('click', toggleStar);
    top.appendChild(s.starBtn);

    /* 价格头部：大字现价 + 24h 涨跌幅 + CNY 折算 */
    var head = el('div', 'kl-head');
    var priceRow = el('div', 'kl-price-row');
    s.priceEl = el('div', 'kl-price', '--');
    s.pctEl = el('span', 'kl-pct dim', '--');
    priceRow.appendChild(s.priceEl);
    priceRow.appendChild(s.pctEl);
    s.cnyEl = el('div', 'kl-cny hidden');
    head.appendChild(priceRow);
    head.appendChild(s.cnyEl);

    /* 24h 统计：最高 / 最低 / 成交量(币) / 成交额(USDT) */
    var stats = el('div', 'kl-stats');
    s.highEl = statCell(stats, '24h最高');
    s.lowEl = statCell(stats, '24h最低');
    s.volEl = statCell(stats, '24h量(' + baseOf(s.symbol) + ')');
    s.quoteEl = statCell(stats, '24h额(USDT)');

    /* 周期条：分时 | 15分 | 1小时 | 4小时 | 日线 | 更多▾ */
    var bar = el('div', 'kl-itvs');
    s.itvBtns = {};
    MAIN_INTERVALS.forEach(function (m) {
      var b = el('button', 'kl-itv', m.label);
      b.type = 'button';
      b.addEventListener('click', function () { selectInterval(m.itv); });
      s.itvBtns[m.itv] = b;
      bar.appendChild(b);
    });

    s.moreBtn = el('button', 'kl-itv kl-more');
    s.moreBtn.type = 'button';
    s.moreBtn.addEventListener('click', toggleMore);
    bar.appendChild(s.moreBtn);

    /* 「更多」弹层（锚在周期条右下）+ 全页透明遮罩（点外部关闭） */
    var pop = el('div', 'kl-more-pop hidden');
    MORE_INTERVALS.forEach(function (m) {
      var b = el('button', 'kl-itv-pop', m.label);
      b.type = 'button';
      b.addEventListener('click', function () { selectInterval(m.itv); });
      s.itvBtns[m.itv] = b;
      pop.appendChild(b);
    });
    bar.appendChild(pop);
    s.morePop = pop;

    s.moreMask = el('div', 'kl-more-mask hidden');
    s.moreMask.addEventListener('click', closeMore);

    /* 指标快切条：当前主图 + 副图指标 chips（金色），点击弹设置 */
    s.indBar = el('div', 'kl-ind-bar');
    s.indBar.setAttribute('role', 'button');
    s.indBar.setAttribute('aria-label', '指标设置');
    s.indBar.addEventListener('click', openSheet);

    /* 图表区：touch-action:none，手势由图表接管，页面滚动只在图表外生效 */
    var chartWrap = el('div', 'kl-chart-wrap');
    s.chartEl = el('div', 'kl-chart');
    chartWrap.appendChild(s.chartEl);

    /* 指标值域标签：主图一行（absolute 顶部）+ 副图各行（absolute 按 pane 定位） */
    s.legendEl = el('div', 'kl-legend');
    s.subLegend = el('div', 'kl-sub-legend');
    chartWrap.appendChild(s.subLegend);
    chartWrap.appendChild(s.legendEl);

    s.loadingEl = el('div', 'kl-veil', '加载中…');
    s.errorEl = el('div', 'kl-veil hidden');
    s.errorEl.appendChild(el('div', 'kl-err-title', 'K线加载失败'));
    s.errorEl.appendChild(el('div', '', '检查网络后重试'));
    var retry = el('button', 'kl-retry', '重试');
    retry.type = 'button';
    retry.addEventListener('click', retryLoad);
    s.errorEl.appendChild(retry);
    chartWrap.appendChild(s.loadingEl);
    chartWrap.appendChild(s.errorEl);

    /* 涨跌统计条：今日 | 7天 | 30天 | 90天 | 180天 | 1年（横向可滚，页面最后一个流内元素） */
    var pchg = el('div', 'kl-pchg');
    s.pchgEls = {};
    PCHG_DAYS.forEach(function (m) {
      var item = el('div', 'kl-pchg-item');
      item.appendChild(el('span', 'kl-pchg-name', m.label));
      var val = el('span', 'kl-pchg-val dim', '--');
      item.appendChild(val);
      s.pchgEls[m.days] = val;
      pchg.appendChild(item);
    });

    /* 指标设置底部弹层 + 遮罩 */
    s.sheetMask = el('div', 'kl-sheet-mask hidden');
    s.sheetMask.addEventListener('click', closeSheet);
    s.sheet = el('div', 'kl-sheet hidden');

    var sheetHead = el('div', 'kl-sheet-head');
    sheetHead.appendChild(el('div', 'kl-sheet-title', '指标设置'));
    var sheetClose = el('button', 'kl-sheet-close', '✕');
    sheetClose.type = 'button';
    sheetClose.setAttribute('aria-label', '关闭');
    sheetClose.addEventListener('click', closeSheet);
    sheetHead.appendChild(sheetClose);

    var sheetBody = el('div', 'kl-sheet-body');
    sheetBody.appendChild(el('div', 'kl-sheet-sec', '主图（单选）'));
    s.mainGroup = el('div', 'kl-chip-group');
    sheetBody.appendChild(s.mainGroup);

    var subRow = el('div', 'kl-sheet-sec-row');
    subRow.appendChild(el('div', 'kl-sheet-sec', '副图（多选）'));
    s.subCount = el('div', 'kl-sheet-count', '0/' + MAX_SUBS);
    subRow.appendChild(s.subCount);
    sheetBody.appendChild(subRow);
    s.subGroup = el('div', 'kl-chip-group kl-sub-group');
    sheetBody.appendChild(s.subGroup);

    s.sheet.appendChild(sheetHead);
    s.sheet.appendChild(sheetBody);

    /* 币种切换底部弹层 + 遮罩（顶栏币对名点击 → 搜索并跳到该币 K 线） */
    s.symSheetMask = el('div', 'kl-sheet-mask hidden');
    s.symSheetMask.addEventListener('click', closeSymSheet);
    s.symSheet = el('div', 'kl-sheet hidden');

    var symHead = el('div', 'kl-sheet-head');
    symHead.appendChild(el('div', 'kl-sheet-title', '切换币种'));
    var symClose = el('button', 'kl-sheet-close', '✕');
    symClose.type = 'button';
    symClose.setAttribute('aria-label', '关闭');
    symClose.addEventListener('click', closeSymSheet);
    symHead.appendChild(symClose);

    var symSearch = el('div', 'kl-sym-search');
    s.symInput = document.createElement('input');
    s.symInput.className = 'kl-sym-input';
    s.symInput.type = 'search';
    s.symInput.placeholder = '搜索币种，如 BTC';
    s.symInput.setAttribute('autocomplete', 'off');
    s.symInput.setAttribute('spellcheck', 'false');
    s.symInput.addEventListener('input', runSymFilter);
    s.symInput.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();   // 输入框内已关弹层，不再冒泡到文档级 Esc
        closeSymSheet();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        var first = s.symResults.querySelector('.kl-sym-item');
        if (first) first.click();
      }
    });
    symSearch.appendChild(s.symInput);

    s.symResults = el('div', 'kl-sym-list');

    s.symSheet.appendChild(symHead);
    s.symSheet.appendChild(symSearch);
    s.symSheet.appendChild(s.symResults);

    wrap.appendChild(top);
    wrap.appendChild(head);
    wrap.appendChild(stats);
    wrap.appendChild(bar);
    wrap.appendChild(s.indBar);
    wrap.appendChild(s.moreMask);
    wrap.appendChild(chartWrap);
    wrap.appendChild(pchg);
    wrap.appendChild(s.sheetMask);
    wrap.appendChild(s.sheet);
    wrap.appendChild(s.symSheetMask);
    wrap.appendChild(s.symSheet);
    root.appendChild(wrap);

    s.wrap = wrap;
  }

  /* ---------- 周期条 / 弹层 ---------- */

  function paintIntervalBar() {
    var s = state;
    if (!s) return;
    for (var itv in s.itvBtns) {
      s.itvBtns[itv].classList.toggle('active', itv === s.interval);
    }
    // 主档位时「更多」恢复默认文案；弹出档位激活时把档位名顶到周期条上
    if (IS_MAIN[s.interval]) {
      s.moreBtn.innerHTML = '更多<span class="kl-caret">▾</span>';
      s.moreBtn.classList.remove('active');
    } else {
      s.moreBtn.innerHTML = (ITV_LABEL[s.interval] || s.interval) + '<span class="kl-caret">▾</span>';
      s.moreBtn.classList.add('active');
    }
  }

  function toggleMore() {
    var s = state;
    if (!s || !s.alive) return;
    var show = s.morePop.classList.contains('hidden');
    s.morePop.classList.toggle('hidden', !show);
    s.moreMask.classList.toggle('hidden', !show);
  }

  function closeMore() {
    var s = state;
    if (!s) return;
    s.morePop.classList.add('hidden');
    s.moreMask.classList.add('hidden');
  }

  function selectInterval(itv) {
    var s = state;
    if (!s || !s.alive || s.interval === itv) return;
    s.interval = itv;
    paintIntervalBar();
    closeMore();
    reloadChart();   // 切周期：先关旧 WS 流与旧图，再重建
  }

  /* ---------- 顶栏：返回 / 星标 ---------- */

  function goBack() {
    if (global.history && global.history.length > 1) {
      global.history.back();          // 保持返回栈语义
    } else if (global.ROUTE) {
      global.ROUTE.go('#/markets');   // 无历史栈（直达链接）兜底
    }
  }

  function paintStar() {
    var s = state;
    if (!s) return;
    s.starBtn.textContent = s.starred ? '★' : '☆';
    s.starBtn.classList.toggle('on', s.starred);
    s.starBtn.setAttribute('aria-label', (s.starred ? '移出' : '加入') + '自选');
  }

  function toggleStar() {
    var s = state;
    if (!s || !s.alive) return;
    var list = (STORE.get('watchlist') || []).slice();
    var i = list.indexOf(s.symbol);
    if (i >= 0) list.splice(i, 1); else list.push(s.symbol);
    STORE.set('watchlist', list);
    s.starred = list.indexOf(s.symbol) >= 0;
    paintStar();
  }

  function paintTitle() {
    var s = state;
    if (!s) return;
    var base = baseOf(s.symbol);
    var quote = s.symbol.slice(base.length);
    s.symEl.innerHTML = '';
    s.symEl.appendChild(el('span', 'kl-sym-base', base));
    if (quote) s.symEl.appendChild(el('span', 'kl-sym-quote', '/' + quote));

    s.starred = (STORE.get('watchlist') || []).indexOf(s.symbol) >= 0;
    paintStar();
  }

  /* ---------- 币种切换底部弹层 ---------- */

  /* 数据源同行情页搜索：fetchPrices 全量 USDT 对，懒加载，会话内复用；
   * 价格 ≤0（已下架/停牌）不进结果，避免点进无数据的 K 线页 */
  function ensureSymList() {
    if (symList) return;
    API.fetchPrices().then(function (arr) {
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        if (isUSDT(arr[i].symbol) && +arr[i].price > 0) {
          out.push({ symbol: arr[i].symbol, price: +arr[i].price });
        }
      }
      symList = out.length ? out : null;   // 异常空响应不缓存，下次打开重试
      var s = state;
      if (s && s.alive && s.symSheetOpen) runSymFilter();   // 弹层开着：就绪即出结果
    }).catch(function () {
      symList = null;
      var s = state;
      if (s && s.alive && s.symSheetOpen) {
        s.symResults.innerHTML = '';
        s.symResults.appendChild(el('div', 'kl-sym-empty', '币种列表加载失败，请关闭后重开'));
      }
    });
  }

  function openSymSheet() {
    var s = state;
    if (!s || !s.alive || s.symSheetOpen) return;
    s.symSheetOpen = true;
    s.symInput.value = '';
    s.symSheet.classList.remove('hidden');
    s.symSheetMask.classList.remove('hidden');
    runSymFilter();
    ensureSymList();
    /* 返回键关闭：压入哨兵历史条目（URL 与当前页相同）。
     * popstate 只关弹层；URL 不变 → 不触发 hashchange，路由原地不动 */
    try {
      global.history.pushState({ klSheet: true }, '');
      s.symPushed = true;
    } catch (e) {
      s.symPushed = false;   // 受限环境：返回键走正常导航，弹层仍可用
    }
    try { s.symInput.focus(); } catch (e) { /* 聚焦失败不影响 */ }
  }

  function hideSymSheet() {
    var s = state;
    if (!s || !s.symSheet) return;
    s.symSheetOpen = false;
    s.symSheet.classList.add('hidden');
    s.symSheetMask.classList.add('hidden');
  }

  /* 遮罩 / Esc / 关闭按钮：关弹层并消费哨兵条目（back 到同 URL，只触发 popstate） */
  function closeSymSheet() {
    var s = state;
    if (!s || !s.symSheet) return;
    var wasOpen = s.symSheetOpen;
    hideSymSheet();
    if (wasOpen && s.symPushed) {
      s.symPushed = false;
      try { global.history.back(); } catch (e) { /* 受限环境忽略 */ }
    }
  }

  /* 返回键（popstate）：只关弹层，留在本页 */
  function onSymPopState() {
    var s = state;
    if (!s || !s.alive || !s.symSheetOpen) return;
    s.symPushed = false;   // 哨兵条目已随返回键消费
    hideSymSheet();
  }

  function onDocKeydown(e) {
    var s = state;
    if (!s || !s.alive || e.key !== 'Escape' || !s.symSheetOpen) return;
    e.preventDefault();
    closeSymSheet();
  }

  /* 前缀优先过滤（同行情页搜索口径），最多 12 条；当前币标黄，点击只关弹层 */
  function runSymFilter() {
    var s = state;
    if (!s || !s.symResults) return;
    var q = s.symInput.value.trim().toUpperCase();
    s.symResults.innerHTML = '';

    if (!q) {
      s.symResults.appendChild(el('div', 'kl-sym-empty', '输入币种名称或代码，如 BTC'));
      return;
    }
    if (!symList) {
      s.symResults.appendChild(el('div', 'kl-sym-empty', '币种列表加载中…'));
      return;
    }

    var starts = [];
    var contains = [];
    for (var i = 0; i < symList.length; i++) {
      var at = symList[i].symbol.indexOf(q);
      if (at < 0) continue;
      if (at === 0) starts.push(symList[i]); else contains.push(symList[i]);
    }
    var hits = starts.concat(contains).slice(0, 12);

    if (!hits.length) {
      s.symResults.appendChild(el('div', 'kl-sym-empty', '没有匹配的 USDT 交易对'));
      return;
    }

    var frag = document.createDocumentFragment();
    for (var j = 0; j < hits.length; j++) {
      var it = hits[j];
      var row = el('button', 'kl-sym-item' + (it.symbol === s.symbol ? ' on' : ''));
      row.type = 'button';
      row.dataset.symbol = it.symbol;

      var nm = el('span', 'kl-sym-name');
      nm.appendChild(document.createTextNode(baseOf(it.symbol)));
      nm.appendChild(el('span', 'kl-sym-quote', '/USDT'));

      row.appendChild(nm);
      row.appendChild(el('span', 'kl-sym-price', isFinite(it.price) ? FMT.fmtPrice(it.price) : '--'));
      row.addEventListener('click', function () { pickSymbol(this.dataset.symbol); });
      frag.appendChild(row);
    }
    s.symResults.appendChild(frag);
  }

  /* 选中币种：哨兵条目原地改写为目标路由（不额外压栈），再手动派发 → destroy 重建新币页。
   * replaceState 不触发 hashchange，ROUTE.go 见 hash 已相等会走手动 dispatch */
  function pickSymbol(sym) {
    var s = state;
    if (!s || !s.alive || !sym) return;
    if (sym === s.symbol) { closeSymSheet(); return; }
    hideSymSheet();
    s.symPushed = false;
    try {
      global.history.replaceState(null, '', '#/kline/' + sym);
    } catch (e) { /* 受限环境：退回普通导航，哨兵条目留在栈里无实害 */ }
    if (global.ROUTE) global.ROUTE.go('#/kline/' + sym);
  }

  /* ---------- 头部：现价 / 24h / CNY ---------- */

  function paintLivePrice(price) {
    var s = state;
    if (!s || !s.alive || !isFinite(price)) return;

    var prev = s.lastPrice;
    s.lastPrice = price;
    s.priceEl.textContent = FMT.fmtPrice(price);
    paintTodayChange(price);   // 今日档随现价跳动（WS tick / REST 首价都走这里）

    // 颜色：有前值按跳动方向；首帧按 24h 涨跌
    var dirCls = '';
    if (prev != null && price !== prev) {
      dirCls = price > prev ? 'up' : 'down';
    } else if (prev == null && s.t24 && s.t24.open > 0) {
      dirCls = price >= s.t24.open ? 'up' : 'down';
    }
    if (dirCls) s.priceEl.className = 'kl-price ' + dirCls;

    if (s.cnyRate > 0) {
      s.cnyEl.textContent = '≈ ¥' + FMT.fmtPrice(price * s.cnyRate) + ' CNY';
      s.cnyEl.classList.remove('hidden');
    }

    if (s.t24 && s.t24.open > 0) {
      var pct = (price - s.t24.open) / s.t24.open * 100;
      s.pctEl.textContent = FMT.fmtPct(pct);
      s.pctEl.className = 'kl-pct ' + (pct > 0 ? 'up' : pct < 0 ? 'down' : 'dim');
      // 现价刷新 24h 极值（REST 30s 一次太粗）
      if (price > s.t24.high) s.t24.high = price;
      if (s.t24.low > 0 && price < s.t24.low) s.t24.low = price;
      paintStats();
    }
  }

  function paintStats() {
    var s = state;
    if (!s || !s.alive || !s.t24) return;
    s.highEl.textContent = FMT.fmtPrice(s.t24.high);
    s.lowEl.textContent = FMT.fmtPrice(s.t24.low);
    s.volEl.textContent = FMT.fmtCompact(s.t24.vol);
    s.quoteEl.textContent = FMT.fmtCompact(s.t24.quote);
  }

  function load24h() {
    var s = state;
    if (!s || !s.alive) return;
    var sym = s.symbol;
    API.fetch24hr(sym).then(function (d) {
      if (state !== s || !s.alive || s.symbol !== sym) return;
      s.t24 = {
        open: +d.openPrice,
        high: +d.highPrice,
        low: +d.lowPrice,
        vol: +d.volume,
        quote: +d.quoteVolume
      };
      if (!(s.t24.open > 0)) s.t24.open = 0;
      if (!(s.t24.low > 0)) s.t24.low = 0;
      if (s.lastPrice == null) paintLivePrice(+d.lastPrice);   // WS 未到先上 REST 价
      paintStats();
    }).catch(function () {
      /* 24h 统计保持 '--'，现价与图表不受影响 */
    });
  }

  function applyCnyRate(rate) {
    var s = state;
    if (!s || !s.alive) return;
    s.cnyRate = rate;
    if (s.lastPrice != null) {
      s.cnyEl.textContent = '≈ ¥' + FMT.fmtPrice(s.lastPrice * rate) + ' CNY';
      s.cnyEl.classList.remove('hidden');
    }
  }

  function readCnyCache() {
    if (cnyCache && Date.now() - cnyCache.ts < CNY_TTL) return cnyCache.rate;
    try {
      var raw = global.localStorage ? global.localStorage.getItem(CNY_KEY) : null;
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && obj.rate > 0 && Date.now() - obj.ts < CNY_TTL) {
          cnyCache = obj;
          return obj.rate;
        }
      }
    } catch (e) { /* 缓存损坏按无缓存处理 */ }
    return 0;
  }

  function loadCnyRate() {
    var s = state;
    if (!s || !s.alive) return;
    var cached = readCnyCache();
    if (cached > 0) { applyCnyRate(cached); return; }

    fetch('https://open.er-api.com/v6/latest/USD').then(function (r) {
      if (!r.ok) throw new Error('rate http ' + r.status);
      return r.json();
    }).then(function (d) {
      var rate = d && d.rates && +d.rates.CNY;
      if (!(rate > 0)) throw new Error('no CNY rate');
      cnyCache = { rate: rate, ts: Date.now() };
      try { global.localStorage.setItem(CNY_KEY, JSON.stringify(cnyCache)); } catch (e) { /* 存不进则只用会话缓存 */ }
      if (state !== s || !s.alive) return;
      applyCnyRate(rate);
    }).catch(function () {
      if (state !== s || !s.alive) return;
      s.cnyRate = 0;
      s.cnyEl.classList.add('hidden');   // 拉不到汇率：隐藏折算行，不报错
    });
  }

  /* ---------- 涨跌统计条（今日 | 7天 | 30天 | 90天 | 180天 | 1年） ---------- */

  /* 涨跌配色：>0 --up / <0 --down / ==0 或无值 中性 dim */
  function paintPchgVal(span, frac) {
    if (frac == null || !isFinite(frac)) {
      span.textContent = '--';
      span.className = 'kl-pchg-val dim';
      return;
    }
    span.textContent = FMT.fmtPct(frac * 100);
    span.className = 'kl-pchg-val ' + (frac > 0 ? 'up' : frac < 0 ? 'down' : 'dim');
  }

  /* 今日档：现价 vs 昨收，即到即刷，不重拉日线 */
  function paintTodayChange(price) {
    var s = state;
    if (!s || !s.alive || !s.pchgEls) return;
    if (!(price > 0) || !(s.prevDailyClose > 0)) return;
    paintPchgVal(s.pchgEls[0], (price - s.prevDailyClose) / s.prevDailyClose);
  }

  /* 六档全量落 DOM：7天~1年 算自日线；今日优先现价，现价未到先用日线自身首尾 */
  function paintPeriodChanges() {
    var s = state;
    if (!s || !s.alive || !s.pchgEls || !s.dailyKlines || !IND) return;
    for (var i = 1; i < PCHG_DAYS.length; i++) {
      var m = PCHG_DAYS[i];
      paintPchgVal(s.pchgEls[m.days], IND.calcPeriodChange(s.dailyKlines, m.days).value);
    }
    if (s.prevDailyClose > 0 && s.lastPrice != null) paintTodayChange(s.lastPrice);
    else paintPchgVal(s.pchgEls[0], IND.calcPeriodChange(s.dailyKlines, 0).value);
  }

  /* 日线拉一次（366 根）供六档统计；只依赖 symbol，切周期/改指标不重拉。
   * 慢响应守卫：切币后旧 1d 数据不得写进新页面 */
  function loadPeriodChanges() {
    var s = state;
    if (!s || !s.alive) return;
    var sym = s.symbol;
    API.fetchKlines(sym, '1d', 366).then(function (data) {
      if (state !== s || !s.alive || s.symbol !== sym) return;
      var bars = data && data.candles ? data.candles : [];
      if (!bars.length) return;
      s.dailyKlines = bars;
      var prev = bars.length >= 2 ? bars[bars.length - 2].close : null;
      s.prevDailyClose = (isFinite(prev) && prev > 0) ? prev : null;
      paintPeriodChanges();
    }).catch(function () {
      /* 统计条保持 '--'，不影响主图 */
    });
  }

  /* ---------- 指标快切条 / 设置弹层 ---------- */

  function paintIndBar() {
    var s = state;
    if (!s || !s.indBar) return;
    s.indBar.innerHTML = '';
    var names = [s.cfg.main].concat(s.cfg.subs);
    names.forEach(function (key) {
      s.indBar.appendChild(el('span', 'kl-ind-chip', key));
    });
    s.indBar.appendChild(el('span', 'kl-ind-more', '指标设置 ▾'));
  }

  function openSheet() {
    var s = state;
    if (!s || !s.alive) return;
    renderSheet();
    s.sheet.classList.remove('hidden');
    s.sheetMask.classList.remove('hidden');
  }

  function closeSheet() {
    var s = state;
    if (!s || !s.sheet) return;
    s.sheet.classList.add('hidden');
    s.sheetMask.classList.add('hidden');
  }

  function renderSheet() {
    var s = state;
    if (!s || !s.mainGroup) return;
    var cfg = s.cfg;

    /* 主图：单选，选中即存即渲染 */
    s.mainGroup.innerHTML = '';
    MAIN_ORDER.forEach(function (key) {
      var chip = el('button', 'kl-chip' + (cfg.main === key ? ' on' : ''), key);
      chip.type = 'button';
      chip.addEventListener('click', function () {
        if (state !== s || !s.alive || s.cfg.main === key) return;
        s.cfg.main = key;
        persistCfg();
        rebuildChart();
        paintIndBar();
        renderSheet();
      });
      s.mainGroup.appendChild(chip);
    });

    /* 副图：多选；VOL 固定；非 VOL 上限 MAX_SUBS，满员禁选 */
    s.subGroup.innerHTML = '';
    var used = cfg.subs.length - 1;
    s.subCount.textContent = used + '/' + MAX_SUBS;
    SUB_ORDER.forEach(function (key) {
      var on = cfg.subs.indexOf(key) >= 0;
      var locked = key === 'VOL';
      var full = !on && !locked && used >= MAX_SUBS;
      var chip = el('button', 'kl-chip' + (on ? ' on' : '') + (locked ? ' locked' : '') + (full ? ' full' : ''), key);
      chip.type = 'button';
      if (locked) chip.title = '固定显示';
      else if (full) chip.title = '最多选 ' + MAX_SUBS + ' 个副图指标';
      chip.addEventListener('click', function () {
        if (state !== s || !s.alive || key === 'VOL') return;
        var i = s.cfg.subs.indexOf(key);
        if (i >= 0) s.cfg.subs.splice(i, 1);
        else {
          if (s.cfg.subs.length - 1 >= MAX_SUBS) return;
          s.cfg.subs.push(key);
        }
        persistCfg();
        rebuildChart();
        paintIndBar();
        renderSheet();
      });
      s.subGroup.appendChild(chip);
    });
  }

  /* ---------- 指标计算 ---------- */

  /* SAR 分段：calcSAR 输出连续值，翻转点不插 null；这里按「点相对收盘价的
   * 位置」判定方向（sar < close 多头 / sar > close 空头），相邻两点方向翻转
   * 时在边界插入 whitespace 点（只带 time、位于两根蜡烛中间时刻）——
   * lightweight-charts 对 whitespace 不连线，翻转处即断线分段，消除竖直跳线；
   * 两个数据点都保留，末尾最新点原值不动，WS 尾点 update 不受影响。 */
  function segmentSAR(arr, pts) {
    if (!pts.length) return pts;
    var out = [];
    var prevDir = 0;   // 1 多头 / -1 空头 / 0 未知
    var prevT = 0;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.value == null || !arr[i]) { out.push(p); prevDir = 0; continue; }
      var dir = p.value < arr[i].close ? 1 : -1;
      if (prevDir !== 0 && dir !== prevDir) {
        out.push({ time: Math.floor((prevT + p.time) / 2) });   // whitespace 断口
      }
      out.push(p);
      prevDir = dir;
      prevT = p.time;
    }
    return out;
  }

  /* 主图线组：[{ label, color, pts }] */
  function computeMain(main, arr) {
    if (!IND || !arr.length) return [];
    var i;
    switch (main) {
      case 'MA':
      case 'EMA': {
        var calc = main === 'MA' ? IND.calcMA : IND.calcEMA;
        var colors = [C_YELLOW, C_WHITE, C_PURPLE];
        var periods = [7, 25, 99];
        var out = [];
        for (i = 0; i < periods.length; i++) {
          out.push({ label: main + '(' + periods[i] + ')', color: colors[i], pts: calc(arr, periods[i]) });
        }
        return out;
      }
      case 'BOLL': {
        var b = IND.calcBOLL(arr);
        return [
          { label: 'BOLL(MID)', color: C_WHITE, pts: b.mid },
          { label: 'BOLL(UP)', color: C_YELLOW, pts: b.upper },
          { label: 'BOLL(LOW)', color: C_PURPLE, pts: b.lower }
        ];
      }
      case 'SAR': return [{ label: 'SAR', color: C_WHITE, pts: segmentSAR(arr, IND.calcSAR(arr)) }];
      case 'AVL': return [{ label: 'AVL', color: C_YELLOW, pts: IND.calcVWAP(arr) }];
      case 'VWAP': return [{ label: 'VWAP', color: C_PURPLE, pts: rollingVWAP(arr, VWAP_WINDOW) }];
    }
    return [];
  }

  /* 副图线组：{ lines: [{label, color, pts}], hist: {time,value}|null } */
  function computeSub(key, arr) {
    if (!IND || !arr.length) return { lines: [], hist: null };
    switch (key) {
      case 'MACD': {
        var m = IND.calcMACD(arr);
        return {
          lines: [
            { label: 'DIF', color: C_WHITE, pts: m.dif },
            { label: 'DEA', color: C_YELLOW, pts: m.dea }
          ],
          hist: m.hist
        };
      }
      case 'RSI': {
        var r = IND.calcRSI(arr);
        return {
          lines: [
            { label: 'RSI(6)', color: C_YELLOW, pts: r.rsi6 },
            { label: 'RSI(12)', color: C_WHITE, pts: r.rsi12 },
            { label: 'RSI(24)', color: C_PURPLE, pts: r.rsi24 }
          ],
          hist: null
        };
      }
      case 'KDJ': {
        var k = IND.calcKDJ(arr);
        return {
          lines: [
            { label: 'K', color: C_WHITE, pts: k.k },
            { label: 'D', color: C_YELLOW, pts: k.d },
            { label: 'J', color: C_PURPLE, pts: k.j }
          ],
          hist: null
        };
      }
      case 'OBV':
        return { lines: [{ label: 'OBV', color: C_YELLOW, pts: IND.calcOBV(arr) }], hist: null };
      case 'WR': {
        var w = IND.calcWR(arr);
        return {
          lines: [
            { label: 'WR(10)', color: C_YELLOW, pts: w.wr10 },
            { label: 'WR(6)', color: C_WHITE, pts: w.wr6 }
          ],
          hist: null
        };
      }
      case 'StochRSI': {
        var st = IND.calcStochRSI(arr);
        return {
          lines: [
            { label: 'K', color: C_WHITE, pts: st.k },
            { label: 'D', color: C_YELLOW, pts: st.d }
          ],
          hist: null
        };
      }
      case 'ATR':
        return { lines: [{ label: 'ATR(14)', color: C_WHITE, pts: IND.calcATR(arr) }], hist: null };
      case 'CCI':
        return { lines: [{ label: 'CCI(14)', color: C_YELLOW, pts: IND.calcCCI(arr) }], hist: null };
    }
    return { lines: [], hist: null };
  }

  /* 全量 setData：null 值点转 whitespace（只带 time）——v5 不收 null，
   * 直接丢弃会把「断口」两侧的点重新连成线；whitespace 不画线且保持时间轴，
   * 指标窗口未满的前段与 SAR 分段断口都靠它分段。增量 update 尾点；hist 柱逐点着色 */
  function fillSeries(series, pts, full, isHist) {
    if (!series || !pts) return;
    var i, p;
    if (full) {
      var out = [];
      for (i = 0; i < pts.length; i++) {
        p = pts[i];
        if (p.value == null || !isFinite(p.value)) {
          out.push({ time: p.time });   // whitespace：不画线
          continue;
        }
        out.push(isHist
          ? { time: p.time, value: p.value, color: p.value >= 0 ? UP_BAR : DOWN_BAR }
          : p);
      }
      series.setData(out);
    } else {
      p = pts.length ? pts[pts.length - 1] : null;
      if (p && p.value != null && isFinite(p.value)) {
        series.update(isHist
          ? { time: p.time, value: p.value, color: p.value >= 0 ? UP_BAR : DOWN_BAR }
          : p);
      }
    }
  }

  /* 重算全部激活指标并落到 series；full=true 全量 setData，否则只 update 尾点 */
  function updateIndicators(full) {
    var s = state;
    if (!s || !s.chart || !s.candles.length) return;
    var arr = s.candles;

    var mainLines = computeMain(s.cfg.main, arr);
    for (var i = 0; i < mainLines.length && i < s.mainSeries.length; i++) {
      fillSeries(s.mainSeries[i].series, mainLines[i].pts, full, false);
    }

    /* 分时自动 AVL（主图指标已是 AVL/VWAP 时该 series 不存在） */
    var autoPts = (s.vwapSeries && IND) ? IND.calcVWAP(arr) : null;
    if (s.vwapSeries) fillSeries(s.vwapSeries, autoPts, full, false);

    var subCalcs = {};
    for (var key in s.subMap) {
      if (!Object.prototype.hasOwnProperty.call(s.subMap, key)) continue;
      var rec = s.subMap[key];
      var calc = computeSub(key, arr);
      subCalcs[key] = calc;
      for (var j = 0; j < calc.lines.length && j < rec.lines.length; j++) {
        fillSeries(rec.lines[j].series, calc.lines[j].pts, full, false);
      }
      if (rec.hist) fillSeries(rec.hist, calc.hist, full, true);
    }

    paintLegend(mainLines, autoPts, subCalcs);
  }

  /* ---------- 指标值域标签 ---------- */

  function legendSpan(label, color, v) {
    var sp = el('span', 'kl-lg-item');
    sp.appendChild(el('i', 'kl-lg-label', label));
    sp.appendChild(el('span', 'kl-lg-val', v == null ? '--' : fmtIndVal(label, v)));
    if (color) sp.style.color = color;
    return sp;
  }

  function paintLegend(mainLines, autoPts, subCalcs) {
    var s = state;
    if (!s || !s.legendEl) return;

    s.legendEl.innerHTML = '';
    var frag = document.createDocumentFragment();
    for (var i = 0; i < mainLines.length; i++) {
      frag.appendChild(legendSpan(mainLines[i].label, mainLines[i].color, lastVal(mainLines[i].pts)));
    }
    if (autoPts) frag.appendChild(legendSpan('AVL', VWAP_COLOR, lastVal(autoPts)));
    s.legendEl.appendChild(frag);

    s.subLegend.innerHTML = '';
    s.subLegendRows = [];
    for (var key in subCalcs) {
      if (!Object.prototype.hasOwnProperty.call(subCalcs, key)) continue;
      var paneIdx = s.subPaneOf[key];
      if (paneIdx == null) continue;
      var calc = subCalcs[key];
      var row = el('div', 'kl-sub-legend-row');
      for (var j = 0; j < calc.lines.length; j++) {
        row.appendChild(legendSpan(calc.lines[j].label, calc.lines[j].color, lastVal(calc.lines[j].pts)));
      }
      if (calc.hist) row.appendChild(legendSpan('MACD', C_WHITE, lastVal(calc.hist)));
      s.subLegend.appendChild(row);
      s.subLegendRows.push({ el: row, paneIdx: paneIdx });
    }
    layoutSubLegend();
  }

  /* 副图 legend 按我们自设的 pane 高度推算纵坐标（pane0 占剩余空间） */
  function layoutSubLegend() {
    var s = state;
    if (!s || !s.subLegend) return;
    var wrapH = s.chartEl ? s.chartEl.clientHeight : 0;
    if (!(wrapH > 0)) return;
    var extra = 0;
    for (var key in s.subPaneOf) {
      if (Object.prototype.hasOwnProperty.call(s.subPaneOf, key)) extra++;
    }
    var pane0H = wrapH - VOL_PANE_H - SUB_PANE_H * extra;
    s.subLegendRows.forEach(function (r) {
      var top = pane0H + VOL_PANE_H + SUB_PANE_H * (r.paneIdx - 2);
      r.el.style.top = Math.max(2, top + 2) + 'px';
    });
  }

  /* ---------- 图表 ---------- */

  function addLine(chart, color, paneIndex, dotted) {
    var opt = {
      color: color,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false
    };
    if (dotted) opt.lineStyle = LightweightCharts.LineStyle ? LightweightCharts.LineStyle.Dotted : 1;
    return chart.addSeries(LightweightCharts.LineSeries, opt, paneIndex);
  }

  /* 主图指标线组（颜色贴币安：MA/EMA 黄白紫，BOLL 白黄紫，SAR 点线，AVL 金，VWAP 紫） */
  function buildMainSeries(chart) {
    var s = state;
    if (!LightweightCharts.LineSeries) return;
    var main = s.cfg.main;
    if (main === 'SAR') {
      s.mainSeries = [{ series: addLine(chart, C_WHITE, 0, true) }];
    } else if (main === 'AVL') {
      s.mainSeries = [{ series: addLine(chart, C_YELLOW, 0, false) }];
    } else if (main === 'VWAP') {
      s.mainSeries = [{ series: addLine(chart, C_PURPLE, 0, false) }];
    } else if (main === 'BOLL') {
      s.mainSeries = [C_WHITE, C_YELLOW, C_PURPLE].map(function (c) {
        return { series: addLine(chart, c, 0, false) };
      });
    } else {   // MA / EMA：三线
      s.mainSeries = [C_YELLOW, C_WHITE, C_PURPLE].map(function (c) {
        return { series: addLine(chart, c, 0, false) };
      });
    }
  }

  /* 副图指标线组（MACD 柱红绿 + DIF 白 + DEA 黄；KDJ K白/D黄/J紫；RSI 黄白紫） */
  function buildSubSeries(chart, key, paneIndex) {
    var rec = { lines: [], hist: null };
    if (!LightweightCharts.LineSeries) return rec;

    function pushLine(color) {
      rec.lines.push({ series: addLine(chart, color, paneIndex, false) });
    }

    switch (key) {
      case 'MACD':
        rec.hist = chart.addSeries(LightweightCharts.HistogramSeries, {
          priceLineVisible: false,
          lastValueVisible: false
        }, paneIndex);
        pushLine(C_WHITE);   // DIF
        pushLine(C_YELLOW);  // DEA
        break;
      case 'RSI':
        pushLine(C_YELLOW); pushLine(C_WHITE); pushLine(C_PURPLE);
        break;
      case 'KDJ':
        pushLine(C_WHITE); pushLine(C_YELLOW); pushLine(C_PURPLE);
        break;
      case 'OBV':
        pushLine(C_YELLOW);
        break;
      case 'WR':
        pushLine(C_YELLOW); pushLine(C_WHITE);   // WR(10) / WR(6)
        break;
      case 'StochRSI':
        pushLine(C_WHITE); pushLine(C_YELLOW);   // K / D
        break;
      case 'ATR':
        pushLine(C_WHITE);
        break;
      case 'CCI':
        pushLine(C_YELLOW);
        break;
    }
    return rec;
  }

  function initChart() {
    var s = state;
    if (!global.LightweightCharts || !s.chartEl) return;

    var intraday = isIntraday(s.interval);
    var chart = LightweightCharts.createChart(s.chartEl, {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: '#0b0e11' },
        textColor: '#848e9c',
        fontSize: 11,
        panes: { separatorColor: '#1e2329', enableResize: false }
      },
      grid: {
        vertLines: { color: '#1e2329' },
        horzLines: { color: '#1e2329' }
      },
      rightPriceScale: { borderColor: '#2b3139' },
      timeScale: {
        borderColor: '#2b3139',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 3,
        tickMarkFormatter: function (t) {
          return intraday ? FMT_HM.format(t * 1000) : FMT_MD.format(t * 1000);
        }
      },
      localization: {
        timeFormatter: function (t) {
          return intraday ? FMT_FULL.format(t * 1000) : FMT_MD.format(t * 1000);
        }
      },
      /* 手机适配：双指缩放由图表接管；容器 touch-action:none 保证手势不滚动页面 */
      handleScale: { axisPressedMouseMove: true, axisDoubleClickReset: true, mouseWheel: true, pinch: true },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true }
    });

    var candle = chart.addSeries(LightweightCharts.CandlestickSeries, {
      upColor: UP_COLOR,
      downColor: DOWN_COLOR,
      borderVisible: false,
      wickUpColor: UP_COLOR,
      wickDownColor: DOWN_COLOR
    });

    var volume = chart.addSeries(
      LightweightCharts.HistogramSeries,
      { priceFormat: { type: 'volume' } },
      1   // pane1：成交量副图
    );
    chart.panes()[1].setHeight(VOL_PANE_H);

    s.chart = chart;
    s.candleSeries = candle;
    s.volSeries = volume;
    s.vwapSeries = null;
    s.mainSeries = [];
    s.subMap = {};
    s.subPaneOf = {};

    /* 分时（1m）自动叠加 AVL 均价线；主图指标本身是 AVL/VWAP 时不再重复 */
    var autoAvl = s.interval === '1m' && s.cfg.main !== 'AVL' && s.cfg.main !== 'VWAP';
    if (autoAvl && LightweightCharts.LineSeries) {
      s.vwapSeries = addLine(chart, VWAP_COLOR, 0, false);
    }

    buildMainSeries(chart);

    /* 副图：VOL 已占 pane1，其余按勾选顺序各占独立 pane（v5 addSeries 自动建 pane） */
    var paneIdx = 2;
    for (var i = 1; i < s.cfg.subs.length; i++) {
      var key = s.cfg.subs[i];
      s.subPaneOf[key] = paneIdx;
      s.subMap[key] = buildSubSeries(chart, key, paneIdx);
      try { chart.panes()[paneIdx].setHeight(SUB_PANE_H); } catch (e) { /* pane 未建成时忽略 */ }
      paneIdx++;
    }
  }

  function removeChart() {
    var s = state;
    if (s && s.chart) {
      try { s.chart.remove(); } catch (e) { /* 已移除 */ }
    }
    if (s) {
      s.chart = null;
      s.candleSeries = null;
      s.volSeries = null;
      s.vwapSeries = null;
      s.mainSeries = [];
      s.subMap = {};
      s.subPaneOf = {};
      s.subLegendRows = [];
      if (s.legendEl) s.legendEl.innerHTML = '';
      if (s.subLegend) s.subLegend.innerHTML = '';
    }
  }

  /* 首帧 / 切周期视区：按周期只显示末尾 INIT_BARS 根，右端留 ~15% bar 数的空位
   * （币安 App 默认跨度；不再 fitContent 把 KL_LIMIT 根全塞进一屏）。
   * 数据不足 bars 根时 from 夹到 0 → 自然全显。 */
  function applyInitialRange(ts) {
    var s = state;
    if (!ts || !s || !s.candles.length) return;
    var total = s.candles.length;
    var bars = INIT_BARS[s.interval] || INIT_BARS_DEFAULT;
    var pad = Math.max(1, Math.round(bars * INIT_PAD_RATIO));
    try {
      ts.setVisibleLogicalRange({ from: Math.max(0, total - bars), to: total + pad });
    } catch (e) {
      /* 图表尚未完成尺寸测量：忽略，下一次重建/数据到达会再设 */
    }
  }

  /* 把内存 candles 全量铺到图表（蜡烛 + VOL + 全部激活指标）
   * keepRange：配置重建时恢复用户视区；null（首帧/切周期）按周期默认跨度设视区 */
  function applyData() {
    var s = state;
    if (!s || !s.chart || !s.candleSeries) return;

    var bars = [], vols = [];
    var arr = s.candles;
    for (var i = 0; i < arr.length; i++) {
      var c = arr[i];
      bars.push({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close });
      vols.push({ time: c.time, value: c.volume, color: c.close >= c.open ? UP_BAR : DOWN_BAR });
    }
    s.candleSeries.setData(bars);
    s.volSeries.setData(vols);
    updateIndicators(true);

    var ts = s.chart.timeScale();
    if (s.keepRange) {
      /* keepRange 来自用户手动缩放：无效范围兜底全览（双击轴重置同款可解释行为） */
      try { ts.setVisibleLogicalRange(s.keepRange); } catch (e) { ts.fitContent(); }
      s.keepRange = null;
    } else {
      applyInitialRange(ts);
    }
    layoutSubLegend();
  }

  function paintVeil() {
    var s = state;
    if (!s) return;
    if (s.loadingEl) s.loadingEl.classList.toggle('hidden', s.phase !== 'loading');
    if (s.errorEl) s.errorEl.classList.toggle('hidden', s.phase !== 'error');
  }

  /* ---------- 数据：REST 首屏 + WS 增量 ---------- */

  function loadKlines() {
    var s = state;
    if (!s || !s.alive) return;
    var sym = s.symbol, itv = s.interval;

    API.fetchKlines(sym, itv, KL_LIMIT).then(function (data) {
      if (state !== s || !s.alive || s.symbol !== sym || s.interval !== itv) return;

      // fetchKlines 的蜡烛不带 volume，补上供 IND.calcVWAP 使用
      var candles = [];
      var bars = data.candles, vols = data.volumes;
      for (var i = 0; i < bars.length; i++) {
        candles.push({
          time: bars[i].time,
          open: bars[i].open, high: bars[i].high, low: bars[i].low, close: bars[i].close,
          volume: vols[i] ? vols[i].value : 0
        });
      }
      s.candles = candles;

      applyData();   // 蜡烛 + VOL + 全部激活指标（full setData）

      s.phase = 'ready';
      paintVeil();
      connectWS();
    }).catch(function () {
      if (state !== s || !s.alive || s.symbol !== sym || s.interval !== itv) return;
      s.phase = 'error';
      paintVeil();
    });
  }

  function retryLoad() {
    var s = state;
    if (!s || !s.alive) return;
    s.phase = 'loading';
    paintVeil();
    loadKlines();
  }

  /* 切周期：先 closeWS 旧流 → 移除旧图 → 重建 → 重拉数据 */
  function reloadChart() {
    var s = state;
    if (!s || !s.alive) return;
    API.closeWS();
    removeChart();
    s.candles = [];
    s.keepRange = null;   // 切周期数据全换，恢复首帧默认跨度语义
    s.phase = 'loading';
    s.lastPrice = null;
    s.t24 = null;
    paintVeil();
    initChart();
    loadKlines();
    load24h();
  }

  /* 指标配置变化：同数据原地重建图表（不关 WS、不重拉网络），配置即存即渲染；
   * 重建前先存用户可见范围，applyData 时恢复（默认跨度视区只用于首帧/切周期） */
  function rebuildChart() {
    var s = state;
    if (!s || !s.alive || !s.chart) return;
    var keepRange = null;
    if (s.candleSeries) {
      try { keepRange = s.chart.timeScale().getVisibleLogicalRange(); } catch (e) { keepRange = null; }
    }
    removeChart();
    s.keepRange = keepRange;
    initChart();
    if (s.phase === 'ready') applyData();
  }

  function connectWS() {
    var s = state;
    if (!s || !s.alive) return;
    var sym = s.symbol, itv = s.interval;
    API.openWS([sym.toLowerCase() + '@kline_' + itv], function (msg) {
      if (state !== s || !s.alive) return;
      onKlineMsg(msg);
    }, function (st) {
      if (state !== s || !s.alive) return;
      onWSState(st);
    });
  }

  function onWSState(st) {
    var s = state;
    if (!s) return;
    if (st === 'closed') { s.wsDropped = true; return; }
    if (st === 'open' && s.wsDropped) {
      // 断线期间可能整根漏掉：重连成功后整段重拉，避免图上残留旧数据
      s.wsDropped = false;
      if (s.phase === 'ready') {
        s.phase = 'loading';
        paintVeil();
        loadKlines();
      }
    }
  }

  function onKlineMsg(msg) {
    var s = state;
    if (!s || !s.alive) return;
    var d = msg && msg.data ? msg.data : null;
    var k = d && d.k ? d.k : null;
    if (!k) return;
    if (d.s !== s.symbol || k.i !== s.interval) return;   // 旧流 / 串流防御

    var time = Math.floor(k.t / 1000);
    var candle = { time: time, open: +k.o, high: +k.h, low: +k.l, close: +k.c };
    var vol = { time: time, value: +k.v, color: candle.close >= candle.open ? UP_BAR : DOWN_BAR };

    // 本地蜡烛数组与 WS 保持同步（指标重算 / 数据源）
    var arr = s.candles;
    var last = arr.length ? arr[arr.length - 1] : null;
    var rec = { time: time, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: +k.v };
    if (last && last.time === time) arr[arr.length - 1] = rec;
    else if (!last || time > last.time) arr.push(rec);

    if (s.candleSeries) {
      s.candleSeries.update(candle);
      s.volSeries.update(vol);
      updateIndicators(false);   // 重算激活指标，只 update 各线尾点（含分时 AVL）
    }

    paintLivePrice(candle.close);
  }

  function startStatsTimer() {
    var s = state;
    s.statsTimer = setInterval(function () {
      if (state !== s || !s.alive) return;
      load24h();
    }, STATS_MS);
  }

  /* ---------- 视图生命周期 ---------- */

  function render(params, root) {
    destroy();               // 防御：router 已调 destroy，重复进入不叠加实例
    if (!root) return;

    var sym = String((params && params.symbol) || 'BTCUSDT').toUpperCase();

    // 记住最近进过 K 线的币种：行情页「数据」入口默认落到它
    if (STORE && typeof STORE.set === 'function') STORE.set('lastSymbol', sym);

    state = {
      alive: true,
      symbol: sym,
      interval: '1m',        // 默认分时
      phase: 'loading',
      candles: [],
      t24: null,
      lastPrice: null,
      cnyRate: 0,
      wsDropped: false,
      statsTimer: null,
      pchgEls: null, dailyKlines: null, prevDailyClose: null,
      cfg: readCfg(),
      keepRange: null,
      chart: null, candleSeries: null, volSeries: null, vwapSeries: null,
      mainSeries: [], subMap: {}, subPaneOf: {}, subLegendRows: [],
      ro: null,
      indBar: null, legendEl: null, subLegend: null,
      sheet: null, sheetMask: null, mainGroup: null, subGroup: null, subCount: null,
      symSheet: null, symSheetMask: null, symInput: null, symResults: null,
      symSheetOpen: false, symPushed: false
    };

    global.addEventListener('schemechange', onSchemeChange);
    global.addEventListener('popstate', onSymPopState);
    global.addEventListener('keydown', onDocKeydown);
    applyScheme();   // 上次会话切过色：进页面先按存储方案取色再建图

    buildShell(root);
    paintTitle();
    paintIntervalBar();
    paintIndBar();
    paintVeil();

    // 副图 legend 纵坐标依赖 chartEl 实际高度：尺寸变化（旋转/缩放）时重摆
    if (typeof ResizeObserver === 'function' && state.chartEl) {
      state.ro = new ResizeObserver(function () { layoutSubLegend(); });
      state.ro.observe(state.chartEl);
    }

    loadCnyRate();
    initChart();
    loadKlines();
    load24h();
    loadPeriodChanges();
    startStatsTimer();
  }

  function destroy() {
    var s = state;
    if (!s) return;
    s.alive = false;
    global.removeEventListener('schemechange', onSchemeChange);
    global.removeEventListener('popstate', onSymPopState);
    global.removeEventListener('keydown', onDocKeydown);
    if (s.statsTimer) { clearInterval(s.statsTimer); s.statsTimer = null; }
    s.dailyKlines = null;       // 1d 统计数据随实例丢弃（在途 fetch 被 state!==s 守卫挡下）
    s.prevDailyClose = null;
    s.pchgEls = null;
    if (s.ro) { try { s.ro.disconnect(); } catch (e) { /* 忽略 */ } s.ro = null; }
    if (typeof API.closeWS === 'function') API.closeWS();
    removeChart();
    state = null;
  }

  global.Views = global.Views || {};
  global.Views.kline = { render: render, destroy: destroy };

})(globalThis);
