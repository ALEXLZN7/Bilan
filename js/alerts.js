'use strict';

(function (global) {
  const MINUTE = 60000;
  const STORE_KEY = 'priceAlertsState';
  const DEFAULT_META = { paused: false, dndStart: '23:00', dndEnd: '08:00', dndEnabled: true };
  let inFlight;
  let timer;

  function minuteOfDay(time) {
    const parts = time.split(':').map(Number);
    return parts[0] * 60 + parts[1];
  }

  function delivery(meta, minute) {
    if (meta.paused) return 'paused';
    if (!meta.dndEnabled) return 'pending';
    const start = minuteOfDay(meta.dndStart);
    const end = minuteOfDay(meta.dndEnd);
    const quiet = start < end ? minute >= start && minute < end : minute >= start || minute < end;
    return quiet ? 'quiet' : 'pending';
  }

  function firstOpen(alert) {
    return alert.lastCheckAt == null ? Math.floor((alert.windowFrom ?? alert.createdAt) / MINUTE) * MINUTE : alert.lastCheckAt + 1;
  }

  // The Android rule engine uses the same fixtures. Each completed candle advances the cursor.
  function evaluate(rule, bars, quote, now, meta, minute) {
    const alert = { ...rule };
    const events = [];
    let open = firstOpen(alert);
    let crossed = false;
    const above = alert.condition === 'above';
    const cool = alert.cooldownHours * 3600000;
    const cutoff = Math.floor(now / MINUTE) * MINUTE;
    const date = new Date(now);
    const status = delivery({ ...DEFAULT_META, ...meta }, minute ?? date.getHours() * 60 + date.getMinutes());

    function record(kind, price, barCloseAt) {
      events.push({
        id: `${alert.id}:${kind}:${barCloseAt ?? now}`, alertId: alert.id, symbol: alert.symbol,
        kind, target: alert.target, observedPrice: price, barCloseAt, at: now, delivery: status
      });
    }

    for (const bar of [...bars].sort((a, b) => a.openTime - b.openTime)) {
      if (bar.openTime < open) continue;
      if (open >= cutoff || bar.openTime !== open || ![bar.high, bar.low, bar.close].every(Number.isFinite)) break;
      const prior = alert.lastCheckPrice;
      const hit = prior != null && (above ? prior < alert.target && bar.high >= alert.target : prior > alert.target && bar.low <= alert.target);
      alert.lastCheckAt = open + MINUTE - 1;
      alert.lastCheckPrice = bar.close;
      open += MINUTE;
      if (hit) {
        crossed = true;
        if (alert.lastFiredAt == null || now - alert.lastFiredAt >= cool) {
          alert.lastFiredAt = now;
          record('fire', bar.close, alert.lastCheckAt);
        }
      }
    }

    const incomplete = open < cutoff;
    const approaching = Number.isFinite(quote) && (above ? quote < alert.target : quote > alert.target);
    const near = approaching && Math.abs(quote - alert.target) / alert.target <= alert.proximity + 1e-12;
    if (!incomplete && !crossed && near && (alert.lastProxiedAt == null || now - alert.lastProxiedAt >= cool)) {
      alert.lastProxiedAt = now;
      record('proxy', quote, null);
    }
    return { alert, events, incomplete };
  }

  function mergeHistory(previous, events) {
    const seen = new Set();
    return [...events, ...previous].sort((a, b) => b.at - a.at || (b.barCloseAt ?? b.at) - (a.barCloseAt ?? a.at))
      .filter(function (entry) {
        if (seen.has(entry.id)) return false;
        seen.add(entry.id);
        return true;
      }).slice(0, 100);
  }

  async function getBars(api, symbol, start, now, pageSize = 1000) {
    const end = Math.floor(now / MINUTE) * MINUTE - 1;
    const bars = [];
    let cursor = start;
    // Bound a single pass. A stale schedule can continue on its next run.
    for (let page = 0; cursor <= end && page < 4; page++) {
      let candles;
      try { ({ candles } = await api.fetchKlines(symbol, '1m', pageSize, cursor, end)); }
      catch { break; }
      let next = cursor;
      for (const candle of candles) {
        const openTime = candle.time * 1000;
        if (openTime < cursor || openTime + MINUTE - 1 > end) continue;
        bars.push({ openTime, high: candle.high, low: candle.low, close: candle.close });
        next = Math.max(next, openTime + MINUTE);
      }
      if (next === cursor) break;
      cursor = next;
    }
    return bars;
  }

  function validSymbol(symbol) {
    return typeof symbol === 'string' && /^[A-Z0-9]{1,20}USDT$/.test(symbol);
  }

  function nativePlugin() {
    const capacitor = global.Capacitor;
    if (!capacitor?.isNativePlatform?.()) return null;
    if (!capacitor.Plugins?.PriceAlerts) throw new Error('Android 提醒服务暂不可用');
    return capacitor.Plugins.PriceAlerts;
  }

  function readWeb() {
    const value = global.STORE.get(STORE_KEY, {});
    return { alerts: value.alerts ?? [], history: value.history ?? [], meta: { ...DEFAULT_META, ...value.meta }, manualCheck: true };
  }

  function changed() { global.dispatchEvent?.(new Event('pricealertschange')); }

  function storeWeb(state) {
    global.STORE.set(STORE_KEY, state);
    changed();
    return state;
  }

  async function getState() {
    const native = nativePlugin();
    return native ? native.getState() : readWeb();
  }

  async function add(rule) {
    if (!validSymbol(rule.symbol) || !['below', 'above'].includes(rule.condition) ||
        !Number.isFinite(rule.target) || rule.target <= 0 ||
        !Number.isFinite(rule.cooldownHours) || rule.cooldownHours < 0 || rule.cooldownHours > 168) {
      throw new Error('请填写有效的目标价和冷却时间');
    }
    const native = nativePlugin();
    if (native) { const state = await native.add(rule); changed(); return state; }
    const state = readWeb();
    const createdAt = Date.now();
    const id = global.crypto?.randomUUID?.() ?? `al_${createdAt}_${Math.random().toString(36).slice(2)}`;
    state.alerts.unshift({ ...rule, id, proximity: 0.005, enabled: true, createdAt,
      lastFiredAt: null, lastProxiedAt: null, lastCheckAt: null, lastCheckPrice: null });
    return storeWeb(state);
  }

  async function changeRule(method, details) {
    if (method === 'updateMeta') {
      const time = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
      if (['dndStart', 'dndEnd'].some(key => key in details && !time.test(details[key]))) {
        throw new Error('请输入 00:00–23:59 之间的时间');
      }
    }
    const native = nativePlugin();
    if (native) { const state = await native[method](details); changed(); return state; }
    const state = readWeb();
    if (method === 'remove') state.alerts = state.alerts.filter(alert => alert.id !== details.id);
    else if (method === 'toggle') {
      const rule = state.alerts.find(alert => alert.id === details.id);
      if (rule && rule.enabled !== details.enabled) Object.assign(rule, {
        enabled: details.enabled, windowFrom: Date.now(), lastCheckAt: null, lastCheckPrice: null
      });
    } else {
      state.meta = { ...state.meta, ...details };
    }
    return storeWeb(state);
  }

  function notifyWeb(event) {
    if (event.delivery !== 'pending') return event;
    if (global.Notification?.permission !== 'granted') return { ...event, delivery: 'history' };
    try {
      const message = event.kind === 'fire' ? '已触及目标价' : '正在接近目标价';
      const notification = new global.Notification(global.document.title + ' · ' + event.symbol, { body: `${message} ${event.target}` });
      notification.onclick = () => global.ROUTE?.go('#/kline/' + event.symbol);
      return { ...event, delivery: 'sent' };
    } catch { return { ...event, delivery: 'history' }; }
  }

  async function checkWeb() {
    const now = Date.now();
    const enabled = readWeb().alerts.filter(alert => alert.enabled);
    if (!enabled.length) return { hits: 0, incomplete: false };
    const starts = new Map();
    for (const alert of enabled) {
      const start = firstOpen(alert);
      starts.set(alert.symbol, Math.min(start, starts.get(alert.symbol) ?? Infinity));
    }
    const groups = Array.from(starts);
    const quotes = new Map();
    for (let i = 0; i < groups.length; i += 50) {
      const symbols = groups.slice(i, i + 50).map(([symbol]) => symbol);
      const result = await global.API.fetchAlertQuotes(symbols).catch(() => []);
      for (const item of result) quotes.set(item.symbol, Number(item.price));
    }
    const bars = new Map();
    for (const [symbol, start] of groups) bars.set(symbol, await getBars(global.API, symbol, start, now));

    // Keep any edits made while requests were pending, and only update rules sampled by this run.
    const sampled = new Map(enabled.map(alert => [alert.id, alert.windowFrom]));
    const state = readWeb();
    const events = [];
    let incomplete = false;
    state.alerts = state.alerts.map(function (alert) {
      if (!alert.enabled || !sampled.has(alert.id) || sampled.get(alert.id) !== alert.windowFrom) return alert;
      const result = evaluate(alert, bars.get(alert.symbol), quotes.get(alert.symbol), now, state.meta);
      events.push(...result.events.map(notifyWeb));
      incomplete ||= result.incomplete;
      return result.alert;
    });
    state.history = mergeHistory(state.history, events);
    storeWeb(state);
    return { hits: events.length, incomplete };
  }

  function checkAll() {
    if (!inFlight) {
      const native = nativePlugin();
      inFlight = (native ? native.checkNow().then(result => { changed(); return result; }) : checkWeb())
        .finally(() => { inFlight = null; });
    }
    return inFlight;
  }

  function startPolling(intervalMs = MINUTE) {
    let native;
    try { native = nativePlugin(); } catch { return; }
    if (native) {
      const openAlert = () => native.consumeLaunchSymbol().then(({ symbol }) => {
        if (validSymbol(symbol)) global.ROUTE.go('#/kline/' + symbol);
      }).catch(() => {});
      global.addEventListener('marketboard-alert-open', openAlert);
      openAlert();
      return;
    }
    if (timer) return;
    timer = setInterval(() => checkAll().catch(() => {}), intervalMs);
  }

  const Alerts = { evaluate, mergeHistory, getBars, getState, add, checkAll, startPolling,
    toggle: (id, enabled) => changeRule('toggle', { id, enabled }),
    remove: id => changeRule('remove', { id }),
    updateMeta: meta => changeRule('updateMeta', meta),
    notificationState: () => nativePlugin()?.notificationState() ?? Promise.resolve({ status: 'web' }),
    requestNotifications: () => nativePlugin()?.requestNotifications() ?? Promise.resolve({ status: 'web' }) };

  global.Alerts = Alerts;
  if (typeof module !== 'undefined' && module.exports) module.exports = Alerts;
})(globalThis);
