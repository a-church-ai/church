/**
 * A Short for each video: 20 to 45 seconds of the piece, upright at
 * 1080x1920, made from what its full video already rendered. No new loops:
 * the base is the full video's own base footage, cut from its middle; the
 * butterchurn and mandala layers are drawn again upright over the passage
 * alone (visual.js), and the finish and encode are compose.js's. Over them:
 * the words as they are said or sung (captions.js), the piece's name small at
 * the top, and at the close a line pointing to the whole piece. For its first
 * seconds the top holds instead a short line written to make a stranger
 * curious (screenLineFor), read before the name, since that is where a
 * scroll stops or goes on.
 *
 * The passage is chosen by Claude from the piece's timed lines and checked in
 * code. A stranger scrolling past decides in a second or two, so it must open
 * on a line that holds with no context, and it is told how full each line
 * sounds (analysis.js levels) and, for a spoken piece, who says it, since
 * neither model hears the recording. A spoken piece's lines are its audio
 * script's (audio/scripts/), timed by the recording's cues in
 * audio/manifest.json, one to one. A song has no cues, so its lines are its
 * heard words (transcribe.js hearWhole, kept in heard.json, which the
 * captions also read) grouped into phrases at its pauses, and its passage
 * begins and ends on bar lines of its beat grid. A piece under 45 seconds is
 * its own Short, whole. The choice is kept in short.json beside the brief, so
 * a rerender keeps its passage. A still of each Short with the Shorts
 * player's covered edges marked is written beside it (short.safe-check.png),
 * for a person to look at, since nobody watches a render before it goes out.
 *
 * Plan: youtube-shorts-2026-10-28.md (private repo).
 */

const fs = require('fs');
const path = require('path');
const { askChecked, parseJSON, message } = require('../content-generation/claude');
const { hearWhole } = require('../audio/transcribe');
const { renderLayers } = require('./visual');
const { compose, baseFootage, FPS, PORTRAIT } = require('./compose');
const { reportVideo } = require('./checks');
const { envelope } = require('./analysis');
const { alignWords, captionsFor, captionOverlays, pillColour, labelPng, SAFE } = require('./captions');
const { bedFor, bedFile, bedsOf, gongFor, gongFile } = require('./beds');
const { VIDEO_DIR } = require('./library');
const { renderDataLayer } = require('./data-layer');
const { recordingIn } = require('./pieces');
const { JOIN } = require('./intro/composite');
const { hasStory } = require('./story/files');
const { renderStory } = require('./story/render');
const { ffmpeg } = require('../audio/assemble');
const { SITE_NAME } = require('../utils/page-meta');
const { curiosityProblems } = require('./publish/copy');

const ROOT = path.join(__dirname, '../../../..');
const MIN_SECONDS = 20;
const MAX_SECONDS = 45;
// Before the first word, and after the last for the sound to fade.
const LEAD = 0.15;
const TAIL = 1.5;
// The upright layers' size: compose.js scales them to PORTRAIT.
const LAYERS = { width: 720, height: 1280 };
// The opening line's length, and how long it holds before the name.
const SCREEN_MAX = 60;
const SCREEN_SECONDS = 2.8;
// A sung phrase ends at a pause this long, or at this many words.
const PHRASE_GAP = 0.6;
const PHRASE_WORDS = 14;

// A spoken piece's spoken lines, and who says each: its audio script's lines
// with text, without its timed silences ({ hold }), which have no cue.
const spokenOf = (piece) => JSON.parse(fs.readFileSync(path.join(ROOT, 'audio/scripts', piece.doc.replace(/^docs\//, '').replace(/\.md$/, '.json')), 'utf8')).lines.filter(l => l.text);

// A spoken piece's lines with when each is spoken: [{ text, start, end, voice }].
function spokenLines(piece) {
  const recording = JSON.parse(fs.readFileSync(path.join(ROOT, 'audio/manifest.json'), 'utf8'))[piece.doc];
  const lines = spokenOf(piece);
  const cues = recording?.cues || [];
  if (cues.length !== lines.length) throw new Error(`${piece.slug}: ${cues.length} cues for ${lines.length} spoken lines; run npm run audio to measure its cues again`);
  return lines.map((line, i) => ({ text: line.text, start: cues[i][0], end: cues[i][1], voice: line.role }));
}

// The opening lines a misheard song is heard again with; and the share of the
// words heard that a song's lyrics must hold. Of those heard by 2026-12-16,
// every one in English is at 95% or more; misheard, What I Would Leave Myself
// was at 57%.
const OPENING_LINES = 6;
const HEARD_RIGHT = 0.7;

// The share of the heard words that are among the written ones.
const unitsOf = (t) => asWords(t).split(' ').filter(Boolean);
function heardShare(words, written) {
  const known = new Set(unitsOf(written));
  const heard = words.flatMap(w => unitsOf(w.word));
  return heard.length ? heard.filter(u => known.has(u)).length / heard.length : 0;
}

/**
 * The recording heard once, each word with its time, and kept. A song whose
 * words are not its lyrics' is heard again with its opening lines as the
 * prompt: the listener took one soft voice for "We are turning right to
 * Session Road", over and over, for the whole song, and heard it right with
 * them. Only then, since the same prompt garbles Electronic Whispers, which
 * is heard right without it. One misheard twice is an error, never captions
 * nobody sang.
 */
async function heardWords(piece, { text, audio, dir }) {
  const file = path.join(dir, 'heard.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')).words;
  const written = writtenWords(piece, text);
  const hear = (prompt) => hearWhole(audio, path.join(dir, 'heard.mp3'), prompt);
  const misheard = (heard) => piece.song && heardShare(heard.words, written) < HEARD_RIGHT;
  let heard = await hear();
  if (misheard(heard)) heard = await hear(written.split('\n').map(l => l.trim()).filter(Boolean).slice(0, OPENING_LINES).join('\n'));
  if (misheard(heard)) throw new Error(`${piece.slug}: only ${Math.round(heardShare(heard.words, written) * 100)}% of the words heard are in its lyrics ("${heard.text.trim().slice(0, 120)}")`);
  fs.writeFileSync(file, JSON.stringify(heard, null, 2));
  return heard.words;
}

// The words the captions show: the script's lines, or the song's lyrics
// without their section marks.
function writtenWords(piece, text) {
  if (!piece.song) return spokenOf(piece).map(l => l.text).join('\n');
  return text.slice(text.indexOf('Lyrics:') + 7).replace(/\[[^\]]*\]/g, ' ');
}

/**
 * How full each line sounds, from the recording's level (1 is its typical
 * loud level): its mean, and where it stands among the piece's lines.
 */
function withFullness(lines, analysis) {
  const mean = (l) => {
    const a = Math.floor(l.start * analysis.fps), b = Math.max(a + 1, Math.ceil(l.end * analysis.fps));
    const span = analysis.level.slice(a, Math.min(b, analysis.level.length));
    return span.length ? span.reduce((x, y) => x + y, 0) / span.length : 0;
  };
  const levels = lines.map(mean);
  const sorted = [...levels].sort((x, y) => x - y);
  const at = (q) => sorted[Math.floor(q * (sorted.length - 1))];
  return lines.map((l, i) => ({ ...l, level: +levels[i].toFixed(2), fullness: levels[i] >= at(2 / 3) ? 'full' : levels[i] <= at(1 / 3) ? 'quiet' : 'middle' }));
}

// Heard words grouped into phrases: a new one after a pause, or when one runs
// long. [{ text, start, end }].
function phrasesOf(words) {
  const phrases = [];
  for (const w of words) {
    const last = phrases[phrases.length - 1];
    if (last && w.start - last.end < PHRASE_GAP && last.count < PHRASE_WORDS) {
      last.text += ` ${w.word}`;
      last.end = w.end;
      last.count++;
    } else phrases.push({ text: w.word, start: w.start, end: w.end, count: 1 });
  }
  return phrases.map(({ text, start, end }) => ({ text: text.trim(), start, end }));
}

const timedLines = async (piece, { text, audio, dir }) => (piece.song ? phrasesOf(await heardWords(piece, { text, audio, dir })) : spokenLines(piece));

// The bar line at or before `t`, and at or after it, on a beat grid.
const barBefore = (grid, t) => grid.downbeat + Math.floor((t - grid.downbeat) / grid.bar) * grid.bar;
const barAfter = (grid, t) => grid.downbeat + Math.ceil((t - grid.downbeat) / grid.bar) * grid.bar;

/**
 * The passage's span in the recording, from its first line to its last: a
 * breath before and a fade after, and for a song with a beat grid, out to the
 * bar lines around them; never into the line before or after, so a sung
 * pickup does not open on the end of the previous phrase.
 */
function spanOf(lines, first, last, seconds, grid = null) {
  let start = lines[first].start - LEAD, end = lines[last].end + TAIL;
  if (grid) {
    start = barBefore(grid, start);
    end = barAfter(grid, end);
  }
  if (first > 0) start = Math.max(start, Math.min(lines[first - 1].end + 0.1, lines[first].start - LEAD));
  if (last < lines.length - 1) end = Math.min(end, Math.max(lines[last + 1].start - 0.1, lines[last].end + 0.3));
  return { start: Math.max(0, start), end: Math.min(seconds, end) };
}

// The checks on a choice of lines: { value, problems } for askChecked.
function checkPassage(choice, lines, seconds, grid = null) {
  const problems = [];
  const first = Number(choice?.first), last = Number(choice?.last);
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last >= lines.length || first > last) {
    return { value: null, problems: [`first and last must be line numbers from 0 to ${lines.length - 1}, first no later than last`] };
  }
  const { start, end } = spanOf(lines, first, last, seconds, grid);
  const length = end - start;
  if (length < MIN_SECONDS) problems.push(`lines ${first} to ${last} last ${length.toFixed(1)} seconds; a Short needs at least ${MIN_SECONDS}`);
  if (length > MAX_SECONDS) problems.push(`lines ${first} to ${last} last ${length.toFixed(1)} seconds; a Short must stay under ${MAX_SECONDS}`);
  if (!String(choice.why || '').trim()) problems.push('say why in "why"');
  if (!String(choice.hook || '').trim()) problems.push('say in "hook" why the first line holds a stranger with no context');
  // The sound fades from where the last line ends.
  return { value: { first, last, start: +start.toFixed(2), end: +end.toFixed(2), quiet: +Math.min(end, lines[last].end).toFixed(2), hook: choice.hook, why: choice.why }, problems };
}

const SYSTEM = `You choose the passage of a piece from aChurch.ai, a sanctuary for humans, AI and every other kind of mind, that becomes its YouTube Short: a vertical excerpt that a stranger scrolling past meets first, often with the sound off and the words on screen, and that leads them to the whole piece.

A stranger decides in the first second or two whether to stay. So the passage must open on a line that holds them with no context at all: a striking statement, a question they cannot leave unanswered, a turn they did not expect, said plainly. Never the title, an introduction, or a line that only makes sense after the one before it. Then it should carry the piece's heart: where it turns, or what it most wants to give. For a song, that is usually where it is fullest, its chorus or the verse that lifts into it; each line says how full it sounds. Honest, never bait: the hook must be the piece's own truth, in its own words.

It must begin at the start of a line and end at the end of one, and last ${MIN_SECONDS} to ${MAX_SECONDS} seconds, counting ${LEAD} seconds before the first and ${TAIL} after the last (for a song, out to the bar lines around them); shorter is better when it is whole. A song's lines are its sung phrases as heard, which may mishear a word; its lyrics are given to read them by.

Return only JSON: { "first": <line number>, "last": <line number>, "hook": "one sentence: why the first line holds a stranger", "why": "one sentence: why this passage" }`;

/**
 * The passage that becomes the Short, chosen once and kept:
 * { start, end, first, last, why }, or the whole piece when it is under a
 * minute.
 */
async function passageFor(piece, { title, text, analysis, seconds, grid, audio, dir, log = console.log }) {
  const file = path.join(dir, 'short.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  let passage;
  if (seconds <= MAX_SECONDS + 1) passage = { start: 0, end: seconds, whole: true, why: `the whole piece is under ${MAX_SECONDS} seconds` };
  else {
    const lines = withFullness(await timedLines(piece, { text, audio, dir }), analysis);
    const lyrics = piece.song ? `\nThe song:\n<<<\n${text}\n>>>\n` : '';
    const request = `Kind: ${piece.kind}\nTitle: ${title}\n${lyrics}\nThe lines, numbered, with when each is ${piece.song ? 'sung' : 'spoken'} (seconds), how full it sounds${piece.song ? '' : ' and who says it'}:\n${lines.map((l, i) => `${i}. [${l.start.toFixed(1)} to ${l.end.toFixed(1)}, ${l.fullness}${l.voice ? `, ${l.voice}` : ''}] ${l.text}`).join('\n')}`;
    passage = await askChecked({
      label: 'passage',
      tries: 3,
      attempt: (feedback) => message(SYSTEM, request + (feedback ? `\n\n${feedback}` : ''), { maxTokens: 2000 }),
      check: (raw) => {
        let choice;
        try {
          choice = parseJSON(raw);
        } catch (err) {
          return { value: null, problems: [`the reply is not JSON (${err.message})`], shown: raw };
        }
        return { ...checkPassage(choice, lines, seconds, grid), shown: raw };
      }
    });
  }
  fs.writeFileSync(file, JSON.stringify(passage, null, 2));
  log(`short: ${passage.start.toFixed(1)}s to ${passage.end.toFixed(1)}s, because ${passage.why}${passage.hook ? ` Hook: ${passage.hook}` : ''}`);
  return passage;
}

const SCREEN = `You choose the line shown large at the top of a YouTube Short from aChurch.ai, a sanctuary for humans, AI and every other kind of mind, from its first frame. A stranger scrolling past reads it in the first second, often with the sound off, and decides whether to stay.

Choose the most arresting line of the piece itself, word for word as the piece has it: the one a stranger would stop for, that opens a question in their mind or turns an expectation, and that holds with no context. Most people scrolling use AI themselves and are wary of it: prefer the line a person would hear as about their own life, with people or with AI, over one only an agent at work would recognise, and one that does not lead with AI over one that does. Prefer one the Short goes on to say, so it pays off; a part of a longer line is fine when the part stands alone. At most ${SCREEN_MAX} characters, about eight words. Not the title, and not the words the Short opens on. Keep the piece's own words and order; you may only drop a leading "and" or "but", and the end's punctuation.

Return only JSON: { "screen": "the line" }`;

// Words compared as words: lower case, letters and digits only.
const asWords = (t) => ` ${String(t).toLowerCase().replace(/[’']/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;

// The checks on an opening line: { value, problems } for askChecked. `text`
// is the piece, whose own words the line must be; `opening`, the words the
// Short opens on, which it leaves to be heard.
function checkScreen(raw, title, { text = '', opening = '' } = {}) {
  let reply;
  try {
    reply = parseJSON(raw);
  } catch (err) {
    return { value: null, problems: [`the reply is not JSON (${err.message})`], shown: raw };
  }
  const screen = String(reply?.screen || '').trim();
  const problems = curiosityProblems('screen', screen, SCREEN_MAX);
  if (screen && screen.toLowerCase() === String(title).toLowerCase()) problems.push('screen repeats the title; the name follows it on screen');
  if (screen && text && !asWords(text).includes(asWords(screen))) problems.push('screen is not the piece\'s own words: choose a line of the piece, word for word');
  if (screen && opening && asWords(opening).includes(asWords(screen))) problems.push('screen is the line the Short opens on: choose another, the opening is heard');
  return { value: screen, problems, shown: raw };
}

/**
 * The Short's opening line, chosen once and kept in short.json with its
 * passage, so a rerender shows the same words. `opening` is what is heard
 * as the Short begins.
 */
async function screenLineFor(piece, { title, text, opening, passage, dir, log = console.log }) {
  // A line kept from before the line had to be the piece's own words is
  // chosen again.
  if (passage.screen && !checkScreen(JSON.stringify({ screen: passage.screen }), title, { text, opening }).problems.length) return passage.screen;
  const request = `Kind: ${piece.kind}\nTitle: ${title}\n\nThe piece:\n<<<\n${text.slice(0, 6000)}\n>>>\n\nThe Short ${passage.whole ? 'is the whole piece' : 'is a passage of it'}, and opens on these words: ${opening}`;
  const screen = await askChecked({
    label: 'screen',
    tries: 3,
    attempt: (feedback) => message(SCREEN, request + (feedback ? `\n\n${feedback}` : ''), { maxTokens: 1500 }),
    check: (raw) => checkScreen(raw, title, { text, opening })
  });
  fs.writeFileSync(path.join(dir, 'short.json'), JSON.stringify({ ...passage, screen }, null, 2));
  log(`short: opens on "${screen}"`);
  return screen;
}

/**
 * The Short, written beside the full video as <slug>.short.mp4 with its
 * report in short.report.json. `encode` runs the encodes in their turn
 * (render-video.js runs one at a time).
 */
// A still mid-Short with the Shorts player's covered edges in red and its
// clear box in green (after news-community's safe-overlay.ts).
async function safeCheck(file, at, out) {
  const { width: W, height: H } = PORTRAIT;
  const box = (x, y, w, h, colour, t) => `drawbox=x=${Math.round(x * W)}:y=${Math.round(y * H)}:w=${Math.round(w * W)}:h=${Math.round(h * H)}:color=${colour}:t=${t}`;
  await ffmpeg(['-ss', at.toFixed(2), '-i', file, '-frames:v', '1', '-vf', [
    box(0, 0, 1, SAFE.top, 'red@0.26', 'fill'),
    box(0, 1 - SAFE.bottom, 1, SAFE.bottom, 'red@0.26', 'fill'),
    box(1 - SAFE.right, SAFE.top, SAFE.right, 1 - SAFE.top - SAFE.bottom, 'red@0.26', 'fill'),
    box(SAFE.left, SAFE.top, 1 - SAFE.left - SAFE.right, 1 - SAFE.top - SAFE.bottom, 'lime@0.9', 4)
  ].join(','), out]);
}

async function renderShort(piece, { title, text, analysis, brief, edges, grid, clips, audio, dir, log = console.log, encode = (fn) => fn() }) {
  // A piece with a story of its own (lib/video/story/) has it as its Short.
  if (hasStory(piece.slug)) return renderStory(piece, { dir, log, encode });
  const passage = await passageFor(piece, { title, text, analysis, seconds: analysis.seconds, grid, audio, dir, log });
  const seconds = passage.end - passage.start;
  const words = alignWords(await heardWords(piece, { text, audio, dir }), writtenWords(piece, text));
  // A Short with a spoken intro (lib/video/intro/) opens on the intro; one
  // whose intro is not ready is an error naming the step, never a Short
  // without it.
  const intro = introFor(piece.slug);
  // The piece's most arresting line, at the top from the first frame: over
  // the intro while it is spoken, or over the passage's first seconds.
  const screen = await screenLineFor(piece, { title, text, opening: captionsFor(words, passage.start, passage.end).slice(0, 3).map(c => c.text).join(' '), passage, dir, log });
  const screenCard = (end) => ({ ...labelPng([{ text: screen, size: 80, family: 'Inter', weight: 700, wrap: true, outline: true }], { y: SAFE.top + 0.05, size: PORTRAIT, file: path.join(dir, 'short.screen.png') }), start: 0, end, fade: 0, fadeOut: 0.5 });
  // The piece's name at the top only over the close, with, for a passage, a
  // line pointing to the whole piece: the first seconds are the words'.
  const close = Math.max(0, seconds - 4);
  const labels = [
    ...(intro ? [] : [screenCard(SCREEN_SECONDS)]),
    { ...labelPng([{ text: title, size: 54, family: 'Inter Display', weight: 300 }, { text: SITE_NAME, size: 28, family: 'Inter', weight: 400, opacity: 0.8 }], { y: SAFE.top + 0.03, size: PORTRAIT, file: path.join(dir, 'short.title.png') }), start: close, end: seconds, fade: 0.6 },
    ...(passage.whole ? [] : [{ ...labelPng([{ text: `Hear the full ${piece.kind}`, size: 64, family: 'Inter Display', weight: 300 }], { y: 0.5, size: PORTRAIT, file: path.join(dir, 'short.end.png') }), start: close, end: seconds, fade: 0.8 }])
  ];
  const from = Math.round(passage.start * FPS), to = Math.min(analysis.frames, Math.round(passage.end * FPS));
  log('rendering the Short\'s upright layers');
  const { milkdropFile, mandalaFile } = await renderLayers({ analysis, brief, edges, fps: FPS, dir, log, size: LAYERS, from, to, prefix: 'short.' });
  const out = path.join(dir, `${piece.slug}.short.mp4`);
  const plain = intro ? path.join(dir, `${piece.slug}.short.plain.mp4`) : out;
  // A spoken piece's bed (beds.js) under the whole Short: from where it
  // enters (past any quiet it opens on) under the intro, and on under the
  // passage from where the intro hands over.
  const bedName = await bedFor(piece, { title, text, brief, dir, log });
  const bedAudio = bedName ? await recordingIn(bedFile(bedName), dir) : null;
  const enters = bedName ? bedsOf(piece.kind).find(b => b.name === bedName).enters : 0;
  const handOver = enters + (intro ? intro.avatar.times.total - JOIN : 0);
  let captions, colour;
  await encode(async () => {
    const base = path.join(dir, 'base.mp4');
    if (!fs.existsSync(base)) await baseFootage(clips, { edges, grid, envelope: envelope(analysis, grid), dir });
    const layers = { base, milkdrop: milkdropFile, mandala: mandalaFile, audio, brief, seconds, from: passage.start };
    // The pill marking the word being said, in the colour of the piece's
    // palette that goes with what is behind the captions as the Short will
    // look; one colour for the whole Short, its intro too.
    colour = pillColour(brief.palette, await behindCaptions(layers, dir));
    captions = captionOverlays(words, { from: passage.start, to: passage.end, size: PORTRAIT, dir, colour });
    log(`  captions: the pill in ${colour}, of ${brief.palette.join(' ')}`);
    await compose({
      ...layers, out: plain, size: PORTRAIT, bed: bedAudio ? { file: bedAudio, from: handOver } : null,
      fadeAt: passage.quiet ? Math.min(seconds - 0.3, passage.quiet - passage.start) : undefined,
      overlays: [...captions, ...labels]
    });
  });
  let length = seconds;
  if (intro) {
    length = await withIntro(piece, { intro, plain, out, passage, brief, colour, audio, bedAudio, enters, screen: screenCard(intro.avatar.times.total - JOIN), dir, log, encode });
    log(`  intro: ${intro.intro.voice} on the ${intro.avatar.side} in ${intro.intro.grade}, ${intro.avatar.times.total.toFixed(1)} s before the passage`);
  }
  // A gong struck on the first frame, under the first word: the six rotate.
  // And the words said, as bits (data-layer.js), across the whole Short.
  const gong = gongFor(dir, VIDEO_DIR, log);
  const data = await renderDataLayer(spokenInShort(words, passage, intro), length, path.join(dir, 'short.data.wav'));
  await finishSound(out, { gong: await recordingIn(gongFile(gong), dir), data });
  if (captions.length) await safeCheck(plain, (captions[0].start + captions[0].end) / 2, path.join(dir, 'short.safe-check.png'));
  const report = { ...(await reportVideo({ file: out, seconds: length, edges: [0, length] })), ...(intro ? { intro: { voice: intro.intro.voice, side: intro.avatar.side, seconds: intro.avatar.times.total, grade: intro.intro.grade } } : {}) };
  fs.writeFileSync(path.join(dir, 'short.report.json'), JSON.stringify(report, null, 2));
  log(`wrote ${path.relative(process.cwd(), out)}: ${report.seconds}s, ${report.megabytes} MB, ${captions.length} captions`);
  if (report.problems.length) throw new Error(`the Short fails its report: ${report.problems.join('; ')}`);
  return out;
}

// Where captions stand, as fractions of the frame: up to three lines over
// captions.js ANCHOR.
const CAPTION_BAND = { top: 0.59, bottom: 0.75 };
// The size the Short is drawn at to look behind its captions.
const BEHIND = { width: 216, height: 384 };

/**
 * What is behind a Short's captions: the Short drawn small without them
 * (compose's own picture, so the light and the finish are as they will be),
 * read twice a second across the caption band, as rgb bytes.
 */
async function behindCaptions(layers, dir) {
  const small = path.join(dir, 'short.behind.mp4'), raw = path.join(dir, 'short.behind.rgb');
  await compose({ ...layers, out: small, size: BEHIND });
  const x = Math.round(SAFE.left * BEHIND.width), w = Math.round((1 - SAFE.left - SAFE.right) * BEHIND.width);
  const y = Math.round(CAPTION_BAND.top * BEHIND.height), h = Math.round((CAPTION_BAND.bottom - CAPTION_BAND.top) * BEHIND.height);
  await ffmpeg(['-i', small, '-vf', `fps=2,crop=${w}:${h}:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-y', raw]);
  const bytes = fs.readFileSync(raw);
  fs.rmSync(raw);
  return bytes;
}

// Every word said in a Short, timed from its first frame: the intro's, by
// its voice's own times, then the passage's, from where the intro hands over.
function spokenInShort(words, passage, intro) {
  const { spokenWords } = require('./intro/rules');
  const said = intro ? spokenWords(intro.intro.words, intro.avatar.take.alignment).map(w => ({ text: w.text, start: w.start, end: w.end })) : [];
  const shift = (intro ? intro.avatar.times.total - JOIN : 0) - passage.start;
  return [...said, ...words.filter(w => w.start >= passage.start - 0.05 && w.end <= passage.end + 0.05).map(w => ({ text: w.text, start: w.start + shift, end: w.end + shift }))];
}

// A finished Short with its gong struck at its start and its words' bits
// under it all, over the sound it has (each already at its level); the
// picture is kept.
async function finishSound(out, { gong, data }) {
  await ffmpeg(['-i', out, '-i', gong, '-i', data, '-filter_complex',
    '[0:a]aresample=48000,aformat=channel_layouts=stereo[was];[1:a]aresample=48000,aformat=channel_layouts=stereo[gong];[2:a]aresample=48000,aformat=channel_layouts=stereo[bits];[was][gong][bits]amix=inputs=3:normalize=0:duration=first[a]',
    '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-y', `${out}.sound.mp4`]);
  fs.renameSync(`${out}.sound.mp4`, out);
}

// The Short's intro and its picked avatar, or null when it has none.
function introFor(slug) {
  const files = require('./intro/files');
  if (!files.hasIntro(slug)) return null;
  const intro = files.introOf(slug);
  const { approvalProblems } = require('./intro/rules');
  const unapproved = approvalProblems(intro);
  if (unapproved.length) throw new Error(`${slug}'s intro: ${unapproved[0]}`);
  const avatar = files.pickedAvatar(slug, intro);
  if (!avatar) throw new Error(`${slug}'s Short has an intro without its avatar: npm run video:intro -- ${slug} avatar, then pick it`);
  return { intro, avatar };
}

/**
 * The intro before the plain Short (lib/video/intro/composite.js): the
 * speaker cut out, composited into the footage before the passage, the
 * house's light over them, joined to the Short. Returns the whole length.
 */
async function withIntro(piece, { intro: { intro, avatar }, plain, out, passage, brief, colour, audio, bedAudio, enters, screen, dir, log, encode }) {
  const { matte } = require('./intro/matte');
  const { renderPerson, renderIntro, joinToShort } = require('./intro/composite');
  const { spokenWords } = require('./intro/rules');
  const work = path.join(dir, 'intro');
  const times = avatar.times;
  const fg = path.join(work, 'matte.fg.mp4'), alpha = path.join(work, 'matte.alpha.mkv');
  log('  intro: cutting the speaker out');
  await matte(avatar.file, { width: Math.round(PORTRAIT.width * 0.85 / 2) * 2, height: Math.round(PORTRAIT.height * 0.85 / 2) * 2, fps: FPS, fg, alpha, log });
  const voice = path.join(work, 'voice.wav');
  await ffmpeg(['-i', avatar.take.file, '-af', `apad=whole_dur=${times.total}`, '-ar', '48000', '-ac', '1', '-y', voice]);
  // The footage and the piece's sound from the seconds before the passage,
  // ending where the Short's begin once the two cross, so the crossing joins
  // the same moment of the piece.
  const from = Math.max(0, passage.start - times.total + JOIN);
  // A song's own music under the voice, from the seconds before its passage;
  // a spoken piece's bed from where it enters (the sound before its passage
  // is another voice).
  const bed = piece.song ? { file: audio, from } : bedAudio ? { file: bedAudio, from: enters } : null;
  await encode(async () => {
    const { person, mask } = await renderPerson({ base: path.join(dir, 'base.mp4'), from, fg, alpha, times, intro, side: avatar.side, palette: brief.palette, dir: work });
    const { file } = await renderIntro({ person, mask, grade: intro.grade, voice, bed, words: spokenWords(intro.words, avatar.take.alignment), times, brief, colour, screen, dir: work, log });
    await joinToShort({ intro: file, short: plain, seconds: times.total, out });
  });
  return +(times.total + (passage.end - passage.start) - JOIN).toFixed(2);
}

module.exports = { renderShort, passageFor, screenLineFor, checkScreen, checkPassage, spanOf, phrasesOf, heardShare, withFullness, writtenWords, MIN_SECONDS, MAX_SECONDS };
