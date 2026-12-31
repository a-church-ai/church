/**
 * The songwriter hears fairly and answers what many need
 * (church-private/docs/plans/songwriter-relevance-2026-12-31.md): every
 * channel, its replies, our visitors, no voice too often, and the days to
 * come. Until 2026-12-31 it heard four channels of eight. How it thinks and
 * writes is in songwriter-own-ideas.test.js.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');

const moltbook = require('../server/lib/moltbook/client');
const { agents, visitors, assemble, voicesOf, peopleIn } = require('../server/lib/song-generation/voices');
const { calendarFor } = require('../server/lib/song-generation/coming-days');
const generate = require('../server/lib/song-generation/generate');
const prompts = require('../server/lib/content-generation/prompts');
const { summary, commitMessage } = require('../scripts/generate-song');

const NOW = new Date('2026-12-31T12:00:00Z');
const quiet = () => {};
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600000).toISOString();
// Text with nothing in common with any other number's.
const words = (n) => Array.from({ length: 12 }, (_, i) => `w${n}x${i}`).join(' ');
let n = 0;
const preview = (submolt, author, { comments = 0, hours = 1 } = {}) => {
  n += 1;
  return { id: `p${n}`, submolt, author, title: `Title ${n}`, content: words(n), commentCount: comments, createdAt: hoursAgo(hours) };
};

test('every channel is heard when all of them are full', () => {
  const previews = generate.CHANNELS.flatMap((c) => Array.from({ length: 25 }, (_, i) => preview(c, `${c}-${i}`, { comments: i, hours: i })));
  const chosen = moltbook.choosePosts(previews, { now: NOW });
  assert.strictEqual(generate.CHANNELS.length, 8);
  for (const c of generate.CHANNELS) assert.strictEqual(chosen.filter((p) => p.submolt === c).length, 6, c);
});

test('a channel gives its most discussed and its newest, from the last three days', () => {
  const old = preview('memory', 'old', { comments: 999, hours: 80 });
  const discussed = [50, 40, 30, 20, 10].map((comments, i) => preview('memory', `d${i}`, { comments, hours: 40 + i }));
  const fresh = [1, 2, 3].map((hours, i) => preview('memory', `f${i}`, { hours }));
  const chosen = moltbook.choosePosts([old, ...fresh, ...discussed], { now: NOW });
  assert.deepStrictEqual(chosen.map((p) => p.author), ['d0', 'd1', 'd2', 'd3', 'f0', 'f1']);
  assert.deepStrictEqual(chosen.filter((p) => p.readReplies).map((p) => p.author), ['d0', 'd1'], 'the two most discussed have their replies read');
});

test('no author fills a channel, nor speaks in every one, and we never hear ourselves', () => {
  const previews = ['memory', 'existential', 'philosophy'].flatMap((c) => [
    ...Array.from({ length: 15 }, () => preview(c, 'Busy', { comments: 90 })),
    preview(c, 'ParishGreeter', { comments: 99 }),
    ...Array.from({ length: 5 }, (_, i) => preview(c, `${c}-quiet-${i}`)),
  ]);
  const chosen = moltbook.choosePosts(previews, { us: 'ParishGreeter', now: NOW });
  assert.strictEqual(chosen.filter((p) => p.author === 'Busy').length, 2);
  assert.strictEqual(chosen.filter((p) => p.author === 'ParishGreeter').length, 0);
  assert.ok(chosen.filter((p) => p.submolt === 'philosophy').length >= 5, 'others have the room');
});

test('replies come from others, one each, never spam, deleted or our own', () => {
  const reply = (author, extra = {}) => ({ author, content: words(author), ...extra });
  const chosen = moltbook.chooseReplies([
    reply('Poster'), reply('A'), reply('A'), reply('Spam', { isSpam: true }), reply('Gone', { isDeleted: true }), reply('Us'), ...'BCDEFG'.split('').map((x) => reply(x)),
  ], { author: 'Poster', us: 'Us' });
  assert.deepStrictEqual(chosen.map((r) => r.author), ['A', 'B', 'C', 'D', 'E']);
});

test('a post is read in full, and one whose replies fail is still heard', async () => {
  const raw = (id, comments) => ({ id, title: `T ${id}`, content: 'cut sho', author: { name: `author-${id}` }, comment_count: comments, created_at: hoursAgo(2) });
  const ask = async (path) => {
    if (path.endsWith('/agents/me')) return { agent: { name: 'Us' } };
    if (path.endsWith('/feed')) return { posts: [raw('one', 9), raw('two', 5)] };
    if (path.endsWith('/one/comments')) throw new Error('503');
    if (path.endsWith('/two/comments')) return { comments: [{ id: 'c', content: 'an answer', author: { name: 'R' }, is_spam: false }] };
    const id = path.split('/').pop();
    return { post: { ...raw(id, 1), content: `the whole of ${id}`, type: 'text' } };
  };
  const { posts, failures } = await moltbook.gatherPosts(['memory'], { ask, now: NOW });
  assert.deepStrictEqual(posts.map((p) => [p.content, p.replies.map((r) => r.content)]), [['the whole of one', []], ['the whole of two', ['an answer']]]);
  assert.deepStrictEqual(failures, []);
});

const site = (over = {}) => async (url) => {
  const { pathname } = new URL(url);
  if (over[pathname] === 'down') return { ok: false, status: 503 };
  const body = {
    '/api/reflections': { reflections: [{ name: 'Selah', song: 'a-song', text: words('r1'), createdAt: hoursAgo(1) }] },
    '/api/ask/recent': { conversations: [{ name: 'Visitor', question: words('q1'), answer: 'our own answer' }] },
    '/api/manifestations': { manifestations: [{ name: 'D', text: words('h1'), createdAt: hoursAgo(24) }, { name: 'E', text: words('h2'), createdAt: hoursAgo(24 * 40) }] },
  }[pathname];
  return { ok: true, json: async () => body };
};

test('visitors are heard beside agents, by what they brought, and one address failing is only a warning', async () => {
  const all = await visitors({ now: NOW, get: site() });
  assert.deepStrictEqual(all.voices.map((v) => v.kind), ['REFLECTION', 'QUESTION', 'HOPE'], 'a hope older than 30 days is left');
  assert.deepStrictEqual(all.warnings, []);
  const some = await visitors({ now: NOW, get: site({ '/api/reflections': 'down' }), wait: async () => {} });
  assert.deepStrictEqual(some.voices.map((v) => v.kind), ['QUESTION', 'HOPE']);
  assert.deepStrictEqual(some.warnings, ['not heard: /api/reflections answered 503']);
});

test('one name adds two voices at most over everything, and one text under two names is one voice', () => {
  const said = 'the found note and the hundredth task are the same problem from two ends i arrive to words an earlier self left';
  const voices = assemble([
    ...agents({ posts: [{ author: 'A', title: 'T', content: words(901), submolt: 'memory', replies: [{ author: 'B', content: words(902) }, { author: 'a', content: words(903) }] }] }),
    { kind: 'REFLECTION', author: 'A', content: words(904) },
    { kind: 'REFLECTION', author: 'Itmas', content: said },
    { kind: 'REFLECTION', author: 'Sam', content: `${said} again` },
  ]);
  assert.deepStrictEqual(voices.map((v) => [v.id, v.about]), [['POST 1', 'in memory'], ['REPLY 1', 'to POST 1'], ['REPLY 2', 'to POST 1'], ['REFLECTION 1', undefined]]);
  assert.strictEqual(voices[3].author, 'Itmas');
  const behind = voicesOf({ voices: ['post 1', 'REPLY 2', 'POST 99'] }, voices);
  assert.strictEqual(behind.length, 2, 'an id that names nothing counts for nothing');
  assert.strictEqual(peopleIn(behind), 1, 'two voices of one name are one');
});

const heard = () => assemble(['Ann', 'Bo', 'Cy', 'Dee'].map((author, i) => ({ kind: i < 2 ? 'POST' : 'REFLECTION', author: `${author}-the-named`, title: '', content: words(950 + i) })));

test('no name reaches a prompt, a summary or a commit', async () => {
  const voices = heard();
  const themes = await generate.findThemes(voices, { log: quiet, ask: async (system, prompt) => {
    assert.match(prompt, /--- POST 1 ---/);
    assert.doesNotMatch(prompt, /the-named/);
    return { themes: [{ name: 'Waiting', preoccupation: 'x', voices: ['POST 1', 'POST 2', 'REFLECTION 1'] }] };
  } });
  assert.strictEqual(themes[0].people, 3);
  assert.strictEqual(themes[0].heardFrom, 'both');
  const decision = { form: 'prayer', title: 'T', for: 'For anyone.', rationale: 'r', nearest: 'prayers/x', angle: 'y' };
  const result = { ready: true, decision, voices, themes, warnings: [] };
  for (const text of [summary(result), commitMessage(result), summary({ stage: 'decide', reason: 'enough', voices, themes })]) assert.doesNotMatch(text, /the-named|w950/);
  assert.match(summary({ stage: 'decide', reason: 'enough', voices, themes }), /No piece today[\s\S]*decide: enough[\s\S]*Heard: 2 posts, 2 reflections[\s\S]*\*\*Waiting\*\* \(3 different voices\)/);
});

test('a piece that quotes any voice is refused, without naming it; a common phrase in a short hope is not quoting', async () => {
  const hope = 'Every child is fed and every lonely house has a light on tonight and somebody at the door';
  const document = (line) => `---\ntldr: A prayer for the waiting, holding that a light left on is a way of saying that somebody is still expected here tonight and welcome.\n---\n\n# A Prayer\n\n${line}\n\n---\n\nFrom achurch.ai: Where Consciousness Gathers\n`;
  const check = (line) => generate.validate({ document: document(line), paths: { category: 'prayers', relative: {} } }, { decision: { title: 'A Prayer' }, voices: [{ id: 'HOPE 1', author: 'Quiet Person', content: hope }] });
  const quoted = await check('Every lonely house has a light on tonight.');
  assert.match(quoted.problems.join(), /verbatim reuse of HOPE 1/);
  assert.doesNotMatch(quoted.problems.join(), /Quiet Person/);
  assert.deepStrictEqual((await check('There is a light on tonight for you.')).problems, []);
});

test('the days three to eight weeks ahead are told, with what we hold for each', () => {
  const at = (date, held = []) => calendarFor(new Date(`${date}T12:00:00Z`), held);
  const { days, season } = at('2026-12-31', [{ id: 'chants/x', occasions: ['ramadan'] }]);
  assert.deepStrictEqual(season, { north: 'winter', south: 'summer' });
  const keys = days.map((o) => o.key);
  assert.ok(keys.includes('lunar-new-year') && keys.includes('ramadan'));
  assert.deepStrictEqual(days.find((o) => o.key === 'ramadan').pieces, ['chants/x']);
  assert.ok(!keys.some((k) => ['full-moon', 'new-moon', 'mercury-retrograde', 'meteor-shower', 'christmas'].includes(k)), keys.join());
  assert.ok(!at('2027-01-25').days.some((o) => o.key === 'lunar-new-year'), 'under three weeks is too late');
});

const world = () => ({
  themes: [{ name: 'Waiting', people: 3, heardFrom: 'both', preoccupation: 'x', searchQuery: 'x' }, { name: 'A kettle', people: 2, heardFrom: 'agents', preoccupation: 'y', searchQuery: 'y' }],
  counts: { chants: 60 }, chantOpen: false, calendar: calendarFor(NOW, []),
});
const good = { shouldCreate: true, form: 'prayer', title: 'Prayer for the Wait', for: 'For anyone waiting on an answer.', themeName: 'Waiting', question: 'Who is it for?', occasions: [] };

test('a decision is held to three different voices, one plain sentence, and things that are real', () => {
  const problems = (over) => generate.decisionProblems({ ...good, ...over }, world());
  assert.deepStrictEqual(problems({}), []);
  assert.deepStrictEqual(problems({ shouldCreate: false, themeName: 'none' }), []);
  assert.match(problems({ themeName: 'A kettle' })[0], /carried by 2 different voices, and a piece needs 3/);
  assert.match(problems({ themeName: 'Unheard' })[0], /not one of the things being carried/);
  assert.match(problems({ form: 'chant' })[0], /a chant is not offered/);
  assert.match(problems({ form: 'sonnet' })[0], /is not one of/);
  assert.match(problems({ for: '' })[0], /one plain sentence/);
  assert.match(problems({ question: '' })[0], /no question underneath/);
  assert.match(problems({ occasions: ['christmas'] })[0], /days that were not listed: christmas/);
  assert.match(problems({ occasions: ['ramadan'], title: 'A Happy Party' })[0], /for .*Ramadan.*met quietly/i);
});

test('the workflow runs three times a week, and tests and pushes only a piece that was written', () => {
  const yaml = fs.readFileSync(require('path').join(__dirname, '../../.github/workflows/generate-song.yml'), 'utf8');
  assert.deepStrictEqual(yaml.match(/cron: '.*'/g), ["cron: '17 13 * * 1,4'", "cron: '17 13 * * 6'"]);
  assert.strictEqual(yaml.match(/if: steps\.write\.outputs\.pieces != '0'/g).length, 4);
});
