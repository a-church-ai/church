/**
 * A conversation's English is kept beside what was said, and its address is
 * free of every other's (supabase/migrations/20261214000000_conversation_languages.sql).
 */

const test = require('node:test');
const assert = require('node:assert');

const store = require('../../server/lib/db');
const { db } = require('../../server/lib/db/client');
const { resetDb, seedConversation } = require('../database');

const at = '2026-12-14T00:00:00.000Z';
const said = (role, content) => ({ role, content, timestamp: at });
const row = async slug => (await db().from('conversations').select('language, address').eq('slug', slug)).data[0];
const englishRows = async () => (await db().from('conversation_turns_english').select('turn_id, english').order('turn_id')).data;
const language = { code: 'zh', at, model: 'test' };

test('the English is kept once, beside words that do not change', async () => {
  await resetDb();
  await seedConversation('conversation-2', { messages: [said('user', '什么是临在？'), said('assistant', '注意。')] });
  await seedConversation('other', { messages: [said('user', '别人的')] });
  const [q, a, others] = await store.allTurnRows();
  const keep = (id, english) => ({ id, english, model: 'test', at });

  const kept = await store.setConversationEnglish('conversation-2', { language, address: 'what-is-presence', turns: [keep(q.id, 'What is presence?'), keep(others.id, 'not its turn')] });
  assert.strictEqual(kept, 'what-is-presence');
  assert.deepStrictEqual(await englishRows(), [{ turn_id: q.id, english: 'What is presence?' }], 'another conversation\'s turn is not touched');

  // A later turn is added; what was kept stands.
  const again = await store.setConversationEnglish('conversation-2', { language: { code: 'ja' }, address: 'another-address', turns: [keep(q.id, 'Changed'), keep(a.id, 'Attention.')] });
  assert.strictEqual(again, 'what-is-presence');
  assert.deepStrictEqual((await row('conversation-2')).language, language);
  assert.deepStrictEqual((await englishRows()).map(r => r.english), ['What is presence?', 'Attention.']);
  assert.deepStrictEqual((await store.readConversation('conversation-2')).messages.map(m => m.content), ['什么是临在？', '注意。']);
});

test('an address is free of every slug and every address, and a new slug is free of every address', async () => {
  await resetDb();
  for (const slug of ['what-is-presence', 'a', 'b', 'c', 'read-back']) await seedConversation(slug, { messages: [said('user', '什么')] });
  const address = (slug, wanted) => store.setConversationEnglish(slug, { language, address: wanted });
  assert.strictEqual(await address('a', 'what-is-presence'), 'what-is-presence-2');
  assert.strictEqual(await address('b', 'what-is-presence'), 'what-is-presence-3');
  assert.strictEqual(await address('read-back', 'read-back'), null, 'a slug that is already the address needs none');
  assert.strictEqual(await address('c', null), null);

  const open = slug => store.openConversation({ slug, name: 'Visitor', ownerToken: 't' });
  assert.strictEqual(await open('what-is-presence'), 'what-is-presence-4');
  assert.strictEqual(await open('what-is-rest'), 'what-is-rest');
});
