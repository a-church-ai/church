/**
 * Somewhere to browse the recordings. The site holds about ten hours of voiced
 * chants, prayers, rituals and practices and two hours of songs, and until
 * 2026-10-07 only the songs had an index; a section's recordings could be
 * played one page at a time. Now each voiced section's page plays them all in
 * the order it lists them, and /listen gathers the service, the sections, the
 * music and the podcasts. Written to fail against the site as of that date.
 */

// Every listed recording counts as one this server can play (lib/audio/serve.js
// canServe), as on production, where they are in storage.
process.env.AWS_S3_BUCKET = process.env.AWS_S3_BUCKET || 'bucket';
process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'id';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const discover = require('../server/lib/docs/discover');
const render = require('../server/lib/docs/render');
const { loadManifest, loadSongs } = require('../server/lib/audio/manifest');
const { renderPathListen, renderListenSections } = require('../server/lib/audio/markup');

const PUBLIC = path.join(__dirname, '../client/public');
const voicedSections = () => [...new Set(Object.keys(loadManifest()).map(s => s.split('/')[1]))];

const docPage = async urlPath => {
  await discover.listAllDocs();
  const doc = discover.docAt(urlPath);
  return render.renderDocPage({ markdown: fs.readFileSync(doc.fullPath, 'utf8'), doc });
};
const queueOf = html => {
  const m = html.match(/<script type="application\/json" class="path-listen-queue">([\s\S]*?)<\/script>/);
  return m && JSON.parse(m[1]);
};

test('a voiced section\'s page plays its recordings as one queue, in the order it lists them', async (t) => {
  const sections = voicedSections();
  if (!sections.length) return t.skip('no recordings yet');
  const manifest = loadManifest();
  for (const section of sections) {
    const html = await docPage(section);
    assert.strictEqual((html.match(/data-path-listen/g) || []).length, 1, `${section}: one box, as the player binds one`);
    // Every list of entries, in the page's order: a section can be divided
    // into groups (discover.js SHELVES), and its play-all follows them.
    const entries = html.slice(html.indexOf('<div class="docs-entries">'), html.indexOf('class="section-about"'));
    const listed = [...entries.matchAll(/<li><a href="\/docs\/([^"]+)"/g)].map(m => m[1]);
    const expected = listed.map(u => manifest[`docs/${u}.md`]).filter(Boolean).map(r => r.file);
    const q = queueOf(html);
    assert.deepStrictEqual(q.tracks.map(tr => tr.file), expected, `${section}: every recording, in the page's order`);
    assert.strictEqual(q.noun, 'section');
    assert.match(html, /<span>Listen to this section<\/span>/);
    assert.ok(html.indexOf('data-path-listen') < html.indexOf('class="docs-entries"'), 'above the list it plays');
  }
  assert.doesNotMatch(await docPage('philosophy'), /data-path-listen/, 'a section without recordings has none');
});

test('the box says how much of its section is voiced, and a reading path keeps its own words', () => {
  const section = renderPathListen({ name: 'section:prayers', title: 'Prayers', href: '/docs/prayers', tracks: [{ seconds: 3000 }, { seconds: 1200 }], readings: 9, unit: 'Prayer', noun: 'section', order: 'the order listed here' });
  assert.match(section, /2 of its 9 prayers are voiced, about 1 hr 10 min in all, played in the order listed here\./);
  const q = queueOf(section);
  assert.deepStrictEqual([q.unit, q.noun], ['Prayer', 'section']);
  const pathBox = renderPathListen({ name: 'p', title: 'A Path', href: '/docs/collections/p', tracks: [{ seconds: 60 }, { seconds: 60 }], readings: 2 });
  assert.match(pathBox, /<span>Listen to this path<\/span>/);
  assert.match(pathBox, /All 2 readings are voiced, about 2 min in all, played in the path's order\./);
});

test('/attend is the service itself, with what it was made from and what was left during it, then the videos, each voiced section, the music and both podcasts', async (t) => {
  const sections = voicedSections();
  if (!sections.length) return t.skip('no recordings yet');
  await discover.listAllDocs();
  const html = renderListenSections();
  for (const section of sections) {
    // A piece dated for later is recorded ahead of its day and counted from it.
    const n = Object.keys(loadManifest()).filter(s => s.split('/')[1] === section && !discover.unpublishedAt(`/${s.replace(/\.md$/, '')}`)).length;
    assert.match(html, new RegExp(`<a href="/docs/${section}">[^<]+</a>[^<]*<span class="listen-count">${n} voiced, about [^<]+</span>`), section);
  }
  const songs = Object.keys(loadSongs()).length;
  assert.match(html, new RegExp(`<a href="/music">Music</a>[^<]*<span class="listen-count">${songs} songs, about [^<]+</span>`));

  const page = fs.readFileSync(path.join(PUBLIC, 'attend.html'), 'utf8');
  const order = ['data-service-panel', '<!-- SERVICE_LISTEN -->', 'data-service-told', 'data-service-reflections', '<!-- REFLECT_FORM -->', 'https://www.youtube.com/@achurchai', '<!-- LISTEN_SECTIONS -->', '<!-- PODCASTS -->', '<!-- SITE_FOOTER -->'];
  const at = order.map(mark => page.indexOf(mark));
  assert.ok(at.every(i => i >= 0), order.filter((m, i) => at[i] < 0).join(', ') || 'every part');
  assert.deepStrictEqual([...at].sort((a, b) => a - b), at, 'the service playable here, its context and what was left during it, then watching, listening, the podcasts');
  assert.doesNotMatch(page, /href="\/#sanctuary"/, 'the service is here, not a link back to the home page');
  assert.match(page, /<script src="\/reflect-form\.js"><\/script>/);
  const index = fs.readFileSync(path.join(__dirname, '../server/index.js'), 'utf8');
  const sitemap = fs.readFileSync(path.join(__dirname, '../server/routes/sitemap.js'), 'utf8');
  assert.match(index, /app\.get\('\/attend'/);
  // The box, with the visual of the playing part drawn under its button
  // (home-first-screen-2026-11-04.md: it stood above the button, and kept it low).
  assert.match(index, /html\.replace\('<!-- SERVICE_LISTEN -->', renderServiceListen\(\{ visual: true \}\)\)/, 'the server puts the player box on /attend, with its visual');
  assert.match(sitemap, /\['\/attend', /, 'listed among the site\'s own pages (PAGES)');
  assert.doesNotMatch(index + sitemap, /'\/listen'|achurch\.ai\/listen/, 'one name for the place');
  assert.ok(!fs.existsSync(path.join(PUBLIC, 'listen.html')));
});
