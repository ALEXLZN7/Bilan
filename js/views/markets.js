'use strict';

/* ========= Markets 视图：行情页（自选 | 现货 + 搜索 + WebSocket 实时） =========
 *
 * 契约（router.js）：
 *   ROUTE.register('markets', Views.markets)
 *   render(params, root)   渲染进 #view-root
 *   destroy()              关闭 WS、清定时器（路由切走时由 router 调用）
 *
 * 数据：
 *   API.fetchTickers24h()           全市场 24h 一次拉取（1.9MB，内存缓存 60s，短时间重进不重拉）
 *   API.openWS(['!miniTicker@arr']) 每秒全市场推送；按 symbol 找行改文本，不整表重绘
 *   API.fetchPrices()               搜索用 symbol 全量（首次打开搜索时懒加载）
 *   GET /exchangeInfo               USDT & TRADING 白名单（下架币过滤，24h localStorage 缓存）
 *   STORE('watchlist')              自选列表，星标增删即时写回
 *
 * 行数据形状：{ symbol, last, pct, quoteVolume }
 */

(function (global) {

  var API = global.API;
  var FMT = global.FMT;
  var STORE = global.STORE;
  var ROUTE = global.ROUTE;

  var CACHE_TTL = 60 * 1000;

  /* exchangeInfo 白名单（下架币过滤）：USDT & TRADING 全集，localStorage 缓存 24h。
   * 无缓存/过期：先按现有口径（价格>0）渲染全量，后台拉取成功后重过滤；
   * 拉取失败静默沿用现有口径，会话内退避 5 分钟再试。 */
  var EX_URL = 'https://data-api.binance.vision/api/v3/exchangeInfo';
  var EX_KEY = 'tradingSymbols';
  var EX_TTL = 24 * 60 * 60 * 1000;
  var EX_RETRY_MS = 5 * 60 * 1000;

  var cache = { at: 0, map: null };   // 跨视图实例复用（返回列表页不必再拉 1.9MB）
  var symbolList = null;              // fetchPrices 结果，搜索用
  var tradingSet = null;              // Set：可交易 USDT 交易对（exchangeInfo，会话内复用）
  var tradingFetching = false;
  var tradingFailAt = 0;
  var state = null;                   // 当前视图实例状态

  /* ---------- 小工具 ---------- */

  function isUSDT(sym) {
    return typeof sym === 'string' && sym.slice(-4) === 'USDT';
  }

  function baseOf(sym) { return sym.replace(/USDT$/, ''); }

  /* ---------- 下架币过滤（exchangeInfo 白名单） ---------- */

  function readTradingCache() {
    try {
      var raw = global.localStorage ? global.localStorage.getItem(EX_KEY) : null;
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || !Array.isArray(obj.symbols) || !(obj.ts > 0)) return null;
      if (Date.now() - obj.ts > EX_TTL) return null;
      var set = new Set();
      for (var i = 0; i < obj.symbols.length; i++) {
        if (obj.symbols[i]) set.add(obj.symbols[i]);
      }
      return set.size ? set : null;
    } catch (e) {
      return null;   // 缓存损坏按无缓存处理
    }
  }

  function saveTradingCache(symbols) {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(EX_KEY, JSON.stringify({ ts: Date.now(), symbols: symbols }));
      }
    } catch (e) { /* 隐私模式 / 配额满：仅会话内生效 */ }
  }

  /* 命中缓存立即生效；未命中后台拉取（data-api 精简版实测 ~340KB），成功后重过滤当前列表与搜索 */
  function ensureTradingSymbols() {
    if (tradingSet || tradingFetching) return;
    if (Date.now() - tradingFailAt < EX_RETRY_MS) return;

    tradingSet = readTradingCache();
    if (tradingSet) return;

    tradingFetching = true;
    fetch(EX_URL).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) {
      tradingFetching = false;
      var arr = [];
      var syms = d && d.symbols ? d.symbols : [];
      for (var i = 0; i < syms.length; i++) {
        var m = syms[i];
        if (m && m.quoteAsset === 'USDT' && m.status === 'TRADING' && m.symbol) arr.push(m.symbol);
      }
      if (!arr.length) return;   // 异常响应不用空集过滤，宁可保持现有口径
      tradingSet = new Set(arr);
      saveTradingCache(arr);
      repaintForTrading();
    }).catch(function () {
      tradingFetching = false;
      tradingFailAt = Date.now();   // 静默失败：沿用现有口径，退避后下次进入再试
    });
  }

  /* 后台拉取成功：现货页签在看的列表重过滤；搜索面板开着则重跑搜索 */
  function repaintForTrading() {
    var s = state;
    if (!s || !s.alive) return;
    if (s.tab === 'spot') paint();
    if (s.panel && !s.panel.classList.contains('hidden')) runSearch();
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function searchIcon() {
    var span = document.createElement('span');
    span.className = 'mk-search-ico';
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML =
      '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8">' +
      '<circle cx="8.5" cy="8.5" r="5.5"></circle><path d="M12.8 12.8 17 17" stroke-linecap="round"></path></svg>';
    return span;
  }

  /* ---------- 骨架 ---------- */

  function buildShell(root) {
    var s = state;
    root.innerHTML = '';

    var wrap = el('div', 'mk');

    /* 顶部：搜索触发条（点击展开内联搜索面板） */
    var top = el('div', 'mk-top');
    var trigger = el('button', 'mk-search-trigger');
    trigger.type = 'button';
    trigger.setAttribute('aria-label', '搜索交易对');
    trigger.appendChild(searchIcon());
    trigger.appendChild(el('span', '', '搜索交易对，如 BTC / ETH'));
    trigger.addEventListener('click', openSearch);
    top.appendChild(trigger);

    /* 页签行：自选 | 现货 + 实时状态点 + 排序切换 */
    var tabs = el('div', 'mk-tabs');

    s.tabWatch = el('button', 'mk-tab active', '自选');
    s.tabSpot = el('button', 'mk-tab', '现货');
    s.tabWatch.type = 'button';
    s.tabSpot.type = 'button';
    s.tabWatch.addEventListener('click', function () { switchTab('watchlist'); });
    s.tabSpot.addEventListener('click', function () { switchTab('spot'); });

    var wsWrap = el('span', 'mk-ws');
    s.liveDot = el('span', 'dot dot-connecting');
    s.liveDot.title = '实时连接中';
    wsWrap.appendChild(s.liveDot);
    wsWrap.appendChild(document.createTextNode('实时'));

    s.sortBtn = el('button', 'mk-sort hidden', '成交额 ⇅');
    s.sortBtn.type = 'button';
    s.sortBtn.title = '切换排序：成交额 / 涨跌幅';
    s.sortBtn.addEventListener('click', toggleSort);

    tabs.appendChild(s.tabWatch);
    tabs.appendChild(s.tabSpot);
    tabs.appendChild(wsWrap);
    tabs.appendChild(s.sortBtn);

    /* 列头 */
    var head = el('div', 'mk-head');
    head.appendChild(el('span', '', ''));
    head.appendChild(el('span', '', '名称'));
    head.appendChild(el('span', '', '最新价'));
    head.appendChild(el('span', '', '24h 涨跌'));

    /* 列表 */
    s.listEl = el('div', 'mk-list');
    s.listEl.setAttribute('role', 'list');

    /* 搜索面板（初始隐藏，绝对定位覆盖列表区） */
    var panel = el('div', 'mk-search-panel hidden');
    var bar = el('div', 'mk-search-bar');
    var input = document.createElement('input');
    input.className = 'mk-search-input';
    input.type = 'search';
    input.placeholder = '搜索交易对，如 BTC';
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    input.addEventListener('input', runSearch);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSearch();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        var first = s.results.querySelector('.mk-result');
        if (first) first.click();
      }
    });

    var cancel = el('button', 'mk-search-cancel', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', closeSearch);

    s.results = el('div', 'mk-search-list');
    bar.appendChild(input);
    bar.appendChild(cancel);
    panel.appendChild(bar);
    panel.appendChild(s.results);

    /* 底部导航：行情 / 数据 / 设置（数据页与设置页的唯一 UI 入口）。
     * 绝对定位在 .mk 底部，列表 padding-bottom 预留同高，绝不遮住最后一行。 */
    function navBtn(label, active, onTap) {
      var b = el('button', 'mk-nav-btn' + (active ? ' active' : ''), label);
      b.type = 'button';
      if (active) b.setAttribute('aria-current', 'page');
      if (onTap) b.addEventListener('click', onTap);
      return b;
    }

    var nav = el('nav', 'mk-nav');
    nav.setAttribute('aria-label', '主导航');
    nav.appendChild(navBtn('行情', true, null));
    /* 「数据」入口落数据页自己的币种记忆（首次 BTCUSDT），不跟随 K 线浏览历史 */
    nav.appendChild(navBtn('数据', false, function () {
      var sym = STORE.get('dataSymbol', 'BTCUSDT');
      if (typeof sym !== 'string' || !sym) sym = 'BTCUSDT';
      ROUTE.go('#/data/' + sym);
    }));
    nav.appendChild(navBtn('设置', false, function () { ROUTE.go('#/settings'); }));

    wrap.appendChild(top);
    wrap.appendChild(tabs);
    wrap.appendChild(head);
    wrap.appendChild(s.listEl);
    wrap.appendChild(panel);
    wrap.appendChild(nav);
    root.appendChild(wrap);

    s.wrap = wrap;
    s.panel = panel;
    s.input = input;
  }

  /* ---------- 列表 ---------- */

  function currentSymbols() {
    var s = state;
    if (s.tab === 'watchlist') {
      return s.watch.filter(isUSDT);
    }
    var arr = [];
    s.model.forEach(function (v, k) {
      if (!isUSDT(k) || !(v.last > 0)) return;        // 已下架/停牌（价格 0）不进行情列表
      if (tradingSet && !tradingSet.has(k)) return;   // exchangeInfo 白名单：剔除已下架杠杆代币等
      arr.push(k);
    });
    if (s.sort === 'pct') {
      arr.sort(function (a, b) { return (s.model.get(b).pct || 0) - (s.model.get(a).pct || 0); });
    } else {
      arr.sort(function (a, b) { return (s.model.get(b).quoteVolume || 0) - (s.model.get(a).quoteVolume || 0); });
    }
    return arr;
  }

  function buildRow(sym) {
    var s = state;
    var t = s.model.get(sym);
    var starred = s.watch.indexOf(sym) >= 0;

    var row = el('div', 'mk-row');
    row.dataset.symbol = sym;
    row.setAttribute('role', 'listitem');

    var star = el('button', 'mk-star' + (starred ? ' on' : ''), starred ? '★' : '☆');
    star.type = 'button';
    star.setAttribute('aria-label', (starred ? '移出' : '加入') + '自选');
    star.addEventListener('click', function (e) {
      e.stopPropagation();
      toggleStar(sym, star);
    });

    var name = el('div', 'mk-name');
    var base = el('div', 'mk-base');
    base.appendChild(document.createTextNode(baseOf(sym)));
    base.appendChild(el('span', 'mk-quote', '/USDT'));
    name.appendChild(base);

    var vol = el('div', 'mk-vol');
    vol.textContent = '成交额 ' + (t ? FMT.fmtCompact(t.quoteVolume) : '--');
    name.appendChild(vol);

    var price = el('div', 'mk-price', t ? FMT.fmtPrice(t.last) : '--');
    var pct = el('div', '', t ? FMT.fmtPct(t.pct) : '--');
    pct.className = t ? 'mk-pct ' + (t.pct > 0 ? 'up' : t.pct < 0 ? 'down' : 'dim') : 'mk-pct dim';

    row.appendChild(star);
    row.appendChild(name);
    row.appendChild(price);
    row.appendChild(pct);
    row.addEventListener('click', function () { ROUTE.go('#/kline/' + sym); });

    s.rows.set(sym, { priceEl: price, pctEl: pct, volEl: vol });
    return row;
  }

  function emptyBox() {
    var box = el('div', 'mk-empty');
    box.appendChild(el('div', 'mk-empty-ico', '☆'));
    box.appendChild(el('div', 'mk-empty-title', '还没有自选币种'));
    box.appendChild(el('div', 'mk-empty-sub', '到「现货」点行首的星标，即可加入自选'));
    var btn = el('button', 'mk-empty-btn', '去现货看看');
    btn.type = 'button';
    btn.addEventListener('click', function () { switchTab('spot'); });
    box.appendChild(btn);
    return box;
  }

  function errorBox() {
    var box = el('div', 'mk-error');
    box.appendChild(el('div', 'mk-error-title', '行情加载失败'));
    box.appendChild(el('div', '', '检查网络后重试'));
    var btn = el('button', 'mk-empty-btn', '重试');
    btn.type = 'button';
    btn.addEventListener('click', function () {
      if (!state) return;
      cache = { at: 0, map: null };
      state.phase = 'loading';
      paint();
      loadTickers();
    });
    box.appendChild(btn);
    return box;
  }

  function skeleton() {
    var box = el('div', 'mk-skeleton');
    for (var i = 0; i < 12; i++) {
      var r = el('div', 'mk-row mk-skel-row');
      r.innerHTML = '<span></span><span class="sk sk-name"></span>' +
        '<span class="sk sk-price"></span><span class="sk sk-pct"></span>';
      box.appendChild(r);
    }
    return box;
  }

  function paint() {
    var s = state;
    if (!s || !s.alive) return;

    var list = s.listEl;
    list.innerHTML = '';
    s.rows.clear();
    list.scrollTop = 0;

    if (s.phase === 'loading') { list.appendChild(skeleton()); return; }
    if (s.phase === 'error') { list.appendChild(errorBox()); return; }

    var syms = currentSymbols();
    if (!syms.length) { list.appendChild(emptyBox()); return; }

    var frag = document.createDocumentFragment();
    for (var i = 0; i < syms.length; i++) frag.appendChild(buildRow(syms[i]));
    list.appendChild(frag);
  }

  function patchRow(rec, last, pct) {
    var p = FMT.fmtPrice(last);
    if (rec.priceEl.textContent !== p) rec.priceEl.textContent = p;

    var label = FMT.fmtPct(pct);
    if (rec.pctEl.textContent !== label) rec.pctEl.textContent = label;

    var cls = 'mk-pct ' + (pct > 0 ? 'up' : pct < 0 ? 'down' : 'dim');
    if (rec.pctEl.className !== cls) rec.pctEl.className = cls;
  }

  /* ---------- 页签 / 排序 / 星标 ---------- */

  function switchTab(tab) {
    var s = state;
    if (!s || !s.alive || s.tab === tab) return;
    s.tab = tab;
    s.tabWatch.classList.toggle('active', tab === 'watchlist');
    s.tabSpot.classList.toggle('active', tab === 'spot');
    s.sortBtn.classList.toggle('hidden', tab !== 'spot');
    paint();
  }

  function toggleSort() {
    var s = state;
    if (!s || !s.alive) return;
    s.sort = s.sort === 'volume' ? 'pct' : 'volume';
    s.sortBtn.textContent = (s.sort === 'volume' ? '成交额' : '涨跌幅') + ' ⇅';
    if (s.tab === 'spot') paint();
  }

  function toggleStar(sym, starEl) {
    var s = state;
    if (!s || !s.alive) return;

    s.watch = (STORE.get('watchlist') || []).slice();
    var i = s.watch.indexOf(sym);
    if (i >= 0) s.watch.splice(i, 1); else s.watch.push(sym);
    STORE.set('watchlist', s.watch);

    var on = s.watch.indexOf(sym) >= 0;
    starEl.textContent = on ? '★' : '☆';
    starEl.classList.toggle('on', on);
    starEl.setAttribute('aria-label', (on ? '移出' : '加入') + '自选');

    // 自选页签里移除即消失（增删都重排）；现货页签只改图标，保持滚动位置
    if (s.tab === 'watchlist') paint();
  }

  /* ---------- 数据：REST 全量 + WS 增量 ---------- */

  function loadTickers() {
    var s = state;
    if (cache.map && Date.now() - cache.at < CACHE_TTL) return;

    API.fetchTickers24h().then(function (arr) {
      if (state !== s || !s.alive) return;

      var fresh = new Map();
      for (var i = 0; i < arr.length; i++) {
        var t = arr[i];
        if (!isUSDT(t.symbol)) continue;
        var last = +t.lastPrice;
        if (!(last > 0)) continue;   // 已下架交易对（价格 0）跳过
        fresh.set(t.symbol, {
          symbol: t.symbol,
          last: last,
          pct: +t.priceChangePercent,
          quoteVolume: +t.quoteVolume
        });
      }
      cache = { at: Date.now(), map: fresh };

      // WS 可能已先到并写入了更新的价：只补缺，不覆盖
      fresh.forEach(function (v, k) { if (!s.model.has(k)) s.model.set(k, v); });

      if (s.phase !== 'ready') { s.phase = 'ready'; paint(); }
    }).catch(function () {
      if (state !== s || !s.alive) return;
      if (s.phase === 'ready') return;   // WS 已顶上，REST 失败不影响
      s.phase = 'error';
      paint();
    });
  }

  function connectWS() {
    var s = state;
    s.ws = API.openWS(['!miniTicker@arr'], function (msg) {
      if (state !== s || !s.alive) return;
      onTick(msg);
    }, function (st) {
      if (state !== s || !s.alive) return;
      onWSState(st);
    });
  }

  function onWSState(st) {
    var s = state;
    if (!s || !s.liveDot) return;
    s.liveDot.className = st === 'open' ? 'dot dot-open'
      : st === 'connecting' ? 'dot dot-connecting' : 'dot dot-off';
    s.liveDot.title = st === 'open' ? '实时已连接'
      : st === 'connecting' ? '实时连接中' : '实时已断开，重连中';
  }

  function onTick(msg) {
    var s = state;
    if (!s || !s.alive) return;

    var arr = msg && msg.data !== undefined ? msg.data : msg;
    if (!Array.isArray(arr) || !arr.length) return;

    var model = s.model;
    for (var i = 0; i < arr.length; i++) {
      var t = arr[i];
      var sym = t && t.s;
      if (!isUSDT(sym)) continue;

      var last = +t.c;
      if (!isFinite(last)) continue;
      var open = +t.o;
      var pct = open > 0 ? (last - open) / open * 100 : 0;
      var q = +t.q;

      var cur = model.get(sym);
      if (cur) {
        cur.last = last;
        cur.pct = pct;
        if (isFinite(q)) cur.quoteVolume = q;
      } else {
        model.set(sym, { symbol: sym, last: last, pct: pct, quoteVolume: isFinite(q) ? q : 0 });
      }

      // 只改命中行的文本；没渲染到的（其他页签）不碰 DOM
      var rec = s.rows.get(sym);
      if (rec) patchRow(rec, last, pct);
    }

    // REST 慢或失败时，WS 首帧即可点亮列表
    if (s.phase !== 'ready') { s.phase = 'ready'; paint(); }
  }

  function startVolTimer() {
    var s = state;
    s.volTimer = setInterval(function () {
      var cur = state;
      if (cur !== s || !s.alive) return;
      s.rows.forEach(function (rec, sym) {
        var t = s.model.get(sym);
        if (!t) return;
        var txt = '成交额 ' + FMT.fmtCompact(t.quoteVolume);
        if (rec.volEl.textContent !== txt) rec.volEl.textContent = txt;
      });
    }, 30000);
  }

  /* ---------- 搜索 ---------- */

  function openSearch() {
    var s = state;
    if (!s || !s.alive) return;
    s.panel.classList.remove('hidden');
    s.input.value = '';
    s.results.innerHTML = '<div class="mk-r-empty">输入币种名称或代码，如 BTC</div>';
    s.input.focus();
    ensureSymbolList();
  }

  function closeSearch() {
    var s = state;
    if (!s) return;
    s.panel.classList.add('hidden');
    s.input.blur();
  }

  function ensureSymbolList() {
    if (symbolList) return;
    API.fetchPrices().then(function (arr) {
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        if (isUSDT(arr[i].symbol)) out.push({ symbol: arr[i].symbol, price: +arr[i].price });
      }
      symbolList = out;
      if (state && state.alive && !state.panel.classList.contains('hidden')) runSearch();
    }).catch(function () {
      symbolList = null;   // 下次打开搜索重试；期间用已加载的行情兜底
    });
  }

  function runSearch() {
    var s = state;
    if (!s || !s.alive) return;

    var q = s.input.value.trim().toUpperCase();
    s.results.innerHTML = '';
    if (!q) {
      s.results.innerHTML = '<div class="mk-r-empty">输入币种名称或代码，如 BTC</div>';
      return;
    }

    var src = symbolList;
    if (!src || !src.length) {
      src = [];
      s.model.forEach(function (v) { src.push({ symbol: v.symbol, price: v.last }); });
    }

    var starts = [];
    var contains = [];
    for (var i = 0; i < src.length; i++) {
      var sym = src[i].symbol;
      // 已下架/停牌交易对（价格 0）不出现在搜索结果；白名单同步剔除已下架币
      var price = s.model.has(sym) ? s.model.get(sym).last : src[i].price;
      if (!(price > 0)) continue;
      if (tradingSet && !tradingSet.has(sym)) continue;
      var at = sym.indexOf(q);
      if (at < 0) continue;
      if (at === 0) starts.push(src[i]); else contains.push(src[i]);
    }
    var hits = starts.concat(contains).slice(0, 12);

    if (!hits.length) {
      s.results.innerHTML = '<div class="mk-r-empty">没有匹配的 USDT 交易对</div>';
      return;
    }

    for (var j = 0; j < hits.length; j++) {
      var item = hits[j];
      var row = el('div', 'mk-result');
      row.dataset.symbol = item.symbol;

      var nm = el('span', 'mk-r-name');
      nm.appendChild(document.createTextNode(baseOf(item.symbol)));
      nm.appendChild(el('small', '', '/USDT'));

      var t = s.model.get(item.symbol);
      var p = t ? t.last : item.price;

      row.appendChild(nm);
      row.appendChild(el('span', 'mk-r-price', isFinite(p) ? FMT.fmtPrice(p) : '--'));
      row.addEventListener('click', function () {
        var symbol = this.dataset.symbol;
        closeSearch();
        ROUTE.go('#/kline/' + symbol);
      });
      s.results.appendChild(row);
    }
  }

  /* ---------- 视图生命周期 ---------- */

  function render(params, root) {
    destroy();               // 防御：router 已调 destroy，重复进入不叠加实例
    if (!root) return;

    var s = state = {
      alive: true,
      tab: 'watchlist',
      sort: 'volume',
      phase: 'loading',
      model: new Map(),
      rows: new Map(),
      watch: (STORE.get('watchlist') || []).slice(),
      ws: null,
      volTimer: null
    };

    if (cache.map && Date.now() - cache.at < CACHE_TTL) {
      s.model = new Map(cache.map);
      s.phase = 'ready';
    }

    ensureTradingSymbols();   // 命中 24h 缓存首屏即过滤；未命中先全量渲染、拉取成功后重过滤
    buildShell(root);
    paint();
    loadTickers();
    connectWS();
    startVolTimer();
  }

  function destroy() {
    var s = state;
    if (!s) return;
    s.alive = false;
    if (s.volTimer) { clearInterval(s.volTimer); s.volTimer = null; }
    if (typeof API.closeWS === 'function') {
      API.closeWS();
    } else if (s.ws) {
      try { s.ws.onclose = null; s.ws.close(); } catch (e) { /* 忽略 */ }
    }
    s.rows.clear();
    s.model.clear();
    state = null;
  }

  global.Views = global.Views || {};
  global.Views.markets = { render: render, destroy: destroy };

})(globalThis);
