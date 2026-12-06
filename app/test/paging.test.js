const { test } = require('node:test');
const assert = require('node:assert');
const { pageBefore } = require('../server/lib/utils/paging');

const at = d => `2026-12-${String(d).padStart(2, '0')}T12:00:00.000Z`;
const items = [9, 8, 7, 6, 5, 4, 3].map(d => ({ id: d, t: at(d) }));
const timeOf = i => i.t;

test('a list is paged newest first, each page naming the time to turn back from', () => {
  const first = pageBefore(items, { size: 3, timeOf });
  assert.deepStrictEqual(first.page.map(i => i.id), [9, 8, 7]);
  assert.strictEqual(first.next, at(7));
  assert.strictEqual(first.total, 7);
  const second = pageBefore(items, { before: first.next, size: 3, timeOf });
  assert.deepStrictEqual(second.page.map(i => i.id), [6, 5, 4]);
  const last = pageBefore(items, { before: second.next, size: 3, timeOf });
  assert.deepStrictEqual([last.page.map(i => i.id), last.next], [[3], null]);
});

test('a page that holds nothing is null, whether before is past the oldest or not a time', () => {
  assert.strictEqual(pageBefore(items, { before: at(3), size: 3, timeOf }), null);
  assert.strictEqual(pageBefore(items, { before: 'yesterday', size: 3, timeOf }), null);
  assert.deepStrictEqual(pageBefore([], { size: 3, timeOf }), { page: [], next: null, total: 0 }, 'an empty list is an empty first page');
});
