'use strict';

/* ========= App 引导：注册视图 + 启动路由 =========
 *
 * Task 4 起 SPA 接管页面（app-legacy.js 不再加载，文件保留供后续参考）。
 * Task 5 注册 kline；Task 8 注册 data；尚未注册的视图（settings）由 router 的
 * 未知路由逻辑重定向回 markets —— 过渡态，后续任务逐个注册即可。
 */

(function (global) {

  var ROUTE = global.ROUTE;
  var Views = global.Views || {};

  if (!ROUTE) return;

  if (Views.markets) ROUTE.register('markets', Views.markets);
  if (Views.kline) ROUTE.register('kline', Views.kline);
  if (Views.data) ROUTE.register('data', Views.data);

  ROUTE.start();

})(globalThis);
