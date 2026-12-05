'use strict';

/* ========= 常量与状态 ========= */

const REST = 'https://data-api.binance.vision/api/v3';
const WS_URL = 'wss://data-stream.binance.vision/stream';

const MAIN_COINS = [
  'BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT', 'XRPUSDT',
  'DOGEUSDT', 'ADAUSDT', 'AVAXUSDT', 'LINKUSDT', 'LTCUSDT',
];
const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];

const UP_COLOR = '#F6465D';   // 红涨（币安中国习惯）
const DOWN_COLOR = '#0ECB81'; // 绿跌

const rgba = (hex, a) =>
  `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
const UP_BAR = rgba(UP_COLOR, 0.5);
const DOWN_BAR = rgba(DOWN_COLOR, 0.5);

let symbol = 'BTCUSDT';
let interval = '15m';
let ws = null;
let wsRetry = 0;
let wsTimer = null;
let allSymbols = [];          // 全部 USDT 交易对（搜索用）
const priceMap = new Map();   // symbol -> { c,o,h,l,v,q } 24h 快照

/* ========= 工具函数 ========= */

const $ = (id) => document.getElementById(id);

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

function fmtTime(ts, withHM) {
  const d = new Date(ts * 1000);
  const opts = withHM
    ? { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }
    : { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit' };
  return new Intl.DateTimeFormat('zh-CN', opts).format(d);
}

const isIntraday = () => !['1d', '1w'].includes(interval);

function showError(msg) { $('error-banner').textContent = msg; $('error-banner').classList.remove('hidden'); }
function hideError() { $('error-banner').classList.add('hidden'); }

function setStatus(state) {
  const dot = $('conn-dot');
  dot.className = 'dot ' + (state === 'open' ? 'dot-open' : state === 'connecting' ? 'dot-connecting' : 'dot-off');
  dot.title = state === 'open' ? '已连接' : state === 'connecting' ? '连接中' : '未连接';
}

/* ========= 图表 ========= */

const chart = LightweightCharts.createChart($('chart'), {
  autoSize: true,
  layout: {
    background: { type: 'solid', color: '#0b0e11' },
    textColor: '#848e9c',
    fontSize: 12,
  },
  grid: {
    vertLines: { color: '#1e2329' },
    horzLines: { color: '#1e2329' },
  },
  rightPriceScale: { borderColor: '#2b3139' },
  timeScale: {
    borderColor: '#2b3139',
    timeVisible: true,
    secondsVisible: false,
    tickMarkFormatter: (t) => fmtTime(t, isIntraday()),
  },
  localization: {
    timeFormatter: (t) => fmtTime(t, isIntraday()),
  },
});

const candleSeries = chart.addSeries(LightweightCharts.CandlestickSeries, {
  upColor: UP_COLOR,
  downColor: DOWN_COLOR,
  borderVisible: false,
  wickUpColor: UP_COLOR,
  wickDownColor: DOWN_COLOR,
});

const volumeSeries = chart.addSeries(
  LightweightCharts.HistogramSeries,
  { priceFormat: { type: 'volume' } },
  1 // 副图：成交量窗格
);
chart.panes()[1].setHeight(100);

async function loadKlines() {
  const res = await fetch(`${REST}/klines?symbol=${symbol}&interval=${interval}&limit=500`);
  if (!res.ok) throw new Error(`K线加载失败 (${res.status})`);
  const raw = await res.json();
  const candles = [];
  const volumes = [];
  for (const k of raw) {
    const t = Math.floor(k[0] / 1000);
    candles.push({ time: t, open: +k[1], high: +k[2], low: +k[3], close: +k[4] });
    volumes.push({ time: t, value: +k[5], color: +k[4] >= +k[1] ? UP_BAR : DOWN_BAR });
  }
  candleSeries.setData(candles);
  volumeSeries.setData(volumes);
  chart.timeScale().fitContent();
}

function handleKline(data) {
  const k = data.k;
  if (!k || data.s !== symbol || k.i !== interval) return;
  const t = Math.floor(k.t / 1000);
  candleSeries.update({ time: t, open: +k.o, high: +k.h, low: +k.l, close: +k.c });
  volumeSeries.update({ time: t, value: +k.v, color: +k.c >= +k.o ? UP_BAR : DOWN_BAR });
}

/* ========= 实时行情（WebSocket）========= */

function connectWS() {
  clearTimeout(wsTimer);
  if (ws) { ws.onclose = null; ws.onerror = null; ws.close(); }

  const streams = ['!miniTicker@arr', `${symbol.toLowerCase()}@kline_${interval}`];
  setStatus('connecting');
  ws = new WebSocket(`${WS_URL}?streams=${streams.join('/')}`);

  ws.onopen = () => { wsRetry = 0; setStatus('open'); };

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.stream === '!miniTicker@arr') handleMiniTicker(msg.data);
    else if (msg.stream && msg.stream.includes('@kline_')) handleKline(msg.data);
  };

  ws.onclose = () => {
    setStatus('closed');
    const delay = Math.min(1000 * 2 ** wsRetry, 30000);
    wsRetry++;
    wsTimer = setTimeout(connectWS, delay); // 断线自动重连（指数退避）
  };
  ws.onerror = () => ws.close();
}

function handleMiniTicker(arr) {
  for (const t of arr) {
    priceMap.set(t.s, { c: +t.c, o: +t.o, h: +t.h, l: +t.l, v: +t.v, q: +t.q });
  }
  renderCoinList();
  updateHeaderFromTicker();
}

/* ========= 币种列表 ========= */

function buildCoinList() {
  const ul = $('coin-list');
  ul.innerHTML = '';
  for (const s of MAIN_COINS) {
    const li = document.createElement('li');
    li.dataset.symbol = s;
    const base = s.replace(/USDT$/, '');
    li.innerHTML =
      `<div class="cs-name">${base}<small>/USDT</small></div>` +
      `<div class="cs-price dim">--</div>` +
      `<div class="cs-change dim">--</div>`;
    li.addEventListener('click', () => selectSymbol(s));
    ul.appendChild(li);
  }
}

function renderCoinList() {
  for (const s of MAIN_COINS) {
    const li = document.querySelector(`#coin-list li[data-symbol="${s}"]`);
    if (!li) continue;
    const t = priceMap.get(s);
    if (!t) continue;
    const pct = ((t.c - t.o) / t.o) * 100;
    const priceEl = li.querySelector('.cs-price');
    const chgEl = li.querySelector('.cs-change');
    priceEl.textContent = fmtPrice(t.c);
    priceEl.className = 'cs-price ' + (pct >= 0 ? 'up' : 'down');
    chgEl.textContent = fmtPct(pct);
    chgEl.className = 'cs-change ' + (pct >= 0 ? 'up' : 'down');
  }
}

/* ========= 头部与参数区 ========= */

async function refresh24h() {
  const res = await fetch(`${REST}/ticker/24hr?symbol=${symbol}`);
  if (!res.ok) throw new Error(`24h参数加载失败 (${res.status})`);
  const d = await res.json();
  priceMap.set(symbol, {
    c: +d.lastPrice, o: +d.openPrice, h: +d.highPrice, l: +d.lowPrice,
    v: +d.volume, q: +d.quoteVolume,
  });
  updateHeaderFromTicker();
}

function updateHeaderFromTicker() {
  const t = priceMap.get(symbol);
  if (!t) return;
  const pct = ((t.c - t.o) / t.o) * 100;
  const dir = pct >= 0 ? 'up' : 'down';

  const priceEl = $('sym-price');
  priceEl.textContent = fmtPrice(t.c);
  priceEl.className = dir;

  $('sym-change').textContent = fmtPct(pct);
  $('sym-change').className = dir;

  $('p-high').textContent = fmtPrice(t.h);
  $('p-low').textContent = fmtPrice(t.l);
  $('p-qv').textContent = fmtCompact(t.q) + ' USDT';
  $('p-change').textContent = fmtPct(pct);
  $('p-change').className = dir;
}

/* ========= 周期切换 ========= */

function buildIntervals() {
  const wrap = $('intervals');
  wrap.innerHTML = '';
  for (const iv of INTERVALS) {
    const btn = document.createElement('button');
    btn.textContent = iv;
    btn.dataset.iv = iv;
    btn.className = iv === interval ? 'active' : '';
    btn.addEventListener('click', () => {
      if (iv === interval) return;
      interval = iv;
      wrap.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.iv === iv));
      selectSymbol(symbol); // 重新拉K线并重订阅
    });
    wrap.appendChild(btn);
  }
}

/* ========= 搜索 ========= */

function initSearch() {
  const input = $('search');
  const box = $('search-results');

  input.addEventListener('input', () => {
    const q = input.value.trim().toUpperCase();
    if (!q) { box.classList.add('hidden'); return; }
    const matches = allSymbols
      .filter(s => s.startsWith(q) || s.includes(q))
      .slice(0, 12);
    box.innerHTML = '';
    if (!matches.length) {
      box.innerHTML = '<div class="sr-empty">没有匹配的 USDT 交易对</div>';
    } else {
      for (const s of matches) {
        const div = document.createElement('div');
        div.className = 'sr-item';
        const t = priceMap.get(s);
        div.innerHTML =
          `<span>${s.replace(/USDT$/, '')}<small class="dim">/USDT</small></span>` +
          `<span class="sr-price">${t ? fmtPrice(t.c) : '--'}</span>`;
        div.addEventListener('mousedown', (e) => {
          e.preventDefault();
          selectSymbol(s);
          input.value = '';
          box.classList.add('hidden');
          input.blur();
        });
        box.appendChild(div);
      }
    }
    box.classList.remove('hidden');
  });

  input.addEventListener('blur', () => setTimeout(() => box.classList.add('hidden'), 150));
  input.addEventListener('focus', () => { if (input.value.trim()) input.dispatchEvent(new Event('input')); });
}

/* ========= 主流程 ========= */

async function selectSymbol(sym) {
  symbol = sym;
  $('sym-name').textContent = sym;
  document.querySelectorAll('#coin-list li').forEach(li =>
    li.classList.toggle('active', li.dataset.symbol === sym)
  );
  connectWS(); // 换币/换周期后重订阅K线流
  hideError();
  try {
    await loadKlines();
  } catch (e) {
    showError(e.message + '，等待实时数据重试…');
  }
  try {
    await refresh24h();
  } catch (e) {
    // 24h参数失败不阻塞，miniTicker 推送会补上
  }
}

(async function init() {
  buildCoinList();
  buildIntervals();
  initSearch();

  try {
    const res = await fetch(`${REST}/ticker/price`);
    if (!res.ok) throw new Error();
    const data = await res.json();
    allSymbols = data.map(d => d.symbol).filter(s => s.endsWith('USDT'));
  } catch (e) {
    showError('交易对列表加载失败，搜索暂不可用，行情推送不受影响');
  }

  await selectSymbol('BTCUSDT');
})();
