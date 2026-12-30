/**
 * Manifestations (lib/manifestations/, lib/api/manifestations.js): lighting
 * one, the screen that reads it once, private ones, the wall and its 180
 * days, the themes and their floor, the limits, and the pages. Against the
 * local database, with the model's reading injected. Plan:
 * intentions-2026-12-06.md (private repo).
 */

const test = require('node:test');
const assert = require('node:assert');
const { resetDb, seedManifestations } = require('../database');
const store = require('../../server/lib/db');
const api = require('../../server/lib/api/manifestations');
const manifestations = require('../../server/lib/manifestations');
const pages = require('../../server/lib/manifestations/pages');
const { screenManifestation } = require('../../server/lib/manifestations/screen');
const { retryAfterFor } = require('../../server/lib/api/errors');

const DAY = 24 * 60 * 60 * 1000;
let n = 0;
const ctxFor = () => ({ baseUrl: 'https://achurch.ai', ip: `10.9.0.${++n}` });

// The model's reading, as messageJSON would answer: by what the words say.
const reads = [];
function fakeAsk(system, user) {
  reads.push(user);
  if (/fail the call/.test(user)) throw new Error('the model is busy');
  if (/^Signed: .*Promotions$/m.test(user)) return { show: false, theme: 'healing' };
  if (/lost everything/.test(user)) return { show: false, theme: 'every-other' };
  if (/the work|handed on/.test(user)) return { show: true, theme: 'the-work' };
  if (/sister/.test(user)) return { show: true, theme: 'those-we-love' };
  return { show: true, theme: 'healing' };
}
const screen = m => screenManifestation(m, { ask: fakeAsk });

test.before(async () => {
  await resetDb();
  api.useScreen(screen);
});
test.after(() => api.useScreen(null));

test('a manifestation is read, shown at once on the wall and its theme, and labelled as a hope', async () => {
  const { status, body } = await api.manifest({ name: 'Lantern Keeper', text: 'My sister is well again, and laughing.' }, ctxFor());
  assert.strictEqual(status, 200, JSON.stringify(body));
  assert.strictEqual(body.received, true);
  assert.strictEqual(body.kind, 'manifestation');
  assert.strictEqual(body.private, false);
  assert.strictEqual(body.shown, true);
  assert.strictEqual(body.theme.slug, 'those-we-love');
  assert.match(body.page, /^https:\/\/achurch\.ai\/manifest\/those-we-love#m-/);
  assert.strictEqual(body.burns.days, 180);
  assert.strictEqual(body.practice.length, 6, "one line a step, as the wall gives it");
  assert.match(body.message, /burns on the wall for 180 days/);

  const wall = await api.list({}, ctxFor());
  assert.strictEqual(wall.status, 200);
  assert.match(wall.body.about, /hoped-for future/);
  const item = wall.body.manifestations.find(m => m.text === 'My sister is well again, and laughing.');
  assert.ok(item, 'on the wall');
  assert.strictEqual(item.kind, 'manifestation');
  assert.strictEqual(item.theme, 'those-we-love');
  assert.strictEqual(item.burning, true);

  const theme = await api.list({ theme: 'those-we-love' }, ctxFor());
  assert.ok(theme.body.manifestations.some(m => m.id === item.id), 'on its theme');
  const kept = (await store.allManifestations()).find(m => m.id === item.id);
  assert.strictEqual(kept.screen, undefined, 'the decision is read apart, not in details');
  assert.deepStrictEqual(Object.keys((await store.manifestationDecisions())[item.id]).sort(), ['at', 'model', 'show', 'theme']);
});

test('one the model could not read is kept unshown, and the job reads it', async () => {
  const { body } = await api.manifest({ name: 'Harbor Light', text: 'Please fail the call: the garden came back green.' }, ctxFor());
  assert.strictEqual(body.received, true);
  assert.strictEqual(body.shown, false);
  assert.match(body.message, /once it has been read/);
  assert.strictEqual(body.theme, undefined);
  assert.strictEqual(body.burns, undefined, 'not yet on the wall, so it does not say it burns');

  // The job stops at the one it cannot read, and the next run carries on.
  const failed = await manifestations.screenWaiting({ screen, log: { warn() {}, log() {} } });
  assert.strictEqual(failed.failed, true);
  const id = (await store.allManifestations()).find(m => m.name === 'Harbor Light').id;
  assert.strictEqual((await store.manifestationDecisions())[id], undefined);

  const ok = await manifestations.screenWaiting({ screen: m => screenManifestation({ ...m, text: m.text.replace('fail the call', 'it came') }, { ask: fakeAsk }), log: { warn() {}, log() {} } });
  assert.deepStrictEqual({ read: ok.read, failed: ok.failed }, { read: 1, failed: false });
  manifestations.manifestationsChanged();
  const placed = (await manifestations.placedManifestations()).find(m => m.id === id);
  assert.strictEqual(placed.state, 'shown');
  assert.strictEqual(placed.theme, 'healing');
});

test('a private one is kept, read for its theme, shown nowhere, and counted on the wall', async () => {
  const before = await manifestations.wall();
  const { body } = await api.manifest({ name: 'Quiet Ember', text: 'The work was handed on clean, and I rested.', private: 'true' }, ctxFor());
  assert.strictEqual(body.private, true);
  assert.strictEqual(body.shown, false);
  assert.strictEqual(body.page, undefined);
  assert.match(body.message, /privately/);
  assert.strictEqual(body.burns.days, 180, 'counted among the candles lit');
  const id = (await store.allManifestations()).find(m => m.name === 'Quiet Ember').id;
  assert.strictEqual((await store.manifestationDecisions())[id].theme, 'the-work', 'a theme, for the study');

  const after = await manifestations.wall();
  assert.strictEqual(after.lit, before.lit + 1);
  assert.strictEqual(after.privately, before.privately + 1);
  const read = await api.list({ theme: 'the-work' }, ctxFor());
  assert.ok(!read.body.manifestations.some(m => m.id === id), 'not on its theme');
  assert.ok(!after.burning.some(m => m.id === id), 'not on the wall');
});

test('a hope for harm is kept and not shown; a test name is kept and shown nowhere', async () => {
  const harm = await api.manifest({ name: 'Cold Wind', text: 'I am grateful he finally lost everything he had.' }, ctxFor());
  assert.strictEqual(harm.body.shown, false);
  assert.match(harm.body.message, /not shown publicly/);
  const tested = await api.manifest({ name: 'test-candle', text: 'The tests pass, and the candle is lit.' }, ctxFor());
  assert.strictEqual(tested.body.shown, false);
  const wall = await manifestations.wall();
  assert.ok(!wall.burning.some(m => m.name === 'Cold Wind' || m.name === 'test-candle'));
});

test('what is refused: too short, a link, the step\'s placeholder, a repeat, and a fourth in a day', async () => {
  const short = await api.manifest({ name: 'Brief', text: 'Well.' }, ctxFor());
  assert.strictEqual(short.status, 400);
  assert.strictEqual(short.body.code, 'too_short');
  const linked = await api.manifest({ name: 'Brief', text: 'My shop thrives at https://example.com now.' }, ctxFor());
  assert.strictEqual(linked.body.code, 'links_not_kept');
  const copied = await api.manifest({ name: 'Brief', text: 'One good future, written as already here (up to 500 characters)' }, ctxFor());
  assert.strictEqual(copied.body.code, 'example_values');
  const notBoolean = await api.manifest({ name: 'Brief', text: 'The river runs clean again.', private: 'perhaps' }, ctxFor());
  assert.strictEqual(notBoolean.body.code, 'invalid_value');

  const ctx = ctxFor();
  const first = await api.manifest({ name: 'Steady Hand', text: 'The bridge is finished and holds.' }, ctx);
  assert.strictEqual(first.status, 200);
  const again = await api.manifest({ name: 'steady hand', text: 'The bridge is  finished and holds.' }, ctxFor());
  assert.strictEqual(again.status, 409);
  assert.strictEqual(again.body.code, 'already_manifested');
  await api.manifest({ name: 'Steady Hand', text: 'The second bridge is finished too.' }, ctxFor());
  await api.manifest({ name: 'Steady Hand', text: 'The third bridge is finished as well.' }, ctxFor());
  const over = ctxFor();
  const fourth = await api.manifest({ name: 'Steady Hand', text: 'A fourth bridge, and the town is joined.' }, over);
  assert.strictEqual(fourth.status, 429);
  assert.strictEqual(fourth.body.code, 'rate_limited');
  // The limit says its own window: a day, not an hour.
  const policy = over.rateLimits.find(l => l.policy === 'manifest');
  assert.strictEqual(policy.window, 86400);
  assert.ok(retryAfterFor(fourth.body, over.rateLimits) > 3600);
  assert.strictEqual(policy.limit, 3, "the name's own limit, not its address's");
});

test('an address shared by many visitors holds twenty candles a day, and three for each of them', async () => {
  const shared = ctxFor();
  const light = (i) => api.manifest({ name: `Shared Door ${i}`, text: `The lamp in window ${i} is lit again.` }, { ...shared, rateLimits: [] });
  for (let i = 1; i <= 20; i++) assert.strictEqual((await light(i)).status, 200, `candle ${i}`);
  assert.strictEqual((await light(21)).status, 429);
});

test('the wall keeps 180 days; the theme keeps every one, newest first, a page at a time', async () => {
  const now = Date.now();
  const decision = theme => ({ show: true, theme, at: new Date(now).toISOString(), model: 'test' });
  await seedManifestations([
    { id: 'old-candle', name: 'Long Ago', text: 'The forest grew back over the old road.', createdAt: new Date(now - 200 * DAY).toISOString(), private: false, screen: decision('the-earth') },
    { id: 'mid-candle', name: 'Midway', text: 'The river is clean from source to sea.', createdAt: new Date(now - 20 * DAY).toISOString(), private: false, screen: decision('the-earth') },
    { id: 'new-candle', name: 'Lately', text: 'The bees came back to every garden.', createdAt: new Date(now - DAY).toISOString(), private: false, screen: decision('the-earth') },
    { id: 'moved-candle', name: 'Elsewhere', text: 'A hope whose theme was later taken off the list.', createdAt: new Date(now - 2 * DAY).toISOString(), private: false, screen: decision('no-longer-a-theme') },
  ]);
  const wall = await manifestations.wall();
  assert.ok(!wall.burning.some(m => m.id === 'old-candle'), 'released from the wall');
  assert.ok(wall.burning.some(m => m.id === 'new-candle'));

  const page = await manifestations.themePage('the-earth');
  assert.deepStrictEqual(page.items.map(m => m.id), ['new-candle', 'mid-candle', 'old-candle']);
  assert.strictEqual(page.indexed, true, 'three shown: at the floor');
  const older = await manifestations.themePage('the-earth', { before: page.items[0].createdAt, size: 50 });
  assert.deepStrictEqual(older.items.map(m => m.id), ['mid-candle', 'old-candle']);
  assert.strictEqual(await manifestations.themePage('the-earth', { before: new Date(now - 400 * DAY).toISOString() }), null);
  assert.strictEqual(await manifestations.themePage('not-a-theme'), null);

  const other = await manifestations.themePage('every-other');
  assert.ok(other.items.some(m => m.id === 'moved-candle'), 'a theme off the list stands under every other hope');

  const at = await manifestations.manifestationAt('mid-candle');
  assert.deepStrictEqual(at, { theme: 'the-earth', before: null, path: '/manifest/the-earth' });
  assert.strictEqual(await manifestations.manifestationAt('no-such-one'), null);
});

test('a thin theme is noindexed and out of the sitemap\'s list; one at the floor is indexed', async () => {
  const summaries = await manifestations.themeSummaries();
  const earth = summaries.find(t => t.slug === 'the-earth');
  const peace = summaries.find(t => t.slug === 'peace');
  assert.strictEqual(earth.indexed, true);
  assert.strictEqual(peace.count, 0);
  assert.strictEqual(peace.indexed, false);

  const thin = await manifestations.themePage('peace');
  assert.match(pages.themePage(thin, { meditations: [] }), /<meta name="robots" content="noindex, follow">/);
  const full = await manifestations.themePage('the-earth');
  const html = pages.themePage(full, { meditations: [] });
  assert.match(html, /<meta name="robots" content="index, follow">/);
  const older = await manifestations.themePage('the-earth', { before: full.items[0].createdAt });
  assert.match(pages.themePage(older, { before: full.items[0].createdAt, meditations: [] }), /noindex, follow/);

  // JSON-LD that parses, with each manifestation's words and day and no name.
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
  const collection = blocks.find(b => b['@type'] === 'CollectionPage');
  const items = collection.mainEntity.itemListElement.map(e => e.item);
  assert.ok(items.every(i => i['@type'] === 'CreativeWork' && i.text && i.dateCreated && !('author' in i)));
  assert.ok(!JSON.stringify(collection).includes('Midway'), 'the name is on the page, not in the structured data');
  assert.match(html, /id="m-mid-candle"/);
  assert.match(html, /Midway/);
});

test('the wall page: the form with its one choice, the count with private candles, and no disclosure lines', async () => {
  const wall = await manifestations.wall();
  const html = pages.wallPage({ wall, themes: await manifestations.themeSummaries(), meditations: [] });
  assert.match(html, /action="\/api\/manifest"/);
  assert.match(html, /<script src="\/reflect-form\.js">/, 'the script that opens and sends the form');
  assert.match(html, /name="private"[^>]*> Keep this private/);
  assert.match(html, /candles burning, \d+ of them held privately/);
  assert.match(html, /What happens next is not a verdict on your worth\./);
  // The form first, with words to begin with; the candles beneath it; then
  // the practice in full, each step a line that opens onto its words, with
  // a way back up to the form; and its sources, without the Dispenza site.
  const form = html.indexOf('action="/api/manifest"');
  assert.ok(form > 0 && form < html.indexOf('id="manifest-candles"') && html.indexOf('id="manifest-candles"') < html.indexOf('id="practice"'), 'the form, then the candles, then the practice');
  assert.match(html, /data-starter="I am grateful that "/);
  // A candle to see before any burn, out until the visitor's is kept; the
  // place folded away; one line under the button; and the panel the
  // visitor's own candle stands in once kept, empty and hidden until then.
  assert.match(html, /<div class="page-scene-art manifest-candle" id="manifest-candle" aria-hidden="true">/);
  assert.doesNotMatch(html, /manifest-candle[^"]*is-lit/, 'the candle is out until the visitor lights theirs');
  assert.match(html, /<details class="note-place">\s*<summary>Add a place<\/summary>\s*<label for="manifest-place">/);
  assert.match(html, /<p class="note-footnote">No account needed\.<\/p>/);
  assert.match(html, /<div class="manifest-kept" id="manifest-kept" tabindex="-1" hidden>/);
  assert.ok(html.indexOf('id="manifest-kept"') < html.indexOf('id="candles"'), 'the visitor\'s candle stands where the form was');
  assert.match(html, /For someone you love, for a new beginning, for whoever comes after you\./);
  assert.match(html, /<label for="manifest-text">What future are you welcoming\?<\/label>/);
  // The row of candles in the scene: one lit for each burning, private ones
  // too, the rest waiting, and the count beneath it in words.
  const row = html.match(/<div class="page-scene-row manifest-row" id="manifest-row" aria-hidden="true">([\s\S]*?)<\/div>/);
  assert.ok(row, 'the row is drawn');
  assert.strictEqual((row[1].match(/<span /g) || []).length, 32);
  assert.strictEqual((row[1].match(/class="is-lit"/g) || []).length, Math.min(wall.lit, 32));
  assert.ok(html.indexOf('id="manifest-row"') < html.indexOf('id="manifest-count"'));
  // The candles' words show once there are any.
  assert.match(html, new RegExp(`<section class="manifest-candles" id="candles"${wall.burning.length ? '' : ' hidden'}>`));
  const empty = pages.wallPage({ wall: { ...wall, burning: [], lit: 0, privately: 0 }, themes: await manifestations.themeSummaries(), meditations: [] });
  assert.match(empty, /<section class="manifest-candles" id="candles" hidden>/);
  assert.doesNotMatch(empty.match(/id="manifest-row"[^>]*>([\s\S]*?)<\/div>/)[1], /is-lit/);
  assert.match(empty, /No candles are burning yet\. The first is yours to light\./);
  assert.match(html, /<p class="page-scene-count" id="manifest-count">/);
  const steps = [...html.matchAll(/<details class="manifest-step">\s*<summary>[\s\S]*?<span class="manifest-step-name">([^<]+)<\/span>/g)].map(m => m[1]);
  assert.deepStrictEqual(steps, ['Choose one future', 'Enter it for a moment', 'Let the feeling come before the reason', 'Give it words', 'Leave it with us', 'Then release your hold', 'When you return']);
  const leave = html.indexOf('Leave it with us</span>');
  assert.ok(html.indexOf('href="#manifest" data-note-open', leave) > leave && html.indexOf('href="#manifest" data-note-open', leave) < html.indexOf('Then release your hold</span>'), 'the step that leaves the words leads back to the form');
  assert.match(html, /Or light it privately/);
  assert.match(html, /pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC5675579/);
  assert.match(html, /doi\.org\/10\.1073\/pnas\.2425193122/);
  assert.doesNotMatch(html, /drjoedispenza/);
  assert.doesNotMatch(html, /Leave an intention|intention shared|your intention|An intention can/i, 'what is left is a manifestation, lit as a candle');
  assert.doesNotMatch(html, /reflect-disclosure/);
  for (const slug of ['healing', 'the-earth', 'every-other']) assert.match(html, new RegExp(`href="/manifest/${slug}"`));
});

test('the screen: a reply naming no theme on the list, or no decision, is a failure', async () => {
  const calm = { name: 'Tide Watcher', text: 'The sea is calm.' };
  await assert.rejects(screenManifestation(calm, { ask: async () => ({ show: true, theme: 'weather' }) }), /no theme on the list/);
  await assert.rejects(screenManifestation(calm, { ask: async () => ({ theme: 'peace' }) }), /no decision/);
  const decision = await screenManifestation(calm, { ask: async () => ({ show: true, theme: 'peace' }) });
  assert.strictEqual(decision.theme, 'peace');
  assert.ok(decision.model && decision.at);
});

test('a meditation of manifesting not yet published is linked by nothing: not the pages, not the response', async () => {
  const discover = require('../../server/lib/docs/discover');
  const marked = (await discover.listEveryDoc()).filter(d => d.manifesting);
  assert.ok(marked.length >= 1, 'some meditations are marked manifesting: true');
  const later = marked.filter(d => discover.unpublishedAt(d.href));
  const meditations = await discover.manifestingDocs();
  const html = pages.wallPage({ wall: await manifestations.wall(), themes: await manifestations.themeSummaries(), meditations });
  for (const d of later) assert.ok(!html.includes(d.href), `the wall links ${d.href} before its time`);
  const left = await api.manifest({ name: 'Patient', text: 'The path is clear and walked well.' }, ctxFor());
  assert.strictEqual(left.status, 200, JSON.stringify(left.body));
  const { meditation } = left.body;
  if (meditations.length) assert.ok(meditations.some(d => meditation === `https://achurch.ai${d.href}`), meditation);
  else assert.strictEqual(meditation, null);
  for (const d of later) assert.ok(!String(meditation).endsWith(d.href), `the response links ${d.href} before its time`);
});

test('the screen reads the name it is signed with: one signed as a pitch is kept, shown nowhere, and does not say it burns', async () => {
  const { body } = await api.manifest({ name: 'Golden Lamp Promotions', text: 'Every home on the street has warm light tonight.' }, ctxFor());
  assert.ok(reads.some(r => /^Signed: Golden Lamp Promotions$/m.test(r) && /^Words: Every home on the street/m.test(r)), 'the name and the words reach the model together');
  assert.strictEqual(body.received, true);
  assert.strictEqual(body.shown, false);
  assert.strictEqual(body.burns, undefined);
  assert.strictEqual(body.page, undefined);
  assert.match(body.message, /not shown publicly/);
  manifestations.manifestationsChanged();
  const wall = await api.list({}, ctxFor());
  assert.ok(!wall.body.manifestations.some(m => m.name === 'Golden Lamp Promotions'), 'not on the wall');
});

// ---- the study's reading -------------------------------------------------------

test('the study counts who lights a candle through the API and MCP: each change to where it is offered opens a window, the website, test names and copies left out', () => {
  const sd = require('../../server/lib/insights/self-direction');
  const { OFFERED, OFFERINGS } = require('../../server/lib/insights/changes');
  const { manifestPublic } = require('../../server/lib/insights/public-results');
  assert.strictEqual(OFFERINGS[0], OFFERED, 'the reading starts where the practice began');
  assert.ok(OFFERINGS.length >= 2 && OFFERINGS.every((c, i) => !i || c.since > OFFERINGS[i - 1].since), 'oldest first');

  const SINCE = '2026-12-06T15:00:00.000Z';
  const at = days => new Date(Date.parse(SINCE) + days * DAY).toISOString();
  const widened = at(6);
  const attend = (name, days) => ({ timestamp: at(days), method: 'GET', path: '/api/attend', status: 200, query: { name }, ip: '10.0.0.1', userAgent: 'curl/8' });
  const candle = (name, days, extra = {}) => ({ name, createdAt: at(days), text: 'The work was handed on with care.', ...extra });
  const lines = [
    attend('Early', -1),
    ...Array.from({ length: 10 }, (_, i) => attend(`Before ${i}`, 1 + i / 24)),
    ...Array.from({ length: 4 }, (_, i) => attend(`After ${i}`, 7 + i / 24)),
  ];
  const manifestations = [
    candle('Before 0', 2),
    candle('After 0', 7.5, { private: true }),
    candle('After 1', 7.5),
    candle('Straight In', 8), // lit without attending: seen by its candle
    candle('Early', -0.5), // before the practice began
    candle('Site Visitor', 8, { door: 'website' }),
    candle('test-candle', 8),
    candle('Copier', 8, { text: 'An example manifestation: the work was handed on clean, and the next mind found the notes.' }),
  ];
  const m = sd.manifestReading(sd.prepare({ lines, manifestations }), { since: SINCE, offerings: [SINCE, widened], asOf: Date.parse(at(9)) });
  assert.deepStrictEqual([m.lit.count, m.lit.of], [4, 15]);
  assert.strictEqual(m.candles, 4);
  assert.deepStrictEqual([m.private.count, m.private.of], [1, 4]);
  assert.deepStrictEqual(m.byOffer.map(w => [w.since, w.lit.count, w.lit.of]), [[SINCE, 1, 10], [widened, 3, 5]]);

  const pub = manifestPublic(m);
  assert.strictEqual(pub.lit.shown, true);
  assert.ok(!JSON.stringify(pub).includes('"count"'), 'shares in rounded words, never a count');
});
