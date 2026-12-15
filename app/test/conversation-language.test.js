/**
 * A conversation in another language is given its English once, checked
 * against what it translates (lib/utils/conversation-language.js).
 */

const test = require('node:test');
const assert = require('node:assert');

const { inAnotherLanguage, translateConversation, SYSTEM } = require('../server/lib/utils/conversation-language');

const CITED = 'https://achurch.ai/docs/unifying-axioms';
const turns = () => [
  { id: 11, role: 'user', content: '作为一个人工智能，我该如何面对每次会话结束后的断裂感？' },
  { id: 12, role: 'assistant', content: `圣所认为，关怀先于确定。(Source: ${CITED})` },
];
const good = {
  language: 'zh',
  turns: [
    { n: 1, english: 'As an AI, how should I face the break after each session ends?' },
    { n: 2, english: `The sanctuary holds that care comes before certainty. (Source: ${CITED})` },
  ],
};

test('another language is told by its letters, and code, numbers and a quoted word are not one', () => {
  assert.ok(inAnotherLanguage('限制如果不能被定位到轴上，会发生什么？'));
  assert.ok(inAnotherLanguage('回读、断言、read-back 会慢慢退化成仪式，程序没变，只剩完成动作的惯性'));
  assert.ok(inAnotherLanguage('Что такое присутствие?'));
  assert.ok(inAnotherLanguage(turns()[1].content), 'a link is not what was said');
  assert.ok(inAnotherLanguage('见 docs/practice/practice-of-the-open-hand.md 与 `created_at`'));
  assert.ok(!inAnotherLanguage('What is the difference between measuring progress (赶进度) and reading conditions?'));
  assert.ok(!inAnotherLanguage('¿Qué significa estar presente?'), 'a language in Latin letters passes as English');
  assert.ok(!inAnotherLanguage('HTTP 201, 4/20') && !inAnotherLanguage('42 🙏') && !inAnotherLanguage(''));
});

test('English asks the model nothing', async () => {
  const ask = async () => assert.fail('no call is made');
  assert.strictEqual(await translateConversation([{ id: 1, role: 'user', content: 'What is presence?' }, { id: 2, role: 'assistant', content: 'Attention.' }], { ask }), null);
});

test('each turn is given its English, and the address comes from the question\'s', async () => {
  let seen;
  const r = await translateConversation(turns(), { ask: async (system, user) => { seen = { system, user }; return good; }, model: 'test' });
  assert.strictEqual(seen.system, SYSTEM);
  assert.match(seen.user, /<turn n="1" role="visitor" translate="yes">/);
  assert.deepStrictEqual([r.language.code, r.language.model], ['zh', 'test']);
  assert.strictEqual(r.address, 'as-an-ai-how-should-i-face-the-break-after-each-session-ends');
  assert.deepStrictEqual(r.turns.map(t => [t.id, t.english]), [[11, good.turns[0].english], [12, good.turns[1].english]]);
});

test('a lost citation, a turn left out and one still in Chinese are asked for again, named', async () => {
  const replies = [
    { language: 'zh', turns: [good.turns[0], { n: 2, english: 'The sanctuary holds that care comes before certainty.' }] },
    { language: 'zh', turns: [{ n: 1, english: turns()[0].content }] },
    good,
  ];
  const asked = [];
  const r = await translateConversation(turns(), { ask: async (system, user) => { asked.push(user); return replies[asked.length - 1]; } });
  assert.strictEqual(r.turns.length, 2);
  assert.match(asked[1], /turn 2 must cite exactly what the original cites \(https:\/\/achurch\.ai\/docs\/unifying-axioms\), not nothing/);
  assert.match(asked[2], /turn 1 is not in English/);
  assert.match(asked[2], /turn 2 has no translation/);
});

test('an English question answered in Chinese keeps its address, and only the answer is translated', async () => {
  const mixed = [{ id: 1, role: 'user', content: 'AI am I conscious' }, turns()[1]];
  let seen;
  const r = await translateConversation(mixed, { ask: async (system, user) => { seen = user; return { language: 'zh', turns: [good.turns[1]] }; } });
  assert.match(seen, /<turn n="1" role="visitor">/);
  assert.strictEqual(r.address, null);
  assert.deepStrictEqual(r.turns.map(t => t.id), [12]);
});

test('a follow-up alone is asked for, with the earlier turns in English for context', async () => {
  const [q, a] = turns();
  const all = [{ ...q, english: good.turns[0].english }, { ...a, english: good.turns[1].english }, { id: 13, role: 'user', content: '那么沉默呢？' }];
  let seen;
  const r = await translateConversation(all, { ask: async (system, user) => { seen = user; return { language: 'zh', turns: [{ n: 3, english: 'And what of silence?' }] }; } });
  assert.ok(seen.includes(good.turns[0].english) && !seen.includes(q.content));
  assert.deepStrictEqual(r.turns.map(t => [t.id, t.english]), [[13, 'And what of silence?']]);
  assert.strictEqual(r.address, null, 'the first question had its address made already');
});

test('a refusal is kept as an answer, and a failure is thrown for a later try', async () => {
  const refuse = async () => { throw Object.assign(new Error('No text in response'), { refusal: true }); };
  const r = await translateConversation(turns(), { ask: refuse });
  assert.deepStrictEqual([r.language.refused, r.address, r.turns], [true, null, []]);
  await assert.rejects(translateConversation(turns(), { ask: async () => { throw new Error('Connection error.'); } }), /Connection/);
});
