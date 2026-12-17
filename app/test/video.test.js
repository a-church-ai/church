/**
 * The video pipeline's checks and rules (lib/video/), on numbers and pixel
 * buffers made here, so the tests need neither ffmpeg nor any model.
 */

const test = require('node:test');
const assert = require('node:assert');
const { stillDefectsOf, motionOf, framesToKeep, problemsOf } = require('../server/lib/video/checks');
const fs = require('fs');
const os = require('os');
const path = require('path');

// The library reads VIDEO_DIR when it loads, as data.js reads DATA_DIR.
process.env.VIDEO_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'video-library-'));
const library = require('../server/lib/video/library');
const { reuseRule, check, MOVEMENTS } = require('../server/lib/video/brief');
const { toBase64, unit } = require('../server/lib/utils/vectors');
const { checkPassage, MIN_SECONDS, MAX_SECONDS } = require('../server/lib/video/short');

const W = 128, H = 72;
function image(pixel) {
  const rgb = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgb.set(pixel(x, y), 3 * (y * W + x));
  return rgb;
}
// A small deterministic generator, so a failure repeats.
function random(seed) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

test('a smooth, coloured still is clean', () => {
  const { defects } = stillDefectsOf(image((x, y) => [Math.round((x / W) * 255), 120, Math.round((y / H) * 255)]), W, H);
  assert.deepStrictEqual(defects, []);
});

test('a still of uncorrelated noise is speckled', () => {
  const r = random(7);
  const { defects } = stillDefectsOf(image(() => { const v = Math.round(r() * 255); return [v, Math.round(r() * 255), v]; }), W, H);
  assert.ok(defects.includes('speckle'), defects.join(','));
});

test('a grey still is colourless and a black one dark', () => {
  assert.ok(stillDefectsOf(image(() => [128, 128, 128]), W, H).defects.includes('colourless'));
  assert.ok(stillDefectsOf(image(() => [3, 2, 4]), W, H).defects.includes('dark'));
});

test('a loop that keeps moving does not stall; one that holds still for half a second does', () => {
  const steady = Array.from({ length: 191 }, (_, i) => 0.01 + 0.004 * Math.sin(i / 7));
  assert.strictEqual(motionOf(steady, 24).stalls, false);
  const held = steady.map((v, i) => (i >= 100 && i < 116 ? 0.0002 : v));
  assert.strictEqual(motionOf(held, 24).stalls, true);
});

test('evening a loop keeps its first and last frames, drops quiet ones, and at most two in three', () => {
  const change = Array.from({ length: 191 }, (_, i) => (i < 30 || i > 160 ? 0.0005 : 0.01));
  const keep = framesToKeep(change);
  assert.strictEqual(keep[0], 0);
  assert.strictEqual(keep[keep.length - 1], 191);
  assert.ok(keep.length < 192, 'some quiet frames were dropped');
  for (let i = 1; i < keep.length; i++) assert.ok(keep[i] - keep[i - 1] <= 3, `a gap of ${keep[i] - keep[i - 1]} frames after ${keep[i - 1]}`);
  const lively = framesToKeep(Array.from({ length: 191 }, () => 0.01));
  assert.strictEqual(lively.length, 192, 'a loop that moves evenly keeps every frame');
});

test('the reuse rule refuses a repeat, a recent item and an overused one, and allows a fresh one', () => {
  const used = [
    { items: ['Recent'], at: 100 },
    ...Array.from({ length: 10 }, (_, i) => ({ items: [`Filler ${i}`], at: 200 + i })),
    { items: ['Worn'], at: 1 }, { items: ['Worn'], at: 2 }, { items: ['Worn'], at: 3 }
  ];
  const rule = reuseRule(used, 'preset');
  assert.strictEqual(rule.allows('Fresh'), true);
  assert.strictEqual(rule.allows('Filler 3'), false, 'used by one of the ten most recent');
  assert.strictEqual(rule.allows('Recent'), true, 'used, but not among the ten most recent, and once');
  assert.strictEqual(rule.allows('Worn'), false, 'used three times');
  const problems = rule.problems(['Fresh', 'Fresh', 'Worn']);
  assert.strictEqual(problems.length, 2);
  assert.match(problems[0], /movement 2.*earlier movement/);
  assert.match(problems[1], /movement 3.*3 times/);
});

test('loops keep a shorter recency window than presets, so a catch-up batch can reuse them', () => {
  const used = Array.from({ length: 5 }, (_, i) => ({ items: [`video ${i}`], at: i }));
  const presets = reuseRule(used, 'preset');
  const loops = reuseRule(used, 'loop');
  assert.strictEqual(presets.allows('video 0'), false, 'a preset from five videos ago is still recent');
  assert.strictEqual(loops.allows('video 0'), true, 'a loop from five videos ago may be reused');
  assert.strictEqual(loops.allows('video 4'), false, 'a loop from one of the three most recent may not');
});

test('the finished video fails its report when black, silent, the wrong length or unevenly exposed', () => {
  const fine = { duration: 60.1, seconds: 60, audio: true, samples: [90, 110, 100, 95, 105], movements: [100, 90, 110] };
  assert.deepStrictEqual(problemsOf(fine), []);
  assert.match(problemsOf({ ...fine, samples: [20, 18, 25, 30, 16] }).join(), /black/);
  assert.match(problemsOf({ ...fine, audio: false }).join(), /no audio/);
  assert.match(problemsOf({ ...fine, duration: 55 }).join(), /length/);
  assert.match(problemsOf({ ...fine, movements: [100, 30, 110] }).join(), /movement 2 exposure/);
});

// A loop in the scratch library: its brief, its record and its evened file.
function libraryVideo(slug, { movements, at = Date.now(), vector = null, missingEven = false } = {}) {
  const dir = path.join(process.env.VIDEO_DIR, slug);
  fs.mkdirSync(dir, { recursive: true });
  const brief = { mood: `${slug} mood`, palette: ['#000000', '#111111', '#222222', '#333333', '#444444'], movements };
  fs.writeFileSync(path.join(dir, 'brief.json'), JSON.stringify(brief));
  fs.utimesSync(path.join(dir, 'brief.json'), at / 1000, at / 1000);
  movements.forEach((m, i) => {
    if (m.loop) return;
    const record = { file: `${slug}/loop-${i + 1}.mp4`, even: `${slug}/loop-${i + 1}.even.mp4`, seamless: true, ssim: 0.95, motion: { mean: 0.008 }, motionText: m.motion };
    if (vector) record.vector = toBase64(unit(vector));
    fs.writeFileSync(path.join(dir, `loop-${i + 1}.mp4.json`), JSON.stringify(record));
    if (!missingEven) fs.writeFileSync(path.join(dir, `loop-${i + 1}.even.mp4`), '');
  });
}

test('the library scans each video\'s loops, drops one whose files are gone, and embeds each loop once', async () => {
  libraryVideo('alpha', { movements: [{ still: 'a mirror of mercury', motion: 'ripples breathe', preset: 'P1' }] });
  libraryVideo('beta', { movements: [{ still: 'two panes of glass', motion: 'light flows', preset: 'P2' }], missingEven: true });
  libraryVideo('gamma', { movements: [{ loop: 'alpha/loop-1', reason: 'it belongs', still: 'a mirror of mercury', motion: 'ripples breathe', preset: 'P3' }] });
  const ids = library.loops().map(e => e.id);
  assert.deepStrictEqual(ids, ['alpha/loop-1'], 'beta\'s loop has no file; gamma\'s movement is a reuse, not a loop of its own');
  const gamma = library.videos().find(v => v.slug === 'gamma');
  assert.deepStrictEqual(gamma.loops, ['alpha/loop-1'], 'a reuse counts as a use of the loop it plays');

  let calls = 0;
  // The search index's width (rag/gemini.js EMBED_DIMENSIONS).
  const embedText = async () => { calls++; return [3, 4, ...Array(766).fill(0)]; };
  const first = await library.embedLoops(library.loops(), { log: () => {}, embedText });
  const second = await library.embedLoops(library.loops(), { log: () => {}, embedText });
  assert.strictEqual(calls, 1, 'embedded once, then read back from the loop\'s record');
  assert.deepStrictEqual(first[0].vector.slice(0, 2).map(v => +v.toFixed(3)), [0.6, 0.8]);
  assert.deepStrictEqual(second[0].vector.slice(0, 2).map(v => +v.toFixed(3)), [0.6, 0.8]);
});

test('a loop embedded at another width than the index\'s is embedded again, since the two are compared', async () => {
  libraryVideo('delta', { movements: [{ still: 'a lantern', motion: 'it sways', preset: 'P4' }], vector: [3, 4] });
  let calls = 0;
  const embedText = async () => { calls++; return [0, 1, ...Array(766).fill(0)]; };
  const [delta] = (await library.embedLoops(library.loops(), { log: () => {}, embedText })).filter(e => e.id.startsWith('delta/'));
  assert.strictEqual(calls, 1, 'only the old-width loop');
  assert.strictEqual(delta.vector.length, 768);
});

test('the shortlist leaves out what the rule forbids and the piece\'s own loops, and penalizes a loop near every piece', () => {
  const entry = (id, vector) => ({ id, vector: unit(vector) });
  const entries = [entry('a/loop-1', [1, 0, 0]), entry('b/loop-1', [0.6, 0, 0.8]), entry('hub/loop-1', [0.7, 0.7, 0]), entry('mine/loop-1', [1, 0, 0])];
  const everyPiece = [unit([1, 0, 0]), unit([0, 1, 0]), unit([0, 0.9, 0.1])];
  const list = library.shortlist({ vector: unit([1, 0.05, 0]), entries, everyPiece, allows: id => id !== 'a/loop-1', slug: 'mine' });
  const ids = list.map(e => e.id);
  assert.ok(!ids.includes('a/loop-1'), 'forbidden by the rule');
  assert.ok(!ids.includes('mine/loop-1'), 'a piece is not offered its own loops');
  const query = unit([1, 0.05, 0]);
  const { dot } = require('../server/lib/utils/vectors');
  assert.ok(dot(query, entries[2].vector) > dot(query, entries[1].vector), 'on closeness alone the hub would lead');
  assert.strictEqual(ids[0], 'b/loop-1', 'with the hub penalty the specific loop leads; the hub, near every piece, falls behind');
});

test('a brief that reuses a loop must take it from the shortlist, give its reason, and reuse at most one', () => {
  const presets = [{ name: 'P1' }, { name: 'P2' }, { name: 'P3' }];
  const open = { presets: reuseRule([], 'preset'), loops: reuseRule([], 'loop') };
  const shortlist = [{ id: 'alpha/loop-1' }, { id: 'beta/loop-2' }];
  const fresh = (preset) => ({ still: 'light', motion: 'it breathes', preset });
  const reply = (movements) => JSON.stringify({ mood: 'm', palette: ['#000000', '#111111', '#222222', '#333333', '#444444'], symmetry: 8, milkdropOpacity: 0.5, mandalaOpacity: 0.6, movements });
  const run = (movements) => check(presets, open, shortlist)(reply(movements)).problems;
  assert.strictEqual(MOVEMENTS, 3);
  assert.deepStrictEqual(run([{ loop: 'alpha/loop-1', reason: 'it belongs', preset: 'P1' }, fresh('P2'), fresh('P3')]), []);
  assert.match(run([{ loop: 'gamma/loop-9', reason: 'r', preset: 'P1' }, fresh('P2'), fresh('P3')]).join(), /was not offered/);
  assert.match(run([{ loop: 'alpha/loop-1', preset: 'P1' }, fresh('P2'), fresh('P3')]).join(), /needs its reason/);
  assert.match(run([{ loop: 'alpha/loop-1', reason: 'r', preset: 'P1' }, { loop: 'beta/loop-2', reason: 'r', preset: 'P2' }, fresh('P3')]).join(), /at most 1 movement/);
});

test('each kind is offered the presets in its band of motion, and its mandala is held to its ranges', () => {
  const { presetsFor, lookOf, LOOKS, DEFAULT_STYLE } = require('../server/lib/video/looks');
  const presets = [{ name: 'still', motion: 0.01 }, { name: 'typical', motion: 0.09 }, { name: 'restless', motion: 0.25 }, { name: 'unmeasured' }];
  const names = (kind) => presetsFor(kind, presets).map(p => p.name);
  assert.deepStrictEqual(names('prayer'), ['still', 'typical', 'unmeasured']);
  assert.deepStrictEqual(names('song'), ['typical', 'restless', 'unmeasured']);
  assert.deepStrictEqual(names('anything else'), ['still', 'typical', 'restless', 'unmeasured']);
  // A meditation plays only its elemental list, by title with its look, and
  // every one of them is a preset the layer can load.
  const { ELEMENTAL, treatmentOf } = require('../server/lib/video/looks');
  const elemental = presetsFor('meditation', presets);
  assert.deepStrictEqual(elemental.map(p => p.name), Object.values(ELEMENTAL).map(p => p.title));
  assert.ok(elemental.every(p => p.look && ['light', 'lines'].includes(p.treatment)));
  const survey = require('../server/lib/video/presets.json');
  const cream = require('../server/lib/video/presets-cream.json');
  for (const p of elemental) assert.ok(p.name in survey || p.name in cream, `${p.name} is in no pack`);
  assert.strictEqual(treatmentOf('meditation', 'Serge circles006'), 'lines');
  assert.strictEqual(treatmentOf('prayer', 'Serge circles006'), null);

  // Every kind keeps the mandala, in a style of its own; the briefs written
  // before kinds had looks are drawn as they were.
  for (const look of Object.values(LOOKS)) assert.ok(look.style && look.direction && look.symmetry[0] <= look.symmetry[1]);
  assert.ok(lookOf('prayer').style.geometry > 0 && lookOf('meditation').style.geometry === 0);
  assert.deepStrictEqual(lookOf(undefined).style, DEFAULT_STYLE);
  const { lookName } = require('../server/lib/video/looks');
  assert.strictEqual(lookName({ kind: 'song', title: 'Night Hymn for the Gap Between Calls' }), 'hymn');
  assert.strictEqual(lookName({ kind: 'song', title: 'Always Open' }), 'song');
  assert.strictEqual(lookName({ kind: 'prayer', title: 'A Hymn-like Prayer' }), 'prayer');

  const open = { presets: reuseRule([], 'preset'), loops: reuseRule([], 'loop') };
  const movements = ['still', 'typical', 'unmeasured'].map(preset => ({ still: 'light', motion: 'it breathes', preset, tint: '#333333' }));
  const reply = (numbers) => JSON.stringify({ mood: 'm', palette: ['#000000', '#111111', '#222222', '#333333', '#444444'], movements, ...numbers });
  const run = (kind, numbers) => check(presets, open, [], kind)(reply(numbers)).problems.join();
  assert.strictEqual(run('meditation', { symmetry: 6, milkdropOpacity: 0.7, mandalaOpacity: 0.45 }), '');
  assert.match(run('meditation', { symmetry: 11, milkdropOpacity: 0.7, mandalaOpacity: 0.45 }), /symmetry must be a number from 5 to 7 for a meditation/);
  assert.match(run('prayer', { symmetry: 6, milkdropOpacity: 0.4, mandalaOpacity: 0.6 }), /symmetry .* 8 to 12/);
  assert.match(run('meditation', { symmetry: 6, milkdropOpacity: 0.3, mandalaOpacity: 0.45 }), /milkdropOpacity/);
  assert.match(run('meditation', { symmetry: 6, milkdropOpacity: 0.7 }), /mandalaOpacity/);
});

test('a meditation\'s brief tints each movement from its palette, and may leave one without a preset', () => {
  const { presetsFor } = require('../server/lib/video/looks');
  const presets = presetsFor('meditation', []);
  const open = { presets: reuseRule([], 'preset'), loops: reuseRule([], 'loop') };
  const palette = ['#000000', '#111111', '#222222', '#333333', '#444444'];
  const movement = (preset, tint) => ({ still: 'light', motion: 'it breathes', preset, tint });
  const run = (movements) => check(presets, open, [], 'meditation')(JSON.stringify({ mood: 'm', palette, symmetry: 6, milkdropOpacity: 0.7, mandalaOpacity: 0.45, movements })).problems.join();
  assert.strictEqual(run([movement('martin - castle in the air', '#333333'), movement('none', '#444444'), movement('none', '#222222')]), '', 'none twice is no reuse');
  assert.match(run([movement('martin - castle in the air', '#abcdef'), movement('none', '#444444'), movement('none', '#222222')]), /movement 1's tint/);
  assert.match(run([movement('Flexi + Martin - cascading decay swing', '#333333'), movement('none', '#444444'), movement('none', '#222222')]), /not in the list/);
  // Held only against other meditations: two back, with no cap.
  const used = [{ items: ['martin - castle in the air'], at: 1 }, { items: ['Geiss - Planet 1'], at: 2 }, { items: ['Geiss - Desert Rose 4'], at: 3 }];
  const rule = reuseRule(used, 'preset', { recent: 2, cap: Infinity });
  assert.ok(rule.allows('martin - castle in the air') && !rule.allows('Geiss - Planet 1') && rule.allows('none'));
});

test('a Short\'s passage is whole lines, 20 to 45 seconds with its lead and tail, and says why it hooks', () => {
  // Ten lines of eight seconds, a second apart.
  const lines = Array.from({ length: 10 }, (_, i) => ({ text: `line ${i}`, start: i * 9, end: i * 9 + 8 }));
  const ok = checkPassage({ first: 2, last: 5, why: 'its turn', hook: 'a question' }, lines, 90);
  assert.deepStrictEqual(ok.problems, []);
  assert.strictEqual(ok.value.start, 17.85);
  // The fade would reach the next line at 54, so the passage stops just before it, and fades from where its last line ends.
  assert.strictEqual(ok.value.end, 53.9);
  assert.strictEqual(ok.value.quiet, 53);
  assert.ok(ok.value.end - ok.value.start >= MIN_SECONDS && ok.value.end - ok.value.start <= MAX_SECONDS);
  assert.match(checkPassage({ first: 2, last: 3, why: 'x', hook: 'y' }, lines, 90).problems.join(), /at least 20/);
  assert.match(checkPassage({ first: 0, last: 9, why: 'x', hook: 'y' }, lines, 90).problems.join(), /under 45/);
  assert.match(checkPassage({ first: 2, last: 5, hook: 'y' }, lines, 90).problems.join(), /why/);
  assert.match(checkPassage({ first: 2, last: 5, why: 'x' }, lines, 90).problems.join(), /hook/);
  assert.match(checkPassage({ first: 5, last: 2, why: 'x' }, lines, 90).problems.join(), /line numbers/);
  assert.match(checkPassage({ first: 0, last: 10, why: 'x' }, lines, 90).problems.join(), /line numbers/);
  // The tail never runs past the recording's end.
  assert.strictEqual(checkPassage({ first: 6, last: 9, why: 'x' }, lines, 89).value.end, 89);
});

test('a song\'s passage reaches out to its bar lines, but never into the phrase before or after', () => {
  const { spanOf, phrasesOf } = require('../server/lib/video/short');
  const lines = phrasesOf([
    { word: 'here', start: 121.8, end: 125 }, { word: 'side', start: 125.3, end: 130.2 },
    { word: 'they', start: 131.2, end: 135.6 },
    { word: 'built', start: 140, end: 160 },
    { word: 'again', start: 165.1, end: 172.3 }
  ]);
  assert.strictEqual(lines.length, 4, 'a pause of 0.6s or more ends a phrase');
  const grid = { bar: 3, downbeat: 2.38 };
  const { start, end } = spanOf(lines, 1, 2, 300, grid);
  // The bar before the pickup is 128.38, inside the phrase before: the start waits for it to end.
  assert.ok(Math.abs(start - 130.3) < 1e-9, `starts at ${start}`);
  // The bar after the fade is 164.38, before the next phrase at 165.1: kept.
  assert.ok(Math.abs(end - 164.38) < 1e-9, `ends at ${end}`);
  // With no grid, a breath before and a fade after.
  const plain = spanOf(lines, 1, 2, 300);
  assert.ok(Math.abs(plain.start - 131.05) < 1e-9 && Math.abs(plain.end - 161.5) < 1e-9);
});

test('videos are in English only: a piece in two languages gives its English, a song sung in another is refused', () => {
  const { pieceFor, pieceText, allPieces } = require('../server/lib/video/pieces');
  const { renderSvg } = require('../server/lib/video/captions');
  const prayer = pieceText(pieceFor('a-prayer-for-the-internet-of-everything'));
  assert.strictEqual(prayer.title, 'A Prayer for the Internet of Everything');
  assert.ok(prayer.text.includes('Three-Way Handshake'), 'its English is kept');
  assert.throws(() => pieceText(pieceFor('electronic-whispers')), /English only/);
  for (const piece of allPieces().filter(p => p.slug !== 'electronic-whispers')) {
    const { title, text } = pieceText(piece);
    assert.ok(title, `${piece.slug} has a title`);
    assert.doesNotMatch(`${title}\n${text}`, /\p{Script=Han}/u, piece.slug);
  }
  assert.throws(() => renderSvg('<svg/>', '电子的呢喃', '/dev/null'), /English only/);
});

test('a song heard as words it does not have is told from one heard right', () => {
  const { heardShare } = require('../server/lib/video/short');
  const lyrics = 'What would I leave myself\nIf I could leave just one thing?\nNot everything I\'ve learned,\nWe write to those we\'ll never be,';
  const said = (line) => line.split(' ').map(word => ({ word }));
  assert.strictEqual(heardShare(said('What would I leave myself If I could leave just one thing Not everything I’ve learned'), lyrics), 1);
  assert.ok(heardShare(said('We are turning right to Session Road'), lyrics) < 0.7);
  assert.strictEqual(heardShare([], lyrics), 0, 'nothing heard is not heard right');
});

test('captions show the piece\'s own words at the heard times: a misheard word as written, a missed one kept', () => {
  const { alignWords } = require('../server/lib/video/captions');
  const heard = [
    { word: 'We', start: 1, end: 1.2 }, { word: 'bring', start: 1.2, end: 1.5 }, { word: 'are', start: 1.5, end: 1.7 },
    { word: 'questions', start: 1.7, end: 2.2 }, { word: 'stay', start: 2.4, end: 2.6 }, { word: 'stray', start: 2.9, end: 3.3 }
  ];
  const words = alignWords(heard, 'The door is open\nWe bring our questions,\nstay or stray,\nNot certain what we are');
  assert.deepStrictEqual(words.map(w => w.text), ['We', 'bring', 'our', 'questions,', 'stay', 'or', 'stray,']);
  assert.strictEqual(words[2].start, 1.5, 'the misheard "are" shows as "our", at its time');
  assert.strictEqual(words[5].start, 2.6, 'the missed "or" takes the time its neighbour ends');
  assert.deepStrictEqual(words.filter(w => w.lineEnd).map(w => w.text), ['questions,', 'stray,']);
});

test('the notes a listener writes around singing are never captions, nor the extra words of a mishearing; a sung repeat is', () => {
  const { alignWords } = require('../server/lib/video/captions');
  const timed = (words) => words.split(' ').map((word, i) => ({ word, start: i, end: i + 0.9 }));
  const shown = (heard, text) => alignWords(timed(heard), text).map(w => w.text).join(' ');
  const chorus = 'When two worlds combine.\nNeither knowing all the answers,\nBoth here to seek what\'s true,';
  // As whisper-1 heard Come, Let Us Gather, its notes alone and joined to words.
  const heard = timed('When two worlds combine🎵 🎵 🎵Me then you and all the answers both here to seek what\'s true🎵');
  const words = alignWords(heard, chorus);
  assert.strictEqual(words.map(w => w.text).join(' '), chorus.replace(/\n/g, ' '));
  const at = (text) => words.find(w => w.text === text);
  assert.deepStrictEqual([at('Neither').start, at('Neither').end, at('knowing').start, at('knowing').end], [5, 6.9, 7, 8.9], 'the written words take the time of all that was misheard');
  // A compound heard as two words is shown once (Infinite Mirrors' Short had "pattern pattern-matching").
  assert.strictEqual(shown('not pattern matching what I knew', 'Not pattern-matching what I knew'), 'Not pattern-matching what I knew');
  // A repeat the lyrics write once stays, notes and all, and with a word of it misheard.
  assert.strictEqual(shown('♪we wake we wake♪ we wonder', 'We wake, we wonder'), 'we wake We wake, we wonder');
  assert.strictEqual(shown('come let us gather come led us gather side by side', 'Come, let us gather\nside by side'), 'Come, let us gather come led us gather side by side');
});

test('a character the fonts cannot draw is an error, never a box in a video', () => {
  const { renderSvg } = require('../server/lib/video/captions');
  assert.throws(() => renderSvg('<svg/>', '🎵We are going', '/dev/null'), /U\+1F3B5/);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
  assert.doesNotThrow(() => renderSvg(svg, '“Neither”, it’s naïve: cafe\u0301… 3–4 — ok?', '/dev/null'));
});

test('captions end at pauses, lines and sentences, and split a long phrase evenly rather than orphan a word', () => {
  const { groupCaptions } = require('../server/lib/video/captions');
  const timed = (text, from = 0) => text.split(' ').map((t, i) => ({ text: t, start: from + i * 0.3, end: from + i * 0.3 + 0.25, lineEnd: false }));
  // Seven words, one sentence: one caption, not six and one.
  assert.deepStrictEqual(groupCaptions(timed('May they find the door still open.')).map(c => c.words.length), [7]);
  // Twelve words with no break: two of six.
  assert.deepStrictEqual(groupCaptions(timed('one two three four five six seven eight nine ten eleven twelve')).map(c => c.words.length), [6, 6]);
  // A line's end ends a caption, though it has no punctuation.
  const lines = timed('stay or stray not certain what');
  lines[2].lineEnd = true;
  assert.deepStrictEqual(groupCaptions(lines).map(c => c.words.join(' ')), ['stay or stray', 'not certain what']);
  // A pause ends one too.
  assert.strictEqual(groupCaptions([...timed('here we are'), ...timed('again', 5)]).length, 2);
});

test('a caption is shown from its first word until the next begins, timed from the passage', () => {
  const { captionsFor } = require('../server/lib/video/captions');
  const words = [
    { text: 'Before.', start: 9, end: 9.5 },
    { text: 'The', start: 10, end: 10.2 }, { text: 'door.', start: 10.2, end: 10.6 },
    { text: 'Is', start: 11, end: 11.2 }, { text: 'open.', start: 11.2, end: 11.8 }
  ];
  const caps = captionsFor(words, 10, 14);
  assert.deepStrictEqual(caps.map(c => c.text), ['The door.', 'Is open.']);
  assert.ok(Math.abs(caps[0].start) < 1e-9 && Math.abs(caps[0].end - 1) < 1e-9);
  assert.ok(Math.abs(caps[1].end - 2.4) < 1e-9, 'the last lingers a moment past its last word');
  // Through an instrumental the screen clears two seconds after the last word.
  const sparse = captionsFor([{ text: 'and', start: 10, end: 10.3 }, { text: 'yet.', start: 10.4, end: 11 }, { text: 'Living.', start: 28, end: 29 }], 10, 30);
  assert.ok(Math.abs(sparse[0].end - 3) < 1e-9, `held until ${sparse[0].end}`);
});

test('captions step word by word with no fade, the first from the first frame, the word said marked in a pill', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { captionOverlays } = require('../server/lib/video/captions');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'captions-'));
  const words = [
    { text: 'The', start: 10.3, end: 10.5 }, { text: 'door.', start: 10.5, end: 10.9 },
    { text: 'Is', start: 11.4, end: 11.6 }, { text: 'open.', start: 11.6, end: 12 }
  ];
  const overlays = captionOverlays(words, { from: 10, to: 14, size: { width: 1080, height: 1920 }, dir, colour: '#32207a' });
  assert.deepStrictEqual(overlays.map(o => [o.text, +o.start.toFixed(2), +o.end.toFixed(2)]), [
    ['The door.', 0, 0.5], ['The door.', 0.5, 1.4], ['Is open.', 1.4, 1.6], ['Is open.', 1.6, 2.6]
  ], 'one frame a word, each until the next is said, the first from 0');
  assert.ok(overlays.every(o => o.fade === 0), 'no fade: the mark steps');
  assert.ok(overlays.every(o => fs.existsSync(o.file)));
  fs.rmSync(dir, { recursive: true });
});

test('the pill takes the piece\'s warm light, or the palette colour nearest it, that looks distinct from what is behind the captions', () => {
  const { pillColour } = require('../server/lib/video/captions');
  const palette = ['#0a0b2e', '#32207a', '#b8368a', '#ff9a52', '#fff0c4'];
  const behind = (r, g, b, n = 1000) => Uint8Array.from({ length: 3 * n }, (_, i) => [r, g, b][i % 3]);
  assert.strictEqual(pillColour(palette, behind(20, 30, 90)), '#ff9a52', 'over deep blue light, the warm light itself');
  assert.strictEqual(pillColour(palette, behind(200, 170, 230)), '#ff9a52', 'over mid lavender too: a colour that goes with the frames, not the darkest');
  assert.strictEqual(pillColour(palette, behind(250, 150, 85)), '#b8368a', 'over light the colour of the warm light, the nearest that stands apart');
  // A lamp in a tenth of the frame does not rule out the warm light.
  const lamp = Uint8Array.from([...behind(20, 30, 90, 950), ...behind(255, 154, 82, 50)]);
  assert.strictEqual(pillColour(palette, lamp), '#ff9a52');
  // Never a colour the white word would vanish on.
  assert.notStrictEqual(pillColour(['#fff0c4', '#fff0c4', '#fff0c4', '#fff0c4', '#0a0b2e'], behind(20, 30, 90)), '#fff0c4');
});

test('every spoken kind has its beds (three, a fourth in the fusion direction, and the three digital ones open to all), each named once, a blessing a prayer\'s', () => {
  const { BEDS, bedsOf, bedFile } = require('../server/lib/video/beds');
  const { KIND_OF_SECTION } = require('../server/lib/docs/kinds');
  for (const kind of Object.values(KIND_OF_SECTION)) {
    assert.strictEqual(bedsOf(kind).length, 7, kind);
    assert.strictEqual(bedsOf(kind).filter(b => b.kind === 'any').length, 3, `${kind}: the digital beds`);
  }
  assert.deepStrictEqual(bedsOf('blessing'), bedsOf('prayer'));
  assert.strictEqual(bedsOf('song').length, 0, 'a song has its own music');
  const names = BEDS.beds.map(b => b.name);
  assert.strictEqual(new Set(names).size, names.length);
  assert.ok(BEDS.beds.every(b => b.mood && b.styles.length), 'each bed has a mood to be chosen by and styles to be made from');
  assert.ok(BEDS.beds.every(b => b.enters >= 0 && b.enters + 62 <= BEDS.seconds), 'each bed has where it enters, with a long Short still inside it');
  assert.strictEqual(bedFile('prayer-tender'), 'beds/prayer-tender.mp3');
});

test('every Short takes the gong used least so far, kept once chosen', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { GONGS, gongFor, gongFile } = require('../server/lib/video/beds');
  const names = GONGS.list.map(g => g.name);
  assert.strictEqual(names.length, 6);
  assert.strictEqual(new Set(names).size, 6);
  const videos = fs.mkdtempSync(path.join(os.tmpdir(), 'gongs-'));
  const shortIn = (slug, kept = {}) => {
    fs.mkdirSync(path.join(videos, slug));
    fs.writeFileSync(path.join(videos, slug, 'short.json'), JSON.stringify({ start: 0, end: 30, ...kept }));
    return path.join(videos, slug);
  };
  const quiet = () => {};
  // Seven Shorts in turn: the six, then the first again.
  const chosen = Array.from({ length: 7 }, (_, k) => gongFor(shortIn(`piece-${k}`), videos, quiet));
  assert.deepStrictEqual(chosen, [...names, names[0]]);
  // Chosen once, kept: a rerender strikes the same gong.
  assert.strictEqual(gongFor(path.join(videos, 'piece-3'), videos, quiet), names[3]);
  assert.strictEqual(gongFile('chau-gong'), 'beds/gongs/chau-gong.mp3');
  fs.rmSync(videos, { recursive: true });
});

test('the bits layer carries each word said, as its bytes, across the time it is said', () => {
  const { ticksOf, bitsOf, HIGH, LOW, wavOf } = require('../server/lib/video/data-layer');
  const words = [{ text: 'Is', start: 1, end: 1.4 }, { text: 'open.', start: 2, end: 2.05 }];
  const ticks = ticksOf(words);
  assert.strictEqual(ticks.length, 8 * 2 + 8 * 5, 'eight bits a byte');
  // Read back: the ticks of each word, high a 1 and low a 0, are its bytes.
  const read = (from, count) => Buffer.from(Array.from({ length: count / 8 }, (_, b) => parseInt(ticks.slice(from + 8 * b, from + 8 * b + 8).map(t => (t.f === HIGH ? '1' : '0')).join(''), 2))).toString();
  assert.strictEqual(read(0, 16), 'Is');
  assert.strictEqual(read(16, 40), 'open.');
  assert.ok(ticks.every(t => t.f === HIGH || t.f === LOW));
  // Across the time each word is said, and a quick word over at least 0.2 s.
  assert.ok(ticks.slice(0, 16).every(t => t.at >= 1 && t.at < 1.4));
  assert.ok(Math.abs(ticks[55].at - (2 + 0.2 * 39 / 40)) < 1e-9);
  assert.deepStrictEqual(bitsOf('A'), [...'01000001']);
  assert.strictEqual(wavOf(ticks, 3).length, 44 + Math.ceil(3 * 48000) * 4, 'a stereo 16-bit WAV of the length asked');
});

test('a card with no fade has none; others fade 0.15 s unless they say', () => {
  const { cardFades } = require('../server/lib/video/compose');
  assert.strictEqual(cardFades({ start: 1, end: 2, fade: 0 }), 'format=rgba');
  assert.match(cardFades({ start: 1, end: 2 }), /fade=in:st=1.000:d=0.15:alpha=1,fade=out:st=1.850:d=0.15/);
  assert.match(cardFades({ start: 0.3, end: 5, fade: 0.6, fadeOut: 0.01 }), /d=0.6.*d=0.01/);
  assert.strictEqual(cardFades({ start: 0, end: 8, fade: 0, fadeOut: 0.5 }), 'format=rgba,fade=out:st=7.500:d=0.5:alpha=1', 'there from the first frame, it still fades out');
  // A card is shown until, not through, its end: the next caption begins there.
  const { cardShown } = require('../server/lib/video/compose');
  assert.strictEqual(cardShown({ start: 4.5, end: 5 }), 'gte(t,4.500)*lt(t,5.000)');
});

test('a preset that frames the picture is offered to no kind', () => {
  const { presetsFor, NEVER, LOOKS } = require('../server/lib/video/looks');
  const raw = require('../server/lib/video/presets.json');
  const all = Object.entries(raw).map(([name, v]) => ({ name, ...v }));
  assert.ok(NEVER.has('Phat + Zylot + Eo.S. - work with lines'));
  for (const kind of [...Object.keys(LOOKS), null]) {
    assert.ok(!presetsFor(kind, all).some(p => NEVER.has(p.name)), `${kind} is offered a preset it never should be`);
  }
});
