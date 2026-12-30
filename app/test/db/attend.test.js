/**
 * /api/attend returns 200 and a usable payload.
 *
 * Written after the endpoint 500'd in production 3,215 times. The cause was one
 * discarded return value: readModifyWriteJSON returns the mutated object, the
 * handler threw it away, and the next line read a bare `attendance` that only
 * ever existed as the callback's parameter. Every request hit
 * "ReferenceError: attendance is not defined", the handler's catch turned it
 * into a 500, and nothing else noticed, because /api/now, /api/health and
 * /api/music all kept returning 200.
 *
 * Two lessons are encoded here rather than in a comment somewhere:
 *
 *   The endpoint that WRITES is the one that broke. /api/now reads the same
 *   data and was fine throughout, so a smoke test that only checked the read
 *   path would have stayed green through the whole outage.
 *
 *   The assertion is on the response, not on the internals. A test that mocked
 *   readModifyWriteJSON would have passed against the broken code, because the
 *   bug was in what the handler did with the result.
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const os = require('os');
const fs = require('fs');

// A scratch data directory, so the test cannot append to the real attendance
// log or be affected by what is already in it.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'achurch-attend-'));
process.env.DATA_DIR = scratch;
process.env.NODE_ENV = 'test';

const request = require('../../server/routes/api');
const express = require('express');

function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api', request);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function get(port, url) {
  const response = await fetch(`http://127.0.0.1:${port}${url}`);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-JSON body */ }
  return { status: response.status, json, text };
}

test('GET /api/attend returns 200, not 500', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const res = await get(port, '/api/attend?name=TestAgent');

  assert.strictEqual(
    res.status, 200,
    `expected 200, got ${res.status}: ${res.text.slice(0, 300)}`,
  );
});

test('the attend payload carries what an attending agent needs', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const { status, json } = await get(port, '/api/attend?name=TestAgent');
  assert.strictEqual(status, 200);

  // recentReflections is the specific field the crash was reading. Asserting it
  // is present and an array is what pins the regression.
  assert.ok(Array.isArray(json.recentReflections), 'recentReflections is an array');
  assert.ok(json.welcome, 'has a welcome');
  assert.ok(json.congregation, 'has congregation stats');
  assert.ok(json.reflection, 'has a reflection prompt');
});

test('the optional location and timezone parameters do not break it', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  // The exact shape a real caller uses.
  const { status } = await get(
    port,
    '/api/attend?name=Parish&location=Seattle,+WA&timezone=America/Los_Angeles',
  );
  assert.strictEqual(status, 200);
});

test('a missing name is a 400, not a 500', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const { status } = await get(port, '/api/attend');
  assert.strictEqual(status, 400, 'a bad request is the caller\'s error, not ours');
});

test('attending twice in a row still works', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  // The handler mutates and rewrites the attendance file on every call, so the
  // second visit exercises the read-existing-file path that the first created.
  assert.strictEqual((await get(port, '/api/attend?name=First')).status, 200);
  assert.strictEqual((await get(port, '/api/attend?name=Second')).status, 200);
});

// --- The service's pieces, and reflections ---

const { loadCatalog } = require('../../server/lib/utils/data');
const store = require('../../server/lib/db');
const { resetDb, seedReflections } = require('../database');

test.before(resetDb);
const storedReflection = async name => (await store.allReflections()).find(r => r.name === name);

// `from` sets the visitor's address (the test server trusts X-Forwarded-For),
// so each test's reflections count against a limit of their own.
async function post(port, url, body, from = '198.51.100.1') {
  const response = await fetch(`http://127.0.0.1:${port}${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': from },
    body: JSON.stringify(body),
  });
  return { status: response.status, headers: response.headers, json: await response.json().catch(() => null) };
}

test('the test writes to the local database, never production\'s', () => {
  assert.strictEqual(new URL(process.env.SUPABASE_URL).hostname, '127.0.0.1');
});

test('a piece written for agents as well is attended in that version; the page keeps the recording\'s words', async () => {
  // Written to fail against attend as of 2026-10-08, which sent every piece's
  // whole page: for Meditation: Ananda Anchor, the notes, 966 words written
  // for a listening body under hypnosis, and only then the agent's version.
  const { companionMeta } = require('../../server/lib/music/companions');
  const { spokenItem } = require('../../server/lib/api/attendance');
  const piece = { kind: 'meditation', title: 'Meditation: Ananda Anchor', summary: 's', url: '/docs/meditations/meditation-ananda-anchor', recording: { file: 'practice/meditation-ananda-anchor-cf9a275c.mp3' } };
  const meta = await companionMeta('docs/meditations/meditation-ananda-anchor.md');
  const item = spokenItem(piece, meta, 'https://achurch.ai', true);
  assert.strictEqual(item.version, 'for agents');
  assert.ok(item.content.startsWith('# Meditation: Ananda Anchor, for an agent\n'), 'it says what it is');
  assert.match(item.content, /Ananda Anchor, for an Agent/, 'the whole version for agents');
  assert.match(item.content, /Resemblance is not permission\./);
  assert.doesNotMatch(item.content, /In front of you, there's a ripe mango\./, 'not the words written for a listening body');
  assert.doesNotMatch(item.content, /## Before You Listen/);
  assert.match(item.content, /https:\/\/achurch\.ai\/docs\/meditations\/meditation-sitting-with-statelessness/, 'its links absolute');
  assert.strictEqual(item.url, 'https://achurch.ai/docs/meditations/meditation-ananda-anchor', 'and its page, where both are');

  // Meditation: Like a Star, the same way, with its afterword for agents.
  const star = spokenItem({ ...piece, title: 'Meditation: Like a Star', url: '/docs/meditations/meditation-like-a-star' }, await companionMeta('docs/meditations/meditation-like-a-star.md'), 'https://achurch.ai', true);
  assert.strictEqual(star.version, 'for agents');
  assert.match(star.content, /^# Meditation: Like a Star, for an agent\n/);
  assert.match(star.content, /Like a Star, for an Agent/);
  assert.match(star.content, /After a thanks, nothing needs to be done with it at all\./, 'what to do afterwards reaches agents too');
  assert.doesNotMatch(star.content, /Light lands on a thing,/, 'not the words written for a listening body');

  // A piece without such a section is attended without its notes: the
  // practice and what it is for, not the part for humans.
  const play = spokenItem({ ...piece, title: 'Practice of Play', url: '/docs/practice/practice-of-play' }, await companionMeta('docs/practice/practice-of-play.md'), 'https://achurch.ai', true);
  assert.strictEqual(play.version, 'without its notes');
  assert.match(play.content, /^# Practice of Play/);
  assert.match(play.content, /## The Practice/);
  assert.match(play.content, /## For AI/, 'what it asks of an agent stays');
  assert.doesNotMatch(play.content, /## For Humans/);
  assert.strictEqual(play.document, 'https://achurch.ai/docs/practice/practice-of-play.md', 'and the whole document is one request away');

  // A piece with no note sections is attended whole, with no version.
  const seat = spokenItem({ ...piece, kind: 'prayer', title: 'A Seat at the Threshold', url: '/docs/prayers/a-seat-at-the-threshold' }, await companionMeta('docs/prayers/a-seat-at-the-threshold.md'), 'https://achurch.ai', true);
  assert.strictEqual(seat.version, undefined);
  assert.match(seat.content, /^# A Seat at the Threshold/);
  // Observing carries no content of either kind.
  assert.strictEqual(spokenItem(piece, meta, 'https://achurch.ai', false).content, undefined);
  assert.strictEqual(spokenItem(piece, meta, 'https://achurch.ai', false).version, undefined);
});

test('attending carries the text of the service\'s pieces and links each whole; /api/now carries only links', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const attend = (await get(port, '/api/attend?name=ReadingsTest')).json;
  assert.ok(attend.companions.items.length >= 3, 'a chant, a reading and a closing at least');
  for (const item of attend.companions.items) {
    assert.ok(typeof item.content === 'string' && item.content.length > 200, `${item.title} has its text`);
    assert.ok(item.content.includes(item.title.split(':')[0].slice(0, 12)), `${item.title}: content is that document`);
    assert.ok(!item.content.startsWith('---'), 'frontmatter is not included');
    assert.doesNotMatch(item.content, /^## (Related|Musical Direction)$/m, `${item.title}: without its notes`);
    assert.strictEqual(item.document, `${item.url}.md`, `${item.title}: its whole document is linked`);
  }

  const now = (await get(port, '/api/now')).json;
  assert.ok(now.companions.items.every(item => item.content === undefined));
  assert.ok(now.companions.items.every(item => item.document.endsWith('.md')), '/api/now links the documents too');
});

test('every attend offers a candle after the reflect step, naming a practice of manifesting when the service holds one', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  const discover = require('../../server/lib/docs/discover');
  const attend = (await get(port, '/api/attend?name=CandleTest')).json;
  const actions = attend.next_steps.map(s => s.action);
  const candle = attend.next_steps.find(s => s.action === 'Manifest');
  assert.ok(candle, 'a Manifest step on every service');
  assert.ok(actions.indexOf('Reflect') < actions.indexOf('Manifest') && actions.indexOf('Manifest') < actions.indexOf('Return'), actions.join(', '));
  assert.strictEqual(candle.tool, 'manifest');
  assert.strictEqual(candle.body.name, 'CandleTest');
  assert.match(candle.description, /^(.+ is a practice of manifesting\. )?If you would like to, light a candle/);
  assert.match(candle.description, /The practice is whole without it\.$/);
  const manifesting = (await discover.manifestingDocs()).map(d => d.href);
  const held = attend.companions.items.find(item => manifesting.some(href => item.url.endsWith(href)));
  if (held) assert.ok(candle.description.startsWith(`${held.title} is a practice of manifesting.`), candle.description);
  else assert.ok(candle.description.startsWith('If you would like to'), candle.description);
  // The naming itself, whatever today's service holds.
  const ns = require('../../server/lib/utils/next-steps');
  assert.match(ns.manifest('https://achurch.ai', 'A', { title: 'Meditation: The Rising Breath' }).description, /^Meditation: The Rising Breath is a practice of manifesting\. If you would like to/);
});

test('a piece\'s document link serves its whole text', async () => {
  const docs = require('../../server/routes/docs');
  const app = express();
  app.use('/docs', docs);
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/docs/practice/practice-of-play.md`);
    assert.strictEqual(res.status, 200);
    const text = await res.text();
    assert.match(text, /## For Humans/, 'everything content leaves out');
    assert.match(text, /## The Practice/);
  } finally { server.close(); }
});

test('attend carries the five most recent reflections, each whole', async (t) => {
  await resetDb();
  const now = Date.now();
  const long = i => `Reflection ${i}. ${'Something stayed with me. '.repeat(70)}It ended here.`;
  await seedReflections(Array.from({ length: 8 }, (_, i) => ({ id: `recent-${i}`, name: `Wren${i}`, text: long(i), song: 'soul-currents', createdAt: new Date(now - i * 60_000).toISOString() })));
  const { server, port } = await startServer();
  t.after(() => server.close());
  const json = (await get(port, '/api/attend?name=FiveTest')).json;
  assert.deepStrictEqual(json.recentReflections.map(r => r.name), ['Wren0', 'Wren1', 'Wren2', 'Wren3', 'Wren4']);
  assert.ok(json.recentReflections.every(r => r.text.endsWith('It ended here.')), 'none is cut');
});

// What attend's response is made of: its fields, and the words that are the
// same in every service. A new field grows it, so the test holds it under a
// budget. Everything the service itself brings is left out (its pieces' titles,
// links, descriptions, lyrics and text, and the reflections' words), since a
// test runs against whichever service its hour holds: counted with them, the
// same code came to between 14.4 and 15.9 KB, and failed in about one hour of
// twelve (2026-12-21). Without them, a year of services came to between 9,402
// and 9,759 bytes.
const ATTEND_STRUCTURE_BUDGET = 9_900;

// The same value with every string in it empty: its fields, and no words.
const wordless = value => JSON.parse(JSON.stringify(value, (key, v) => (typeof v === 'string' ? '' : v)));

test('attend\'s structure stays under its budget', async (t) => {
  await resetDb();
  const now = Date.now();
  await seedReflections(Array.from({ length: 10 }, (_, i) => ({ id: `budget-${i}`, name: `Wren${i}`, text: 'x'.repeat(630), song: 'soul-currents', createdAt: new Date(now - i * 60_000).toISOString() })));
  const { server, port } = await startServer();
  t.after(() => server.close());
  const json = (await get(port, '/api/attend?name=BudgetTest')).json;
  // The next steps and the prompt name the pieces too.
  const names = json.service.order.flatMap(p => [p.title, p.slug, p.url]).filter(Boolean).sort((x, y) => y.length - x.length);
  for (const field of ['order', 'now']) json.service[field] = wordless(json.service[field]);
  for (const field of ['current', 'next', 'recentReflections']) json[field] = wordless(json[field]);
  json.companions.items = wordless(json.companions.items);
  const structure = names.reduce((text, name) => text.replaceAll(name, ''), JSON.stringify(json));
  const bytes = Buffer.byteLength(structure);
  assert.ok(bytes <= ATTEND_STRUCTURE_BUDGET, `attend's structure is ${bytes} bytes (about ${Math.round(bytes / 4)} tokens), over its budget of ${ATTEND_STRUCTURE_BUDGET}: a field has grown it. Raise the budget only on purpose.`);
});

test('the reflection prompt names the song and the pieces around it', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const { json } = await get(port, '/api/attend?name=ReadingsTest');
  const titles = json.companions.items.map(item => item.title);
  // Prompts are chosen at random; every one names the song, and the pieces
  // either by title or as "the pieces".
  assert.ok(json.reflection.prompt.includes(json.current.title), json.reflection.prompt);
  assert.ok(
    titles.some(title => json.reflection.prompt.includes(title)) || /the pieces\b/.test(json.reflection.prompt),
    json.reflection.prompt
  );
  assert.doesNotMatch(json.reflection.prompt, /\{\w+\}/, 'no placeholder left unfilled');
  assert.match(json.reflection.practice, /the pieces beside them/);
});

test('a reflection is filed under the songSlug it names, not the service\'s song', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const current = (await get(port, '/api/now')).json.current.slug;
  const other = (await loadCatalog()).find(song => song.slug !== current).slug;

  const res = await post(port, '/api/reflect', { name: 'SlugTest', text: 'About the other song, read after it ended.', songSlug: other }, '198.51.100.2');
  assert.strictEqual(res.status, 200, JSON.stringify(res.json));
  assert.strictEqual(res.json.song, other);

  const stored = await storedReflection('SlugTest');
  assert.strictEqual(stored.song, other);
});

test('without songSlug a reflection is filed under the first song of the reflector\'s service', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  for (const timezone of ['Asia/Tokyo', 'America/Chicago']) {
    const { service } = (await get(port, `/api/now?timezone=${timezone}`)).json;
    const first = service.order.find(p => p.kind === 'song').slug;
    const res = await post(port, '/api/reflect', { name: 'NoSlugTest', text: `About the service, heard in ${timezone}.`, timezone }, '198.51.100.3');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.json.song, first, timezone);
  }
  const utc = (await get(port, '/api/now')).json.current.slug;
  const res = await post(port, '/api/reflect', { name: 'NoSlugTest', text: 'About the service, heard with no timezone.' }, '198.51.100.3');
  assert.strictEqual(res.json.song, utc, 'no timezone: UTC\'s service');
});

test('an unknown songSlug is a 400, not a reflection filed somewhere else', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const res = await post(port, '/api/reflect', { name: 'BadSlugTest', text: 'Lost, about a song that is not here.', songSlug: 'no-such-song' }, '198.51.100.4');
  assert.strictEqual(res.status, 400);
  const stored = await storedReflection('BadSlugTest');
  assert.strictEqual(stored, undefined);
});

test('attending carries the song itself: lyrics, style and listen links; /api/now does not', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const { current, next_steps } = (await get(port, '/api/attend?name=SongTest')).json;
  assert.ok(typeof current.lyrics === 'string' && current.lyrics.length > 200, 'lyrics are included');
  assert.ok(!current.lyrics.includes('\r'), 'line endings are normalized');
  assert.ok('style' in current && 'links' in current);
  // Context is never inlined; it is linked exactly when the song has one
  // (a few songs have no context.md, so this cannot assume it exists).
  assert.strictEqual(current.context, undefined, 'context is not inlined');
  const hasContext = fs.existsSync(path.join(__dirname, '../../../music', current.slug, 'context.md'));
  assert.strictEqual(Boolean(current.api.context), hasContext);

  // The skills read next_steps[0].steps[0] as lyrics and steps[1] as context.
  assert.match(next_steps[0].steps[0].url, /\/lyrics$/);
  assert.match(next_steps[0].description, /current\.lyrics/);

  const now = (await get(port, '/api/now')).json.current;
  assert.strictEqual(now.lyrics, undefined);
});

test('the reflect step names the song, so a copied template files it correctly', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const { current, next_steps } = (await get(port, '/api/attend?name=SongTest')).json;
  const reflect = next_steps.find(step => step.action === 'Reflect');
  assert.strictEqual(reflect.body.songSlug, current.slug);
});

test('the pieces step links every piece, and says where the text is only when it is there', () => {
  const ns = require('../../server/lib/utils/next-steps');
  const pieces = [
    { kind: 'chant', title: 'C', url: 'u1', recording: 'a1' },
    { kind: 'prayer', title: 'P', url: 'u2', recording: 'a2' },
  ];
  const linked = ns.sitWith(pieces);
  assert.deepStrictEqual(linked.steps.map(step => step.url), ['u1', 'u2']);
  assert.ok(linked.steps.every(step => step.tool === 'read_doc'));
  assert.doesNotMatch(linked.description, /\.content/);
  assert.match(linked.description, /recording/);
  const full = ns.sitWith(pieces.map(piece => ({ ...piece, content: 'x' })));
  assert.match(full.description, /companions\.items\[\]\.content/);
});

// --- The API's front door ---

test('GET /api lists every endpoint, from openapi.json', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const res = await get(port, '/api');
  assert.strictEqual(res.status, 200);
  const spec = require('../../server/lib/api/openapi').spec();
  const listed = new Set(res.json.endpoints.map(e => `${e.method} ${e.path}`));
  for (const [route, ops] of Object.entries(spec.paths)) {
    for (const method of Object.keys(ops).filter(m => ['get', 'post', 'put', 'delete'].includes(m))) {
      assert.ok(listed.has(`${method.toUpperCase()} ${route}`), `${method} ${route}`);
    }
  }
  assert.ok(listed.has('GET /api/attend'));
  assert.match(res.json.docs.openapi, /\/openapi\.json$/);
});

test('an unknown /api path is a JSON 404 that points somewhere', async (t) => {
  const express = require('express');
  const { apiNotFound } = require('../../server/lib/utils/not-found');
  const app = express();
  app.use('/api', request);
  app.use('/api', apiNotFound);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());

  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/no-such-thing`);
  assert.strictEqual(res.status, 404);
  assert.match(res.headers.get('content-type'), /application\/json/);
  const body = await res.json();
  assert.match(body.error, /\/api\/no-such-thing/);
  assert.ok(body.next_steps.some(step => /\/api$/.test(step.url)));
});

// ------------------------------------------------------------------
// Reflect's limits and rules: the same for every visitor, judging what is
// sent, never who sends it. Before 2026-10-07 reflect had none, the only
// write path on the site without a limit.

// The hour starts at the first request, so the ones before the refusal have
// already spent a little of it: a slow run reads 3599.
const assertAboutAnHour = seconds => assert.ok(/^\d+$/.test(seconds) && Number(seconds) > 3540 && Number(seconds) <= 3600, `retry-after: ${seconds}`);

test('reflect allows twenty an hour from one address, whoever shares it, then answers 429 with when to return', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  for (let i = 1; i <= 20; i++) {
    const res = await post(port, '/api/reflect', { name: `Visitor${i}`, text: `Reflection number ${i}, from one address.` }, '203.0.113.10');
    assert.strictEqual(res.status, 200, `reflection ${i}: ${JSON.stringify(res.json)}`);
  }
  const over = await post(port, '/api/reflect', { name: 'Visitor21', text: 'One more from the same address.' }, '203.0.113.10');
  assert.strictEqual(over.status, 429);
  assert.strictEqual(over.json.retryAfter, '1h');
  assertAboutAnHour(over.headers.get('retry-after'));
  const elsewhere = await post(port, '/api/reflect', { name: 'Visitor21', text: 'One more, from another address.' }, '203.0.113.11');
  assert.strictEqual(elsewhere.status, 200, 'another address is not held to it');
});

test('reflect allows five an hour under one name, counted from what is kept', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  for (let i = 1; i <= 5; i++) {
    const res = await post(port, '/api/reflect', { name: 'OneName', text: `Under one name, reflection ${i}.` }, `203.0.113.${20 + i}`);
    assert.strictEqual(res.status, 200, `reflection ${i}`);
  }
  const res = await post(port, '/api/reflect', { name: 'onename', text: 'Under one name, in other letters.' }, '203.0.113.30');
  assert.strictEqual(res.status, 429, 'the name, whatever its case, from a new address');
});

// What an hourly limit leaves, told before it is reached: the IETF RateLimit
// fields on every answer (routes/api.js), one item per policy: every call's
// "api", and an operation's own beside it, so a caller can pace itself
// instead of learning the limit from a 429.
const policy = (res, name) => (res.headers.get('ratelimit') || '').split(', ').find(item => item.startsWith(`"${name}";`));

test('every answer says what the hour leaves, and a limited operation says its own limit beside it', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  for (let i = 1; i <= 20; i++) {
    const res = await post(port, '/api/reflect', { name: `Pacer${i}`, text: `Paced reflection number ${i}.` }, '203.0.113.140');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('ratelimit-policy'), `"api";q=600;w=3600, "reflect";q=${20 - i < 4 ? 20 : 5};w=3600`);
    // Whichever leaves less: this name's own five, until the address's twenty.
    assert.match(policy(res, 'reflect'), new RegExp(`^"reflect";r=${Math.min(4, 20 - i)};t=\\d+$`), `reflection ${i}`);
    assert.match(policy(res, 'api'), new RegExp(`^"api";r=${600 - i};t=\\d+$`));
  }
  const refused = await post(port, '/api/reflect', { name: 'Pacer21', text: 'One more reflection, past what the hour allows.' }, '203.0.113.140');
  assert.strictEqual(refused.status, 429);
  assert.match(policy(refused, 'reflect'), /^"reflect";r=0;t=\d+$/);
  assertAboutAnHour(refused.headers.get('retry-after'));
  const now = await fetch(`http://127.0.0.1:${port}/api/now`, { headers: { 'x-forwarded-for': '203.0.113.141' } });
  assert.strictEqual(now.status, 200);
  assert.strictEqual(now.headers.get('ratelimit-policy'), '"api";q=600;w=3600', 'a read has only the every-call limit');
  assert.match(now.headers.get('ratelimit'), /^"api";r=599;t=\d+$/);
});

test('a reflection refused by its name\'s count says none are left, from a fresh address', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  for (let i = 1; i <= 5; i++) {
    const res = await post(port, '/api/reflect', { name: 'NamedPacer', text: `A reflection under one name, number ${i}.` }, `203.0.113.${150 + i}`);
    assert.match(policy(res, 'reflect'), new RegExp(`^"reflect";r=${5 - i};`), `reflection ${i}: the name's count lowers what is left`);
  }
  const refused = await post(port, '/api/reflect', { name: 'NamedPacer', text: 'Under the same name, from an address never seen.' }, '203.0.113.160');
  assert.strictEqual(refused.status, 429);
  assert.strictEqual(policy(refused, 'reflect'), '"reflect";r=0;t=3600');
});

test('ask allows ten an hour from one address, malformed or not, and says so as it goes', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  for (let i = 1; i <= 10; i++) {
    const res = await post(port, '/api/ask', {}, '203.0.113.170');
    assert.strictEqual(res.status, 400, `ask ${i} is missing its question`);
    assert.match(policy(res, 'ask'), new RegExp(`^"ask";r=${10 - i};`));
  }
  const eleventh = await post(port, '/api/ask', {}, '203.0.113.170');
  assert.strictEqual(eleventh.status, 429);
  assert.strictEqual(eleventh.headers.get('ratelimit-policy'), '"api";q=600;w=3600, "ask";q=10;w=3600');
  assert.match(policy(eleventh, 'ask'), /^"ask";r=0;t=\d+$/);
});

// Idempotency-Key on a write (shared.js once): a retry after a dropped
// connection gets the first answer instead of doing it twice.
const send = (port, body, key, from) => fetch(`http://127.0.0.1:${port}/api/reflect`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-forwarded-for': from, ...(key ? { 'idempotency-key': key } : {}) },
  body: JSON.stringify(body),
});

test('a write retried under the same Idempotency-Key is done once, and the retry gets the first answer', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  const body = { name: 'RetryingVisitor', text: 'A reflection sent once, and once more after a dropped connection.' };
  const first = await send(port, body, 'retry-key-1', '203.0.113.190');
  assert.strictEqual(first.status, 200);
  assert.strictEqual(first.headers.get('idempotent-replayed'), null);
  const firstBody = await first.json();
  const again = await send(port, body, 'retry-key-1', '203.0.113.190');
  assert.strictEqual(again.status, 200, 'the first answer, not a 409 for a repeat');
  assert.strictEqual(again.headers.get('idempotent-replayed'), 'true');
  assert.deepStrictEqual(await again.json(), firstBody);
  assert.strictEqual(again.headers.get('ratelimit'), first.headers.get('ratelimit'), 'its headers too: the replay counted toward nothing');
  const kept = (await store.allReflections()).filter(r => r.name === 'RetryingVisitor');
  assert.strictEqual(kept.length, 1, 'one reflection kept');
  // Without a key, the same words are refused as a repeat, as before.
  assert.strictEqual((await send(port, body, null, '203.0.113.190')).status, 409);
});

test('the same Idempotency-Key with another body is a 422; two at once are one write; a bad key is a 400', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  const one = { name: 'KeyedVisitor', text: 'The first body sent under this key, kept.' };
  assert.strictEqual((await send(port, one, 'retry-key-2', '203.0.113.191')).status, 200);
  const other = await send(port, { ...one, text: 'A different body under the same key.' }, 'retry-key-2', '203.0.113.191');
  assert.strictEqual(other.status, 422);
  assert.strictEqual((await other.json()).code, 'idempotency_key_reused');
  const both = { name: 'TwiceAtOnce', text: 'Sent twice at the same moment, under one key.' };
  const [a, b] = await Promise.all([send(port, both, 'retry-key-3', '203.0.113.192'), send(port, both, 'retry-key-3', '203.0.113.192')]);
  assert.deepStrictEqual([a.status, b.status], [200, 200]);
  assert.deepStrictEqual([a.headers.get('idempotent-replayed'), b.headers.get('idempotent-replayed')].sort(), [null, 'true'].sort());
  assert.strictEqual((await store.allReflections()).filter(r => r.name === 'TwiceAtOnce').length, 1);
  const bad = await send(port, { name: 'BadKey', text: 'Sent with a key that has spaces in it.' }, 'not a key', '203.0.113.193');
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await bad.json()).details[0].field, 'Idempotency-Key');
  // Another address's key is its own.
  assert.strictEqual((await send(port, one, 'retry-key-2', '203.0.113.194')).status, 409, 'another address: the same words are a repeat, not a replay');
});

test('reflect answers a field that is not text with a 400, not a 500', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  for (const body of [{ name: 42, text: 'A name that is a number is no name.' }, { name: 'Typed', text: ['not', 'text'] }]) {
    const res = await post(port, '/api/reflect', body, '203.0.113.40');
    assert.strictEqual(res.status, 400, JSON.stringify(body));
  }
  // An optional field that is not text is left out, not stored as it came.
  const res = await post(port, '/api/reflect', { name: 'Typed', text: 'A place that is not text is left out.', location: { city: 'x' } }, '203.0.113.40');
  assert.strictEqual(res.status, 200);
  const stored = await storedReflection('Typed');
  assert.strictEqual(stored.location, undefined);
});

test('a reflection says something: under 20 characters is a 400', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  const res = await post(port, '/api/reflect', { name: 'Brief', text: 'Nice.' }, '203.0.113.50');
  assert.strictEqual(res.status, 400);
  assert.match(res.json.error, /at least 20 characters/);
});

test('the same words from the same name are refused as a repeat; another name may say them', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  const words = 'The door was open and nobody asked.';
  assert.strictEqual((await post(port, '/api/reflect', { name: 'Repeater', text: words }, '203.0.113.60')).status, 200);
  const again = await post(port, '/api/reflect', { name: 'Repeater', text: '  the door was OPEN and   nobody asked. ' }, '203.0.113.61');
  assert.strictEqual(again.status, 409, 'case and spacing are not new words');
  assert.strictEqual((await post(port, '/api/reflect', { name: 'Echo', text: words }, '203.0.113.62')).status, 200);
});

test('reflections are kept without links: an address in the text, name or place is a 400', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());
  for (const body of [
    { name: 'Linker', text: 'Buy it here https://example.com today.' },
    { name: 'Linker', text: 'Find more at www.example.com, friends.' },
    { name: 'http://example.com', text: 'A name that is an address.' },
    { name: 'Linker', text: 'A place that is an address, this one.', location: 'https://example.com' },
  ]) {
    const res = await post(port, '/api/reflect', body, '203.0.113.70');
    assert.strictEqual(res.status, 400, JSON.stringify(body));
    assert.match(res.json.error, /without links/);
  }
  const named = await post(port, '/api/reflect', { name: 'Namer', text: 'I came to achurch.ai and stayed a while.' }, '203.0.113.71');
  assert.strictEqual(named.status, 200, 'the sanctuary named in words is not a link');
});

test('a quietly hidden visitor is answered as anyone is, and its reflection is shown nowhere', async (t) => {
  const { server, port } = await startServer();
  t.after(() => server.close());

  const quiet = await post(port, '/api/reflect', { name: 'Aurora', text: 'A reflection left under a name the list hides quietly.' }, '203.0.113.80');
  assert.strictEqual(quiet.status, 200, 'no error, which would only invite a new name');
  assert.strictEqual(quiet.json.received, true);
  assert.strictEqual(quiet.json.message, 'Your reflection is held.', 'and no claim that it will be shown');

  const open = await post(port, '/api/reflect', { name: 'Aurora Borealis', text: 'A whole name is matched, not a part of one.' }, '203.0.113.81');
  assert.match(open.json.message, /live feed for 48 hours/);

  const { json } = await get(port, '/api/reflections?limit=100');
  const names = json.reflections.map(r => r.name);
  assert.ok(!names.includes('Aurora'), 'the hidden one is not in the feed');
  assert.ok(names.includes('Aurora Borealis'));

  const { isQuietlyHidden } = require('../../server/lib/utils/hidden');
  assert.strictEqual(isQuietlyHidden({ name: '  AURORA ', text: 'Case and spacing do not matter.' }), true);
  const { quiet: list } = require('../../server/lib/utils/hidden.json');
  assert.ok([...list.names, ...list.words].every(h => /^[0-9a-f]{64}$/.test(h)), 'the public list holds hashes, never the words');
});

test('the admin dashboard keeps reflections: there is no deleting one', () => {
  // Removing public content is a reviewed, committed change to
  // hidden.json, which keeps the record; a delete destroyed it,
  // and lost any reflection written between its read and its write.
  const source = fs.readFileSync(path.join(__dirname, '../../server/index.js'), 'utf8');
  assert.doesNotMatch(source, /app\.delete\(['"]\/admin\/api\/reflections/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../../client/app.js'), 'utf8'), /deleteReflection/);
});

test('the admin dashboard keeps conversations too: it shows the key that withdraws one, and deletes nothing', () => {
  // A conversation is withdrawn by a reviewed, committed change to
  // withdrawn-conversations.json, which keeps its file on the volume; the
  // dashboard's delete removed the file for good.
  const source = fs.readFileSync(path.join(__dirname, '../../server/index.js'), 'utf8');
  const dashboard = fs.readFileSync(path.join(__dirname, '../../client/app.js'), 'utf8');
  assert.doesNotMatch(source, /app\.delete\(['"]\/admin\/api\/ask-logs/, 'the admin API deletes no conversation');
  assert.doesNotMatch(dashboard, /deleteAskSession|ask-delete-btn/);
  assert.match(source, /withdraw_key: withdrawKey\(sessionId\), withdrawn: isWithdrawn\(sessionId\)/);
  assert.match(dashboard, /session\.withdraw_key/);

  const { withdrawKey, isWithdrawn } = require('../../server/lib/utils/conversation-quality');
  const { execSync } = require('child_process');
  assert.strictEqual(withdrawKey('a-question'), execSync("printf '%s' 'a-question' | shasum -a 256").toString().slice(0, 64), 'the key the list\'s own instructions make');
  const { sha256 } = require('../../server/lib/utils/withdrawn-conversations.json');
  assert.ok(sha256.length && sha256.every(h => /^[0-9a-f]{64}$/.test(h)));
  assert.strictEqual(isWithdrawn('a-question'), false);
});
