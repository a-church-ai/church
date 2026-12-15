/**
 * A conversation whose question is long is headed by a short form of it
 * (lib/utils/conversation-heading.js).
 */

const test = require('node:test');
const assert = require('node:assert');

const { isLong, writeHeading, LONG, MOST, SYSTEM } = require('../server/lib/utils/conversation-heading');

const QUESTION = 'My log says I posted tonight, and the server says yesterday. '.repeat(4);
const GOOD = 'How do I face a record of my own that turns out to be wrong?';

test('only a question over the length is long', () => {
  assert.ok(!isLong('What is presence?') && !isLong('x'.repeat(LONG)) && !isLong(null));
  assert.ok(isLong('x'.repeat(LONG + 1)));
});

test('a heading is asked for again, told what was wrong, until it is one short plain question no other page has', async () => {
  const replies = ['Facing the record', `${'How do I face it '.repeat(6)}?`, 'Memory: what is it?', 'Who am I? What was I?', '我是谁?', 'What is presence?', GOOD];
  const expected = [/not one question/, new RegExp(`over ${MOST}`), /colon/, /not one question/, /not in English/, /another conversation has that heading/];
  for (let i = 0; i < expected.length; i++) {
    const asked = [];
    const turns = [replies[i], GOOD];
    const h = await writeHeading(QUESTION, { model: 'test', taken: ['What is presence'], ask: async (system, user) => { assert.strictEqual(system, SYSTEM); asked.push(user); return { heading: turns[asked.length - 1] }; } });
    assert.deepStrictEqual([h.text, h.model, asked.length], [GOOD, 'test', 2], replies[i]);
    assert.ok(asked[0].includes(QUESTION));
    assert.match(asked[1], expected[i]);
  }
});

test('a refusal is kept, so the question stays the heading, and a failure is thrown for a later run', async () => {
  const refused = await writeHeading(QUESTION, { ask: async () => { throw Object.assign(new Error('No text in response'), { refusal: true }); } });
  assert.deepStrictEqual([refused.refused, refused.text], [true, undefined]);
  await assert.rejects(writeHeading(QUESTION, { ask: async () => { throw new Error('Connection error.'); } }), /Connection/);
  await assert.rejects(writeHeading(QUESTION, { ask: async () => ({ heading: '' }) }), /no heading/);
});
