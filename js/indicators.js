'use strict';

/* ========= IND：技术指标计算库（纯函数，无 DOM / 无网络依赖） =========
 *
 * 输入：K 线数组 [{ time, open, high, low, close, volume }]（time 为秒）
 * 输出：单线指标 calcXXX(k, n) -> [{ time, value }]，窗口不足处 value 为 null
 *       多线指标 -> { lineA: [{time,value}], lineB: [...] }
 *       永不产生 NaN / Infinity；空输入返回空结果；长度 < 周期时全 null。
 */
(function (global) {

  var EPS = 1e-12;

  function finite(v) {
    return typeof v === 'number' && isFinite(v);
  }

  function num(v) {
    return finite(v) ? v : null;
  }

  // 把对齐到 k 的数值数组（含 null）包成 { time, value }[]
  function mk(k, values) {
    var out = new Array(k.length);
    for (var i = 0; i < k.length; i++) {
      out[i] = { time: k[i].time, value: num(values[i]) };
    }
    return out;
  }

  function klines(k) {
    return Array.isArray(k) ? k : [];
  }

  function nulls(n) {
    var a = new Array(n);
    for (var i = 0; i < n; i++) a[i] = null;
    return a;
  }

  // SMA 的裸值版本（不包 time），返回与 k 对齐的 null 数组
  function smaValues(k, field, n) {
    var out = nulls(k.length);
    if (n <= 0) return out;
    var sum = 0;
    for (var i = 0; i < k.length; i++) {
      sum += k[i][field];
      if (i >= n) sum -= k[i - n][field];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }

  /* ---------------- MA / EMA ---------------- */

  function calcMA(k, n) {
    k = klines(k);
    n = n || 20;
    return mk(k, smaValues(k, 'close', n));
  }

  // EMA：种子 = 前 n 根 SMA，平滑系数 α = 2/(n+1)（与币安 App 一致）
  function emaValuesFrom(values, n) {
    var out = nulls(values.length);
    if (n <= 0 || values.length < n) return out;
    var sum = 0, i;
    for (i = 0; i < n; i++) sum += values[i];
    var prev = sum / n;
    out[n - 1] = prev;
    var alpha = 2 / (n + 1);
    for (i = n; i < values.length; i++) {
      prev = alpha * values[i] + (1 - alpha) * prev;
      out[i] = prev;
    }
    return out;
  }

  function calcEMA(k, n) {
    k = klines(k);
    n = n || 12;
    var closes = new Array(k.length);
    for (var i = 0; i < k.length; i++) closes[i] = k[i].close;
    return mk(k, emaValuesFrom(closes, n));
  }

  /* ---------------- BOLL ---------------- */

  function calcBOLL(k, n, mult) {
    k = klines(k);
    n = n || 20;
    mult = mult === undefined ? 2 : mult;
    var mid = smaValues(k, 'close', n);
    var upper = nulls(k.length);
    var lower = nulls(k.length);

    for (var i = n - 1; i < k.length; i++) {
      var m = mid[i];
      if (m === null) continue;
      var v = 0;
      for (var j = i - n + 1; j <= i; j++) {
        var d = k[j].close - m;
        v += d * d;
      }
      // 总体标准差（÷ n）
      var sd = Math.sqrt(v / n);
      if (finite(sd)) {
        upper[i] = m + mult * sd;
        lower[i] = m - mult * sd;
      }
    }

    return { mid: mk(k, mid), upper: mk(k, upper), lower: mk(k, lower) };
  }

  /* ---------------- RSI（Wilder） ---------------- */

  function rsiValues(k, n) {
    var out = nulls(k.length);
    if (n <= 0 || k.length <= n) return out;

    var gain = 0, loss = 0, i;
    for (i = 1; i <= n; i++) {
      var ch = k[i].close - k[i - 1].close;
      if (ch > 0) gain += ch; else loss -= ch;
    }
    var avgG = gain / n, avgL = loss / n;
    out[n] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);

    for (i = n + 1; i < k.length; i++) {
      var c = k[i].close - k[i - 1].close;
      var g = c > 0 ? c : 0;
      var l = c < 0 ? -c : 0;
      avgG = (avgG * (n - 1) + g) / n;
      avgL = (avgL * (n - 1) + l) / n;
      out[i] = avgL === 0 ? (avgG === 0 ? 50 : 100) : 100 - 100 / (1 + avgG / avgL);
    }
    return out;
  }

  // calcRSI(k) -> { rsi6, rsi12, rsi24 }；calcRSI(k, n) -> 单线
  function calcRSI(k, periods) {
    k = klines(k);
    if (typeof periods === 'number') return mk(k, rsiValues(k, periods));

    var list = Array.isArray(periods) ? periods : [6, 12, 24];
    var out = {};
    for (var i = 0; i < list.length; i++) {
      out['rsi' + list[i]] = mk(k, rsiValues(k, list[i]));
    }
    return out;
  }

  /* ---------------- MACD (12/26/9) ---------------- */

  function calcMACD(k, fast, slow, signal) {
    k = klines(k);
    fast = fast || 12;
    slow = slow || 26;
    signal = signal || 9;

    var closes = new Array(k.length);
    for (var i = 0; i < k.length; i++) closes[i] = k[i].close;

    var eFast = emaValuesFrom(closes, fast);
    var eSlow = emaValuesFrom(closes, slow);
    var dif = nulls(k.length);

    // DIF 的有效区间 [slow-1, end)，压缩后算 EMA(signal)，再映射回原索引
    var start = slow - 1;
    var compact = [];
    for (i = start; i < k.length; i++) {
      var d = eFast[i] !== null && eSlow[i] !== null ? eFast[i] - eSlow[i] : null;
      dif[i] = d;
      if (d !== null) compact.push(d);
    }
    // compact 从前到后都是有效值（EMA 有效区间是尾部连续的）
    var deaCompact = emaValuesFrom(compact, signal);
    var dea = nulls(k.length);
    for (i = 0; i < deaCompact.length; i++) dea[start + i] = deaCompact[i];

    var hist = nulls(k.length);
    for (i = 0; i < k.length; i++) {
      if (dif[i] !== null && dea[i] !== null) hist[i] = dif[i] - dea[i];
    }

    return { dif: mk(k, dif), dea: mk(k, dea), hist: mk(k, hist) };
  }

  /* ---------------- KDJ (9/3/3) ---------------- */

  function calcKDJ(k, n, kSmooth, dSmooth) {
    k = klines(k);
    n = n || 9;
    kSmooth = kSmooth || 3;
    dSmooth = dSmooth || 3;

    var kv = nulls(k.length);
    var dv = nulls(k.length);
    var jv = nulls(k.length);
    var prevK = 50, prevD = 50;

    for (var i = n - 1; i < k.length; i++) {
      var hh = -Infinity, ll = Infinity;
      for (var j = i - n + 1; j <= i; j++) {
        if (k[j].high > hh) hh = k[j].high;
        if (k[j].low < ll) ll = k[j].low;
      }
      var rsv = hh === ll ? 50 : (k[i].close - ll) / (hh - ll) * 100;
      prevK = ((kSmooth - 1) * prevK + rsv) / kSmooth;
      prevD = ((dSmooth - 1) * prevD + prevK) / dSmooth;
      kv[i] = prevK;
      dv[i] = prevD;
      jv[i] = 3 * prevK - 2 * prevD;
    }

    return { k: mk(k, kv), d: mk(k, dv), j: mk(k, jv) };
  }

  /* ---------------- OBV ---------------- */

  function calcOBV(k) {
    k = klines(k);
    var out = nulls(k.length);
    if (!k.length) return mk(k, out);

    var acc = 0;
    out[0] = 0;
    for (var i = 1; i < k.length; i++) {
      var prev = k[i - 1].close, cur = k[i].close;
      if (cur > prev) acc += k[i].volume;
      else if (cur < prev) acc -= k[i].volume;
      out[i] = acc;
    }
    return mk(k, out);
  }

  /* ---------------- WR（威廉指标） ---------------- */

  function wrValues(k, n) {
    var out = nulls(k.length);
    for (var i = n - 1; i < k.length; i++) {
      var hh = -Infinity, ll = Infinity;
      for (var j = i - n + 1; j <= i; j++) {
        if (k[j].high > hh) hh = k[j].high;
        if (k[j].low < ll) ll = k[j].low;
      }
      out[i] = hh === ll ? 0 : (hh - k[i].close) / (hh - ll) * 100;
    }
    return out;
  }

  // calcWR(k) -> { wr10, wr6 }；calcWR(k, n) -> 单线
  function calcWR(k, periods) {
    k = klines(k);
    if (typeof periods === 'number') return mk(k, wrValues(k, periods));

    var list = Array.isArray(periods) ? periods : [10, 6];
    var out = {};
    for (var i = 0; i < list.length; i++) {
      out['wr' + list[i]] = mk(k, wrValues(k, list[i]));
    }
    return out;
  }

  /* ---------------- StochRSI (14/14/3/3) ---------------- */

  function calcStochRSI(k, rsiN, stochN, kSmooth, dSmooth) {
    k = klines(k);
    rsiN = rsiN || 14;
    stochN = stochN || 14;
    kSmooth = kSmooth || 3;
    dSmooth = dSmooth || 3;

    var rsi = rsiValues(k, rsiN);
    var stoch = nulls(k.length);
    var i, j;

    for (i = rsiN + stochN - 1; i < k.length; i++) {
      var mn = Infinity, mx = -Infinity, ok = true;
      for (j = i - stochN + 1; j <= i; j++) {
        if (rsi[j] === null) { ok = false; break; }
        if (rsi[j] < mn) mn = rsi[j];
        if (rsi[j] > mx) mx = rsi[j];
      }
      if (!ok) continue;
      stoch[i] = mx === mn ? 50 : (rsi[i] - mn) / (mx - mn) * 100;
    }

    // 在 stoch 尾部连续有效段上做 SMA
    function smooth(src, n) {
      var out = nulls(k.length);
      var buf = [];
      for (var t = 0; t < src.length; t++) {
        if (src[t] === null) { buf.length = 0; continue; }
        buf.push(src[t]);
        if (buf.length > n) buf.shift();
        if (buf.length === n) {
          var s = 0;
          for (var q = 0; q < n; q++) s += buf[q];
          out[t] = s / n;
        }
      }
      return out;
    }

    var kv = smooth(stoch, kSmooth);
    var dv = smooth(kv, dSmooth);
    return { k: mk(k, kv), d: mk(k, dv) };
  }

  /* ---------------- ATR（Wilder） ---------------- */

  function calcATR(k, n) {
    k = klines(k);
    n = n || 14;
    var out = nulls(k.length);
    if (k.length < n) return mk(k, out);

    var tr = new Array(k.length);
    tr[0] = k[0].high - k[0].low;
    for (var i = 1; i < k.length; i++) {
      var h = k[i].high, l = k[i].low, pc = k[i - 1].close;
      tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }

    var sum = 0;
    for (i = 0; i < n; i++) sum += tr[i];
    var prev = sum / n;
    out[n - 1] = prev;
    for (i = n; i < k.length; i++) {
      prev = (prev * (n - 1) + tr[i]) / n;
      out[i] = prev;
    }
    return mk(k, out);
  }

  /* ---------------- CCI ---------------- */

  function calcCCI(k, n) {
    k = klines(k);
    n = n || 14;
    var out = nulls(k.length);
    var tp = new Array(k.length);
    for (var i = 0; i < k.length; i++) {
      tp[i] = (k[i].high + k[i].low + k[i].close) / 3;
    }

    for (i = n - 1; i < k.length; i++) {
      var sum = 0, j;
      for (j = i - n + 1; j <= i; j++) sum += tp[j];
      var m = sum / n;
      var md = 0;
      for (j = i - n + 1; j <= i; j++) md += Math.abs(tp[j] - m);
      md /= n;
      out[i] = md === 0 ? 0 : (tp[i] - m) / (0.015 * md);
    }
    return mk(k, out);
  }

  /* ---------------- SAR（Wilder 递推，af 0.02 → 0.2） ---------------- */

  function calcSAR(k, step, maxStep) {
    k = klines(k);
    step = step || 0.02;
    maxStep = maxStep || 0.2;
    var out = nulls(k.length);
    if (k.length < 2) return mk(k, out);

    var up = k[1].close >= k[0].close;
    var sar = up ? k[0].low : k[0].high;
    var ep = up ? k[1].high : k[1].low;
    var af = step;
    out[1] = sar;

    for (var i = 2; i < k.length; i++) {
      var next = sar + af * (ep - sar);
      if (up) {
        next = Math.min(next, k[i - 1].low, k[i - 2].low);
        if (k[i].low < next) {
          up = false;
          next = ep;
          ep = k[i].low;
          af = step;
        } else if (k[i].high > ep) {
          ep = k[i].high;
          af = Math.min(maxStep, af + step);
        }
      } else {
        next = Math.max(next, k[i - 1].high, k[i - 2].high);
        if (k[i].high > next) {
          up = true;
          next = ep;
          ep = k[i].high;
          af = step;
        } else if (k[i].low < ep) {
          ep = k[i].low;
          af = Math.min(maxStep, af + step);
        }
      }
      sar = next;
      out[i] = sar;
    }
    return mk(k, out);
  }

  /* ---------------- VWAP（累计均价线） ---------------- */

  function calcVWAP(k) {
    k = klines(k);
    var out = nulls(k.length);
    var pv = 0, vol = 0;

    for (var i = 0; i < k.length; i++) {
      var row = k[i];
      var qv = typeof row.quoteVolume === 'number' && finite(row.quoteVolume) && row.quoteVolume > 0
        ? row.quoteVolume
        : row.volume * row.close;
      pv += qv;
      vol += row.volume;
      out[i] = vol > 0 ? pv / vol : null;
    }
    return mk(k, out);
  }

  /* ---------------- 区间涨跌幅（涨跌统计条） ---------------- */

  /* calcPeriodChange(dailyKlines, days) -> { time, value }
   * days：0=今日（ref=昨收，即倒数第二根日线收盘）；7/30/90/180/365=N 根前收盘。
   * value = (last - ref) / ref（小数涨幅，如 -0.1281），time = 最后一根 bar 时间。
   * 数据不足 / ref 无效 / 非法 days → value 为 null（永不 NaN/Infinity） */
  function calcPeriodChange(k, days) {
    var arr = klines(k);
    var last = arr.length ? arr[arr.length - 1] : null;
    var out = { time: last ? last.time : null, value: null };

    if (!last) return out;
    if (typeof days !== 'number' || !isFinite(days) || days < 0 || Math.floor(days) !== days) return out;

    var refIdx = days === 0 ? arr.length - 2 : arr.length - 1 - days;
    if (refIdx < 0) return out;

    var lastClose = num(last.close);
    var refClose = num(arr[refIdx].close);
    if (lastClose === null || refClose === null || refClose === 0) return out;

    out.value = (lastClose - refClose) / refClose;
    return out;
  }

  /* ---------------- 导出（浏览器 globalThis / node module.exports 双模式） ---------------- */

  var IND = {
    calcMA: calcMA,
    calcEMA: calcEMA,
    calcBOLL: calcBOLL,
    calcSAR: calcSAR,
    calcVWAP: calcVWAP,
    calcMACD: calcMACD,
    calcRSI: calcRSI,
    calcKDJ: calcKDJ,
    calcOBV: calcOBV,
    calcWR: calcWR,
    calcStochRSI: calcStochRSI,
    calcATR: calcATR,
    calcCCI: calcCCI,
    calcPeriodChange: calcPeriodChange
  };

  global.IND = IND;
  if (typeof module !== 'undefined' && module.exports) module.exports = IND;

})(globalThis);
