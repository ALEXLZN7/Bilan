'use strict';

/* ========= Settings 视图：#/settings（涨跌色 / 自选管理 / 数据源说明 / 清空缓存） =========
 *
 * 契约（router.js）：
 *   ROUTE.register('settings', Views.settings)
 *   render(params, root)   渲染进 #view-root
 *   destroy()              清定时器（路由切走时由 router 调用）
 *
 * 涨跌色（本文件是方案的唯一定义处）：
 *   两档：红涨绿跌（默认）/ 绿涨红跌。选择后三步：
 *     1) STORE.set('colorScheme', key)          持久化，下次启动 app.js 自动应用
 *     2) ColorScheme.apply()                    换 :root 的 --up/--down/--up-bg/--down-bg
 *                                               （CSS 消费方全页即时生效，markets/data 不用改）
 *     3) window.dispatchEvent('schemechange')   kline 页监听后整图重建（canvas 配色是
 *                                               JS 常量，认不到 CSS 变量）
 *   ColorScheme.get() 返回 { up, down } hex，供 kline.js 建 canvas 图时取色。
 *
 * 自选管理：
 *   与行情页「自选」页签同源（STORE watchlist），上移/下移/删除即改即存。
 *
 * 清空缓存（二次确认）：
 *   STORE.reset()（watchlist/indicatorCfg/colorScheme）+ 清各视图自建 localStorage 键
 *   （cnyRate 汇率 / tradingSymbols 下架币过滤缓存）+ 重载页面回默认态。
 */

(function (global) {

  var STORE = global.STORE;

  /* ---------- 涨跌色方案（唯一定义处；kline.js 经 ColorScheme.get() 取 canvas 色） ---------- */

  var SCHEMES = {
    'red-up': {
      up: '#F6465D', down: '#0ECB81',
      upBg: 'rgba(246, 70, 93, 0.12)', downBg: 'rgba(14, 203, 129, 0.12)'
    },
    'green-up': {
      up: '#0ECB81', down: '#F6465D',
      upBg: 'rgba(14, 203, 129, 0.12)', downBg: 'rgba(246, 70, 93, 0.12)'
    }
  };
  var DEFAULT_SCHEME = 'red-up';

  function readScheme() {
    var key = (STORE && typeof STORE.get === 'function') ? STORE.get('colorScheme') : null;
    return SCHEMES[key] ? key : DEFAULT_SCHEME;
  }

  /* 应用到 :root：green-up 覆写四个变量；red-up 与 style.css 默认值一致（覆写无害） */
  function applyColorScheme() {
    var root = typeof document !== 'undefined' ? document.documentElement : null;
    var c = SCHEMES[readScheme()];
    if (!root || !c) return;
    root.style.setProperty('--up', c.up);
    root.style.setProperty('--down', c.down);
    root.style.setProperty('--up-bg', c.upBg);
    root.style.setProperty('--down-bg', c.downBg);
  }

  function setColorScheme(key) {
    if (!SCHEMES[key]) return;
    if (STORE && typeof STORE.set === 'function') STORE.set('colorScheme', key);
    applyColorScheme();
    /* kline 页监听：canvas 配色不认 CSS 变量，收到事件后整图重建 */
    try { global.dispatchEvent(new CustomEvent('schemechange')); } catch (e) { /* 无 CustomEvent 的环境忽略 */ }
  }

  /* 跨文件契约：app.js 启动时 apply()；kline.js 建/重建图时 get() */
  global.ColorScheme = {
    apply: applyColorScheme,
    set: setColorScheme,
    get: function () { return SCHEMES[readScheme()]; }
  };

  /* ---------- 清空缓存 ---------- */

  /* 各视图自建的 localStorage 键（STORE.reset() 不管辖）：kline.js 汇率 / markets.js 下架币过滤 */
  var CACHE_KEYS = ['cnyRate', 'tradingSymbols'];
  var CONFIRM_MS = 3000;

  function clearSelfCache() {
    for (var i = 0; i < CACHE_KEYS.length; i++) {
      try {
        if (global.localStorage) global.localStorage.removeItem(CACHE_KEYS[i]);
      } catch (e) { /* 隐私模式 / 配额异常：忽略 */ }
    }
  }

  /* ---------- 视图 ---------- */

  var state = null;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function goBack() {
    if (global.history && global.history.length > 1) {
      global.history.back();          // 保持返回栈语义
    } else if (global.ROUTE) {
      global.ROUTE.go('#/markets');   // 无历史栈（直达链接）兜底
    }
  }

  function readWatchlist() {
    var list = (STORE && typeof STORE.get === 'function') ? STORE.get('watchlist') : null;
    return Array.isArray(list) ? list.slice() : [];
  }

  /* ---------- 骨架 ---------- */

  function buildShell(root) {
    var s = state;
    root.innerHTML = '';

    var wrap = el('div', 'st');

    /* 顶栏：返回 + 标题 */
    var top = el('div', 'st-top');
    var back = el('button', 'st-back');
    back.type = 'button';
    back.setAttribute('aria-label', '返回');
    back.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">' +
      '<path d="M15 5l-7 7 7 7" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
    back.addEventListener('click', goBack);
    top.appendChild(back);
    top.appendChild(el('div', 'st-title', '设置'));
    wrap.appendChild(top);

    var body = el('div', 'st-body');
    var appearance = el('section', 'st-sec');
    appearance.appendChild(el('div', 'st-sec-title', '外观'));
    var choices = el('div', 'st-appearance');
    ['glass', 'classic'].forEach(function (mode) {
      var choice = el('button', 'st-row', mode === 'glass' ? '液态玻璃' : '经典深色');
      choice.type = 'button';
      choice.setAttribute('aria-pressed', document.documentElement.dataset.appearance === mode);
      choice.addEventListener('click', function () {
        STORE.set('appearance', mode);
        global.GLASS.apply(mode);
        for (var item of choices.children) item.setAttribute('aria-pressed', item === choice);
      });
      choices.appendChild(choice);
    });
    appearance.appendChild(choices);
    body.appendChild(appearance);

    /* ① 涨跌色 */
    var secColor = el('section', 'st-sec');
    secColor.appendChild(el('div', 'st-sec-title', '涨跌色'));
    secColor.appendChild(buildSchemeRow('red-up', '红涨绿跌', '默认 · 上涨红 / 下跌绿'));
    secColor.appendChild(buildSchemeRow('green-up', '绿涨红跌', 'A股配色 · 上涨绿 / 下跌红'));
    body.appendChild(secColor);

    s.unmountAlerts = global.AlertsUI.mountSettings(body);

    /* ② 自选管理 */
    var secWl = el('section', 'st-sec');
    secWl.appendChild(el('div', 'st-sec-title', '自选管理'));
    s.wlListEl = el('div', 'st-wl');
    secWl.appendChild(s.wlListEl);
    secWl.appendChild(el('div', 'st-hint', '排序即行情页「自选」页签的展示顺序；删除即时生效。'));
    body.appendChild(secWl);

    /* ③ 数据源说明 */
    body.appendChild(buildSourceSec());

    /* ④ 清空缓存 */
    body.appendChild(buildCacheSec());
    body.appendChild(buildAboutSec());

    wrap.appendChild(body);
    root.appendChild(wrap);

    s.wrap = wrap;
  }

  /* ---------- ① 涨跌色 ---------- */

  function buildSchemeRow(key, label, sub) {
    var s = state;
    var row = el('button', 'st-row st-scheme-' + (key === 'green-up' ? 'green' : 'red'));
    row.type = 'button';
    row.dataset.scheme = key;

    var info = el('div', 'st-row-info');
    info.appendChild(el('div', 'st-row-label', label));
    info.appendChild(el('div', 'st-row-sub', sub));
    row.appendChild(info);

    /* 预览 chip：固定展示该方案自身的涨跌色（不随当前主题变），选中即全页生效 */
    var prev = el('div', 'st-preview');
    prev.appendChild(el('span', 'st-chip up', '+2.35%'));
    prev.appendChild(el('span', 'st-chip down', '-2.35%'));
    row.appendChild(prev);

    row.appendChild(el('span', 'st-check', '✓'));

    row.addEventListener('click', function () {
      if (!state || !state.alive || state.scheme === key) return;
      setColorScheme(key);
      state.scheme = key;
      paintScheme();
    });

    s.schemeRows[key] = row;
    return row;
  }

  function paintScheme() {
    var s = state;
    if (!s) return;
    for (var key in s.schemeRows) {
      if (Object.prototype.hasOwnProperty.call(s.schemeRows, key)) {
        s.schemeRows[key].classList.toggle('selected', key === s.scheme);
      }
    }
  }

  /* ---------- ② 自选管理 ---------- */

  function saveWatchlist() {
    var s = state;
    if (STORE && typeof STORE.set === 'function') STORE.set('watchlist', s.watch.slice());
  }

  function paintWatchlist() {
    var s = state;
    if (!s || !s.wlListEl) return;
    s.wlListEl.innerHTML = '';

    if (!s.watch.length) {
      s.wlListEl.appendChild(el('div', 'st-wl-empty', '暂无自选币种，到行情页点行首星标加入'));
      return;
    }

    for (var i = 0; i < s.watch.length; i++) {
      s.wlListEl.appendChild(buildWatchRow(s.watch[i], i));
    }
  }

  function buildWatchRow(sym, idx) {
    var s = state;
    var row = el('div', 'st-wl-row');
    row.appendChild(el('span', 'st-wl-idx', String(idx + 1)));

    var name = el('span', 'st-wl-name');
    var base = sym.replace(/USDT$/, '');
    name.appendChild(document.createTextNode(base));
    if (base !== sym) name.appendChild(el('small', '', '/' + sym.slice(base.length)));
    row.appendChild(name);

    var ops = el('div', 'st-wl-ops');

    var upBtn = el('button', 'st-wl-btn', '↑');
    upBtn.type = 'button';
    upBtn.setAttribute('aria-label', '上移 ' + sym);
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', function () { moveWatch(idx, -1); });
    ops.appendChild(upBtn);

    var downBtn = el('button', 'st-wl-btn', '↓');
    downBtn.type = 'button';
    downBtn.setAttribute('aria-label', '下移 ' + sym);
    downBtn.disabled = idx === s.watch.length - 1;
    downBtn.addEventListener('click', function () { moveWatch(idx, 1); });
    ops.appendChild(downBtn);

    var delBtn = el('button', 'st-wl-btn st-wl-del', '✕');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', '删除 ' + sym);
    delBtn.addEventListener('click', function () { removeWatch(sym); });
    ops.appendChild(delBtn);

    row.appendChild(ops);
    return row;
  }

  function moveWatch(idx, dir) {
    var s = state;
    if (!s || !s.alive) return;
    var j = idx + dir;
    if (j < 0 || j >= s.watch.length) return;
    var tmp = s.watch[idx];
    s.watch[idx] = s.watch[j];
    s.watch[j] = tmp;
    saveWatchlist();
    paintWatchlist();
  }

  function removeWatch(sym) {
    var s = state;
    if (!s || !s.alive) return;
    var i = s.watch.indexOf(sym);
    if (i < 0) return;
    s.watch.splice(i, 1);
    saveWatchlist();
    paintWatchlist();
  }

  /* ---------- ③ 数据源说明 ---------- */

  function buildSourceSec() {
    var sec = el('section', 'st-sec');
    sec.appendChild(el('div', 'st-sec-title', '数据源说明'));

    var note = el('div', 'st-note');
    var notes = [
      { lead: '行情 / K线 / 搜索 / 实时推送：', text: '币安公开数据专线 binance.vision（data-api.binance.vision + data-stream.binance.vision），与官网同源，延迟约 1~3 秒。' },
      { lead: '数据页口径：', text: '合约数据（多空比 / 主动买卖 / 持仓量）依赖 fapi.binance.com，当前网络环境返回 HTTP 451，已降级为现货 taker 主动买入占比口径。' },
      { lead: '汇率折算：', text: 'open.er-api.com，本地缓存 1 小时。' },
      { lead: '', text: '现货列表与搜索已按交易所 exchangeInfo 过滤已下架交易对（本地缓存 24 小时）。' },
      { lead: '', text: '本看板仅供个人研究参考，不构成投资建议。' }
    ];
    for (var i = 0; i < notes.length; i++) {
      var p = el('p');
      if (notes[i].lead) p.appendChild(el('strong', '', notes[i].lead));
      p.appendChild(document.createTextNode(notes[i].text));
      note.appendChild(p);
    }

    sec.appendChild(note);
    return sec;
  }

  function buildAboutSec() {
    var sec = el('section', 'st-sec');
    sec.appendChild(el('div', 'st-sec-title', '关于与开源许可'));
    var note = el('div', 'st-note st-about');
    var owner = el('p');
    owner.appendChild(el('strong', '', document.title));
    owner.appendChild(document.createTextNode(' · 自研部分 © 2026 Alex 7 Bismarck'));
    note.appendChild(owner);
    note.appendChild(el('p', '', '独立开发的行情工具，与币安官方无关联。'));

    var chart = el('p');
    chart.appendChild(el('strong', '', 'TradingView Lightweight Charts™ 5.0.9'));
    chart.appendChild(el('br'));
    chart.appendChild(document.createTextNode('Copyright (с) 2025 '));
    var tradingView = el('a', '', 'TradingView, Inc.');
    tradingView.href = 'https://www.tradingview.com/';
    chart.appendChild(tradingView);
    note.appendChild(chart);

    var links = el('div', 'st-license-links');
    var licenses = [
      ['图表库 Apache 2.0 许可', 'Lightweight-Charts-LICENSE.txt'],
      ['图表库原始 NOTICE', 'Lightweight-Charts-NOTICE.txt']
    ];
    if (global.Capacitor?.isNativePlatform?.()) licenses.push(['Android 开源许可汇总', 'Android-Open-Source.txt']);
    licenses.forEach(function (license) {
      var link = el('a', '', license[0]);
      link.href = 'licenses/' + license[1];
      links.appendChild(link);
    });
    note.appendChild(links);
    sec.appendChild(note);
    return sec;
  }

  /* ---------- ④ 清空缓存（二次确认） ---------- */

  function buildCacheSec() {
    var s = state;
    var sec = el('section', 'st-sec');
    sec.appendChild(el('div', 'st-sec-title', '缓存'));

    var row = el('div', 'st-row st-cache-row');
    var info = el('div', 'st-row-info');
    info.appendChild(el('div', 'st-row-label', '清空本地缓存'));
    info.appendChild(el('div', 'st-row-sub', '自选、指标配置、涨跌色与各类行情缓存全部恢复默认，页面将重载。'));
    row.appendChild(info);

    s.clearBtn = el('button', 'st-danger', '清空');
    s.clearBtn.type = 'button';
    s.clearBtn.addEventListener('click', onClearClick);
    row.appendChild(s.clearBtn);

    sec.appendChild(row);
    return sec;
  }

  function disarmConfirm(s) {
    s.confirmArmed = false;
    if (s.confirmTimer) { global.clearTimeout(s.confirmTimer); s.confirmTimer = null; }
    if (s.clearBtn) {
      s.clearBtn.classList.remove('armed');
      s.clearBtn.textContent = '清空';
    }
  }

  function onClearClick() {
    var s = state;
    if (!s || !s.alive || !s.clearBtn) return;

    /* 第一次点：进入待确认态，3 秒不点自动回退 */
    if (!s.confirmArmed) {
      s.confirmArmed = true;
      s.clearBtn.classList.add('armed');
      s.clearBtn.textContent = '确认清空？';
      s.confirmTimer = global.setTimeout(function () {
        if (state !== s || !s.alive) return;
        disarmConfirm(s);
      }, CONFIRM_MS);
      return;
    }

    /* 二次确认：清 STORE 键 + 各视图自建缓存键，重载回默认态 */
    if (s.confirmTimer) { global.clearTimeout(s.confirmTimer); s.confirmTimer = null; }
    if (STORE && typeof STORE.reset === 'function') STORE.reset();
    global.GLASS.apply(STORE.get('appearance'));
    clearSelfCache();
    try { global.location.reload(); } catch (e) { /* 受限环境：留在本页 */ }
  }

  /* ---------- 视图生命周期 ---------- */

  function render(params, root) {
    destroy();               // 防御：router 已调 destroy，重复进入不叠加实例
    if (!root) return;

    state = {
      alive: true,
      scheme: readScheme(),
      watch: readWatchlist(),
      schemeRows: {},
      wlListEl: null,
      clearBtn: null,
      confirmArmed: false,
      confirmTimer: null,
      wrap: null
    };

    buildShell(root);
    paintScheme();
    paintWatchlist();
  }

  function destroy() {
    var s = state;
    if (!s) return;
    s.alive = false;
    if (s.unmountAlerts) s.unmountAlerts();
    if (s.confirmTimer) { global.clearTimeout(s.confirmTimer); s.confirmTimer = null; }
    state = null;
  }

  global.Views = global.Views || {};
  global.Views.settings = { render: render, destroy: destroy };

})(globalThis);
