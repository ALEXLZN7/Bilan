'use strict';

/* ========= FMT：数字格式化（自 app.js 工具函数原样搬入，函数体不变） ========= */

(function () {

  function fmtPrice(p) {
    if (!isFinite(p)) return '--';
    if (p >= 100) return p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (p >= 1) return p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    return p.toPrecision(6);
  }

  function fmtCompact(n) {
    if (!isFinite(n)) return '--';
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return (n / 1e3).toFixed(2) + 'K';
    return n.toFixed(2);
  }

  function fmtPct(v) {
    if (!isFinite(v)) return '--';
    return (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
  }

  globalThis.FMT = { fmtPrice, fmtCompact, fmtPct };
})();
