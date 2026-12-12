'use strict';

/* ========= STORE：localStorage 持久化（可注入 backend，永不抛错） =========
 *
 * 接口：
 *   STORE.get(key, def)   读；无值时返回 def（未传 def 则用内置默认值）
 *   STORE.set(key, val)   写；backend 抛异常时静默降级到内存 map
 *   STORE.reset()         清空本应用全部键，回到默认
 *   STORE._backend        可替换的存储后端（默认 localStorage）
 *   STORE._defaultBackend() 取默认 backend（浏览器 localStorage / node 内存兜底）
 *
 * 键与默认值：
 *   watchlist     ['BTCUSDT','ETHUSDT','BNBUSDT']
 *   indicatorCfg  { main:'MA', subs:['VOL'] }
 *   colorScheme   'red-up'
 *   lastSymbol    （无默认）K 线页最近浏览币种
 *   dataSymbol    'BTCUSDT' 数据页独立记忆币种
 */

(function (global) {

  var KEYS = ['watchlist', 'indicatorCfg', 'colorScheme', 'lastSymbol', 'dataSymbol', 'appearance'];

  var DEFAULTS = {
    appearance: 'glass',
    watchlist: ['BTCUSDT', 'ETHUSDT', 'BNBUSDT'],
    indicatorCfg: { main: 'MA', subs: ['VOL'] },
    colorScheme: 'red-up',
    dataSymbol: 'BTCUSDT'
  };

  /* backend 抛异常时（隐私模式 / 配额满）的内存降级层 */
  var memFallback = new Map();

  /* node 环境无 localStorage：纯内存 backend 兜底 */
  function makeMemBackend() {
    var map = new Map();
    return {
      getItem: function (k) { return map.has(k) ? map.get(k) : null; },
      setItem: function (k, v) { map.set(k, String(v)); },
      removeItem: function (k) { map.delete(k); }
    };
  }

  /* 默认 backend：优先 localStorage；访问即抛（隐私模式）则内存兜底 */
  function defaultBackend() {
    try {
      var ls = global.localStorage;
      if (ls) return ls;
    } catch (e) { /* localStorage 访问被拒，走内存兜底 */ }
    return makeMemBackend();
  }

  var backend = defaultBackend();

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  /* 深合并默认值（对象型默认值需要保留调用方未覆盖的字段形态） */
  function defaultFor(key, def) {
    if (def !== undefined) return def;
    var d = DEFAULTS[key];
    return d === undefined ? null : clone(d);
  }

  function get(key, def) {
    // 1) 降级内存层优先（backend 写失败时 set 存在这里）
    if (memFallback.has(key)) return memFallback.get(key);
    // 2) backend 读取；JSON 解析失败 / backend 抛错 → 默认值
    try {
      var raw = backend.getItem(key);
      if (raw === null || raw === undefined) return defaultFor(key, def);
      return JSON.parse(raw);
    } catch (e) {
      return defaultFor(key, def);
    }
  }

  function set(key, val) {
    if (val === undefined) {
      // undefined 无法 JSON 序列化（stringify 返回 undefined，setItem 会写脏值）：
      // 明确走删除分支，返回 false 表示未持久化。
      memFallback.delete(key);
      try { backend.removeItem(key); } catch (e) { /* 静默 */ }
      return false;
    }
    try {
      backend.setItem(key, JSON.stringify(val));
      memFallback.delete(key); // backend 恢复可用后，清掉旧降级值
      return true;
    } catch (e) {
      // stringify / setItem 失败：内存降级，本会话内仍可读回
      memFallback.set(key, val);
      return false;
    }
  }

  function reset() {
    for (var i = 0; i < KEYS.length; i++) {
      var k = KEYS[i];
      memFallback.delete(k);
      try { backend.removeItem(k); } catch (e) { /* 静默 */ }
    }
  }

  var STORE = {
    get: get,
    set: set,
    reset: reset,
    _defaultBackend: defaultBackend
  };

  // _backend 可替换：赋值时同步内部 backend 引用并清空降级缓存
  Object.defineProperty(STORE, '_backend', {
    get: function () { return backend; },
    set: function (b) { backend = b || makeMemBackend(); memFallback.clear(); }
  });

  global.STORE = STORE;
  if (typeof module !== 'undefined' && module.exports) module.exports = STORE;

})(globalThis);
