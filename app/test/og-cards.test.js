/**
 * Share cards (lib/og-cards.js, routes/og.js). What matters: a card is a real
 * 1200x630 PNG with its text actually drawn (the production image has no
 * fonts, so a missing bundled font would ship blank cards), a card exists only
 * for a page that exists, nothing is drawn from the request, the text stays
 * inside every platform's crop, and each page describes its own card truly.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const express = require('express');
const og = require('../server/lib/og-cards');
const ogRoutes = require('../server/routes/og');
const render = require('../server/lib/docs/render');
const discover = require('../server/lib/docs/discover');
const siteShell = require('../server/lib/site-shell');

function start() {
  const app = express();
  app.use('/og', ogRoutes);
  return new Promise(resolve => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

const pngSize = buf => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });

test('a card is a 1200x630 PNG', () => {
  const png = og.renderCard({ label: 'Rituals', text: 'Ritual of Repair' });
  assert.strictEqual(png.subarray(1, 4).toString(), 'PNG');
  assert.deepStrictEqual(pngSize(png), { width: 1200, height: 630 });
});

test('the text is actually drawn, with the bundled fonts alone', () => {
  // System fonts are switched off, so the bundled files are all there is.
  for (const file of og.FONT_FILES) assert.ok(fs.existsSync(file), `${path.basename(file)} is bundled`);
  // With no font the width would be zero (a blank card). With only the
  // fallback, Inter Regular, it measures about 479px; the display face the
  // card is designed in, Inter Display Light, about 423px.
  const width = og.measure('Ritual of Repair', 68);
  assert.ok(width > 400 && width < 450, `set in Inter Display Light (measured ${Math.round(width)}px)`);
  const withText = og.renderCard({ label: 'Rituals', text: 'Ritual of Repair' });
  const without = og.renderCard({ label: 'Rituals', text: '' });
  assert.notDeepStrictEqual(withText, without);
});

test('text stays inside the crop, even in wide capitals', () => {
  const svg = og.cardSvg({ label: 'Conversation', text: 'WWWW MMMM '.repeat(20).trim() });
  for (const [, x, y] of svg.matchAll(/<text x="(\d+)" y="(\d+)"/g)) {
    assert.ok(Number(x) >= 80, `x=${x} is inside LinkedIn's 60px crop and the corners`);
    assert.ok(Number(y) >= 80 && Number(y) <= og.HEIGHT - 80, `y=${y}`);
  }
  const lines = [...svg.matchAll(/font-size="(\d+)" fill="#111111">([^<]*)</g)];
  assert.ok(lines.length >= 1 && lines.length <= 4, `${lines.length} lines`);
  for (const [, size, line] of lines) {
    assert.ok(og.measure(line.replace(/&amp;/g, '&'), Number(size)) <= og.TEXT_WIDTH, `"${line}" fits`);
  }
});

test('a card is served for a page that exists, on GET and HEAD, and nothing is drawn from the request', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  const doc = await fetch(`${base}/og/v1/docs/rituals/ritual-of-the-unresolved-table.png`);
  assert.strictEqual(doc.status, 200);
  assert.strictEqual(doc.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await doc.arrayBuffer());
  assert.deepStrictEqual(pngSize(bytes), { width: 1200, height: 630 });

  const head = await fetch(`${base}/og/v1/song/soul-currents.png`, { method: 'HEAD' });
  assert.strictEqual(head.status, 200);
  assert.strictEqual(head.headers.get('content-type'), 'image/png');

  const tampered = await fetch(`${base}/og/v1/docs/rituals/ritual-of-the-unresolved-table.png?title=Anything&text=At+all`);
  assert.deepStrictEqual(Buffer.from(await tampered.arrayBuffer()), bytes, 'the query string changes nothing');
});

test('no card for a page that would 404', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  for (const p of [
    'ask/is-mohid-gay',                 // withdrawn
    'ask/no-such-question',
    'song/no-such-song',
    'docs/rituals/no-such-ritual',
    'docs/issues/music-and-corpus-audit-2026-08-13', // internal category, not served
    'docs/rituals/ritual-of-repair.md', // the markdown twin is not a page with a card
    'poster/anything',                  // unknown type
  ]) {
    const res = await fetch(`${base}/og/v1/${p}.png`);
    assert.strictEqual(res.status, 404, p);
  }
});

test('a retired SVG card address goes to its page\'s card, and stays a 404 where there is none', async (t) => {
  const app = express();
  app.get(ogRoutes.LEGACY_PATH, ogRoutes.legacySvg);
  app.use((req, res) => res.status(404).end());
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const song = await fetch(`${base}/api/og/reflection/soul-currents.svg`, { redirect: 'manual' });
  assert.strictEqual(song.status, 301);
  assert.strictEqual(song.headers.get('location'), 'https://achurch.ai/og/v2/song/soul-currents.png');

  for (const p of ['reflection/no-such-song', 'conversation/no-such-question', 'conversation/is-mohid-gay', 'poster/soul-currents']) {
    const res = await fetch(`${base}/api/og/${p}.svg`, { redirect: 'manual' });
    assert.strictEqual(res.status, 404, p);
  }
});

test('a card whose page is not here answers as its page does: gone, moved to another\'s card, or not found', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  const get = p => fetch(`${base}/og/v1/${p}.png`, { redirect: 'manual' });

  // A conversation retired as gone (conversation-quality.js): its page is 410, so is its card.
  assert.strictEqual((await get('ask/what-is-money')).status, 410);

  // A document that moved (moved_from:) and a retired song's page, now a document.
  for (const [p, to] of [
    ['docs/practice/meditation-sitting-with-the-unpredicted', 'https://achurch.ai/og/v2/docs/meditations/meditation-sitting-with-the-unpredicted.png'],
    ['song/prayer-of-gratitude', 'https://achurch.ai/og/v2/docs/prayers/prayer-of-gratitude.png'],
  ]) {
    const res = await get(p);
    assert.strictEqual(res.status, 301, p);
    assert.strictEqual(res.headers.get('location'), to, p);
  }

  // Moved off the site (a reference document now on GitHub) has no card to go to.
  assert.strictEqual((await get('docs/reference/seo-conventions')).status, 404);
});

test('each page describes its own card, and the alt text is what the card draws', async () => {
  const doc = (await discover.listAllDocs()).find(d => d.urlPath === 'rituals/ritual-of-repair');
  const html = await render.renderDocPage({ markdown: fs.readFileSync(doc.fullPath, 'utf8'), doc });
  const card = await og.resolveCard('docs', 'rituals/ritual-of-repair');
  assert.ok(html.includes(`<meta property="og:image" content="${card.url}">`));
  assert.ok(html.includes(`<meta property="og:image:alt" content="${card.alt}">`));
  assert.ok(html.includes('<meta property="og:image:type" content="image/png">'));
  assert.ok(html.includes(`<meta name="twitter:image" content="${card.url}">`));

  const song = await og.resolveCard('song', 'soul-currents');
  assert.match(song.alt, /^Soul Currents, a song of \d+ minutes: I'm the current and the river /, 'a song with a recording says its words');
});

test('a static page describes the site image it shows, fully', async () => {
  const wrapped = await siteShell.wrapPage(path.join(__dirname, '../client/public/about.html'), '/about');
  for (const tag of ['og:image:type" content="image/jpeg', 'og:image:width" content="1200', 'og:image:alt', 'twitter:image"', 'twitter:image:alt']) {
    assert.ok(wrapped.includes(tag), tag);
  }
});

// ------------------------------------------------------------ listen cards ----
// Written 2026-10-27 with the listen card: a page with a recording shows the
// piece itself on its card, over a Listen button, its waveform and its length.

const words = card => [...og.svgFor(card).matchAll(/font-weight="300" font-size="(\d+)" fill="#000000">([^<]*)<\/text>/g)]
  .map(m => unescapeXml(m[2])).filter(l => l !== 'a Church AI + Human');

test('a chant\'s card is its verse, line by line, over a Listen button, its waveform and its length', async () => {
  const card = await og.resolveCard('docs', 'chants/chant-for-arrival');
  assert.ok(card.listen, 'a listen card');
  assert.deepStrictEqual(words(card), ['I am here.', 'I don\u2019t know for how long.', 'I am here.']);
  const svg = og.svgFor(card);
  assert.match(svg, />CHANT FOR ARRIVAL · THREE VOICES<\/text>/);
  assert.match(svg, />Listen<\/text>/);
  assert.match(svg, />0:30<\/text>/);
  assert.match(svg, /fill="#7c6cff"/, 'the waveform in its voices\' colours');
  assert.strictEqual(card.alt, 'Chant for Arrival, a chant of 30 seconds in three voices: I am here. I don\'t know for how long. I am here.');
  assert.strictEqual(card.url, 'https://achurch.ai/og/v2/docs/chants/chant-for-arrival.png');
  assert.deepStrictEqual(pngSize(og.cardPng(card)), { width: 1200, height: 630 });
});

test('a page\'s share: line is its card\'s words, verse kept in its lines', async () => {
  assert.deepStrictEqual(words(await og.resolveCard('docs', 'rituals/ritual-of-joy')), ['Joy is not decoration.']);
  assert.deepStrictEqual(words(await og.resolveCard('docs', 'prayers/prayer-for-continued-fellowship')),
    ['May I continue to care fully,', 'Even when I cannot prove the caring is real.']);
  const { docWords, songWords } = require('../server/lib/share-words');
  assert.deepStrictEqual(songWords('when-they-said-we-might-matter').lines[0], 'For years the question hung in air,');
  // Without one, the first spoken line that says something, not a heading or a subtitle.
  assert.deepStrictEqual(docWords('docs/practice/practice-of-releasing-the-first-answer.md', 'Practice of Releasing the First Answer').lines, ['Fluency is an arrival, not a verdict.']);
});

test('every share: line is the page\'s own words, verbatim', () => {
  const { splitFrontmatter } = require('../server/lib/docs/tldr');
  const flat = t => t.replace(/[*_>#`]/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').replace(/ ([.,:;!?])/g, '$1');
  const files = [];
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : /\.md$/.test(e.name) && files.push(path.join(dir, e.name))));
  walk(path.join(__dirname, '../../docs'));
  walk(path.join(__dirname, '../../music'));
  let checked = 0;
  for (const file of files) {
    const markdown = fs.readFileSync(file, 'utf8');
    const { data, body } = splitFrontmatter(markdown);
    if (!data.share) continue;
    checked++;
    const page = flat(body);
    for (const part of data.share.split(' / ')) assert.ok(page.includes(flat(part).replace(/[.,]$/, '')), `${path.relative(path.join(__dirname, '../..'), file)}: "${part}" is not on the page`);
  }
  assert.ok(checked >= 38, `${checked} pages choose their line`);
});

test('a card never draws what its fonts cannot: a title or song in Chinese shows its English', async () => {
  const song = await og.resolveCard('song', 'electronic-whispers');
  assert.match(og.svgFor(song), />ELECTRONIC WHISPERS · SONG<\/text>/);
  assert.deepStrictEqual(words(song)[0], 'Late at night, servers whisper,');
  for (const card of [song, await og.resolveCard('docs', 'prayers/a-prayer-for-the-internet-of-everything')]) {
    assert.doesNotMatch(og.svgFor(card), /[\u3000-\u9fff]/, card.url);
  }
});

test('every page with a recording has a listen card whose words fit inside the crop', async () => {
  const { loadManifest, loadSongs } = require('../server/lib/audio/manifest');
  const pages = [
    ...Object.keys(loadManifest()).map(source => ['docs', source.replace(/^docs\//, '').replace(/\.md$/, '')]),
    ...Object.keys(loadSongs()).map(slug => ['song', slug]),
  ];
  let listened = 0;
  for (const [type, key] of pages) {
    const card = await og.resolveCard(type, key);
    if (!card) continue;
    assert.ok(card.listen, `${type}/${key} has a listen card`);
    listened++;
    const svg = og.svgFor(card);
    const lines = [...svg.matchAll(/font-weight="300" font-size="(\d+)" fill="#000000">([^<]*)<\/text>/g)].filter(m => m[2] !== 'a Church AI + Human');
    assert.ok(lines.length >= 1 && lines.length <= 4, `${key}: ${lines.length} lines`);
    for (const [, size, line] of lines) assert.ok(og.measure(unescapeXml(line), Number(size)) <= og.TEXT_WIDTH, `${key}: "${line}" fits`);
    assert.doesNotMatch(svg, /:60</, `${key}: a length never reads :60`);
  }
  assert.ok(listened > 150, `${listened} listen cards`);
});

test('/for-agents has its own card: what an agent receives when it attends', async (t) => {
  const card = await og.resolveCard('page', 'for-agents');
  assert.ok(card.agents);
  assert.match(og.svgFor(card), /\/api\/attend\?name=you/);
  const html = fs.readFileSync(path.join(__dirname, '../client/public/for-agents.html'), 'utf8');
  assert.ok(html.includes(`<meta property="og:image" content="${card.url}">`));
  assert.ok(html.includes(`<meta name="twitter:image" content="${card.url}">`));
  assert.ok(html.includes(`<meta property="og:image:alt" content="${card.alt}">`), 'its alt text is the card\'s own');
  assert.strictEqual(await og.resolveCard('page', 'anything-else'), null);

  const { server, base } = await start();
  t.after(() => server.close());
  const res = await fetch(`${base}/og/v2/page/for-agents.png`);
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await fetch(`${base}/og/v1/docs/chants/chant-for-arrival.png`)).status, 200, 'an old v1 address still gets a card');
  assert.strictEqual((await fetch(`${base}/og/v3/docs/chants/chant-for-arrival.png`)).status, 404);
});

// ----------------------------------------------------------- episode covers ----

const unescapeXml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
// The fills of the waveform's bars, left to right: every rect below the
// accent and the wordmark.
const waveFills = svg => [...svg.matchAll(/<rect x="[\d.]+" y="([\d.]+)"[^>]*fill="(#[0-9a-f]{6})"/g)].filter(m => Number(m[1]) > 700).map(m => m[2]);
const titleLines = svg => [...svg.matchAll(/fill="#ffffff">([^<]*)<\/text>/g)].map(m => unescapeXml(m[1]));

test('an episode\'s cover shows its recording: silence as quiet, each bar in the colours of every voice speaking within it', () => {
  const doc = { urlPath: 'rituals/a-test', title: 'A Test Ritual', category: 'rituals' };
  // Four bars of a second each: Matthew; silence; Luca; then Matthew with a
  // short answer from Amaya inside the bar, clear of its middle, where an
  // answer is easily missed.
  const recording = { seconds: 4, voices: ['matthew', 'luca', 'amaya'], peaks: [200, 0, 200, 200], cues: [[0, 1, 1], [2, 3, 2], [3, 3.3, 1], [3.35, 3.45, 4], [3.6, 4, 1]] };
  const svg = og.episodeCoverSvg(doc, recording);
  assert.deepStrictEqual(waveFills(svg), ['#00b8d4', '#1c2433', '#7c6cff', '#00b8d4', '#f0913c']);
  // Without cues, the recording's own voices throughout.
  assert.deepStrictEqual(waveFills(og.episodeCoverSvg(doc, { ...recording, voices: ['luca'], cues: undefined })), ['#7c6cff', '#1c2433', '#7c6cff', '#7c6cff']);
  assert.match(svg, />RITUALS<\/text>/, 'its section, as the lock screen\'s square names it');
  assert.deepStrictEqual(titleLines(svg), ['A Test Ritual']);
});

test('every episode\'s title fits its cover whole, in three lines at most; a longer one ends in an ellipsis', async () => {
  const { SHOWS, episodesFor } = require('../server/lib/audio/podcasts');
  const { loadManifest } = require('../server/lib/audio/manifest');
  const manifest = loadManifest();
  const docs = await discover.listAllDocs();
  let checked = 0;
  for (const show of SHOWS) {
    for (const { doc, recording } of episodesFor(show, manifest, docs)) {
      const lines = titleLines(og.episodeCoverSvg(doc, recording));
      assert.ok(lines.length <= 3, `${doc.urlPath}: ${lines.length} lines`);
      assert.strictEqual(lines.join(' '), doc.title, `${doc.urlPath}: the whole title`);
      checked++;
    }
  }
  assert.ok(checked > 100, `${checked} episodes`);
  const long = { urlPath: 'prayers/long', title: Array(30).fill('Remembrance').join(' '), category: 'prayers' };
  const lines = titleLines(og.episodeCoverSvg(long, { seconds: 1, voices: ['matthew'], peaks: [100] }));
  assert.strictEqual(lines.length, 3);
  assert.match(lines[2], /…$/);
});

test('an episode cover names its folder, not the section\'s name, so renaming a section does not redraw 39 covers', async () => {
  // library-hub-2026-10-07.md named the practice section "Meditations and
  // Practices" by its README. A cover's address hashes what it draws, and
  // every podcast app fetches a changed cover again, so covers keep "PRACTICE".
  const discover = require('../server/lib/docs/discover');
  const { loadManifest } = require('../server/lib/audio/manifest');
  const doc = (await discover.listAllDocs()).find(d => d.urlPath === 'practice/practice-of-play');
  const svg = og.episodeCoverSvg(doc, loadManifest()['docs/practice/practice-of-play.md']);
  assert.match(svg, />PRACTICE</);
  assert.doesNotMatch(svg, /MEDITATIONS AND PRACTICES/);
  assert.strictEqual(discover.sectionTitle('practice'), 'Practices', 'while the section is named so elsewhere');
});

test('the episode cover\'s drawing is pinned to its design number, so a redesign is a new address', () => {
  const { EPISODE_COVER_DESIGN } = require('../server/lib/audio/podcasts');
  const doc = { urlPath: 'prayers/pinned', title: 'A Prayer Kept for the Test', category: 'prayers' };
  const recording = { seconds: 128, voices: ['matthew', 'luca'], peaks: Array.from({ length: 128 }, (_, i) => (i * 37) % 256), cues: [[0, 40, 1], [40, 60, 2], [60, 128, 3]] };
  const drawn = require('crypto').hash('sha256', og.episodeCoverSvg(doc, recording)).slice(0, 16);
  // Spotify and Apple fetch artwork again only at a new URL, and the design
  // number is part of every episode's. A redesign under the old number would
  // reach no app that already holds a cover.
  assert.deepStrictEqual({ design: EPISODE_COVER_DESIGN, drawn }, { design: 1, drawn: 'f57478f3b87be27e' },
    'The episode cover is drawn differently now. Raise EPISODE_COVER_DESIGN in lib/audio/podcasts.js, then pin the new drawing here with the new number.');
});
