import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const STORE = require('../js/store.js');

/** Map 模拟的 localStorage（getItem/setItem/removeItem 接口） */
class MapStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

/** 一切读写都抛异常的 storage（模拟隐私模式 / 配额满） */
class BrokenStorage {
  getItem() { throw new Error('denied'); }
  setItem() { throw new Error('quota'); }
  removeItem() { throw new Error('denied'); }
}

test('appearance is independent of existing market preferences', () => {
  STORE._backend = new MapStorage();
  STORE.set('colorScheme', 'green-up');
  STORE.set('watchlist', ['ETHUSDT']);
  assert.equal(STORE.get('appearance'), 'glass');
  STORE.set('appearance', 'classic');
  assert.equal(STORE.get('appearance'), 'classic');
  assert.equal(STORE.get('colorScheme'), 'green-up');
  assert.deepEqual(STORE.get('watchlist'), ['ETHUSDT']);
  STORE.reset();
  assert.equal(STORE.get('appearance'), 'glass');
});

test('set/get round-trip via injected backend', () => {
  const backend = new MapStorage();
  STORE._backend = backend;
  STORE.set('watchlist', ['BTCUSDT', 'ETHUSDT']);
  assert.deepEqual(STORE.get('watchlist'), ['BTCUSDT', 'ETHUSDT']);
  // 真的写进了 backend（JSON 字符串形态）
  assert.equal(JSON.parse(backend.getItem('watchlist')).length, 2);
});

test('get returns built-in defaults on empty storage', () => {
  STORE._backend = new MapStorage();
  STORE.reset();
  assert.deepEqual(STORE.get('watchlist'), ['BTCUSDT', 'ETHUSDT', 'BNBUSDT']);
  assert.deepEqual(STORE.get('indicatorCfg'), { main: 'MA', subs: ['VOL'] });
  assert.equal(STORE.get('colorScheme'), 'red-up');
});

test('get prefers caller default over built-in', () => {
  STORE._backend = new MapStorage();
  STORE.reset();
  assert.deepEqual(STORE.get('watchlist', ['XUSDT']), ['XUSDT']);
  assert.equal(STORE.get('colorScheme', 'green-up'), 'green-up');
});

test('corrupt JSON in backend -> default, never throws', () => {
  const backend = new MapStorage();
  STORE._backend = backend;
  STORE.set('watchlist', ['BTCUSDT']);
  // 绕过 STORE，直接污染原始存储
  backend.setItem('watchlist', '{oops not json');
  assert.deepEqual(STORE.get('watchlist'), ['BTCUSDT', 'ETHUSDT', 'BNBUSDT']);
  assert.equal(STORE.get('colorScheme', 'green-up'), 'green-up');
});

test('reset clears persisted values back to defaults', () => {
  const backend = new MapStorage();
  STORE._backend = backend;
  STORE.set('watchlist', ['SOLUSDT']);
  STORE.set('colorScheme', 'green-up');
  STORE.reset();
  assert.deepEqual(STORE.get('watchlist'), ['BTCUSDT', 'ETHUSDT', 'BNBUSDT']);
  assert.equal(STORE.get('colorScheme'), 'red-up');
  assert.deepEqual(STORE.get('indicatorCfg'), { main: 'MA', subs: ['VOL'] });
});

test('storage that throws -> silent in-memory fallback, no throw', () => {
  STORE._backend = new BrokenStorage();
  STORE.set('watchlist', ['SOLUSDT']);
  assert.deepEqual(STORE.get('watchlist'), ['SOLUSDT']);
  STORE.set('indicatorCfg', { main: 'EMA', subs: ['MACD'] });
  assert.deepEqual(STORE.get('indicatorCfg'), { main: 'EMA', subs: ['MACD'] });
  STORE.reset(); // reset 也不得抛
  assert.deepEqual(STORE.get('watchlist'), ['BTCUSDT', 'ETHUSDT', 'BNBUSDT']);
});

test('set(key, undefined) removes the key and reports failure', () => {
  const backend = new MapStorage();
  STORE._backend = backend;
  STORE.set('watchlist', ['SOLUSDT']);
  assert.equal(STORE.set('watchlist', undefined), false);
  assert.equal(backend.getItem('watchlist'), null); // 不写脏值 "undefined"
  assert.deepEqual(STORE.get('watchlist'), ['BTCUSDT', 'ETHUSDT', 'BNBUSDT']);
});

test('default backend works in node (no localStorage) without throwing', () => {
  STORE._backend = STORE._defaultBackend();
  STORE.reset();
  assert.deepEqual(STORE.get('watchlist'), ['BTCUSDT', 'ETHUSDT', 'BNBUSDT']);
  STORE.set('colorScheme', 'green-up');
  assert.equal(STORE.get('colorScheme'), 'green-up');
});
