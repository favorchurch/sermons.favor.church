import test from 'node:test';
import assert from 'node:assert/strict';
import { floatRoom, FLOAT_GAP } from '../public/assets/js/views/latest-float.js';

// Rico 12-07: the desktop Recent sermons float must never cover the Library toolbar or Add preaching.
test('floatRoom pulls the page in so it ends FLOAT_GAP left of the float', () => {
  // 1655px, layout A: the page ends at 1420, the open float starts at 1339.
  assert.equal(floatRoom(1420, 1339), 1420 - 1339 + FLOAT_GAP);
  // 1280px: page 1232, float 964.
  assert.equal(floatRoom(1232, 964), 284);
});

test('floatRoom is zero when the page already ends left of the float', () => {
  assert.equal(floatRoom(1552, 1604), 0);
  assert.equal(floatRoom(1588, 1604), 0);
});

test('floatRoom rounds up so a fractional edge never touches the float', () => {
  assert.equal(floatRoom(1000.2, 1000), 17);
});
