'use strict';

/* ========= K线视图：#/kline/:symbol（价格头部 + 周期条 + 图表） =========
 *
 * 契约（router.js）：
 *   ROUTE.register('kline', Views.kline)
 *   render(params, root)   params.symbol 来自 hash；渲染进 #view-root
 *   destroy()              关 WS、清定时器、移除图表（router 切走时调用；
 *                          已在 kline 页时切币/切周期会先 destroy 旧流旧图再重建）
 *
 * 数据：
 *   API.fetchKlines(sym, itv, 500)   首屏 500 根；失败进错误态可重试
 *   API.fetch24hr(sym)               24h 高/低/量/额（头部统计行），30s 定时刷新
 *   API.openWS([sym@kline_itv])      增量更新最后一根蜡烛 + 头部现价（重连退避在 api.js）；
 *                                    断线重连成功后整段重拉，避免漏根蜡烛残留旧图
 *   IND.calcVWAP                     分时（1m）均价线
 *   STORE('watchlist')               自选星标增删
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

  var CNY_KEY = 'cnyRate';
  var CNY_TTL = 60 * 60 * 1000;
  var STATS_MS = 30 * 1000;
  var KL_LIMIT = 500;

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

  var state = null;
  var cnyCache = null;   // { rate, ts } 会话内缓存（localStorage 为跨会话缓存）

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

  function isIntraday(itv) { return itv !== '1d' && itv !== '1w'; }

  /* ---------- 骨架 ---------- */

  function statCell(parent, label) {
    var cell = el('div', 'kl-stat');
    cell.appendChild(el('label', '', label));
    var val = el('span', '', '--');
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

    /* 图表区：touch-action:none，手势由图表接管，页面滚动只在图表外生效 */
    var chartWrap = el('div', 'kl-chart-wrap');
    s.chartEl = el('div', 'kl-chart');
    chartWrap.appendChild(s.chartEl);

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

    wrap.appendChild(top);
    wrap.appendChild(head);
    wrap.appendChild(stats);
    wrap.appendChild(bar);
    wrap.appendChild(s.moreMask);
    wrap.appendChild(chartWrap);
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

  /* ---------- 头部：现价 / 24h / CNY ---------- */

  function paintLivePrice(price) {
    var s = state;
    if (!s || !s.alive || !isFinite(price)) return;

    var prev = s.lastPrice;
    s.lastPrice = price;
    s.priceEl.textContent = FMT.fmtPrice(price);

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
      s.pctEl.className = 'kl-pct ' + (pct >= 0 ? 'up' : 'down');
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

  /* ---------- 图表 ---------- */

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
    chart.panes()[1].setHeight(100);

    s.chart = chart;
    s.candleSeries = candle;
    s.volSeries = volume;
    s.vwapSeries = null;

    // 分时（1m）：叠加累计均价线
    if (s.interval === '1m' && LightweightCharts.LineSeries) {
      s.vwapSeries = chart.addSeries(LightweightCharts.LineSeries, {
        color: VWAP_COLOR,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false
      }, 0);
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
      s.candles = [];
    }
  }

  /* 均价线 setData 用：calcVWAP 的零成交位置 value 为 null，喂给 v5 前滤掉 */
  function vwapPoints(candles) {
    if (!IND || typeof IND.calcVWAP !== 'function') return [];
    var pts = IND.calcVWAP(candles);
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      if (pts[i].value != null) out.push(pts[i]);
    }
    return out;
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

      if (s.candleSeries) s.candleSeries.setData(bars);
      if (s.volSeries) s.volSeries.setData(vols);
      if (s.vwapSeries) s.vwapSeries.setData(vwapPoints(candles));
      if (s.chart) s.chart.timeScale().fitContent();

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
    s.phase = 'loading';
    s.lastPrice = null;
    s.t24 = null;
    paintVeil();
    initChart();
    loadKlines();
    load24h();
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

    // 本地蜡烛数组与 WS 保持同步（均价线重算 / 数据源）
    var arr = s.candles;
    var last = arr.length ? arr[arr.length - 1] : null;
    var rec = { time: time, open: candle.open, high: candle.high, low: candle.low, close: candle.close, volume: +k.v };
    if (last && last.time === time) arr[arr.length - 1] = rec;
    else if (!last || time > last.time) arr.push(rec);

    if (s.candleSeries) {
      s.candleSeries.update(candle);
      s.volSeries.update(vol);
      if (s.vwapSeries && IND) {
        var pts = IND.calcVWAP(arr);
        var v = pts.length ? pts[pts.length - 1].value : null;
        if (v != null) s.vwapSeries.update({ time: time, value: v });
      }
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
      chart: null, candleSeries: null, volSeries: null, vwapSeries: null
    };

    buildShell(root);
    paintTitle();
    paintIntervalBar();
    paintVeil();

    loadCnyRate();
    initChart();
    loadKlines();
    load24h();
    startStatsTimer();
  }

  function destroy() {
    var s = state;
    if (!s) return;
    s.alive = false;
    if (s.statsTimer) { clearInterval(s.statsTimer); s.statsTimer = null; }
    if (typeof API.closeWS === 'function') API.closeWS();
    removeChart();
    state = null;
  }

  global.Views = global.Views || {};
  global.Views.kline = { render: render, destroy: destroy };

})(globalThis);
