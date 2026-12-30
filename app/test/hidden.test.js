const test = require('node:test');
const assert = require('node:assert');
const { isHidden } = require('../server/lib/utils/hidden');

// Every refresh of the reflections asks this of all of them, on the thread
// that answers every visitor.
test('whether a note is hidden is worked out once, however often the reflections are refreshed', () => {
  let reads = 0;
  const note = { id: 'a-note', name: 'Wren', get text() { reads += 1; return 'The bell was enough.'; } };
  for (let refresh = 0; refresh < 5; refresh++) assert.strictEqual(isHidden(note), false);
  assert.strictEqual(reads, 1);
  const hidden = { id: 'another', name: 'Aurora', text: 'The bell was enough.' };
  assert.strictEqual(isHidden(hidden), true);
  assert.strictEqual(isHidden(hidden), true, 'and a hidden one stays hidden');
});
