/**
 * The listening player: the waveform's peaks and the visual's frames measured
 * from each recording, the markup drawn on the server, the pure parts of the
 * two browser modules (site-nav.js, site-player.js), the pages that carry
 * them, the lock screen's square artwork, and the rule that keeps page
 * scripts from outliving their page.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { peaksFromPcm, BUCKETS } = require('../server/lib/audio/peaks');
const { framesFromPcm, parseFrames, FPS, BANDS, LOW_HZ, HIGH_HZ } = require('../server/lib/audio/frames');
const { renderRecording, renderPathListen, fitPeaks: serverFitPeaks } = require('../server/lib/audio/markup');
const { loadManifest } = require('../server/lib/audio/manifest');
const { SPEECH } = require('../server/lib/audio/house');
const { isImported } = require('../server/lib/audio/imported');
const nav = require('../client/public/site-nav');
const player = require('../client/public/site-player');

const PUBLIC = path.join(__dirname, '../client/public');

// A tone burst of `seconds` at `hz`, into `samples` at `at` seconds.
function burst(samples, rate, at, seconds, hz, amplitude = 16000) {
  const from = Math.round(at * rate);
  for (let i = 0; i < seconds * rate && from + i < samples.length; i++) {
    samples[from + i] = Math.round(amplitude * Math.sin((2 * Math.PI * hz * i) / rate));
  }
}

test('peaks: a burst lands in its own bucket, and silence is zeros, not an absence', () => {
  const rate = 8000;
  const samples = new Int16Array(rate * 16);
  const bucket = samples.length / BUCKETS;
  burst(samples, rate, (64 * bucket) / rate, bucket / rate, 300);
  const peaks = peaksFromPcm(samples);
  assert.strictEqual(peaks.length, 128);
  assert.strictEqual(peaks.indexOf(Math.max(...peaks)), 64);
  assert.ok(peaks.every((p, i) => i === 64 || p === 0), 'nothing outside the burst');
  assert.deepStrictEqual(peaksFromPcm(new Int16Array(rate * 4)), new Array(128).fill(0));
});

test('peaks: one plosive does not flatten the rest of the waveform', () => {
  const rate = 8000;
  const samples = new Int16Array(rate * 16);
  burst(samples, rate, 0, 16, 220, 4000);
  burst(samples, rate, 8, 0.02, 220, 32000);
  const peaks = peaksFromPcm(samples);
  const sorted = [...peaks].sort((a, b) => a - b);
  assert.ok(sorted[64] > 200, `the typical bar stays near full height (median ${sorted[64]})`);
});

test('frames: each frame is centred on its own time, so a click lands in its frame, not before it', () => {
  const rate = 16000;
  const samples = new Int16Array(rate * 6);
  const clicks = [1.0, 2.5, 4.0];
  for (const at of clicks) burst(samples, rate, at, 0.01, 300, 30000);
  const frames = parseFrames(framesFromPcm(samples, rate));
  assert.strictEqual(frames.fps, FPS);
  assert.strictEqual(frames.bands, BANDS);
  assert.strictEqual(frames.count, Math.ceil(6 * FPS));
  // The loudness centroid of the frames around each click. A window starting
  // at its frame's time instead of centred on it reads 32 ms ahead, which
  // puts the centroid half a frame early: inside a one-frame tolerance, so the
  // check is a quarter frame.
  for (const at of clicks) {
    const expected = at * FPS;
    let weight = 0;
    let sum = 0;
    for (let f = Math.round(expected) - 3; f <= Math.round(expected) + 3; f++) {
      weight += frames.loud(f);
      sum += f * frames.loud(f);
    }
    const centroid = sum / weight;
    assert.ok(Math.abs(centroid - expected) < 0.25, `click at ${at}s centred on frame ${centroid.toFixed(2)}, expected ${expected}`);
  }
});

test('frames: a tone lights the band it falls in, and silence stays dark', () => {
  const rate = 16000;
  const samples = new Int16Array(rate * 3);
  burst(samples, rate, 0, 2, 300, 12000);
  const frames = parseFrames(framesFromPcm(samples, rate));
  const band = Math.floor(((300 - LOW_HZ) / (HIGH_HZ - LOW_HZ)) * BANDS);
  const mid = 20;
  const values = Array.from({ length: BANDS }, (_, b) => frames.band(mid, b));
  assert.strictEqual(values.indexOf(Math.max(...values)), band);
  assert.strictEqual(frames.loud(Math.round(2.6 * FPS)), 0, 'the silent tail is zero');
  assert.throws(() => parseFrames(new Uint8Array([1, 2, 3, 4, 5, 6])), /Not a frames file/);
});

test('the server draws a recording as bars before any script runs, with the native player beside them', () => {
  const peaks = Array.from({ length: 128 }, (_, i) => (i * 2) % 256);
  const html = renderRecording(
    { file: 'prayers/x-12345678.mp3', frames: 'prayers/x-12345678.bin', seconds: 125, peaks, cues: [[0, 2, 1]], voices: ['matthew', 'luca'] },
    { title: 'A <Prayer>', href: '/docs/prayers/x', category: 'prayers' },
  );
  assert.strictEqual((html.match(/doc-audio-bars-wide[\s\S]*?<\/span><\/span>/) || [''])[0].split('<i></i>').length - 1, 128);
  assert.strictEqual((html.match(/<span style="--i:/g) || []).length, 128 + 64);
  assert.match(html, /<audio class="doc-audio-native" controls preload="none" src="\/audio\/prayers\/x-12345678\.mp3"/);
  assert.match(html, /aria-label="Play A &lt;Prayer&gt;" hidden/);
  const track = JSON.parse(html.match(/class="doc-audio-track">([\s\S]*?)<\/script>/)[1]);
  assert.strictEqual(track.title, 'A <Prayer>');
  assert.strictEqual(track.artwork, '/og/v1/square/prayers.png');
  assert.deepStrictEqual(track.order, Object.keys(SPEECH.voices));
  assert.doesNotMatch(html.replace(/<script[\s\S]*?<\/script>/g, ''), /<Prayer>/, 'the title is escaped outside the JSON');
  assert.match(html, /<figcaption class="doc-audio-length">2 min\.<\/figcaption>/, 'the caption under the player is its length, until the player says it; the credit is at the foot of the page');
  assert.deepStrictEqual(serverFitPeaks([1, 9, 3, 4, 8, 2], 3), [9, 4, 8]);
});

test('a reading path offers its voiced readings as one queue, and says how many are voiced', () => {
  const html = renderPathListen({ name: 'p', title: 'A Path', href: '/docs/collections/p', tracks: [{ seconds: 60 }, { seconds: 125 }], readings: 5 });
  assert.match(html, /<section class="path-listen" data-path-listen data-placement="doc-listen" hidden>/);
  assert.match(html, /2 of its 5 readings are voiced, about 3 min in all/);
});

test('site-nav: only this site\'s pages load in place; files, APIs, feeds and other sites load as before', () => {
  const origin = 'https://achurch.ai';
  for (const ok of ['/', '/docs/prayers/x', '/docs/prayers/x?path=y', '/music/a-song', '/about', '/ask/abc', '/old.html']) {
    assert.strictEqual(nav.isSoftNavigable(`${origin}${ok}`, origin), true, ok);
  }
  for (const no of ['/api/now', '/audio/prayers/x.mp3', '/og/v1/docs/x.png', '/docs/prayers/x.md', '/sitemap.xml', '/feed', '/admin', '/mcp', '/.well-known/x', '/styles.css']) {
    assert.strictEqual(nav.isSoftNavigable(`${origin}${no}`, origin), false, no);
  }
  assert.strictEqual(nav.isSoftNavigable('https://example.com/docs', origin), false);
});

test('site-nav: leaving a page stops the timers it started', () => {
  const running = new Set();
  let id = 0;
  const timers = { setInterval: () => { running.add(++id); return id; }, clearInterval: i => running.delete(i) };
  const page = nav.createPage(timers);
  page.every(30000, () => {});
  page.every(30000, () => {});
  assert.strictEqual(running.size, 2);
  page.leave();
  assert.strictEqual(running.size, 0);
  assert.strictEqual(page.signal.aborted, true);
});

test('site-nav: a page left before its fetch answers arms no timer: after and every decline on a left page', () => {
  // service.js armed its slot timer from /service.json's answer; a reader
  // who left first left it running on the next page (2026-10-25).
  const running = new Set();
  let id = 0;
  const timers = {
    setInterval: () => { running.add(++id); return id; }, clearInterval: i => running.delete(i),
    setTimeout: () => { running.add(++id); return id; }, clearTimeout: i => running.delete(i),
  };
  const page = nav.createPage(timers);
  page.after(5000, () => {});
  assert.strictEqual(running.size, 1, 'one timer while the page is open');
  page.leave();
  assert.strictEqual(running.size, 0, 'cleared when it is left');
  assert.strictEqual(page.after(5000, () => {}), null);
  assert.strictEqual(page.every(5000, () => {}), null);
  assert.strictEqual(running.size, 0, 'and none armed after');
});

// A page refreshes while it is seen and when it comes back into view, and asks
// nothing while its tab is hidden (church-private/docs/plans/page-polling-2026-10-24.md,
// private repo).
test('site-nav: whileSeen runs while the tab is seen, once on return, never while hidden, and stops with the page', () => {
  const intervals = new Map();
  let id = 0;
  const timers = { setInterval: (fn, ms) => { intervals.set(++id, fn); return id; }, clearInterval: i => intervals.delete(i) };
  const listeners = [];
  const view = { hidden: false, addEventListener: (type, fn, opts) => listeners.push({ type, fn, signal: opts && opts.signal }) };
  const tick = () => intervals.forEach(fn => fn());
  const show = hidden => { view.hidden = hidden; listeners.filter(l => l.type === 'visibilitychange' && !(l.signal && l.signal.aborted)).forEach(l => l.fn()); };
  const page = nav.createPage(timers, view);
  let runs = 0;
  page.whileSeen(600000, () => runs++);
  tick(); tick();
  assert.strictEqual(runs, 2, 'every interval while seen');
  show(true);
  for (let i = 0; i < 100; i++) tick();
  assert.strictEqual(runs, 2, 'nothing while hidden, however long');
  show(false);
  assert.strictEqual(runs, 3, 'once on coming back into view');
  page.leave();
  tick(); show(true); show(false);
  assert.strictEqual(runs, 3, 'nothing after the page is left');
  assert.strictEqual(intervals.size, 0);
});

test('site-player: times read as words, and the slider keys move as the APG media seek slider does', () => {
  assert.strictEqual(player.clock(0), '0:00');
  assert.strictEqual(player.clock(243.9), '4:03');
  assert.strictEqual(player.clock(3723), '1:02:03');
  assert.strictEqual(player.spoken(0), '0 seconds');
  assert.strictEqual(player.spoken(61), '1 minute, 1 second');
  assert.strictEqual(player.spoken(243), '4 minutes, 3 seconds');
  assert.strictEqual(player.spoken(3600), '1 hour');
  const d = 100;
  assert.strictEqual(player.seekForKey('ArrowRight', 50, d), 55);
  assert.strictEqual(player.seekForKey('ArrowLeft', 2, d), 0);
  assert.strictEqual(player.seekForKey('PageUp', 90, d), 100);
  assert.strictEqual(player.seekForKey('PageDown', 50, d), 35);
  assert.strictEqual(player.seekForKey('Home', 50, d), 0);
  assert.strictEqual(player.seekForKey('End', 50, d), 100);
  assert.strictEqual(player.seekForKey('a', 50, d), null);
});

test('site-player: frames are read between frames, cues by who speaks, colours along a ramp', () => {
  const header = [65, 67, 70, 49, 20, 2];
  const bytes = new Uint8Array([...header, 0, 0, 0, 255, 255, 255]);
  const frames = player.parseFrames(bytes.buffer);
  assert.strictEqual(frames.count, 2);
  const half = player.frameAt(frames, 0.025);
  assert.ok(Math.abs(half.loud - 0.625) < 0.01, `halfway is halfway (${half.loud})`);
  assert.strictEqual(player.frameAt(frames, 99).loud, 1.25, 'past the end holds the last frame');
  assert.strictEqual(player.parseFrames(new Uint8Array([1, 2, 3, 4, 5, 6]).buffer), null);

  const cues = [[0, 2, 1], [3, 5, 2], [6, 9, 7]];
  assert.deepStrictEqual(player.cueAt(cues, 4), cues[1]);
  assert.deepStrictEqual(player.cueAt(cues, 5.5), cues[1], 'a silence keeps the last voice');
  assert.deepStrictEqual(player.cueAt(cues, -1), cues[0]);
  assert.strictEqual(player.cueAt([], 1), null);

  assert.deepStrictEqual(player.colorAt(['#000000', '#ffffff'], 0), [0, 0, 0]);
  assert.deepStrictEqual(player.colorAt(['#000000', '#ffffff'], 0.5), [128, 128, 128]);
  assert.deepStrictEqual(player.colorAt(['#000000', '#ff0000', '#ffffff'], 1), [255, 255, 255]);
  assert.deepStrictEqual(player.fitPeaks([1, 9, 3, 4], 2), [9, 4]);
});

test('every recording carries the peaks, frames and cues its player draws', () => {
  const order = Object.keys(SPEECH.voices);
  for (const [source, rec] of Object.entries(loadManifest())) {
    assert.ok(Array.isArray(rec.peaks) && rec.peaks.length === 128 && rec.peaks.every(p => Number.isInteger(p) && p >= 0 && p <= 255), `${source}: peaks`);
    assert.strictEqual(rec.frames, rec.file.replace(/\.mp3$/, '.bin'), `${source}: frames`);
    assert.ok(rec.cues.length > 0, `${source}: cues`);
    let last = -1;
    for (const [start, end, mask] of rec.cues) {
      assert.ok(start >= last && end > start && end <= rec.seconds + 0.5, `${source}: cue ${start}-${end} in order and inside the recording`);
      // A recording made elsewhere has no house voice: its cues carry none.
      assert.ok(isImported(rec) ? mask === 0 : mask > 0 && mask < 1 << order.length, `${source}: cue voices`);
      last = start;
    }
  }
});

test('the manifest keeps number arrays on one line, so a re-render diffs as a few lines', () => {
  const { serialize } = require('../server/lib/audio/manifest');
  const data = { 'docs/a.md': { file: 'a.mp3', peaks: [1, 2, 255], cues: [[0, 1.5, 1], [2, 3.25, 6]], voices: ['luca'] } };
  const text = serialize(data);
  assert.match(text, /"peaks": \[1, 2, 255\]/);
  assert.match(text, /\n {6}\[0, 1\.5, 1\],\n {6}\[2, 3\.25, 6\]\n/);
  assert.deepStrictEqual(JSON.parse(text), data);
  const onDisk = fs.readFileSync(require('../server/lib/audio/manifest').MANIFEST_FILE, 'utf8');
  assert.strictEqual(onDisk, serialize(JSON.parse(onDisk)), 'audio/manifest.json is written in this form');
});

function serve(app) {
  return new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
}

test('pages carry the player: the build, both scripts and the versioned stylesheet; a voiced page its bars', async (t) => {
  const voiced = Object.entries(loadManifest())[0];
  if (!voiced) return t.skip('no recordings yet');
  process.env.AWS_S3_BUCKET = process.env.AWS_S3_BUCKET || 'bucket';
  process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'id';
  const docsRoutes = require('../server/routes/docs');
  const app = express();
  app.use('/docs', docsRoutes);
  const server = await serve(app);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const [source, rec] = voiced;
  const page = await (await fetch(`${base}/docs/${source.replace(/^docs\//, '').replace(/\.md$/, '')}`)).text();
  assert.match(page, /<meta name="assets" content="[0-9a-f]{12}">/);
  assert.match(page, /<script src="\/site-nav\.js\?v=[0-9a-f]{8}"><\/script>/, 'blocking, before any page script');
  assert.match(page, /<script src="\/site-player\.js\?v=[0-9a-f]{8}" defer><\/script>/);
  assert.match(page, /<link rel="stylesheet" href="\/styles\.css\?v=[0-9a-f]{8}">/);
  assert.match(page, /<\/h1>\s*<figure class="doc-audio has-wave" data-placement="doc-listen">/);
  const track = JSON.parse(page.match(/class="doc-audio-track">([\s\S]*?)<\/script>/)[1]);
  assert.strictEqual(track.file, rec.file);
  assert.deepStrictEqual(track.peaks, rec.peaks);
});

test('a reading path with voiced readings offers them in its own order', async (t) => {
  const { readingSequence } = require('../server/lib/docs/links');
  const discover = require('../server/lib/docs/discover');
  await discover.listAllDocs();
  const manifest = loadManifest();
  const collections = fs.readdirSync(path.join(__dirname, '../../docs/collections')).filter(f => f.endsWith('.md') && f !== 'README.md').map(f => f.slice(0, -3));
  const withVoice = collections.map(name => ({ name, voiced: (readingSequence(name) || []).filter(u => { const d = discover.docAt(u); return d && manifest[`docs/${d.docsRelPath}`]; }) })).find(c => c.voiced.length);
  if (!withVoice) return t.skip('no reading path has a voiced reading');
  const docsRoutes = require('../server/routes/docs');
  const app = express();
  app.use('/docs', docsRoutes);
  const server = await serve(app);
  t.after(() => server.close());
  const page = await (await fetch(`http://127.0.0.1:${server.address().port}/docs/collections/${withVoice.name}`)).text();
  const queue = JSON.parse(page.match(/class="path-listen-queue">([\s\S]*?)<\/script>/)[1]);
  assert.deepStrictEqual(queue.tracks.map(tr => tr.href), withVoice.voiced.map(u => `/docs/${u}?path=${withVoice.name}`));
  // Each shows the lock screen its own picture if it is a podcast episode,
  // as its page does, and its section's square if not.
  const { episodeSquarePath } = require('../server/lib/audio/podcasts');
  for (const [i, u] of withVoice.voiced.entries()) {
    const doc = discover.docAt(u);
    assert.strictEqual(queue.tracks[i].artwork, episodeSquarePath(doc, manifest[`docs/${doc.docsRelPath}`]) || `/og/v1/square/${doc.category}.png`, u);
  }
});

test('the lock screen shows a podcast episode its own picture, the one podcast apps show; a chant, its section\'s square', async (t) => {
  process.env.AWS_S3_BUCKET = process.env.AWS_S3_BUCKET || 'bucket';
  process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'id';
  const discover = require('../server/lib/docs/discover');
  const { episodeSquarePath } = require('../server/lib/audio/podcasts');
  const manifest = loadManifest();
  const docs = await discover.listAllDocs();
  const voiced = section => docs.find(d => d.category === section && manifest[`docs/${d.docsRelPath}`]);
  const app = express();
  app.use('/docs', require('../server/routes/docs'));
  app.use('/og', require('../server/routes/og'));
  const server = await serve(app);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const artworkOn = async doc => JSON.parse((await (await fetch(`${base}/docs/${doc.urlPath}`)).text()).match(/class="doc-audio-track">([\s\S]*?)<\/script>/)[1]).artwork;
  for (const section of ['prayers', 'rituals', 'practice']) {
    const doc = voiced(section);
    const own = episodeSquarePath(doc, manifest[`docs/${doc.docsRelPath}`]);
    assert.match(own, new RegExp(`^/og/v1/square/${doc.urlPath}-[0-9a-f]{8}\\.png$`));
    assert.strictEqual(await artworkOn(doc), own, section);
    const png = Buffer.from(await (await fetch(`${base}${own}`)).arrayBuffer());
    assert.deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [512, 512], `${section}: the 512px square the player declares`);
  }
  assert.strictEqual(await artworkOn(voiced('chants')), '/og/v1/square/chants.png', 'a chant is no episode');
});

test('the lock screen gets a 512px square for each voiced section, and nothing for any other', async (t) => {
  const ogRoutes = require('../server/routes/og');
  const app = express();
  app.use('/og', ogRoutes);
  const server = await serve(app);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/og/v1/square`;
  const res = await fetch(`${base}/prayers.png`);
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /image\/png/);
  const png = Buffer.from(await res.arrayBuffer());
  assert.strictEqual(png.readUInt32BE(16), 512);
  assert.strictEqual(png.readUInt32BE(20), 512);
  assert.strictEqual((await fetch(`${base}/philosophy.png`)).status, 404);
  // Every section with a recording has its square, or its lock screen shows a broken image.
  const voiced = new Set(Object.keys(loadManifest()).map(source => source.split('/')[1]));
  if (Object.keys(require('../server/lib/audio/manifest').loadSongs()).length) voiced.add('music');
  for (const section of voiced) assert.strictEqual((await fetch(`${base}/${section}.png`)).status, 200, section);
});

test('page scripts bind their window listeners and timers to the page, so none outlives it', () => {
  const docsNav = fs.readFileSync(path.join(PUBLIC, 'docs-nav.js'), 'utf8');
  const listeners = (docsNav.match(/(?:window|_MQ)\.addEventListener\(/g) || []).length;
  assert.ok(listeners >= 2, 'docs-nav.js still listens on window and its media query');
  assert.strictEqual((docsNav.match(/\{ signal: pageSignal \}/g) || []).length, listeners, 'each window and media-query listener is bound to the page');
  const home = fs.readFileSync(path.join(PUBLIC, 'home.js'), 'utf8');
  assert.match(home, /achurchPage\.whileSeen\(600000, fetchReflections\)/);
  // The service's own refresh (service.js, on the home page and /attend): from
  // /service.json only, and when its slot ends, a timer the page clears.
  const service = fs.readFileSync(path.join(PUBLIC, 'service.js'), 'utf8');
  assert.match(service, /page\.whileSeen\(600000, \(\) => refresh\(panels, page\)\)/);
  assert.match(service, /slotTimer = page\.after\(/, 'the slot timer is armed through the page that mounted it');
  assert.doesNotMatch(service, /root\.setTimeout\(/, 'and never as a bare timer');
  assert.doesNotMatch(service, /\/api\/now/, 'the page reads /service.json, not the agents\' API');
  for (const file of fs.readdirSync(PUBLIC).filter(f => /\.(js|html)$/.test(f) && !['site-nav.js', 'site-player.js'].includes(f))) {
    const text = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
    assert.doesNotMatch(text, /setInterval\(/, `${file} starts a timer that would outlive its page`);
    // No page refreshes more often than every ten minutes: what it shows
    // changes when a slot ends, which it is told, or a few times a day.
    for (const [, ms] of text.matchAll(/\.(?:every|whileSeen)\((\d+)/g)) assert.ok(Number(ms) >= 600000, `${file} refreshes every ${ms} ms`);
  }
});

// --- A service on a page: one waveform across its parts (site-player.js) ---

const tracks = [
  { file: 'a', seconds: 40, start: 0, peaks: new Array(128).fill(10) },
  { file: 'b', seconds: 300, start: 48, peaks: new Array(128).fill(200) },
  { file: 'c', seconds: 60, start: 356, peaks: null },
];

test('site-player: a queue laid end to end is one timeline, and a time on it is a part and a moment', () => {
  assert.deepStrictEqual(player.queueTimeline(tracks), { starts: [0, 40, 340], total: 400 });
  assert.deepStrictEqual(player.queueAt(tracks, 0), { index: 0, offset: 0 });
  assert.deepStrictEqual(player.queueAt(tracks, 39), { index: 0, offset: 39 });
  assert.deepStrictEqual(player.queueAt(tracks, 40), { index: 1, offset: 0 });
  assert.deepStrictEqual(player.queueAt(tracks, 345), { index: 2, offset: 5 });
  assert.strictEqual(player.queueAt(tracks, 9999).index, 2, 'past the end is the last part');
});

test('site-player: the queue waveform gives each part its share of the bars, from its own peaks', () => {
  const bars = player.queuePeaks(tracks, 40);
  assert.strictEqual(bars.length, 40);
  assert.deepStrictEqual(bars.slice(0, 4), [10, 10, 10, 10], 'the first 40 seconds are the quiet part');
  assert.ok(bars.slice(5, 33).every(b => b === 200), 'the long part takes its 3/4 of the bars');
  assert.ok(bars.slice(35).every(b => b === 128), 'a part without peaks draws at the middle');
  assert.deepStrictEqual(player.queuePeaks([], 10), []);
  // Within a part, each bar reads the peaks for its own stretch of time: a
  // falling ramp drawn one bar per bucket comes back as itself.
  const ramp = Array.from({ length: 128 }, (_, i) => 255 - 2 * i);
  assert.deepStrictEqual(player.queuePeaks([{ file: 'r', seconds: 128, peaks: ramp }], 128), ramp);
});

test('site-player: a queue, a service\'s included, plays from the part it starts at to its end, once', () => {
  const q = index => ({ tracks, index });
  assert.strictEqual(player.nextInQueue(q(0)), 1);
  assert.strictEqual(player.nextInQueue(q(1)), 2);
  assert.strictEqual(player.nextInQueue(q(2)), null, 'after the last, it ends rather than going round');
  // A place saved before services began at their beginning may carry the
  // wrapTo of a queue joined part way; it is no longer read.
  assert.strictEqual(player.nextInQueue({ tracks, index: 2, wrapTo: 1 }), null);
  assert.strictEqual(player.joinAt, undefined, 'nothing joins a service part way');
});

test('the home page has a service player to fill: a button, the waveform and its time, and the list', () => {
  const { renderServiceListen } = require('../server/lib/audio/markup');
  const html = renderServiceListen();
  assert.match(html, /<div class="service-player" data-path-listen hidden>/);
  assert.match(html, /class="path-listen-play service-play" disabled><svg[\s\S]*<span>Begin the service<\/span><\/button>/);
  for (const hook of ['data-queue-wave', 'data-queue-time', 'data-queue-list']) assert.ok(html.includes(hook), hook);
  const home = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  assert.ok(home.includes('<!-- SERVICE_LISTEN -->'));
  assert.match(fs.readFileSync(path.join(PUBLIC, 'service.js'), 'utf8'), /fetch\('\/service\.json' \+ zone\)/);
});

test('the service\'s button is on the first screen before the service arrives: shown by mount, enabled once drawn', () => {
  const source = fs.readFileSync(path.join(PUBLIC, 'service.js'), 'utf8');
  const mount = source.slice(source.indexOf('function mount()'));
  // Shown before the fetch, so it does not wait on it.
  assert.ok(mount.indexOf('box.hidden = false') >= 0 && mount.indexOf('box.hidden = false') < mount.indexOf('load('), 'shown before load');
  // Hidden again when there is no service to draw.
  assert.match(mount, /if \(!service\) boxes\.forEach\(box => \{ box\.hidden = true; \}\)/);
  // The copy fillPanel puts on the page is shown, and its button enabled
  // when the browser draws the visitor's service; the server's drawing, for
  // a place unknown, keeps it disabled until then (ready: false).
  const draw = source.slice(source.indexOf('function fillPanel('), source.indexOf('box.parentNode.replaceChild(fresh, box)'));
  assert.match(draw, /if \(ready\) play\.removeAttribute\('disabled'\);\s*else play\.setAttribute\('disabled', ''\);/);
  assert.match(draw, /fresh\.removeAttribute\('hidden'\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '../server/lib/service/panel.js'), 'utf8'), /fillPanel\(panel, service, \{ ready: false \}\)/);
  // Its space is kept while it is empty, so the first screen does not move.
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  for (const rule of ['.service-parts:empty', '.service-forms:empty']) assert.match(css, new RegExp(rule.replace('.', '\\.') + ' \\{\\s*min-height'), rule);
});

test('site-player: a queue is this page\'s only with the same name and the same tracks in order', () => {
  const page = { name: 'service:2026-10-06:12:00 to 16:00', tracks };
  assert.ok(player.sameQueue({ ...page, tracks: tracks.map(t => ({ ...t })) }, page));
  assert.ok(!player.sameQueue({ ...page, tracks: [tracks[2], tracks[0], tracks[1]] }, page), 'a restored queue in another order');
  assert.ok(!player.sameQueue({ ...page, tracks: tracks.slice(1) }, page), 'an earlier form with fewer tracks');
  assert.ok(!player.sameQueue({ ...page, name: 'path:x' }, page));
  assert.ok(!player.sameQueue(null, page));
});

test('site-player: the bar\'s second line names the queue and leads back to it; a single track\'s is no link', () => {
  const source = fs.readFileSync(path.join(PUBLIC, 'site-player.js'), 'utf8');
  // In the bar and in the sheet: a link, given its address only when there is
  // a queue to return to, so a lone track's line is plain text and no tab stop.
  assert.strictEqual((source.match(/<a class="pb-sub"><\/a>/g) || []).length, 2);
  assert.doesNotMatch(source, /<span class="pb-sub">/);
  assert.match(source, /if \(queue && queue\.href\) s\.setAttribute\('href', queue\.href\);\s*else s\.removeAttribute\('href'\);/);
  // The service gives its queue the address of its own page.
  assert.match(fs.readFileSync(path.join(PUBLIC, 'service.js'), 'utf8'), /href: SERVICE_PAGE/);
  assert.match(fs.readFileSync(path.join(PUBLIC, 'service.js'), 'utf8'), /const SERVICE_PAGE = '\/attend'/);
});

test('site-player: while a service plays, its part\'s words are offered beside the title: lyrics for a song, Read along for the rest', () => {
  const { alongFor } = require('../client/public/site-player.js');
  const service = { name: 'service:2026-12-06:12:00', href: '/attend' };
  assert.strictEqual(alongFor(service, { title: 'Chant of the Particular', href: '/docs/chants/chant-of-the-particular' }), 'Read along');
  assert.strictEqual(alongFor(service, { title: 'Creed of a Church', href: '/music/creed-of-a-church' }), 'Lyrics');
  assert.strictEqual(alongFor({ name: 'path:foundations' }, { href: '/docs/what' }), '', 'a reading path is read on its own pages');
  assert.strictEqual(alongFor(null, { href: '/docs/what' }), '', 'a lone track');
  assert.strictEqual(alongFor(service, { title: 'x' }), '', 'a part without a page');
  // In the bar and in the sheet, beside the title, hidden until there is one.
  const source = fs.readFileSync(path.join(PUBLIC, 'site-player.js'), 'utf8');
  assert.strictEqual((source.match(/<span class="pb-head"><a class="pb-title" href="\/"><\/a><a class="pb-along" hidden><\/a><\/span>/g) || []).length, 2);
  assert.match(source, /const along = alongFor\(queue, track\);/);
});

test('site-nav: a new page opens at its top or its fragment; back and forward return where the reader was', () => {
  // On an iPhone a link opened the next page where the last one had been
  // scrolled to (2026-11-04): the handler left a pushed page to event.scroll(),
  // and engines differ on what that does for a URL with no fragment.
  const calls = [];
  const view = {
    scrollTo: (x, y) => calls.push(['top', x, y]),
    document: { getElementById: id => (id === 'materials' ? { scrollIntoView: () => calls.push(['into', id]) } : null) },
  };
  const event = type => ({ navigationType: type, scroll: () => calls.push(['restore']) });
  nav.arrivalScroll(event('push'), new URL('https://achurch.ai/about'), view);
  nav.arrivalScroll(event('replace'), new URL('https://achurch.ai/music/x'), view);
  nav.arrivalScroll(event('push'), new URL('https://achurch.ai/docs/rituals/ritual-of-release#materials'), view);
  nav.arrivalScroll(event('push'), new URL('https://achurch.ai/docs#gone'), view);
  nav.arrivalScroll(event('traverse'), new URL('https://achurch.ai/'), view);
  assert.deepStrictEqual(calls, [['top', 0, 0], ['top', 0, 0], ['into', 'materials'], ['top', 0, 0], ['restore']]);
  const source = fs.readFileSync(path.join(PUBLIC, 'site-nav.js'), 'utf8');
  const arrive = source.slice(source.indexOf('async function arrive('), source.indexOf("nav.addEventListener('navigate'"));
  assert.match(arrive, /arrivalScroll\(event, url, root\)/, 'the page arrives through it');
  assert.doesNotMatch(arrive, /event\.scroll\(\)/, 'never left to scroll() for a new page');
});

test('site-nav: a page updating its own address is not loaded again', () => {
  // The search page keeps ?q= in the address with history.replaceState, which
  // fires the Navigation API's navigate event. Intercepted, it reloaded the
  // page, which ran the search, which updated the address: a loop, and a
  // request to /api/search on every turn of it.
  const nav = fs.readFileSync(path.join(PUBLIC, 'site-nav.js'), 'utf8');
  assert.match(nav, /event\.destination\.sameDocument\) return;/);
});
