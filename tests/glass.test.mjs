import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
test('only the foreground control owns the lens', () => {
  const { target } = require('../js/glass.js');
  assert.equal(target('glass', 'save', 'more', 'nav'), 'save');
  assert.equal(target('glass', null, 'more', 'nav'), 'more');
  assert.equal(target('glass', null, null, 'nav'), 'nav');
  assert.equal(target('classic', 'save', 'more', 'nav'), null);
});

test('inactive surfaces do not draw', () => {
  const { canDraw } = require('../js/glass.js');
  assert.equal(canDraw(true, true, true, true), true);
  for (let i = 0; i < 4; i++) {
    assert.equal(canDraw(...[0, 1, 2, 3].map(j => j !== i)), false);
  }
});
