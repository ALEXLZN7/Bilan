import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import Alerts from '../js/alerts.js';

const minute = 60_000;
const start = 1767225600000;
const vectors = JSON.parse(await readFile(new URL('./fixtures/alerts-rules.json', import.meta.url)));

for (const vector of vectors) {
  test(vector.name, () => {
    const rule = {
      id: 'a', symbol: 'BTCUSDT', condition: vector.direction, target: vector.target,
      proximity: 0.005, enabled: true, cooldownHours: 4, createdAt: start + 15000,
      windowFrom: vector.windowFrom == null ? null : start + vector.windowFrom,
      lastCheckAt: vector.previous == null ? null : start + minute - 1,
      lastCheckPrice: vector.previous ?? null,
      lastFiredAt: vector.lastFire == null ? null : start + vector.lastFire,
      lastProxiedAt: vector.lastProxy == null ? null : start + vector.lastProxy
    };
    const bars = vector.bars.map(([index, high, low, close]) => ({ openTime: start + index * minute, high, low, close }));
    const result = Alerts.evaluate(rule, bars, vector.quote, start + (vector.now ?? 120000), { paused: !!vector.paused }, vector.minute ?? 720);
    assert.deepEqual(result.events.map(event => event.kind), vector.hits);
    assert.equal(result.alert.lastCheckAt, start + (vector.cursor + 1) * minute - 1);
    assert.equal(result.incomplete, !!vector.incomplete);
    for (const event of result.events) assert.equal(event.delivery, vector.silent ?? 'pending');
  });
}

test('history is newest first, deduplicated and capped at 100', () => {
  const existing = Array.from({ length: 100 }, (_, i) => ({ id: `e${i}`, at: 1000 - i }));
  const result = Alerts.mergeHistory(existing, [{ id: 'fresh', at: 1001 }, { id: 'e0', at: 1000 }]);
  assert.equal(result.length, 100);
  assert.deepEqual(result.slice(0, 2).map(item => item.id), ['fresh', 'e0']);
  assert.equal(result.at(-1).id, 'e98');
});

test('invalid quiet times are rejected before writing state', async () => {
  await assert.rejects(Alerts.updateMeta({ dndEnd: '25:00' }), /00:00–23:59/);
});

test('same symbol shares paged requests and failure preserves completed pages', async () => {
  const calls = [];
  const bar = (index) => ({ time: start / 1000 + index * 60, high: 105, low: 90, close: 95 });
  const data = await Alerts.getBars({
    async fetchKlines(symbol, interval, limit, after, end) {
      calls.push([symbol, interval, limit, after, end]);
      if (calls.length > 1) throw new Error('network down');
      return { candles: [bar(0), bar(1)] };
    }
  }, 'BTCUSDT', start, start + 3 * minute, 2);
  assert.deepEqual(calls, [
    ['BTCUSDT', '1m', 2, start, start + 3 * minute - 1],
    ['BTCUSDT', '1m', 2, start + 2 * minute, start + 3 * minute - 1]
  ]);
  assert.equal(data.length, 2);
  assert.equal(data[1].openTime, start + minute);
});

test('existing K-line requests keep their URL and time-bounded queries send milliseconds', async () => {
  const requests = [];
  const context = vm.createContext({
    fetch: async url => { requests.push(new URL(url)); return { ok: true, json: async () => [[start, '1', '2', '0.5', '1.1', '10']] }; }
  });
  vm.runInContext(await readFile(new URL('../js/api.js', import.meta.url), 'utf8'), context);
  const original = await context.API.fetchKlines('BTCUSDT', '1d', 180);
  const interval = await context.API.fetchKlines('BTCUSDT', '1m', 1000, start, start + minute - 1);
  assert.equal(requests[0].search, '?symbol=BTCUSDT&interval=1d&limit=180');
  assert.equal(requests[1].searchParams.get('startTime'), String(start));
  assert.equal(requests[1].searchParams.get('endTime'), String(start + minute - 1));
  assert.equal(original.candles[0].time, start / 1000);
  assert.equal(interval.candles[0].close, 1.1);
});
