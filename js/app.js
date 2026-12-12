'use strict';

/* ========= App 引导：注册视图 + 启动路由 =========
 *
 * Task 4 起 SPA 接管页面（app-legacy.js 不再加载，文件保留供后续参考）。
 * Task 5 注册 kline；Task 8 注册 data；Task 9 注册 settings，四个视图到齐。
 */

(function (global) {

  var ROUTE = global.ROUTE;
  var Views = global.Views || {};

  if (!ROUTE) return;

  if (Views.markets) ROUTE.register('markets', Views.markets);
  if (Views.kline) ROUTE.register('kline', Views.kline);
  if (Views.data) ROUTE.register('data', Views.data);
  if (Views.settings) ROUTE.register('settings', Views.settings);

  var nav = document.querySelector('.app-nav');
  var navButtons = nav.querySelectorAll('button[data-view]');

  navButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      if (button.hasAttribute('aria-current')) return;
      var view = button.dataset.view;
      if (view === 'data') {
        var symbol = global.STORE.get('dataSymbol', 'BTCUSDT');
        if (typeof symbol !== 'string' || !symbol) symbol = 'BTCUSDT';
        ROUTE.go('#/data/' + symbol);
      } else {
        ROUTE.go('#/' + view);
      }
    });
  });

  function syncNavigation(view) {
    nav.hidden = view === 'kline';
    navButtons.forEach(function (button) {
      if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    global.GLASS.refresh();
  }

  /* 启动即应用持久化的涨跌色方案（唯一定义在 settings.js 的 ColorScheme）：
   * green-up 时覆写 :root 的 --up/--down/--up-bg/--down-bg；默认红涨绿跌与样式表同值 */
  if (global.ColorScheme && typeof global.ColorScheme.apply === 'function') {
    global.ColorScheme.apply();
  }

  ROUTE.start(syncNavigation);
  global.Alerts.startPolling();

})(globalThis);
