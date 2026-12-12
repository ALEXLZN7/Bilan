(function (global) {
  'use strict';
  function apply(mode) {
    document.documentElement.dataset.appearance = mode === 'classic' ? 'classic' : 'glass';
  }
  global.GLASS = { apply };
  apply(global.STORE.get('appearance'));
})(window);
