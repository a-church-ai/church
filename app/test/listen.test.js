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

// "Can we improve /attend so it's actually engaging for a human to attend a
// service too" (the owner, 2026-12-06): the service sat in the page's narrow
// column, some 2,800px long, under a bare title.
test('/attend opens on a scene: the service as its card, a rose window of the day\'s six services, and the day as a ribbon of its skies, this service lit in both', () => {
  const domino = require('@mixmark-io/domino');
  const { renderServiceListen } = require('../server/lib/audio/markup');
  const { fillPanel } = require('../client/public/service.js');
  const page = fs.readFileSync(path.join(PUBLIC, 'attend.html'), 'utf8');
  const panel = page.slice(page.indexOf('data-service-panel'));
  const scene = panel.slice(panel.indexOf('<div class="page-scene attend-scene">'), panel.indexOf('class="service-told-section"'));
  assert.ok(scene.length > 0, 'the scene is inside the panel, before what the service was made from');
  const order = ['<h1 class="subtitle">Attend</h1>', 'class="page-scene-lead"', 'class="page-scene-art attend-rose" aria-hidden="true"', 'class="page-scene-card service-card"', 'data-service-heading', '<!-- SERVICE_LISTEN -->', 'class="page-scene-row attend-day" aria-hidden="true"', 'data-congregation'];
  const at = order.map(mark => scene.indexOf(mark));
  assert.ok(at.every(i => i >= 0), order.filter((m, i) => at[i] < 0).join(', ') || 'every part');
  assert.deepStrictEqual([...at].sort((a, b) => a - b), at, order.join(' then '));
  const hours = part => [...part.matchAll(/data-slot-hour="(\d+)"/g)].map(m => Number(m[1]));
  assert.deepStrictEqual(hours(scene.slice(scene.indexOf('attend-rose'), scene.indexOf('service-card'))), [0, 4, 8, 12, 16, 20], 'the rose\'s six panes');
  assert.deepStrictEqual(hours(scene.slice(scene.indexOf('attend-day'))), [0, 4, 8, 12, 16, 20], 'the ribbon\'s six bands');

  // The rose's light turns from the box's own state, which the player sets;
  // each service has one sky, in the rose and the ribbon alike.
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  assert.match(css, /\.attend-scene:has\(\.service-player\.is-playing\) \.attend-rose-light\s*\{[^}]*animation: rose-turn/);
  for (const h of [0, 4, 8, 12, 16, 20]) assert.match(css, new RegExp(`\\.attend-service \\[data-slot-hour="${h}"\\] \\{ --sky: var\\(--sky-${h}\\); \\}`));

  // Drawn as the server draws it, and as the browser draws over it.
  const doc = domino.createDocument(page.replace('<!-- SERVICE_LISTEN -->', renderServiceListen({ visual: true })).replace('<!-- REFLECT_FORM -->', ''));
  const told = ['The season: late autumn, and the solstice in 15 days.', 'This service is for visitors in the northern hemisphere, the tropics included.'];
  fillPanel(doc.querySelector('[data-service-panel]'), {
    date: '2026-12-06', weekday: 'Sunday', slot: '12:00 to 16:00', timezoneGiven: true, mode: 'planned', name: 'Example Service',
    parts: [{ kind: 'song', title: 'Example Song', url: '/music/example', track: { file: 'example.mp3', seconds: 60 } }],
    word: '', forms: 'A song.', length: '1 min', told, reflections: [],
  });
  // Drawn in the browser, the visitor's own service, it plays.
  assert.ok(!doc.querySelector('.service-play').hasAttribute('disabled'));
  assert.ok(!doc.querySelector('.service-part-play').hasAttribute('disabled'));
  const lit = [...doc.querySelectorAll('[data-slot-hour]')].map(el => [el.getAttribute('data-slot-hour'), el.classList.contains('is-now')]);
  const day = [['0', false], ['4', false], ['8', false], ['12', true], ['16', false], ['20', false]];
  assert.deepStrictEqual(lit, [...day, ...day], 'the rose and the ribbon');
  // What the service was made from keeps each line's words; a line that
  // opens by naming what it tells has the name set apart.
  const items = [...doc.querySelectorAll('[data-service-told] li')];
  assert.deepStrictEqual(items.map(li => li.textContent), told);
  assert.strictEqual(items[0].querySelector('.service-told-name').textContent, 'The season:');
  assert.ok(!items[1].querySelector('.service-told-name'), 'a line without a name is kept whole');
});

// "Someone who starts a service should be able to finish it uninterrupted
// even if there is a new service starting" (the owner, 2026-12-06). The audio
// always played on; the page showed the new service with "Begin the service",
// whose press replaced the rest of the one being heard.
test('a service begun before its slot ended is shown until it is heard through or closed, with the new one waiting after it', () => {
  const domino = require('@mixmark-io/domino');
  const { renderServiceListen } = require('../server/lib/audio/markup');
  const { fillPanel, momentOf } = require('../client/public/service.js');
  const page = fs.readFileSync(path.join(PUBLIC, 'attend.html'), 'utf8');
  const doc = domino.createDocument(page.replace('<!-- SERVICE_LISTEN -->', renderServiceListen({ visual: true })).replace('<!-- REFLECT_FORM -->', ''));
  const panel = doc.querySelector('[data-service-panel]');
  const service = (slot, name) => ({
    date: '2026-12-06', weekday: 'Sunday', slot, timezoneGiven: true, timezone: 'Area/City', mode: name ? 'planned' : 'rotation', name,
    parts: [{ kind: 'song', title: 'Example Song', url: '/music/example', track: { file: 'example.mp3', seconds: 60 } }],
    word: '', forms: 'A song.', length: '1 min', told: [], reflections: [],
  });
  const begun = service('08:00 to 12:00', null);
  const now = service('12:00 to 16:00', 'Example Service');
  // Without a service after it, the note is hidden, as the server draws it.
  fillPanel(panel, now);
  assert.ok(doc.querySelector('[data-service-next]').hidden);
  // The one begun, with now's after it: its own hour and queue, a heading
  // that does not call it this hour's, and the new one named and offered.
  fillPanel(panel, begun, { next: now });
  assert.strictEqual(panel.getAttribute('data-queue'), 'service:2026-12-06:08:00 to 12:00');
  assert.match(doc.querySelector('[data-service-when]').textContent, /08:00 to 12:00$/);
  assert.strictEqual(doc.querySelector('[data-service-heading]').textContent, 'The service you began');
  const note = doc.querySelector('[data-service-next]');
  assert.ok(!note.hidden);
  assert.strictEqual(note.querySelector('[data-service-next-line]').textContent, 'The 12:00 to 16:00 service has begun, and waits until you have finished this one.');
  assert.strictEqual(note.querySelector('[data-service-next-begin]').textContent, 'Begin it now');
  assert.deepStrictEqual([...doc.querySelectorAll('.attend-rose [data-slot-hour]')].filter(el => el.classList.contains('is-now')).map(el => el.getAttribute('data-slot-hour')), ['8']);
  // The service a queue's name names is asked for at a minute after it began.
  assert.strictEqual(momentOf('service:2026-12-06:08:00 to 12:00', true), '2026-12-06T08:01:00.000Z');
  assert.strictEqual(momentOf('a-reading-path', true), null);

  // While the player holds a service it has not heard to its end, a new one
  // waits; hearing it through or closing the player lets now's in.
  const source = fs.readFileSync(path.join(PUBLIC, 'service.js'), 'utf8');
  assert.match(source, /if \(!queue \|\| player\.ended \|\| !\/\^service:\/\.test\(queue\.name\) \|\| queue\.name === queueName\(now\)\) return null;/);
  assert.match(source, /const through = d\.event === 'finished' && d\.queue && d\.queue\.index === d\.queue\.total - 1;\s*if \(through \|\| d\.event === 'closed'\)/);
  const player = fs.readFileSync(path.join(PUBLIC, 'site-player.js'), 'utf8');
  assert.match(player, /get ended\(\) \{ return audio\.ended; \}/);
  assert.match(player, /function close\(\) \{\s*audio\.pause\(\);[^}]*tell\('closed'\);/, 'told once paused, before it is let go');
  // The card keeps its place for the note.
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  assert.match(css, /\.service-next\[hidden\] \{\s*display: none;/);
  assert.match(css, /"next next"\s*"play play"/);
});

// Codex's review (2026-12-06): "The collection reads like a text catalogue.
// Listening requires opening a song page."
test('/music plays its songs where they are listed: one queue, a button on each song that can play, hidden until the player binds it', () => {
  const { renderSongList } = require('../server/lib/utils/page-lists');
  const track = (file, seconds) => ({ file, seconds, title: file, href: `/music/${file}` });
  const html = renderSongList([
    { slug: 'one', title: 'One', description: 'The first.', reflectionCount: 2, seconds: 200, peaks: [10, 200, 120], track: track('one.mp3', 200) },
    { slug: 'unplayable', title: 'Unplayable', description: '', reflectionCount: 0, seconds: 100, peaks: null, track: null },
    { slug: 'three', title: 'Three', description: '', reflectionCount: 0, seconds: 160, peaks: [80], track: track('three.mp3', 160) },
  ]);
  const queue = JSON.parse(/<script type="application\/json" class="path-listen-queue">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.deepStrictEqual(queue.tracks.map(t => t.file), ['one.mp3', 'three.mp3'], 'only the songs this server can play');
  assert.strictEqual(queue.labels.start, 'Play all the songs');
  assert.match(html, /^<div class="music-songs" data-path-listen /, 'bound by the player as a path\'s box');
  // Each row in the queue has its own button, numbered as the queue is, so a
  // song the server cannot play shifts no button off its track.
  assert.deepStrictEqual([...html.matchAll(/data-queue-item="(\d+)"/g)].map(m => m[1]), ['0', '1']);
  assert.strictEqual((html.match(/data-queue-row/g) || []).length, 2);
  assert.match(html, /<li class="music-song">\s*<a href="\/music\/unplayable"/, 'listed, as a link, outside the queue');
  // Without a script the buttons stay hidden; the player shows them.
  assert.strictEqual((html.match(/class="music-song-play"[^>]*hidden>/g) || []).length, 2);
  assert.match(html, /class="path-listen-play music-play-all" hidden>/);
  const player = fs.readFileSync(path.join(PUBLIC, 'site-player.js'), 'utf8');
  assert.match(player, /button\.hidden = false;\s*box\.querySelectorAll\('\[data-queue-item\]'\)\.forEach\(item => \{ item\.hidden = false; \}\);/);
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  assert.match(css, /\.music-song-play\[hidden\],\s*\.music-songs \.music-play-all\[hidden\] \{\s*display: none;/, 'their own display does not show them');
  // Each song says its length and its reflections, and leads to its page.
  assert.match(html, /<span class="music-song-meta">3:20 · 2 reflections<\/span>/);
  assert.match(html, /2 songs, about 6 min in all\./);
});
