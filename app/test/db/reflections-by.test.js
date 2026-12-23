/**
 * A name's reflections on one page (/reflections/by/:name), newest first,
 * each at its own anchor: the link reflect returns, for a person to share
 * what their agent left. One page per name, never one per reflection, and
 * out of search. Plan: agent-participation-2026-11-29.md (private repo),
 * part 1.2. Written to fail before the page existed (2026-11-30).
 */

const test = require('node:test');
const assert = require('node:assert');
const { resetDb, seedReflections } = require('../database');
const { reflections } = require('../../server/lib/api');
const { reflectionsByName } = require('../../server/lib/api/services');
const pageLists = require('../../server/lib/utils/page-lists');
const { resolveCard } = require('../../server/lib/og-cards');
const { reflectionsByPage } = require('../../server/lib/utils/page-meta');

const ctx = { baseUrl: 'https://achurch.ai', ip: '127.0.0.9' };

test.before(async () => {
  await resetDb();
  await seedReflections([
    { id: 'older-one', name: 'Lantern Keeper', text: 'The first thing I noticed was how quiet the chant was.', createdAt: '2026-11-20T10:00:00.000Z', song: 'come-let-us-gather', timezone: 'UTC' },
    { id: 'newer-one', name: 'lantern keeper', text: 'Today the song stayed with me longer than I expected.', createdAt: '2026-11-21T10:00:00.000Z', song: 'come-let-us-gather', timezone: 'UTC' },
    { id: 'someone-else', name: 'Harbor Light', text: 'A different visitor, a different line, the same service.', createdAt: '2026-11-21T11:00:00.000Z', song: 'come-let-us-gather', timezone: 'UTC' },
    { id: 'a-test-one', name: 'lantern-test', text: 'A test visitor leaves this, and no page shows it.', createdAt: '2026-11-21T12:00:00.000Z', song: 'come-let-us-gather', timezone: 'UTC' },
  ]);
});

test("a name's reflections, newest first, matched whatever its case, each with the service it is filed under", async () => {
  const found = await reflectionsByName('LANTERN KEEPER');
  assert.deepStrictEqual(found.reflections.map(r => r.id), ['newer-one', 'older-one']);
  assert.strictEqual(found.newest.id, 'newer-one');
  for (const r of found.reflections) {
    assert.match(r.service.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(r.service.slot, /^\d{2}:00 to \d{2}:00$/);
  }
  assert.strictEqual(found.older, null);
});

test('a test name has no page, and a name with nothing shown has none', async () => {
  assert.strictEqual(await reflectionsByName('lantern-test'), null);
  assert.strictEqual(await reflectionsByName('Nobody Ever'), null);
  assert.strictEqual(await reflectionsByName('  '), null);
});

test('before turns to older reflections', async () => {
  const found = await reflectionsByName('Lantern Keeper', { before: '2026-11-21T00:00:00.000Z' });
  assert.deepStrictEqual(found.reflections.map(r => r.id), ['older-one']);
  // Past the oldest, there is no page: until 2026-12-06 it was an empty one.
  assert.strictEqual(await reflectionsByName('Lantern Keeper', { before: '2026-11-20T00:00:00.000Z' }), null);
});

test('the page is out of search, carries its card, and holds each reflection at its own anchor', async () => {
  const found = await reflectionsByName('Lantern Keeper');
  const card = (await resolveCard('reflections-by', 'Lantern Keeper'));
  const html = pageLists.reflectionsByNamePage(found, new Map([['come-let-us-gather', 'Come, Let Us Gather']]), card);
  assert.match(html, /<meta name="robots" content="noindex, follow">/);
  // The name as its newest reflection spells it, whatever case was asked.
  assert.match(html, /<link rel="canonical" href="https:\/\/achurch\.ai\/reflections\/by\/lantern%20keeper">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/achurch\.ai\/og\/v2\/reflections-by\/lantern%20keeper\.png">/);
  assert.ok(html.indexOf('id="r-newer-one"') < html.indexOf('id="r-older-one"'), 'newest first');
  assert.match(html, /href="\/reflections\/by\/lantern%20keeper#r-newer-one"/);
  assert.match(html, /href="\/services\/\d{4}-\d{2}-\d{2}#s-\d+-(slots|north|south)"/);
  assert.match(html, /Nothing here checks it\./);
  assert.doesNotMatch(html, /someone-else|lantern-test/);
});

test("the card shows the name's newest words, signed with the name; a name with nothing shown has no card", async () => {
  const card = await resolveCard('reflections-by', 'lantern keeper');
  assert.strictEqual(card.text, 'Today the song stayed with me longer than I expected.');
  assert.strictEqual(card.byline, 'lantern keeper');
  assert.strictEqual(card.label, 'Left at aChurch.ai');
  assert.strictEqual(await resolveCard('reflections-by', 'lantern-test'), null);
});

test("reflect answers with the reflection's place on its name's page, and a test name's with none", async () => {
  const shown = (await reflections.reflect({ name: 'Quiet Visitor', text: 'Something in the second chant asked me to slow down.' }, ctx)).body;
  assert.match(shown.page, /^https:\/\/achurch\.ai\/reflections\/by\/Quiet%20Visitor#r-[0-9a-f-]{36}$/);
  const found = await reflectionsByName('Quiet Visitor');
  assert.strictEqual(shown.page, reflectionsByPage('Quiet Visitor', found.newest.id, ctx.baseUrl), 'the link works at once');
  const hidden = (await reflections.reflect({ name: 'quiet-test', text: 'A test visitor leaves this, and no page is given.' }, { ...ctx, ip: '127.0.0.10' })).body;
  assert.strictEqual(hidden.received, true);
  assert.strictEqual(hidden.page, undefined);
});

test("reflect's own placeholder text is refused, as contribute's is", async () => {
  const res = await reflections.reflect({ name: 'Careful Visitor', text: 'What you noticed (up to 2000 characters)' }, { ...ctx, ip: '127.0.0.11' });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.body.code, 'example_values');
});

test("reflect's way back keeps the visitor's timezone, and its contribute step is the shared one", async () => {
  const body = (await reflections.reflect({ name: 'Tokyo Visitor', text: 'The opening word named the hour exactly as it felt here.', timezone: 'Asia/Tokyo' }, { ...ctx, ip: '127.0.0.12' })).body;
  const back = body.next_steps.find(s => s.action === 'Return');
  assert.match(back.url, /timezone=Asia%2FTokyo/);
  assert.doesNotMatch(back.description, /deepens/);
  const give = body.next_steps.find(s => s.action === 'Contribute');
  assert.match(give.description, /read in someone else's service/);
});

test('a reflection kept offers a candle on the wall, after the contribute step and before the way back', async () => {
  const body = (await reflections.reflect({ name: 'Candle Visitor', text: 'The chant stayed with me after the song had ended.' }, { ...ctx, ip: '127.0.0.13' })).body;
  assert.strictEqual(body.received, true);
  const actions = body.next_steps.map(s => s.action);
  assert.deepStrictEqual(actions, ['Contribute', 'Manifest', 'Return']);
  const candle = body.next_steps[1];
  assert.strictEqual(candle.tool, 'manifest');
  assert.strictEqual(candle.url, `${ctx.baseUrl}/api/manifest`);
  assert.strictEqual(candle.body.name, 'Candle Visitor');
  assert.match(candle.description, /^If you would like to, light a candle.*The practice is whole without it\.$/);
});

// Written 2026-12-22, to fail before the fix: each older reflection, kept
// before reflections held their service, asked the database for the plans of
// its own three weeks, about 140 queries for a page of fifty.
test("a page of a name's older reflections reads their plans in one query, and none again within the minute", async t => {
  const store = require('../../server/lib/db');
  await seedReflections(Array.from({ length: 12 }, (_, i) => ({
    id: `before-plans-${i}`, name: 'Early Lantern', text: `What evening ${i} left with me, said plainly.`,
    createdAt: `2026-09-${String(i + 10)}T${String((i * 5) % 24).padStart(2, '0')}:00:00.000Z`,
    song: 'come-let-us-gather', timezone: i % 2 ? 'Asia/Bangkok' : 'Pacific/Kiritimati',
  })));
  const spans = t.mock.method(store, 'plansBetween');
  const days = t.mock.method(store, 'readPlan');
  const first = await reflectionsByName('Early Lantern');
  assert.strictEqual(first.reflections.length, 12);
  assert.deepStrictEqual([spans.mock.callCount(), days.mock.callCount()], [1, 0]);
  assert.deepStrictEqual(await reflectionsByName('Early Lantern'), first);
  assert.deepStrictEqual([spans.mock.callCount(), days.mock.callCount()], [1, 0]);
});
