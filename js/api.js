'use strict';

/* ========= API：REST / WebSocket 封装（自 app.js 网络层原样搬入，行为不变） ========= */

(function () {

  const REST = 'https://data-api.binance.vision/api/v3';
  const WS_URL = 'wss://data-stream.binance.vision/stream';

  // K线成交量配色（红涨绿跌，与 app-legacy.js 中同名常量取值一致）
  const UP_COLOR = '#F6465D';
  const DOWN_COLOR = '#0ECB81';
  const rgba = (hex, a) =>
    `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
  const UP_BAR = rgba(UP_COLOR, 0.5);
  const DOWN_BAR = rgba(DOWN_COLOR, 0.5);

  let ws = null;
  let wsRetry = 0;
  let wsTimer = null;

  async function fetchKlines(symbol, interval, limit, startTime, endTime) {
    let url = `${REST}/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
    if (startTime != null) url += `&startTime=${startTime}`;
    if (endTime != null) url += `&endTime=${endTime}`;
    const options = endTime != null ? { signal: alertRequestSignal() } : undefined;
    const res = await fetch(url, options);
    if (!res.ok) throw new Error(`K线加载失败 (${res.status})`);
    const raw = await res.json();
    const candles = [];
    const volumes = [];
    for (const k of raw) {
      const t = Math.floor(k[0] / 1000);
      candles.push({ time: t, open: +k[1], high: +k[2], low: +k[3], close: +k[4] });
      volumes.push({ time: t, value: +k[5], color: +k[4] >= +k[1] ? UP_BAR : DOWN_BAR });
    }
    return { candles, volumes };
  }

  function alertRequestSignal() {
    return globalThis.AbortSignal?.timeout?.(10000);
  }

  async function fetchAlertQuotes(symbols) {
    const query = encodeURIComponent(JSON.stringify(symbols));
    const res = await fetch(`${REST}/ticker/price?symbols=${query}`, { signal: alertRequestSignal() });
    if (!res.ok) throw new Error(`提醒报价加载失败 (${res.status})`);
    return res.json();
  }

  async function fetch24hr(symbol) {
    const res = await fetch(`${REST}/ticker/24hr?symbol=${symbol}`);
    if (!res.ok) throw new Error(`24h参数加载失败 (${res.status})`);
    return res.json();
  }

  async function fetchPrices() {
    const res = await fetch(`${REST}/ticker/price`);
    if (!res.ok) throw new Error();
    return res.json();
  }

  // 全市场 24h（一次拉取，行情列表用；无 symbol 参数即全量数组）
  async function fetchTickers24h() {
    const res = await fetch(`${REST}/ticker/24hr`);
    if (!res.ok) throw new Error(`全市场24h加载失败 (${res.status})`);
    return res.json();
  }

  function openWS(streams, onMsg, onState) {
    clearTimeout(wsTimer);
    if (ws) { ws.onclose = null; ws.onerror = null; ws.close(); }

    onState('connecting');
    ws = new WebSocket(`${WS_URL}?streams=${streams.join('/')}`);

    ws.onopen = () => { wsRetry = 0; onState('open'); };

    ws.onmessage = (ev) => onMsg(JSON.parse(ev.data));

    ws.onclose = () => {
      onState('closed');
      const delay = Math.min(1000 * 2 ** wsRetry, 30000);
      wsRetry++;
      wsTimer = setTimeout(() => openWS(streams, onMsg, onState), delay); // 断线自动重连（指数退避）
    };
    ws.onerror = () => ws.close();

    return ws;
  }

  // 主动断开：清掉重连定时器并摘掉回调，避免销毁视图后仍在后台重连
  function closeWS() {
    clearTimeout(wsTimer);
    wsTimer = null;
    wsRetry = 0;
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try { ws.close(); } catch (e) { /* 已关闭 */ }
    ws = null;
  }

  globalThis.API = { fetchKlines, fetchAlertQuotes, fetch24hr, fetchPrices, fetchTickers24h, openWS, closeWS };
})();
