/**
 * A Short's captions: the piece's own words on screen as they are said or
 * sung, for the many who watch Shorts muted.
 *
 * When each word is said comes from the recording heard by whisper-1
 * (transcribe.js hearWhole, kept as heard.json); what each word is comes from
 * the piece itself (the audio script's lines, or the song's lyrics), aligned
 * to what was heard, so a misheard word is shown as written. A word the
 * listener heard that the text does not have (a sung repeat the lyrics write
 * once) is shown as heard, but not one that is part of a mishearing. The
 * notes the listener writes around singing ("🎵We") are not words and never
 * shown.
 *
 * Grouping and layout follow news-community's marketing captions
 * (src/video/cues.ts groupCues, caption-layout.ts, video-layers.ts), whose
 * lessons are kept: a caption ends at a pause, a sentence's end, a clause
 * once it has enough words, or six words; one shorter than a flash joins the
 * one before; the type shrinks to fit three lines rather than drop a word,
 * since every word on screen is one that is heard; and the block stays inside
 * the box YouTube's Shorts player leaves clear (19.8% top and bottom, the
 * right edge clear of the action buttons).
 */

const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');
const { RESVG_FONTS, escapeXml, measureIn } = require('../og-cards');
const { wordsOf } = require('../audio/words');
const { rgb, distance, luminance, contrast } = require('./colour');

// SVG drawn to a PNG with the share cards' fonts (og-cards.js). Videos are in
// English only (pieces.js), and the fonts have no Chinese, Japanese or Korean:
// text in one is an error, not boxes in a published video. So is any other
// character the fonts do not have: Come, Let Us Gather's Short went out on
// 2026-12-16 with a box for each 🎵 the listener had written.
const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
const drawOne = (char) => new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><text x="10" y="55" font-family="Inter" font-weight="700" font-size="40">${escapeXml(char)}</text></svg>`, { font: RESVG_FONTS }).render().asPng();
// The box drawn for a character the fonts lack: U+10FFFD, the last private-use
// one (Inter has its own drawing at U+E000).
let box = null;
const drawable = new Map();
function canDraw(char) {
  if (!drawable.has(char)) {
    box ??= drawOne('\u{10fffd}');
    drawable.set(char, !drawOne(char).equals(box));
  }
  return drawable.get(char);
}
function renderSvg(svg, text, file) {
  if (CJK.test(text)) throw new Error(`"${text}" is not in English, and videos are in English only`);
  const missing = [...new Set(text.replace(/[\s\p{M}]/gu, ''))].filter(c => !canDraw(c));
  if (missing.length) throw new Error(`"${text}" has ${missing.map(c => `${c} (U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')})`).join(', ')}, which the fonts cannot draw`);
  fs.writeFileSync(file, new Resvg(svg, { font: RESVG_FONTS }).render().asPng());
  return file;
}

// YouTube Shorts' clear box on a 9:16 frame (news-community video-layers.ts
// PLATFORM_SAFE_AREA.youtube_short), as fractions of the frame.
const SAFE = { top: 0.198, bottom: 0.198, left: 0.056, right: 0.111 };
const FONT = { family: 'Inter', weight: 700 };
// 4.4% of the frame's height, about 84px at 1920: news-community's vertical
// size, bold so a word reads in the first second with the sound off.
const SIZE_FRACTION = 0.044;
const LINE_HEIGHT = 1.18;
const MAX_LINES = 3;
const MIN_SCALE = 0.82;
// Where the last line sits, as a fraction of the height: below the mandala's
// heart, above the player's own captions.
const ANCHOR = 0.72;

const PAUSE = 0.35;
const MAX_WORDS = 6;
// A phrase may run this far past MAX_WORDS as one caption, rather than leave
// a word or two alone on the next (news-community cues.ts's merge allowance).
const FINISH_WORDS = 2;
const CLAUSE_WORDS = 4;
const FLASH = 0.35;
// How long the last caption stays after its last word, and the longest any
// stays after its last word before the next: through an instrumental, the
// screen clears.
const LINGER = 0.6;
const HOLD = 2;

const key = (word) => wordsOf(word).join('');

// The heard words without the symbols the listener writes for music, and
// without any that was only symbols.
const NOT_WORDS = /[\p{Extended_Pictographic}\p{So}\p{Cf}\ufe0f]/gu;
const heardOnly = (heard) => heard
  .map(w => ({ ...w, word: w.word.replace(NOT_WORDS, '').trim() }))
  .filter(w => key(w.word));

/**
 * The alignment's steps with its mishearings mended. Where the listener heard
 * other words than the text's, and more of them ("Me then you and" for
 * "Neither knowing"), the extra ones are part of the mishearing: the text's
 * words are shown across the time of them all. Extra words that outnumber the
 * text's there are a sung repeat with a word misheard in it, and stay, as do
 * extra words among words heard right.
 */
function mendMisheard(steps) {
  const out = [];
  for (let i = 0; i < steps.length;) {
    if (steps[i].right) { out.push(steps[i++]); continue; }
    let j = i;
    while (j < steps.length && !steps[j].right) j++;
    const run = steps.slice(i, j);
    const written = run.filter(s => s.source !== null), heard = run.filter(s => s.heard);
    const extra = run.filter(s => s.source === null).length;
    if (extra && written.length >= extra && heard.length > written.length) {
      written.forEach((s, k) => {
        const from = Math.floor(k * heard.length / written.length), to = Math.floor((k + 1) * heard.length / written.length) - 1;
        out.push({ ...s, heard: { ...heard[from].heard, end: heard[to].heard.end } });
      });
    } else out.push(...run);
    i = j;
  }
  return out;
}

/**
 * The text's words, timed by the heard ones: [{ text, start, end }]. A global
 * alignment of the heard words against a stretch of the text (the text may
 * run on past either end of what was heard, at no cost): a match or a
 * substitution shows the text's word at the heard time; a word only heard is
 * shown as heard, unless it is part of a mishearing (mendMisheard); a word of
 * the text the listener missed, inside the stretch, is shown at its
 * neighbour's time. A word that ends a line of the text (a lyric's line, a
 * script's) says so, and a caption ends with it.
 */
function alignWords(listened, text) {
  const heard = heardOnly(listened);
  const source = [], ends = new Set();
  for (const line of String(text).split('\n')) {
    const tokens = line.split(/\s+/).filter(t => key(t));
    source.push(...tokens);
    if (tokens.length) ends.add(source.length - 1);
  }
  const h = heard.map(w => key(w.word)), s = source.map(key);
  const n = h.length, m = s.length;
  // cost[i][j]: heard[0..i) against source[..j), the source free before.
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const move = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i++) { cost[i][0] = i; move[i][0] = 1; }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diag = cost[i - 1][j - 1] + (h[i - 1] === s[j - 1] ? 0 : 1);
      const up = cost[i - 1][j] + 1;
      const left = cost[i][j - 1] + 1;
      if (diag <= up && diag <= left) { cost[i][j] = diag; move[i][j] = 0; }
      else if (up <= left) { cost[i][j] = up; move[i][j] = 1; }
      else { cost[i][j] = left; move[i][j] = 2; }
    }
  }
  // The source is free after, too: end wherever the cost is least, and on a
  // tie as far into the text as it goes, so a heard word matches the text's
  // rather than standing as an extra one.
  let j = 0;
  for (let k = 1; k <= m; k++) if (cost[n][k] <= cost[n][j]) j = k;
  const steps = [];
  let i = n;
  while (i > 0) {
    const step = j > 0 ? move[i][j] : 1;
    if (step === 0) { i--; j--; steps.push({ source: j, heard: heard[i], right: h[i] === s[j] }); }
    else if (step === 1) { i--; steps.push({ source: null, heard: heard[i], right: false }); }
    else { j--; steps.push({ source: j, heard: null, right: false }); }
  }
  const out = mendMisheard(steps.reverse()).map(({ source: at, heard: w }) => ({
    text: at === null ? w.word.trim() : source[at],
    start: w ? w.start : null,
    end: w ? w.end : null,
    lineEnd: at !== null && ends.has(at)
  }));
  // A missed word takes the time where its neighbour ends.
  out.forEach((w, k) => {
    if (w.start === null) {
      const before = out.slice(0, k).reverse().find(o => o.start !== null);
      const after = out.slice(k + 1).find(o => o.start !== null);
      w.start = w.end = before ? before.end : after ? after.start : 0;
    }
  });
  return out;
}

// Timed words grouped into captions: [{ words, start, end }]. First into
// phrases, ending at a pause, the end of a line, a sentence's end, or a
// clause once it has enough words; then a phrase too long for one caption is
// split into even parts, so none leaves a word or two alone.
function groupCaptions(words) {
  const phrases = [];
  let buf = [];
  words.forEach((w, k) => {
    const prev = words[k - 1];
    if (buf.length && prev) {
      const pause = w.start - prev.end >= PAUSE;
      const sentence = /[.?!]["”’)]*$/.test(prev.text);
      const clause = /[,;:—–]["”’)]*$/.test(prev.text) && buf.length >= CLAUSE_WORDS;
      if (pause || prev.lineEnd || sentence || clause) { phrases.push(buf); buf = []; }
    }
    buf.push(w);
  });
  if (buf.length) phrases.push(buf);
  const cues = [];
  for (const phrase of phrases) {
    const parts = phrase.length <= MAX_WORDS + FINISH_WORDS ? 1 : Math.ceil(phrase.length / MAX_WORDS);
    const each = Math.ceil(phrase.length / parts);
    for (let i = 0; i < phrase.length; i += each) {
      const part = phrase.slice(i, i + each);
      cues.push({ words: part.map(w => w.text), starts: part.map(w => w.start), start: part[0].start, end: part[part.length - 1].end });
    }
  }
  // A flash joins the caption before it.
  const merged = [];
  for (const cue of cues) {
    const last = merged[merged.length - 1];
    if (last && cue.end - cue.start < FLASH && cue.start - last.end < 1) {
      last.words.push(...cue.words);
      last.starts.push(...cue.starts);
      last.end = cue.end;
    } else merged.push({ ...cue });
  }
  return merged;
}

/**
 * The captions of a passage [from, to) of the piece, timed from the
 * passage's start: each shown from its first word until the next begins, or
 * two seconds past its last word if that comes first; the last a moment past
 * its last word.
 */
function captionsFor(words, from, to) {
  const inside = words.filter(w => w.start >= from - 0.05 && w.end <= to + 0.05);
  const cues = groupCaptions(inside);
  const length = to - from;
  return cues.map((cue, k) => ({
    text: cue.words.join(' '),
    // When each word is said, from the passage's start.
    said: cue.starts.map(t => Math.max(0, t - from)),
    start: Math.max(0, cue.start - from),
    end: Math.min(length, k + 1 < cues.length ? Math.min(cues[k + 1].start, cue.end + HOLD) - from : cue.end - from + LINGER)
  })).filter(c => c.end - c.start > 0.05);
}

// Greedy wrap to `width` at `size`, in the captions' face or another.
function wrapLines(text, size, width, { family, weight } = FONT) {
  const lines = [];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && measureIn(`${last} ${word}`, size, family, weight) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/**
 * One caption drawn on a clear frame of `size`, inside the Shorts box: white,
 * a dark outline and a soft shadow, so it reads over any light. The word at
 * `lit` (its index in the caption) is the one being said, marked in `colour`.
 */
function captionPng(text, file, size, { lit = -1, colour = null } = {}) {
  const { width: W, height: H } = size;
  const box = { left: SAFE.left * W, right: (1 - SAFE.right) * W, top: SAFE.top * H, bottom: (1 - SAFE.bottom) * H };
  const cx = (box.left + box.right) / 2;
  const width = box.right - box.left;
  const base = Math.round(H * SIZE_FRACTION);
  let fontSize = base, lines = wrapLines(text, fontSize, width);
  while (lines.length > MAX_LINES && fontSize > Math.round(base * MIN_SCALE)) {
    fontSize = Math.max(Math.round(base * MIN_SCALE), Math.round(fontSize * 0.94));
    lines = wrapLines(text, fontSize, width);
  }
  const lineH = fontSize * LINE_HEIGHT;
  // The last line at the anchor, the block held inside the box.
  let last = H * ANCHOR;
  last = Math.min(last, box.bottom - fontSize * 0.74);
  last = Math.max(last, box.top + fontSize * 0.74 + (lines.length - 1) * lineH);
  const top = last - (lines.length - 1) * lineH;
  // Each word drawn where it falls in its centred line, so the one being said
  // can be marked without moving the rest.
  const wide = (t) => measureIn(t, fontSize, FONT.family, FONT.weight);
  let index = 0;
  const marks = [], text$ = [];
  lines.forEach((l, k) => {
    const y = top + k * lineH;
    const words = l.split(' ');
    // A little more room between words than the face gives, which the bold
    // outline would otherwise close.
    const gap = fontSize * 0.08;
    const left = cx - (wide(l) + (words.length - 1) * gap) / 2;
    words.forEach((w, i) => {
      const x = i ? left + wide(words.slice(0, i + 1).join(' ')) - wide(w) + i * gap : left;
      if (index === lit) marks.push(markOf(x, y, wide(w), fontSize, colour));
      text$.push(`<text x="${x.toFixed(1)}" y="${y}" dominant-baseline="middle" font-family="${FONT.family}" font-weight="${FONT.weight}" font-size="${fontSize}" fill="#ffffff" stroke="rgba(0,0,0,0.85)" stroke-width="${(fontSize * 0.12).toFixed(1)}" stroke-linejoin="round" paint-order="stroke" filter="url(#shade)">${escapeXml(w)}</text>`);
      index++;
    });
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs><filter id="shade" x="-20%" y="-60%" width="140%" height="220%"><feDropShadow dx="0" dy="0" stdDeviation="${(fontSize * 0.18).toFixed(1)}" flood-color="#000000" flood-opacity="0.75"/></filter></defs>
  ${marks.join('')}${text$.join('')}
</svg>`;
  renderSvg(svg, text, file);
  return { file, lines: lines.length, fontSize };
}

// The word being said is marked by a pill of colour behind it (the owner
// chose it over the word in colour, 2026-12-04).
function markOf(x, y, width, fontSize, colour) {
  const pad = fontSize * 0.16, h = fontSize * 1.22;
  // A dark edge, as the words have, so the pill reads over any light.
  return `<rect x="${(x - pad).toFixed(1)}" y="${(y - h / 2).toFixed(1)}" width="${(width + 2 * pad).toFixed(1)}" height="${h.toFixed(1)}" rx="${(h * 0.28).toFixed(1)}" fill="${colour}" stroke="rgba(0,0,0,0.85)" stroke-width="${(fontSize * 0.06).toFixed(1)}"/>`;
}

// The share of the pixels behind the captions a pill may be lost against:
// one bright lamp in the frame should not rule out every colour.
const WORST = 0.1;
// How different a pill must look from what is behind it (colour.js
// distance), and the least it leaves the white word on it.
const DISTINCT = 120;
const ON_PILL = 1.5;

/**
 * The pill's colour for a video, one for the whole of it, chosen to go with
 * the frames (the owner, 2026-12-04): the piece's warm light (its palette's
 * fourth), or the palette colour nearest it, that looks distinct from what is
 * behind the captions (`behind`, their pixels as rgb bytes) over all but the
 * WORST tenth, and leaves the white word readable. Its dark edge, not its
 * colour, keeps it legible over any light (markOf). With none distinct, the
 * most distinct. A rule of contrast alone chose near-black for most pieces,
 * whose light behind the captions is mid-toned.
 */
function pillColour(palette, behind) {
  const pixels = [];
  for (let i = 0; i + 2 < behind.length; i += 3) pixels.push([behind[i], behind[i + 1], behind[i + 2]]);
  const apart = (hex) => {
    const each = Float64Array.from(pixels, p => distance(hex, toHex(p))).sort();
    return each.length ? each[Math.floor(WORST * each.length)] : Infinity;
  };
  const readable = palette.filter(hex => contrast(luminance(rgb(hex)), 1) >= ON_PILL)
    .map(hex => ({ hex, apart: apart(hex), near: distance(hex, palette[3]) }));
  const options = readable.length ? readable : palette.map(hex => ({ hex, apart: apart(hex), near: distance(hex, palette[3]) }));
  const distinct = options.filter(c => c.apart >= DISTINCT);
  if (!distinct.length) return options.sort((a, b) => b.apart - a.apart)[0].hex;
  return distinct.sort((a, b) => a.near - b.near)[0].hex;
}
const toHex = (p) => `#${p.map(v => v.toString(16).padStart(2, '0')).join('')}`;

/**
 * A few centred lines on a clear frame of `size`, the first centred at `y` (a
 * fraction of the height), each { text, size, family, weight, opacity }:
 * a Short's title at the top, or its closing line. White with the captions'
 * soft shadow, kept inside the Shorts box's width. A line marked `wrap`
 * (a Short's opening hook) breaks onto as many lines as it needs instead, and
 * one marked `outline` is edged dark as the captions are.
 */
function labelPng(lines, { y, size, file }) {
  const { width: W, height: H } = size;
  const cx = (SAFE.left + (1 - SAFE.right)) / 2 * W;
  const width = (1 - SAFE.left - SAFE.right) * W;
  let at = y * H;
  lines = lines.flatMap(l => (l.wrap ? wrapLines(l.text, l.size, width, l).map(text => ({ ...l, text })) : [l]));
  const text = lines.map(l => {
    // Smaller, rather than off the edge, when a name is long.
    let fontSize = l.size;
    while (fontSize > l.size * 0.6 && measureIn(l.text, fontSize, l.family, l.weight) > width) fontSize = Math.round(fontSize * 0.94);
    // An outlined line (the opening hook) takes the captions' dark edge, to
    // read over bright frames as they do.
    const edge = l.outline ? ` stroke="rgba(0,0,0,0.85)" stroke-width="${(fontSize * 0.1).toFixed(1)}" stroke-linejoin="round" paint-order="stroke"` : '';
    const out = `<text x="${cx}" y="${at}" text-anchor="middle" dominant-baseline="middle" font-family="${l.family}" font-weight="${l.weight}" font-size="${fontSize}" fill="#ffffff" fill-opacity="${l.opacity ?? 1}"${edge} filter="url(#shade)">${escapeXml(l.text)}</text>`;
    at += fontSize * 1.25;
    return out;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs><filter id="shade" x="-20%" y="-80%" width="140%" height="260%"><feDropShadow dx="0" dy="0" stdDeviation="10" flood-color="#000000" flood-opacity="0.7"/></filter></defs>
  ${text}
</svg>`;
  renderSvg(svg, lines.map(l => l.text).join(' '), file);
  return { file };
}

/**
 * The passage's captions as overlays for compose.js, word by word: each
 * caption drawn once for each of its words, that word marked in `colour`,
 * shown from when it is said until the next is, with no fade, the first from
 * the first frame, so the mark steps from word to word:
 * [{ file, start, end, text, fade: 0 }].
 */
function captionOverlays(words, { from, to, size, dir, colour }) {
  return captionsFor(words, from, to).flatMap((c, k) => c.said.map((at, i) => {
    // The first caption from the first frame: moving words give a reason to stop.
    const start = i ? Math.max(c.start, at) : k ? c.start : 0;
    const end = i + 1 < c.said.length ? Math.max(start, c.said[i + 1]) : c.end;
    return { ...captionPng(c.text, path.join(dir, `short.caption-${String(k).padStart(2, '0')}-${String(i).padStart(2, '0')}.png`), size, { lit: i, colour }), start, end, text: c.text, fade: 0 };
  }).filter(o => o.end - o.start > 0.01));
}

module.exports = { alignWords, groupCaptions, captionsFor, captionPng, captionOverlays, pillColour, labelPng, renderSvg, CJK, SAFE };
