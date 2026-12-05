'use strict';

/* ========= ROUTE：hash 路由（浏览器专用，无依赖） =========
 *
 * 接口：
 *   ROUTE.register(name, { render, destroy })  注册视图
 *   ROUTE.go(hash, { replace })                跳转，可替换当前历史条目
 *   ROUTE.start(onRoute)                       监听 hashchange，渲染前通知 onRoute(name)
 *
 * 路由表：
 *   #/markets          -> markets
 *   #/kline/:symbol    -> kline   params.symbol
 *   #/data/:symbol     -> data    params.symbol
 *   #/settings         -> settings
 *   空 / 未知路由      -> markets（markets 未注册时不动，旧页面继续生效）
 *
 * 切换视图：先调旧视图 destroy()，再渲染新视图 render(params, root)。
 * start() 只在当前 hash 命中已注册视图时渲染；无视图注册时不接管页面。
 */

(function (global) {

  var VIEWS = {};        // name -> { render, destroy }
  var started = false;
  var onRoute = null;
  var current = null;    // 当前已渲染 { name, params }

  var ROUTE_PATTERNS = [
    { re: /^\/markets$/, name: 'markets' },
    { re: /^\/kline\/([A-Za-z0-9_\-]+)$/, name: 'kline', param: 'symbol' },
    { re: /^\/data\/([A-Za-z0-9_\-]+)$/, name: 'data', param: 'symbol' },
    { re: /^\/settings$/, name: 'settings' }
  ];

  function normalizeHash(h) {
    if (typeof h !== 'string' || h === '' || h === '#' || h === '#/') return '#/markets';
    return h.charAt(0) === '#' ? h : '#' + h;
  }

  /* hash -> { name, params }；无法识别返回 null */
  function parseHash(h) {
    var path = normalizeHash(h).slice(1);
    for (var i = 0; i < ROUTE_PATTERNS.length; i++) {
      var p = ROUTE_PATTERNS[i];
      var m = path.match(p.re);
      if (m) {
        var params = {};
        if (p.param) params[p.param] = m[1];
        return { name: p.name, params: params };
      }
    }
    return null;
  }

  function rootEl() {
    return document.getElementById('view-root');
  }

  function dispatch() {
    var parsed = parseHash(global.location.hash);

    // 空 hash（# 或无 hash）被 parseHash 归一为 markets：若已注册则正常渲染，
    // 不回写 URL（地址栏保持空 hash 是有意为之，避免无谓改写地址栏）。
    // 未知路由回 markets；markets 未注册时不接管（旧版页面继续生效）。
    if (!parsed || !VIEWS[parsed.name]) {
      if (VIEWS.markets) {
        // history-safe 重定向：location.hash = ... 会压入新历史条目，
        // 返回键会退回未知路由、再次触发重定向，返回键"自锁"。
        // replaceState 替换当前条目不新增历史；它不触发 hashchange，需手动派发。
        var redirected = false;
        try {
          global.history.replaceState(null, '', '#/markets');
          redirected = global.location.hash === '#/markets';
        } catch (e) { /* 受限环境（如某些 file:// 场景）走下方兜底 */ }
        if (redirected) {
          dispatch();
        } else {
          global.location.hash = '#/markets'; // 兜底：宁压历史也不同步递归
        }
        return;
      }
      return;
    }

    // 目标视图与当前视图相同（含参数），不重复渲染
    if (current &&
        current.name === parsed.name &&
        JSON.stringify(current.params) === JSON.stringify(parsed.params)) {
      return;
    }

    // 先销毁旧视图，再渲染新视图
    if (current && VIEWS[current.name] && typeof VIEWS[current.name].destroy === 'function') {
      try { VIEWS[current.name].destroy(); } catch (e) { /* 旧视图销毁失败不阻塞新视图 */ }
    }

    var root = rootEl();
    if (!root) {
      // 旧视图已销毁但无处渲染：清空状态，保证下次导航能重新派发
      current = null;
      return;
    }

    if (onRoute) onRoute(parsed.name);

    try {
      VIEWS[parsed.name].render(parsed.params, root);
      current = parsed;
    } catch (e) {
      // render 抛错时旧视图已被 destroy，若保留 current 会指向已销毁视图，
      // 同名路由因重复判定被 early-return 而永久卡死——必须清空。
      current = null;
    }
  }

  function register(name, view) {
    if (!name || !view || typeof view.render !== 'function') return;
    VIEWS[name] = { render: view.render, destroy: view.destroy || null };
  }

  function go(hash, options) {
    var target = normalizeHash(hash);
    if (options && options.replace && global.location.hash !== target) {
      try {
        global.history.replaceState(null, '', target);
      } catch (e) { /* 受限环境由下方普通 hash 导航兜底 */ }
    }

    if (global.location.hash === target) {
      // 同 hash 或 replaceState 都没有 hashchange，手动派发。
      dispatch();
    } else {
      global.location.hash = target; // 触发 hashchange -> dispatch
    }
  }

  function start(callback) {
    if (started) { dispatch(); return; }
    if (typeof callback === 'function') onRoute = callback;
    started = true;
    global.addEventListener('hashchange', dispatch);
    dispatch();
  }

  global.ROUTE = { register: register, go: go, start: start };

})(globalThis);
