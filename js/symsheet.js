'use strict';

/* ========= SymSheet：币种切换底部弹层（K线页 / 数据页共享） =========
 *
 * 用法：
 *   SymSheet.open({
 *     currentSymbol: 'BTCUSDT',              // 当前币种（列表里标黄）
 *     onPick: function (sym) { ... },        // 选中非当前币时回调，宿主导航
 *     title: '切换币种',                      // 可选，默认「切换币种」
 *     host: wrapEl                            // 可选，挂载容器（默认 #view-root）
 *   });
 *   SymSheet.close();
 *   SymSheet.isOpen();
 *
 * 宿主要求：
 *   - 宿主视图 destroy() 必须调用 SymSheet.close()：document keydown / popstate
 *     监听在关闭时摘除，不跨视图残留。
 *   - onPick 里若跳路由，建议先 history.replaceState 把哨兵条目原地改写为目标
 *     hash，再 ROUTE.go（见 kline.js / data.js）——返回栈里不留重复条目。
 *
 * 行为（与抽取前 K 线页弹层一致）：
 *   数据源 API.fetchPrices 全量 USDT 对（价格 ≤0 的下架/停牌币不进结果），
 *   会话内缓存；前缀优先过滤，最多 12 条；当前币标黄。
 *   返回键关闭：open 时压入同 URL 哨兵历史条目，popstate 只关弹层不动路由；
 *   遮罩 / Esc / ✕ / 选中条目关闭时消费该条目（history.back()），不额外压栈。
 *
 * 样式复用 css/kline.css 的 kl-sheet* / kl-sym-* 类；容器 .ss-root 也在那里定义。
 */

(function (global) {

  var API = global.API;
  var FMT = global.FMT;

  var symList = null;   // fetchPrices USDT 对缓存（会话内复用，失败不缓存下次重试）
  var ui = null;        // 当前弹层实例（单例；再次 open 先清旧实例）

  /* ---------- 小工具 ---------- */

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function isUSDT(sym) {
    return typeof sym === 'string' && sym.slice(-4) === 'USDT';
  }

  function baseOf(sym) { return sym.replace(/USDT$/, ''); }

  /* ---------- 数据源 ---------- */

  function ensureSymList(u) {
    if (symList) { runFilter(u); return; }
    API.fetchPrices().then(function (arr) {
      var out = [];
      for (var i = 0; i < arr.length; i++) {
        if (isUSDT(arr[i].symbol) && +arr[i].price > 0) {
          out.push({ symbol: arr[i].symbol, price: +arr[i].price });
        }
      }
      symList = out.length ? out : null;   // 异常空响应不缓存，下次打开重试
      if (ui === u && u.open) runFilter(u);   // 弹层开着：就绪即出结果
    }).catch(function () {
      symList = null;
      if (ui !== u || !u.open) return;
      u.results.innerHTML = '';
      u.results.appendChild(el('div', 'kl-sym-empty', '币种列表加载失败，请关闭后重开'));
    });
  }

  /* 前缀优先过滤（同行情页搜索口径），最多 12 条；当前币标黄，点击只关弹层 */
  function runFilter(u) {
    if (!u || !u.results) return;
    var q = u.input.value.trim().toUpperCase();
    u.results.innerHTML = '';

    if (!q) {
      u.results.appendChild(el('div', 'kl-sym-empty', '输入币种名称或代码，如 BTC'));
      return;
    }
    if (!symList) {
      u.results.appendChild(el('div', 'kl-sym-empty', '币种列表加载中…'));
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
      u.results.appendChild(el('div', 'kl-sym-empty', '没有匹配的 USDT 交易对'));
      return;
    }

    var frag = document.createDocumentFragment();
    for (var j = 0; j < hits.length; j++) {
      var it = hits[j];
      var row = el('button', 'kl-sym-item' + (it.symbol === u.currentSymbol ? ' on' : ''));
      row.type = 'button';
      row.dataset.symbol = it.symbol;

      var nm = el('span', 'kl-sym-name');
      nm.appendChild(document.createTextNode(baseOf(it.symbol)));
      nm.appendChild(el('span', 'kl-sym-quote', '/USDT'));

      row.appendChild(nm);
      row.appendChild(el('span', 'kl-sym-price', isFinite(it.price) ? FMT.fmtPrice(it.price) : '--'));
      row.addEventListener('click', function () { pick(this.dataset.symbol); });
      frag.appendChild(row);
    }
    u.results.appendChild(frag);
  }

  /* ---------- DOM ---------- */

  function onInputKeydown(u, e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();   // 输入框内已关弹层，不再冒泡到文档级 Esc
      close();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      var first = u.results.querySelector('.kl-sym-item');
      if (first) first.click();
    }
  }

  function build(u, host) {
    var root = el('div', 'ss-root');

    var mask = el('div', 'kl-sheet-mask hidden');
    var sheet = el('div', 'kl-sheet hidden');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', u.title);

    var head = el('div', 'kl-sheet-head');
    head.appendChild(el('div', 'kl-sheet-title', u.title));
    var closeBtn = el('button', 'kl-sheet-close', '✕');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    head.appendChild(closeBtn);

    var search = el('div', 'kl-sym-search');
    var input = document.createElement('input');
    input.className = 'kl-sym-input';
    input.type = 'search';
    input.placeholder = '搜索币种，如 BTC';
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('spellcheck', 'false');
    input.addEventListener('input', function () { runFilter(u); });
    input.addEventListener('keydown', function (e) { onInputKeydown(u, e); });
    search.appendChild(input);

    var results = el('div', 'kl-sym-list');

    sheet.appendChild(head);
    sheet.appendChild(search);
    sheet.appendChild(results);

    root.appendChild(mask);
    root.appendChild(sheet);
    host.appendChild(root);

    /* 元素级监听随 root 移除一并回收，只剩文档级监听需要显式摘 */
    mask.addEventListener('click', function () { close(); });
    closeBtn.addEventListener('click', function () { close(); });

    u.root = root;
    u.mask = mask;
    u.sheet = sheet;
    u.input = input;
    u.results = results;
  }

  function hide(u) {
    if (u.sheet) u.sheet.classList.add('hidden');
    if (u.mask) u.mask.classList.add('hidden');
  }

  /* 摘文档级监听 + 移除 DOM（不动历史条目） */
  function release(u) {
    if (u.keyHandler) document.removeEventListener('keydown', u.keyHandler);
    if (u.popHandler) global.removeEventListener('popstate', u.popHandler);
    u.keyHandler = null;
    u.popHandler = null;
    if (u.root && u.root.parentNode) u.root.parentNode.removeChild(u.root);
    u.root = null;
    u.mask = null;
    u.sheet = null;
    u.input = null;
    u.results = null;
    u.open = false;
  }

  /* ---------- 生命周期 ---------- */

  /* 打开：已开着则不重复建（避免哨兵历史条目叠加） */
  function open(opts) {
    if (ui && ui.open) return;
    var o = opts || {};
    var old = ui;
    if (old) release(old);

    var u = {
      open: true,
      pushed: false,
      currentSymbol: String(o.currentSymbol || ''),
      onPick: typeof o.onPick === 'function' ? o.onPick : null,
      title: o.title || '切换币种',
      hashAtOpen: '',
      keyHandler: null,
      popHandler: null,
      root: null, mask: null, sheet: null, input: null, results: null
    };
    /* 实例守卫：stale 的文档级事件（旧实例 popstate 迟到）一律丢弃 */
    u.keyHandler = function (e) {
      if (ui !== u || !u.open || e.key !== 'Escape') return;
      e.preventDefault();
      close();
    };
    u.popHandler = function () {
      if (ui !== u || !u.open) return;
      u.pushed = false;   // 哨兵条目已随返回键消费
      hide(u);
      release(u);
    };

    ui = u;
    build(u, o.host || document.getElementById('view-root') || document.body);

    document.addEventListener('keydown', u.keyHandler);
    global.addEventListener('popstate', u.popHandler);

    u.input.value = '';
    u.sheet.classList.remove('hidden');
    u.mask.classList.remove('hidden');
    runFilter(u);
    ensureSymList(u);

    /* 返回键关闭：压入哨兵历史条目（URL 与当前页相同）。
     * popstate 只关弹层；URL 不变 → 不触发 hashchange，路由原地不动 */
    try {
      global.history.pushState({ symSheet: true }, '');
      u.pushed = true;
      u.hashAtOpen = global.location.hash;
    } catch (e) {
      u.pushed = false;   // 受限环境：返回键走正常导航，弹层仍可用
    }
    try { u.input.focus(); } catch (e) { /* 聚焦失败不影响 */ }
  }

  /* 关闭：遮罩 / Esc / ✕ 共用；消费哨兵条目（back 到同 URL，只触发 popstate） */
  function close() {
    var u = ui;
    if (!u) return;
    var wasOpen = u.open;
    var pushed = u.pushed;
    u.pushed = false;
    if (u.open) hide(u);
    release(u);
    /* 路由已变（宿主在弹层开着时被导航走）：哨兵不必回退，避免 URL 来回抖 */
    if (wasOpen && pushed && global.location.hash === u.hashAtOpen) {
      try { global.history.back(); } catch (e) { /* 受限环境忽略 */ }
    }
  }

  /* 选中币种：清 pushed 后回调宿主（宿主负责改写哨兵 URL 并导航） */
  function pick(symbol) {
    var u = ui;
    if (!u || !u.open || !symbol) return;
    if (symbol === u.currentSymbol) { close(); return; }
    var cb = u.onPick;
    u.pushed = false;
    hide(u);
    release(u);
    if (cb) {
      try { cb(symbol); } catch (e) { /* 宿主回调异常不残留监听/DOM */ }
    }
  }

  function isOpen() {
    return !!(ui && ui.open);
  }

  global.SymSheet = { open: open, close: close, isOpen: isOpen };

})(globalThis);
