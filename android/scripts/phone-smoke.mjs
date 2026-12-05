import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const app = 'local.marketboard.binance';
const persistenceOnly = process.argv.includes('--persistence-only');
let originalSymbol = 'BTCUSDT';
let expectedSymbol = 'ETHUSDT';
const adb = (...args) => execFileSync('adb.exe', args, { encoding: 'utf8', timeout: 20000 }).trim();
const launch = () => adb('shell', 'am', 'start', '-W', '-n', `${app}/.MainActivity`);

async function waitFor(check, description, seconds = 15) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(160);
  }
  throw new Error(`Timed out: ${description}`);
}

async function withWebView(test) {
  const pid = adb('shell', 'pidof', app).split(/\s+/)[0];
  const port = adb('forward', 'tcp:0', `localabstract:webview_devtools_remote_${pid}`);
  let socket;
  try {
    const target = await waitFor(async () => {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
        return (await response.json()).find((page) => page.type === 'page' && page.url.startsWith('https://localhost'));
      } catch {
        return null;
      }
    }, 'embedded WebView page');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((accept, reject) => {
      socket.addEventListener('open', accept, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    let id = 0;
    const pending = new Map();
    socket.addEventListener('message', ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      pending.get(id)?.(result, error);
    });
    const evaluate = (expression) => new Promise((accept, reject) => {
      const request = ++id;
      const timer = setTimeout(() => {
        pending.delete(request);
        reject(new Error(`WebView evaluation timed out: ${expression}`));
      }, 6500);
      pending.set(request, (result, error) => {
        clearTimeout(timer);
        pending.delete(request);
        if (error || result.exceptionDetails) reject(new Error(error?.message || result.result.description));
        else accept(result.result.value);
      });
      socket.send(JSON.stringify({ id: request, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    });
    const active = () => evaluate('document.querySelector(".app-nav [aria-current=page]")?.dataset.view');
    const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const find = (selector) => waitFor(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), selector);
    await waitFor(() => evaluate('document.readyState === "complete"').catch(() => false), 'WebView document loaded', 22);
    await test({ evaluate, active, click, find });
  } finally {
    socket?.close();
    adb('forward', '--remove', `tcp:${port}`);
  }
}

console.log('System HTTP proxy:', adb('shell', 'settings', 'get', 'global', 'http_proxy'));
console.log('Active VPN reported:', /NetworkAgentInfo[^\n]*(?:Transports:\s*VPN|type:\s*VPN)/i.test(adb('shell', 'dumpsys', 'connectivity')));
if (!persistenceOnly) adb('shell', 'am', 'force-stop', app);
console.log(launch());

if (!persistenceOnly) await withWebView(async ({ evaluate, active, click, find }) => {
  await find('.app-nav [aria-current=page]');
  if (await active() !== 'markets') {
    await click('.app-nav [data-view=markets]');
    await find('.mk');
  }
  assert.equal(await active(), 'markets');
  originalSymbol = await evaluate('STORE.get("dataSymbol")');
  expectedSymbol = originalSymbol === 'ETHUSDT' ? 'BNBUSDT' : 'ETHUSDT';
  await waitFor(() => evaluate('Array.from(document.querySelectorAll(".mk-price")).some(cell => cell.textContent !== "--")'), 'non-placeholder Binance price');
  console.log('Live Binance REST price loaded.');
  await find('.mk-ws .dot-open');
  console.log('Live market WebSocket connected.');
  await click('.app-nav [data-view=data]');
  await find('.dt-watch');
  assert.equal(await active(), 'data');
  const historyLength = await evaluate('history.length');
  for (const symbol of ['ETHUSDT', 'BTCUSDT', expectedSymbol]) {
    await click(`.dt-watch-chip[data-symbol="${symbol}"]`);
    await find(`.dt-watch-chip[data-symbol="${symbol}"][aria-current]`);
  }
  assert.equal(await evaluate('history.length'), historyLength);
  await click('.dt-back');
  await find('.mk-row');
  await click('.mk-row[data-symbol="BTCUSDT"]');
  await find('.kl');
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".app-nav")).display'), 'none');
  await find('.kl canvas');
  await click('.kl-back');
  await find('.app-nav [aria-current=page]');
  await click('.app-nav [data-view=settings]');
  await find('.st');
  assert.equal(await active(), 'settings');
  console.log('Markets, data, K-line and settings opened. Watchlist navigation and K-line bar visibility verified.');
  assert.equal(await evaluate('JSON.parse(localStorage.getItem("dataSymbol"))'), expectedSymbol);
});

if (!persistenceOnly) {
  // Let Chromium flush its deferred localStorage writes during normal backgrounding.
  adb('shell', 'input', 'keyevent', 'KEYCODE_HOME');
  await delay(6500);
  adb('shell', 'am', 'force-stop', app);
  console.log(launch());
}
await withWebView(async ({ evaluate, click, find, active }) => {
  await find('.app-nav [aria-current=page]');
  assert.equal(await evaluate('JSON.parse(localStorage.getItem("dataSymbol"))'), expectedSymbol, 'localStorage after restart');
  if (await active() !== 'data') await click('.app-nav [data-view=data]');
  await find(`.dt-watch-chip[data-symbol="${expectedSymbol}"][aria-current]`);
  console.log('Selected data symbol persisted after restarting the app.');
  const originalChip = `.dt-watch-chip[data-symbol="${originalSymbol}"]`;
  if (await evaluate(`!!document.querySelector(${JSON.stringify(originalChip)})`)) await click(originalChip);
  await click('.app-nav [data-view=markets]');
  await find('.mk');
  assert.equal(await active(), 'markets');
});
