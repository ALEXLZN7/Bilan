import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const test = require('node:test');
const assert = require('node:assert');

const IND = require('../js/indicators.js');

/* ---------- helpers ---------- */

function barsFromCloses(closes, extra = {}) {
  return closes.map((c, i) => {
    const high = extra.high ? extra.high(c, i) : c;
    const low = extra.low ? extra.low(c, i) : c;
    return {
      time: 1600000000 + i * 86400,
      open: extra.open ? extra.open(c, i) : c,
      high,
      low,
      close: c,
      volume: extra.volume ? extra.volume(i) : 1,
    };
  });
}

function numericLeaves(node, out = []) {
  if (node === null) return out;
  if (typeof node === 'number') { out.push(node); return out; }
  if (Array.isArray(node)) { node.forEach((v) => numericLeaves(v, out)); return out; }
  if (typeof node === 'object') {
    for (const v of Object.values(node)) numericLeaves(v, out);
  }
  return out;
}

const ALL = [
  ['calcMA', (k) => IND.calcMA(k, 7)],
  ['calcEMA', (k) => IND.calcEMA(k, 7)],
  ['calcBOLL', (k) => IND.calcBOLL(k, 20, 2)],
  ['calcSAR', (k) => IND.calcSAR(k)],
  ['calcVWAP', (k) => IND.calcVWAP(k)],
  ['calcMACD', (k) => IND.calcMACD(k)],
  ['calcRSI', (k) => IND.calcRSI(k)],
  ['calcKDJ', (k) => IND.calcKDJ(k)],
  ['calcOBV', (k) => IND.calcOBV(k)],
  ['calcWR', (k) => IND.calcWR(k)],
  ['calcStochRSI', (k) => IND.calcStochRSI(k)],
  ['calcATR', (k) => IND.calcATR(k, 14)],
  ['calcCCI', (k) => IND.calcCCI(k, 14)],
];

const P = 0.0000001;

/* ---------- MA / EMA ---------- */

test('calcMA windows & null padding', () => {
  const k = [1, 2, 3, 4, 5].map((c, i) => ({ time: i, close: c, open: c, high: c, low: c, volume: 1 }));
  const ma = IND.calcMA(k, 3);
  assert.strictEqual(ma.length, 5);
  assert.strictEqual(ma[0].value, null);
  assert.strictEqual(ma[1].value, null);
  assert.strictEqual(ma[2].value, 2);
  assert.strictEqual(ma[4].value, 4);
  assert.strictEqual(ma[4].time, 4);
});

test('calcEMA seed=sma, recursive alpha=2/(n+1)', () => {
  // EMA(3), alpha = 2/(3+1) = 0.5；种子 = 前 3 根均值 2
  // i=3: 2 + 0.5*(4-2) = 3；i=4: 3 + 0.5*(5-3) = 4
  const k = [1, 2, 3, 4, 5].map((c, i) => ({ time: i, close: c, open: c, high: c, low: c, volume: 1 }));
  const ema = IND.calcEMA(k, 3);
  assert.strictEqual(ema[1].value, null);
  assert.strictEqual(ema[2].value, 2);
  assert.ok(Math.abs(ema[3].value - 3) < 1e-12);
  assert.ok(Math.abs(ema[4].value - 4) < 1e-12);

  // 大参数下 EMA 逼近常数 10
  const flat = Array.from({ length: 200 }, () => 10);
  const e2 = IND.calcEMA(barsFromCloses(flat), 20);
  assert.ok(Math.abs(e2[199].value - 10) < 1e-9);
});

/* ---------- BOLL ---------- */

test('calcBOLL mid == MA(n), upper/lower = mid ± mult*population σ', () => {
  const closes = Array.from({ length: 25 }, (_, i) => i + 1); // 1..25
  const k = barsFromCloses(closes);
  const boll = IND.calcBOLL(k, 20, 2);
  for (const key of ['mid', 'upper', 'lower']) assert.strictEqual(boll[key].length, 25);

  const ma = IND.calcMA(k, 20);
  assert.strictEqual(boll.mid[18].value, null);
  assert.strictEqual(boll.upper[18].value, null);
  assert.strictEqual(boll.mid[19].value, 10.5);
  assert.ok(Math.abs(boll.mid[24].value - ma[24].value) < 1e-12);
  assert.ok(Math.abs(boll.mid[24].value - 15.5) < 1e-12);

  // 独立算 population σ（÷ n）
  const win = closes.slice(5, 25);
  const mean = win.reduce((a, b) => a + b, 0) / win.length;
  const sd = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / win.length);
  assert.ok(Math.abs(boll.upper[24].value - (mean + 2 * sd)) < 1e-9);
  assert.ok(Math.abs(boll.lower[24].value - (mean - 2 * sd)) < 1e-9);
  // 与 sample σ(÷(n-1)) 结果不同，确认用的是 population
  const sdSample = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / (win.length - 1));
  assert.ok(Math.abs(boll.upper[24].value - (mean + 2 * sdSample)) > 1e-6);
});

/* ---------- RSI ---------- */

test('calcRSI(6) known up/down series', () => {
  const up = Array.from({ length: 30 }, (_, i) => 100 + i);
  const ku = barsFromCloses(up);
  const rsiUp = IND.calcRSI(ku, 6);
  assert.strictEqual(rsiUp[5].value, null);
  assert.ok(Math.abs(rsiUp[29].value - 100) < 1e-12);

  // 锯齿：+1/-1 交替 → 全序列非退化，落在 0..100 之间
  const saw = [100];
  for (let i = 1; i < 30; i++) saw.push(saw[i - 1] + (i % 2 === 1 ? 1 : -1));
  const ks = barsFromCloses(saw);
  const rsiSaw = IND.calcRSI(ks, 6);
  assert.ok(rsiSaw[29].value > 0 && rsiSaw[29].value < 100);
  assert.ok(Math.abs(rsiSaw[29].value - 50) < 10);

  // 手工可算：RSI(2) 在 +1/-1 各一次后 avgGain==avgLoss → 50
  const tiny = IND.calcRSI(barsFromCloses([1, 2, 1, 2]), 2);
  assert.ok(Math.abs(tiny[2].value - 50) < 1e-12);
  // 全跌 → 0
  const down = Array.from({ length: 30 }, (_, i) => 200 - i);
  assert.ok(Math.abs(IND.calcRSI(barsFromCloses(down), 6)[29].value) < 1e-12);

  // 无参数 → 6/12/24 三线
  const tri = IND.calcRSI(ks);
  assert.deepStrictEqual(Object.keys(tri), ['rsi6', 'rsi12', 'rsi24']);
  assert.strictEqual(tri.rsi6.length, 30);
  assert.strictEqual(tri.rsi12[11].value, null);
  assert.ok(tri.rsi12[29].value > 0 && tri.rsi12[29].value < 100);
  assert.ok(tri.rsi12[29].value >= 0 && tri.rsi12[29].value <= 100);
});

/* ---------- MACD ---------- */

test('calcMACD dif = EMA12-EMA26 逐点相等', () => {
  const closes = Array.from({ length: 120 }, (_, i) => 100 + 20 * Math.sin(i / 4) + i * 0.3);
  const k = barsFromCloses(closes);
  const macd = IND.calcMACD(k);
  const e12 = IND.calcEMA(k, 12);
  const e26 = IND.calcEMA(k, 26);
  const e9 = IND.calcEMA(k, 9);

  for (let i = 0; i < k.length; i++) {
    if (e12[i].value === null || e26[i].value === null) {
      assert.strictEqual(macd.dif[i].value, null);
    } else {
      assert.ok(Math.abs(macd.dif[i].value - (e12[i].value - e26[i].value)) < 1e-12);
    }
  }
  // DEA = EMA9(DIF)，首点应为第 26+9-1 根（index 33）
  assert.strictEqual(macd.dea[32].value, null);
  assert.ok(macd.dea[33].value !== null);
  assert.ok(Math.abs(macd.hist[60].value - (macd.dif[60].value - macd.dea[60].value)) < 1e-12);
  assert.strictEqual(macd.hist[25].value, null);
  // 交叉关系：hist 符号 = dif 与 dea 的相对位置
  assert.strictEqual(Math.sign(macd.hist[60].value), Math.sign(macd.dif[60].value - macd.dea[60].value));
});

/* ---------- KDJ ---------- */

test('calcKDJ(9,3,3) 初始 K=50，单调涨 → RSV 90', () => {
  const closes = Array.from({ length: 20 }, (_, i) => i + 1);
  const k = barsFromCloses(closes, { high: (c) => c + 1, low: (c) => c - 1 });
  const kdj = IND.calcKDJ(k);
  assert.strictEqual(kdj.k[7].value, null);
  // i=8 窗口 C 1..9，H=10 L=0 → RSV=90；K=2/3*50+1/3*90
  assert.ok(Math.abs(kdj.k[8].value - (2 / 3 * 50 + 90 / 3)) < 1e-12);
  assert.ok(Math.abs(kdj.d[8].value - (2 / 3 * 50 + kdj.k[8].value / 3)) < 1e-12);
  assert.ok(Math.abs(kdj.j[8].value - (3 * kdj.k[8].value - 2 * kdj.d[8].value)) < 1e-12);
  // i=9: H=11 L=1 C=10 → RSV = 90
  assert.ok(Math.abs(kdj.k[9].value - (2 / 3 * kdj.k[8].value + 30)) < 1e-12);
});

/* ---------- OBV / VWAP ---------- */

test('calcOBV cumulative by close direction', () => {
  const k = barsFromCloses([10, 11, 10, 12, 11], { volume: (i) => [1, 2, 3, 4, 5][i] });
  const obv = IND.calcOBV(k);
  assert.deepStrictEqual(obv.map((p) => p.value), [0, 2, -1, 3, -2]);
});

test('calcVWAP cumulative Σ(vol*close)/Σvol', () => {
  const k = barsFromCloses([10, 20, 30], { volume: (i) => [1, 1, 2][i] });
  const vwap = IND.calcVWAP(k);
  assert.ok(Math.abs(vwap[0].value - 10) < 1e-12);
  assert.ok(Math.abs(vwap[1].value - 15) < 1e-12);
  assert.ok(Math.abs(vwap[2].value - (10 + 20 + 60) / 4) < 1e-12);
  // 零成交量 → null（不产生 NaN）
  const zero = barsFromCloses([10, 11], { volume: () => 0 });
  assert.deepStrictEqual(IND.calcVWAP(zero).map((p) => p.value), [null, null]);
});

/* ---------- WR ---------- */

test('calcWR(10/6) = (Hn-C)/(Hn-Ln)*100，两条线', () => {
  const closes = Array.from({ length: 12 }, (_, i) => i);
  const k = barsFromCloses(closes, { high: () => 10, low: () => 0 });
  const wr = IND.calcWR(k);
  assert.deepStrictEqual(Object.keys(wr), ['wr10', 'wr6']);
  assert.strictEqual(wr.wr10[8].value, null);
  // i=9: C=9，Hn=10 Ln=0 → 10
  assert.ok(Math.abs(wr.wr10[9].value - 10) < 1e-12);
  // i=5: C=5 → 50
  assert.ok(Math.abs(wr.wr6[5].value - 50) < 1e-12);
  // 单周期调用返回单线
  const single = IND.calcWR(k, 6);
  assert.ok(Array.isArray(single));
  assert.strictEqual(single[4].value, null);
});

/* ---------- ATR / CCI / SAR / StochRSI ---------- */

test('calcATR(14) 恒定 TR=2 → ATR=2', () => {
  const closes = Array.from({ length: 20 }, () => 100);
  const k = barsFromCloses(closes, { high: (c) => c + 1, low: (c) => c - 1 });
  const atr = IND.calcATR(k, 14);
  assert.strictEqual(atr[12].value, null);
  assert.ok(Math.abs(atr[13].value - 2) < 1e-12);
  assert.ok(Math.abs(atr[19].value - 2) < 1e-12);
});

test('calcCCI(14) 线性序列按公式', () => {
  const closes = [1, 2, 3, 4, 5];
  const k = barsFromCloses(closes);
  const cci = IND.calcCCI(k, 5);
  assert.strictEqual(cci[3].value, null);
  // SMA(TP)=3，MD=(2+1+0+1+2)/5=1.2，(5-3)/(0.015*1.2)
  assert.ok(Math.abs(cci[4].value - 2 / (0.015 * 1.2)) < 1e-9);
  // 全等序列 MD=0 → 0，不产生 NaN
  const flat = barsFromCloses(Array.from({ length: 6 }, () => 7));
  const cciFlat = IND.calcCCI(flat, 5);
  assert.strictEqual(cciFlat[5].value, 0);
});

test('calcSAR uptrend 保持在下影线之下且递增', () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 + i * 2);
  const k = barsFromCloses(closes, { high: (c) => c + 1, low: (c) => c - 1 });
  const sar = IND.calcSAR(k);
  assert.strictEqual(sar[0].value, null);
  assert.ok(sar[1].value !== null);
  for (let i = 2; i < 40; i++) {
    assert.ok(sar[i].value < k[i].low, `sar[${i}] should stay under low`);
    assert.ok(sar[i].value >= sar[i - 1].value - 1e-12, `sar[${i}] should rise`);
  }
  // 下跌切换：先涨后跌，趋势翻空后 SAR 跑到价格上方
  const down = [...Array.from({ length: 20 }, (_, i) => 100 + i), ...Array.from({ length: 20 }, (_, i) => 119 - i * 2)];
  const kd = barsFromCloses(down, { high: (c) => c + 1, low: (c) => c - 1 });
  const sard = IND.calcSAR(kd);
  assert.ok(sard[39].value > kd[39].high);
});

test('calcStochRSI(14/14/3/3) 落在 0..100，形状 {k,d}', () => {
  const closes = Array.from({ length: 120 }, (_, i) => 100 + 15 * Math.sin(i / 3) + i * 0.2);
  const k = barsFromCloses(closes);
  const st = IND.calcStochRSI(k);
  assert.deepStrictEqual(Object.keys(st), ['k', 'd']);
  assert.strictEqual(st.k.length, 120);
  assert.strictEqual(st.k[28].value, null);
  assert.ok(st.k[30].value !== null);
  for (let i = 0; i < 120; i++) {
    for (const line of [st.k, st.d]) {
      const v = line[i].value;
      if (v !== null) assert.ok(v >= -1e-9 && v <= 100 + 1e-9, `value ${v} out of range at ${i}`);
    }
  }
});

/* ---------- calcPeriodChange（涨跌统计条） ---------- */

test('calcPeriodChange 六档手算值', () => {
  // 9 根日线：closes 90..97，最后一根 110
  const closes = [90, 91, 92, 93, 94, 95, 96, 97, 110];
  const k = barsFromCloses(closes);

  // days=7：ref = 7 根前收盘 closes[8-7]=91 → (110-91)/91
  const r7 = IND.calcPeriodChange(k, 7);
  assert.strictEqual(r7.time, k[8].time);
  assert.ok(Math.abs(r7.value - (110 - 91) / 91) < 1e-12, 'days=7 value');
  assert.ok(r7.value > 0);

  // days=0（今日）：ref = 昨收 closes[7]=97 → (110-97)/97
  const r0 = IND.calcPeriodChange(k, 0);
  assert.strictEqual(r0.time, k[8].time);
  assert.ok(Math.abs(r0.value - (110 - 97) / 97) < 1e-12, 'days=0 vs 昨收');

  // days=30：40 根 100..139，ref = closes[39-30]=109 → (139-109)/109
  const k30 = barsFromCloses(Array.from({ length: 40 }, (_, i) => 100 + i));
  const r30 = IND.calcPeriodChange(k30, 30);
  assert.ok(Math.abs(r30.value - 30 / 109) < 1e-12, 'days=30 value');

  // 366 根 1..366：365/180/90/30 各档 ref = closes[len-1-days]
  const kY = barsFromCloses(Array.from({ length: 366 }, (_, i) => i + 1));
  const cases = [[365, 365 / 1], [180, 180 / 186], [90, 90 / 276], [30, 30 / 336]];
  for (const [days, expect] of cases) {
    const r = IND.calcPeriodChange(kY, days);
    assert.ok(Math.abs(r.value - expect) < 1e-12, `days=${days} value`);
    assert.strictEqual(r.time, kY[365].time, `days=${days} time=last bar`);
  }

  // 横盘 → 0（==0 走中性色档的判定依据）
  const flat = IND.calcPeriodChange(barsFromCloses(Array.from({ length: 40 }, () => 50)), 7);
  assert.strictEqual(flat.value, 0);

  // 跌：(90-100)/100 = -0.1
  const down = IND.calcPeriodChange(barsFromCloses([100, 100, 100, 90]), 0);
  assert.ok(Math.abs(down.value + 0.1) < 1e-12, 'days=0 down');
  assert.ok(down.value < 0);
});

test('calcPeriodChange 数据不足/非法输入 → value=null，无 NaN/Infinity', () => {
  // 5 根日线不够 7 天档：value=null，time 仍指向最后一根
  const short = IND.calcPeriodChange(barsFromCloses([10, 11, 12, 13, 14]), 7);
  assert.strictEqual(short.value, null);
  assert.strictEqual(short.time, 1600000000 + 4 * 86400);

  // 1 根日线没有昨收 → 今日档 null
  assert.strictEqual(IND.calcPeriodChange(barsFromCloses([10]), 0).value, null);

  // 空数组 / 非数组
  assert.deepStrictEqual(IND.calcPeriodChange([], 7), { time: null, value: null });
  assert.strictEqual(IND.calcPeriodChange(null, 7).value, null);
  assert.strictEqual(IND.calcPeriodChange(undefined, 30).value, null);

  // ref=0：除零防护，不产生 NaN/Infinity
  assert.strictEqual(IND.calcPeriodChange(barsFromCloses([0, 10]), 0).value, null);

  // 非法 days：负数 / 非整数 / 非数字
  const k = barsFromCloses([10, 11, 12]);
  assert.strictEqual(IND.calcPeriodChange(k, -1).value, null);
  assert.strictEqual(IND.calcPeriodChange(k, 1.5).value, null);
  assert.strictEqual(IND.calcPeriodChange(k, '7').value, null);

  // 全档位长序列：无 NaN/Infinity
  const long = barsFromCloses(Array.from({ length: 400 }, (_, i) => 100 + 10 * Math.sin(i / 6)));
  for (const days of [0, 7, 30, 90, 180, 365]) {
    const r = IND.calcPeriodChange(long, days);
    assert.ok(r.value === null || Number.isFinite(r.value), `days=${days} non-finite`);
  }
});

/* ---------- 契约 / 双模式 ---------- */

test('导出 14 个指标；浏览器环境下挂到 globalThis.IND', () => {
  const keys = ['calcMA', 'calcEMA', 'calcBOLL', 'calcSAR', 'calcVWAP', 'calcMACD',
    'calcRSI', 'calcKDJ', 'calcOBV', 'calcWR', 'calcStochRSI', 'calcATR', 'calcCCI',
    'calcPeriodChange'];
  assert.deepStrictEqual(Object.keys(IND).sort(), keys.slice().sort());

  const fs = require('node:fs');
  const vm = require('node:vm');
  const src = fs.readFileSync(new URL('../js/indicators.js', import.meta.url), 'utf8');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  assert.strictEqual(typeof sandbox.IND.calcMACD, 'function');
  assert.strictEqual(sandbox.IND.calcMA([], 5).length, 0);
});

/* ---------- 边界 ---------- */

test('边界: 空数组返回[], 长度<周期全null, 无NaN/Infinity', () => {
  for (const [name, fn] of ALL) {
    const empty = fn([]);
    const first = Array.isArray(empty) ? empty : Object.values(empty)[0];
    assert.strictEqual(first.length, 0, `${name}: empty input -> empty output`);
  }

  const three = barsFromCloses([1, 2, 3], { high: (c) => c + 0.5, low: (c) => c - 0.5, volume: () => 2 });
  const shortExpectAllNull = ['calcMA', 'calcEMA', 'calcBOLL', 'calcMACD', 'calcRSI', 'calcKDJ',
    'calcWR', 'calcStochRSI', 'calcATR', 'calcCCI'];
  for (const [name, fn] of ALL) {
    const res = fn(three);
    const lines = Array.isArray(res) ? { main: res } : res;
    for (const [lineName, arr] of Object.entries(lines)) {
      assert.strictEqual(arr.length, 3, `${name}.${lineName}: length preserved`);
      if (shortExpectAllNull.includes(name)) {
        assert.deepStrictEqual(arr.map((p) => p.value), [null, null, null], `${name}.${lineName}: insufficient bars -> null`);
      }
      for (const p of arr) {
        assert.ok(!Number.isNaN(p.value), `${name}.${lineName}: NaN found`);
        if (p.value !== null) assert.ok(Number.isFinite(p.value), `${name}.${lineName}: Infinity found`);
      }
    }
  }

  // 长序列全指标：无 NaN/Infinity，时间戳完整
  const long = Array.from({ length: 200 }, (_, i) => 100 + 30 * Math.sin(i / 5) + (i % 7));
  const kl = barsFromCloses(long, { high: (c) => c + 2, low: (c) => c - 2, volume: (i) => 1 + (i % 5) });
  for (const [name, fn] of ALL) {
    const res = fn(kl);
    for (const v of numericLeaves(res)) assert.ok(Number.isFinite(v), `${name}: non-finite ${v}`);
    const lines = Array.isArray(res) ? { main: res } : res;
    for (const [lineName, arr] of Object.entries(lines)) {
      assert.strictEqual(arr.length, kl.length, `${name}.${lineName}: aligned length`);
      assert.strictEqual(arr[0].time, kl[0].time, `${name}.${lineName}: time aligned`);
    }
  }
});
