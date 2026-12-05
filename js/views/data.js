'use strict';

/* ========= 数据页：#/data/:symbol（多空比 / 主动买卖 / 持仓量） =========
 *
 * 契约（router.js）：
 *   ROUTE.register('data', Views.data)
 *   render(params, root)   params.symbol 来自 hash；渲染进 #view-root
 *   destroy()              清定时器、移除图表、关共享币种弹层（router 切走时调用）
 *
 * 币种记忆：本页独立用 STORE('dataSymbol')（首次默认 BTCUSDT），不跟随 K 线页的
 * lastSymbol；hash 里的 symbol 优先（直达 #/data/XXX 用它并回写 dataSymbol）。
 * 顶栏币对名可点 → 共享币种弹层（js/symsheet.js）；其下自选币横条取 STORE('watchlist')。
 *
 * 数据口径（FAPI_OK 常量切换，按 2026-12-05 直连实测定值）：
 *   fapi 可用（FAPI_OK = true）→ 合约口径三张折线图，period 直接映射档位，limit=30：
 *     1. 多空账户比  GET fapi.binance.com/futures/data/globalLongShortAccountRatio → longShortRatio
 *     2. 主动买卖比  GET fapi.binance.com/futures/data/takerlongshortRatio         → buySellRatio
 *     3. 持仓量      GET fapi.binance.com/fapi/v1/openInterestHist                 → sumOpenInterest
 *   fapi 不可用（FAPI_OK = false）→ 现货口径单图：现货 klines 第 9 字段 takerBuyBaseVolume
 *     除以第 5 字段 volume 得主动买入占比折线（500 根，interval 按档位映射），
 *     另两张隐藏，页面顶部固定「现货口径」标注条。
 *
 * 图表：本页自建 makeLineChart(el) 助手——单窗格单 LineSeries（--accent 金线），
 *       样式贴近页面暗色主题；小图不做平移缩放（手势留给页面滚动）。
 *       fapi timestamp 为毫秒，lightweight-charts time 用秒（÷1000）；
 *       x 轴 Asia/Shanghai 格式化与 kline 页一致（Intl，不位移时间戳）。
 *
 * 刷新：60s 静默刷新（失败保留旧图不打断浏览）；切档/重试走全量重拉。
 */

(function (global) {

  var FMT = global.FMT;
  var STORE = global.STORE;

  /* ---------- 口径开关 ---------- */

  /* FAPI_OK：fapi（合约数据）可用开关 —— 按 2026-12-05 node fetch 直连实测定值：
   * 直连 fapi.binance.com 四个端点全部返回 HTTP 451（受限地区拒绝服务，连接层可达），
   * 故默认 false 走现货降级分支。用户网络环境变化（如代理出口可访问 fapi）时，
   * 手动改为 true 即可启用合约口径三图，代码两个分支均已实现。 */
  var FAPI_OK = false;

  var FAPI = 'https://fapi.binance.com';
  var SPOT_REST = 'https://data-api.binance.vision/api/v3';
  var LIMIT = 30;               // fapi 三端点 limit
  var SPOT_LIMIT = 500;         // 降级分支现货 klines 根数
  var REFRESH_MS = 60 * 1000;
  var CHART_H = 160;

  var LINE_COLOR = '#F0B90B';   // --accent 金：比值/持仓量无红涨绿跌语义，统一主题色

  /* 时间档：档位 label → fapi period / 现货 interval（直接映射） */
  var PERIODS = [
    { label: '15分', p: '15m' },
    { label: '1小时', p: '1h' },
    { label: '4小时', p: '4h' },
    { label: '1天', p: '1d' }
  ];

  /* fapi 合约口径三图定义 */
  var FAPI_SECTIONS = [
    { key: 'lsr', path: '/futures/data/globalLongShortAccountRatio', field: 'longShortRatio', title: '多空账户比', kind: 'ratio' },
    { key: 'taker', path: '/futures/data/takerlongshortRatio', field: 'buySellRatio', title: '主动买卖比', kind: 'ratio' },
    { key: 'oi', path: '/fapi/v1/openInterestHist', field: 'sumOpenInterest', title: '持仓量', kind: 'oi' }
  ];

  /* 现货降级口径单图定义 */
  var SPOT_SECTION = { key: 'spotTaker', title: '主动买入占比', kind: 'frac' };

  /* 时间标签统一 Asia/Shanghai（Intl 格式化，不位移时间戳），与 kline 页一致 */
  var FMT_HM = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false });
  var FMT_MD = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' });
  var FMT_FULL = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

  var state = null;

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

  /* 区块尾值格式：比值 2/4 位小数，持仓量压缩，占比按百分数 */
  function fmtVal(kind, v) {
    if (v == null || !isFinite(v)) return '--';
    if (kind === 'frac') return (v * 100).toFixed(1) + '%';
    if (kind === 'oi') return FMT.fmtCompact(v);
    return Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(4);
  }

  /* fapi 行 → 折线点（createTime 毫秒 → 秒；升序去重，lightweight-charts 要求时间严格递增） */
  function rowsToPoints(rows, field) {
    var out = [];
    if (!Array.isArray(rows)) return out;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var ms = +(r.createTime || r.timestamp || 0);
      var v = +r[field];
      if (!(ms > 0) || !isFinite(v)) continue;
      var t = Math.floor(ms / 1000);
      if (out.length && t <= out[out.length - 1].time) continue;
      out.push({ time: t, value: v });
    }
    return out;
  }

  /* 现货 klines（原始数组）→ 主动买入占比点：第 9 字段 takerBuyBaseVolume / 第 5 字段 volume */
  function klinesToTakerPoints(raw) {
    var out = [];
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length; i++) {
      var k = raw[i];
      var t = Math.floor(+k[0] / 1000);
      var vol = +k[5];
      var tb = +k[9];
      if (!(t > 0) || !(vol > 0) || !isFinite(tb)) continue;
      if (out.length && t <= out[out.length - 1].time) continue;
      out.push({ time: t, value: tb / vol });
    }
    return out;
  }

  /* ---------- 请求 ---------- */

  function fetchFapiRows(path, sym, period) {
    var url = FAPI + path + '?symbol=' + encodeURIComponent(sym) +
      '&period=' + encodeURIComponent(period) + '&limit=' + LIMIT;
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function fetchSpotKlines(sym, interval) {
    var url = SPOT_REST + '/klines?symbol=' + encodeURIComponent(sym) +
      '&interval=' + encodeURIComponent(interval) + '&limit=' + SPOT_LIMIT;
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  /* ---------- makeLineChart：单窗格单线轻量图（本页自建助手） ---------- */

  function makeLineChart(elHost, opts) {
    var o = opts || {};
    var chart = global.LightweightCharts.createChart(elHost, {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: '#0b0e11' },
        textColor: '#848e9c',
        fontSize: 10
      },
      grid: {
        vertLines: { color: '#1e2329' },
        horzLines: { color: '#1e2329' }
      },
      rightPriceScale: { borderColor: '#2b3139' },
      timeScale: {
        borderColor: '#2b3139',
        timeVisible: !!o.intraday,
        secondsVisible: false,
        rightOffset: 2,
        tickMarkFormatter: function (t) {
          return o.intraday ? FMT_HM.format(t * 1000) : FMT_MD.format(t * 1000);
        }
      },
      localization: {
        timeFormatter: function (t) {
          return o.intraday ? FMT_FULL.format(t * 1000) : FMT_MD.format(t * 1000);
        }
      },
      /* 小图为只读快照：禁平移缩放，手势留给页面滚动 */
      handleScale: { axisPressedMouseMove: false, axisDoubleClickReset: false, mouseWheel: false, pinch: false },
      handleScroll: { mouseWheel: false, pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false }
    });

    var series = chart.addSeries(global.LightweightCharts.LineSeries, {
      color: LINE_COLOR,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: true,
      priceFormat: o.kind === 'oi'
        ? { type: 'volume' }                                    // 持仓量：压缩刻度
        : { type: 'price', precision: 4, minMove: 0.0001 }      // 比值/占比：4 位小数
    });

    return { chart: chart, series: series };
  }

  /* ---------- 骨架 ---------- */

  function goBack() {
    if (global.history && global.history.length > 1) {
      global.history.back();
    } else if (global.ROUTE) {
      global.ROUTE.go('#/markets');
    }
  }

  function paintTitle() {
    var s = state;
    if (!s || !s.symEl) return;
    var base = baseOf(s.symbol);
    var quote = s.symbol.slice(base.length);
    s.symEl.innerHTML = '';
    s.symEl.appendChild(el('span', 'dt-sym-base', base));
    if (quote) s.symEl.appendChild(el('span', 'dt-sym-quote', '/' + quote));
  }

  /* 自选币横条：行情页星标同键（STORE watchlist），顺序照存；当前币高亮。
   * 自选为空整条不建，不占空间。 */
  function buildWatchStrip(wrap) {
    var s = state;
    var raw = STORE.get('watchlist');
    var list = Array.isArray(raw) ? raw.filter(isUSDT) : [];
    if (!list.length) return;

    var strip = el('div', 'dt-watch');
    strip.setAttribute('aria-label', '自选币种');
    for (var i = 0; i < list.length; i++) {
      var sym = list[i];
      var on = sym === s.symbol;
      var chip = el('button', 'dt-watch-chip' + (on ? ' on' : ''));
      chip.type = 'button';
      chip.dataset.symbol = sym;
      if (on) chip.setAttribute('aria-current', 'true');
      chip.appendChild(document.createTextNode(baseOf(sym)));
      chip.appendChild(el('span', 'dt-watch-quote', '/USDT'));
      chip.addEventListener('click', function () {
        if (state !== s || !s.alive) return;
        var target = this.dataset.symbol;
        if (!target || target === s.symbol) return;
        STORE.set('dataSymbol', target);
        if (global.ROUTE) global.ROUTE.go('#/data/' + target);
      });
      strip.appendChild(chip);
    }
    wrap.appendChild(strip);
  }

  /* 顶栏币对名 → 共享币种弹层（与 K 线页同一组件，样式与交互一致） */
  function openSymSheet() {
    var s = state;
    if (!s || !s.alive || !global.SymSheet) return;
    global.SymSheet.open({
      currentSymbol: s.symbol,
      title: '切换币种',
      host: s.wrap,
      onPick: function (sym) {
        STORE.set('dataSymbol', sym);
        /* 哨兵条目原地改写为目标路由，返回栈不留重复条目；hash 已相等时 ROUTE.go 手动派发 */
        try {
          global.history.replaceState(null, '', '#/data/' + sym);
        } catch (e) { /* 受限环境：退回普通导航 */ }
        if (global.ROUTE) global.ROUTE.go('#/data/' + sym);
      }
    });
  }

  function paintPeriodBar() {
    var s = state;
    if (!s) return;
    for (var p in s.periodBtns) {
      if (Object.prototype.hasOwnProperty.call(s.periodBtns, p)) {
        s.periodBtns[p].classList.toggle('active', p === s.period);
      }
    }
  }

  /* 区块：标题行 + 图表容器（图表 + 状态覆盖层） */
  function buildSection(wrap, sec) {
    var s = state;
    var node = el('div', 'dt-sec');

    var head = el('div', 'dt-sec-head');
    head.appendChild(el('div', 'dt-sec-title', sec.title));
    var valEl = el('div', 'dt-sec-val', '--');
    head.appendChild(valEl);

    var chartWrap = el('div', 'dt-chart-wrap');
    chartWrap.style.height = CHART_H + 'px';
    var chartEl = el('div', 'dt-chart');
    chartWrap.appendChild(chartEl);

    var statusEl = el('div', 'dt-status hidden');
    var statusMsg = el('div', 'dt-status-msg');
    statusEl.appendChild(statusMsg);
    var retryBtn = el('button', 'dt-retry hidden', '重试');
    retryBtn.type = 'button';
    statusEl.appendChild(retryBtn);
    chartWrap.appendChild(statusEl);

    node.appendChild(head);
    node.appendChild(chartWrap);
    wrap.appendChild(node);

    var rec = {
      def: sec,
      kind: sec.kind,
      valEl: valEl,
      chartEl: chartEl,
      statusEl: statusEl,
      statusMsg: statusMsg,
      retryBtn: retryBtn,
      chart: null,
      series: null,
      phase: 'loading'
    };

    retryBtn.addEventListener('click', function () {
      if (state !== s || !s.alive) return;
      loadSection(s, rec, s.period, false);
    });

    /* 图表建图（图表库缺失时留错误态，不阻断其余区块） */
    if (global.LightweightCharts) {
      var made = makeLineChart(chartEl, { intraday: s.period !== '1d', kind: rec.kind });
      rec.chart = made.chart;
      rec.series = made.series;
    } else {
      setPhase(rec, 'error', '图表库未加载');
    }

    return rec;
  }

  function setPhase(rec, phase, msg) {
    rec.phase = phase;
    if (!rec.statusEl) return;
    if (phase === 'ready') {
      rec.statusEl.classList.add('hidden');
      return;
    }
    rec.statusMsg.textContent = phase === 'loading' ? '加载中…' : (msg || '加载失败');
    rec.retryBtn.classList.toggle('hidden', phase !== 'error');
    rec.statusEl.classList.remove('hidden');
  }

  function buildShell(root) {
    var s = state;
    root.innerHTML = '';

    var wrap = el('div', 'dt');

    /* 顶栏：返回 / 币对名 */
    var top = el('div', 'dt-top');
    var back = el('button', 'dt-back');
    back.type = 'button';
    back.setAttribute('aria-label', '返回');
    back.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">' +
      '<path d="M15 5l-7 7 7 7" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
    back.addEventListener('click', goBack);
    top.appendChild(back);

    s.symEl = el('div', 'dt-sym');
    s.symEl.setAttribute('role', 'button');
    s.symEl.setAttribute('aria-label', '切换币种');
    s.symEl.addEventListener('click', openSymSheet);
    top.appendChild(s.symEl);

    /* 口径标注条：合约 / 现货（降级时固定展示「现货口径」） */
    var scope = el('div', 'dt-scope');
    scope.appendChild(el('span', 'dt-scope-badge', s.fapi ? '合约口径' : '现货口径'));
    scope.appendChild(el('span', 'dt-scope-note',
      s.fapi ? 'fapi 合约数据' : 'fapi 不可用 · 已降级为现货 taker 口径'));

    /* 时间档条：15分 | 1小时 | 4小时 | 1天 → period 15m | 1h | 4h | 1d */
    var bar = el('div', 'dt-itvs');
    s.periodBtns = {};
    PERIODS.forEach(function (m) {
      var b = el('button', 'dt-itv', m.label);
      b.type = 'button';
      b.addEventListener('click', function () { selectPeriod(m.p); });
      s.periodBtns[m.p] = b;
      bar.appendChild(b);
    });

    wrap.appendChild(top);
    buildWatchStrip(wrap);   // 自选币横条：顶栏之下、口径标注之上（空自选不建）
    wrap.appendChild(scope);
    wrap.appendChild(bar);

    /* 区块：fapi 三图 / 降级单图（另两张不进 DOM） */
    s.secs = {};
    var list = s.fapi ? FAPI_SECTIONS : [SPOT_SECTION];
    for (var i = 0; i < list.length; i++) {
      var sec = list[i];
      s.secs[sec.key] = buildSection(wrap, sec);
    }

    root.appendChild(wrap);
    s.wrap = wrap;
  }

  /* ---------- 数据加载 ---------- */

  function paintSection(rec, pts) {
    var last = pts[pts.length - 1].value;
    if (rec.series) {
      rec.series.setData(pts);
      try { rec.chart.timeScale().fitContent(); } catch (e) { /* 未布局完成时忽略 */ }
    }
    rec.valEl.textContent = fmtVal(rec.kind, last);
  }

  /* 单区块加载；silent=true 静默刷新（不翻状态、失败保留旧图） */
  function loadSection(s, rec, per, silent) {
    var sym = s.symbol;

    var job = s.fapi
      ? fetchFapiRows(rec.def.path, sym, per).then(function (rows) {
          return rowsToPoints(rows, rec.def.field);
        })
      : fetchSpotKlines(sym, per).then(klinesToTakerPoints);

    job.then(function (pts) {
      /* 实例隔离守卫（同 kline/markets）：换实例 / 切币 / 切档后旧响应一律丢弃 */
      if (state !== s || !s.alive || s.symbol !== sym || s.period !== per) return;
      if (!pts.length) throw new Error('暂无数据');
      paintSection(rec, pts);
      setPhase(rec, 'ready');
    }).catch(function (e) {
      if (state !== s || !s.alive || s.symbol !== sym || s.period !== per) return;
      if (!silent) setPhase(rec, 'error', (e && e.message) ? '加载失败（' + e.message + '）' : '加载失败');
      /* 静默刷新失败：保留旧图与旧值，不打断浏览 */
    });
  }

  function reload(silent) {
    var s = state;
    if (!s || !s.alive) return;
    var per = s.period;
    for (var key in s.secs) {
      if (!Object.prototype.hasOwnProperty.call(s.secs, key)) continue;
      loadSection(s, s.secs[key], per, silent);
    }
  }

  function selectPeriod(p) {
    var s = state;
    if (!s || !s.alive || s.period === p) return;
    s.period = p;
    paintPeriodBar();

    /* 切档：x 轴格式随档位变（日内 HH:mm / 日线 MM/DD），图与档位一一对应，
     * 原地重建图表后全量重拉，避免旧刻度残留 */
    for (var key in s.secs) {
      if (!Object.prototype.hasOwnProperty.call(s.secs, key)) continue;
      var rec = s.secs[key];
      if (rec.chart) { try { rec.chart.remove(); } catch (e) { /* 已移除 */ } }
      rec.chart = null;
      rec.series = null;
      if (global.LightweightCharts) {
        var made = makeLineChart(rec.chartEl, { intraday: p !== '1d', kind: rec.kind });
        rec.chart = made.chart;
        rec.series = made.series;
      } else {
        setPhase(rec, 'error', '图表库未加载');
        continue;
      }
      setPhase(rec, 'loading');
    }
    reload(false);
  }

  function startTimer() {
    var s = state;
    s.timer = setInterval(function () {
      if (state !== s || !s.alive) return;
      reload(true);
    }, REFRESH_MS);
  }

  /* ---------- 视图生命周期 ---------- */

  function render(params, root) {
    destroy();               // 防御：router 已调 destroy，重复进入不叠加实例
    if (!root) return;

    /* 币种：hash 里的 symbol 优先（直达链接）并回写本页记忆；
     * 否则用本页独立记忆 dataSymbol（首次默认 BTCUSDT，不跟随 K 线 lastSymbol） */
    var hashSym = params && params.symbol ? String(params.symbol).toUpperCase() : '';
    var stored = STORE.get('dataSymbol', 'BTCUSDT');
    if (typeof stored !== 'string' || !stored) stored = 'BTCUSDT';
    var sym = hashSym || stored;
    if (hashSym) STORE.set('dataSymbol', hashSym);

    state = {
      alive: true,
      symbol: sym,
      period: '15m',         // 默认 15分
      fapi: FAPI_OK,         // 本实例口径（FAPI_OK 常量快照）
      secs: {},
      periodBtns: {},
      symEl: null,
      wrap: null,
      timer: null
    };

    buildShell(root);
    paintTitle();
    paintPeriodBar();
    reload(false);
    startTimer();
  }

  function destroy() {
    var s = state;
    if (!s) return;
    s.alive = false;
    /* 币种弹层是共享组件：文档级监听与 DOM 由 SymSheet.close() 收走 */
    if (global.SymSheet) global.SymSheet.close();
    if (s.timer) { clearInterval(s.timer); s.timer = null; }
    for (var key in s.secs) {
      if (!Object.prototype.hasOwnProperty.call(s.secs, key)) continue;
      var rec = s.secs[key];
      if (rec.chart) { try { rec.chart.remove(); } catch (e) { /* 已移除 */ } }
      rec.chart = null;
      rec.series = null;
    }
    s.secs = {};
    state = null;
  }

  global.Views = global.Views || {};
  global.Views.data = { render: render, destroy: destroy };

})(globalThis);
