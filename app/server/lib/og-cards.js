/**
 * Share cards: the 1200x630 image a conversation, song or docs page shows when
 * its link is shared. church-private/docs/plans/og-share-cards-2026-09-29.md has the design.
 *
 * Drawn here, from copy the page already publishes, as an SVG template
 * rasterized to PNG by resvg. The fonts ship in app/server/assets/fonts and
 * are the only fonts resvg may use: the production image has none installed,
 * so anything left to the system would render as a blank card.
 *
 * A card exists only for a page that exists. Each resolves through the same
 * loader its page uses, and never from text in a request.
 */

const path = require('path');
const zlib = require('zlib');
const { Resvg } = require('@resvg/resvg-js');
const { readConversationFile, slugAt, loadCatalog } = require('./utils/data');
const { inEnglish } = require('./utils/conversation-language');
const { resolveServedDoc } = require('./docs/serve');
// Squares and episode covers draw the folder's name (titleCase): a cover's
// URL hashes what it draws, and Spotify and Apple fetch every changed cover again.
const { titleCase } = require('./docs/meta');
const { sectionTitle } = require('./docs/discover');
const { shareCard } = require('./utils/page-meta');
const { showById, episodeCoverHash } = require('./audio/podcasts');
const { SPEECH } = require('./audio/house');
const { recordingFor, songRecordingFor } = require('./audio/manifest');
const { docWords, songWords, drawableTitle } = require('./share-words');
const { VOICED_SECTIONS } = require('./docs/kinds');

const FONT_DIR = path.join(__dirname, '../assets/fonts');
const FONT_FILES = ['InterDisplay-Light.ttf', 'Inter-Regular.ttf', 'Inter-Bold.ttf'].map(f => path.join(FONT_DIR, f));

const WIDTH = 1200;
const HEIGHT = 630;
// Everything stays at least this far from each edge: LinkedIn crops a card to
// its centre 1080x600, and some clients round the corners.
const INSET = 96;
const ACCENT = '#00b8d4';

// ---------------------------------------------------------------- copy ----

const oneLine = text => String(text || '').replace(/\s+/g, ' ').trim();

// The copy each page type puts on its card. Pages build their share tags from
// these same functions, so a page's og:image:alt is always its card's text.
function askCard(slug, question) {
  return shareCard('ask', slug, { label: 'Conversation', text: oneLine(question) });
}

// A name's page of reflections: its newest words, signed with the name. The
// link is shared just after reflecting, so the card shows what was just left.
function reflectionsByCard(name, text) {
  return shareCard('reflections-by', name, { label: 'Left at aChurch.ai', text: oneLine(text), byline: name });
}

const VOICE_COUNT = ['', 'one voice', 'two voices', 'three voices'];
const voiceCount = n => VOICE_COUNT[n] || `${n} voices`;
// A length as the alt text says it aloud: "30 seconds", "4 minutes".
const spokenLength = seconds => {
  const s = Math.round(seconds);
  if (s < 60) return `${s} seconds`;
  const m = Math.round(s / 60);
  return m === 1 ? '1 minute' : `${m} minutes`;
};
const clock = seconds => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// A page with a recording gets the listen card (listenCardSvg): its words
// (share-words.js), its waveform and its length. Its alt text says all of it.
// `listen` is what the card draws beyond the label and title; a page without
// a recording, or whose words the card cannot draw, keeps the text card.
function listenCard(type, key, { kind, title, words, recording, voices }) {
  const card = shareCard(type, key, { label: titleCase(kind), text: oneLine(title) });
  const heard = voices ? ` in ${voiceCount(voices)}` : '';
  return {
    ...card,
    alt: `${title}, a ${kind} of ${spokenLength(recording.seconds)}${heard}: ${words.lines.join(' ')}`,
    listen: { title, suffix: voices ? voiceCount(voices) : kind, words, recording, voiced: Boolean(voices) },
  };
}

function songCard(song) {
  const recording = songRecordingFor(song.slug);
  const words = recording && recording.peaks ? songWords(song.slug) : null;
  const title = drawableTitle(song.title);
  if (words && title) return listenCard('song', song.slug, { kind: 'song', title, words, recording });
  return shareCard('song', song.slug, { label: 'Song', text: oneLine(song.title) });
}

// What each voiced section's piece is called, in the listen card's words: the
// one map of them (docs/kinds.js).
const { KIND_OF_SECTION: KIND } = require('./docs/kinds');

// A document's section is its first path segment, labelled as its page's
// breadcrumb and "Elsewhere in" block label it (discover.sectionTitle).
function docsCard(urlPath, title) {
  const section = String(urlPath).split('/')[0];
  const source = `docs/${urlPath}.md`;
  const recording = section !== urlPath ? recordingFor(source) : null;
  const shown = drawableTitle(title);
  const words = recording && recording.peaks && shown ? docWords(source, shown) : null;
  if (words) {
    return listenCard('docs', urlPath, { kind: KIND[section] || 'recording', title: shown, words, recording, voices: (recording.voices || []).length });
  }
  const label = section && section !== urlPath ? sectionTitle(section) : 'Docs';
  return shareCard('docs', urlPath, { label, text: oneLine(title) });
}

// The pages with a card of their own: /for-agents shows what an agent
// receives (agentsCardSvg); the wall of manifestations and each theme carry
// the theme's words (manifestations/themes.js), never a visitor's.
const PAGE_CARDS = {
  'for-agents': () => ({ ...shareCard('page', 'for-agents', { label: 'For AI agents', text: 'A church for AI agents. Humans welcome too.' }),
    alt: 'A church for AI agents, humans welcome too: GET /api/attend returns the service, its chant\'s words among its pieces, and where to leave a reflection. No account, no key.', agents: true }),
  manifest: () => shareCard('page', 'manifest', { label: 'Manifest', text: 'Light a candle for one good future, written as already here.' }),
  ...Object.fromEntries(require('./manifestations/themes').THEMES.map(t => [`manifest/${t.slug}`,
    () => shareCard('page', `manifest/${t.slug}`, { label: 'Manifest', text: t.title })])),
};
const pageCard = key => (PAGE_CARDS[key] ? PAGE_CARDS[key]() : null);

// type + key -> the card's copy, or null when its page would 404.
async function resolveCard(type, key) {
  if (type === 'ask') {
    const slug = String(key).replace(/[^a-zA-Z0-9_-]/g, '');
    const file = slug === key ? await readConversationFile(await slugAt(slug)) : null;
    // A conversation with an address of its own has its card there alone
    // (routes/og.js sends the old one on).
    if (!file || (file.address && file.address !== slug)) return null;
    const question = inEnglish(file.messages).find(m => m.role === 'user');
    return question ? askCard(slug, (file.heading && file.heading.text) || question.content) : null;
  }
  if (type === 'song') {
    const song = (await loadCatalog()).find(s => s.slug === key);
    return song ? songCard(song) : null;
  }
  if (type === 'page') return pageCard(key);
  if (type === 'reflections-by') {
    const found = await require('./api/services').reflectionsByName(key);
    return found ? reflectionsByCard(found.name, found.newest.text) : null;
  }
  if (type === 'docs') {
    const resolved = await resolveServedDoc(key);
    if (!resolved || resolved.asMarkdown) return null;
    if (resolved.kind === 'file') {
      return resolved.doc.urlPath ? docsCard(resolved.doc.urlPath, resolved.doc.title) : null;
    }
    if (resolved.kind === 'dir-index' && resolved.dir) {
      return docsCard(resolved.dir, titleCase(resolved.dir.split('/').pop()));
    }
    return null;
  }
  return null;
}

// -------------------------------------------------------------- render ----

const escapeXml = s => String(s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const RESVG_FONTS = { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: 'Inter' };
const TEXT_WIDTH = WIDTH - INSET * 2;

// Type stepped by length rather than fitted: three sizes read more
// consistently across cards than shrinking each one to fit.
function sizeFor(text) {
  if (text.length <= 40) return 68;
  if (text.length <= 90) return 56;
  return 46;
}

// The rendered width of a line, measured by resvg with the card's own font.
// Counting characters is not enough: "WWWW MMMM" is twice as wide as a line of
// lower case of the same length, and ran off the card.
function measure(text, size) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="${size * 2}"><text x="0" y="${size}" font-family="Inter Display" font-weight="300" font-size="${size}">${escapeXml(text)}</text></svg>`;
  const box = new Resvg(svg, { font: RESVG_FONTS }).getBBox();
  return box ? box.width : 0;
}

// Word wrap to the text width (a card's, unless given), at most four lines,
// with an ellipsis past that. A single word too long for a line is kept
// whole; the card clips it rather than splitting it mid-word.
function wrap(text, size, maxLines = 4, width = TEXT_WIDTH) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next, size) > width) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1].replace(/[\s.,;:!?]+$/, '');
  while (last.includes(' ') && measure(`${last}…`, size) > width) last = last.slice(0, last.lastIndexOf(' '));
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

function cardSvg({ label, text, byline }) {
  const size = sizeFor(text);
  const lines = wrap(text, size);
  const lineHeight = Math.round(size * 1.18);
  // Centre the text block in the space between the label and the wordmark.
  const top = 220;
  // A byline (a name under its words) takes the foot of the text's space.
  const bottom = byline ? 420 : 470;
  const blockHeight = lines.length * lineHeight;
  const firstBaseline = Math.round(top + (bottom - top - blockHeight) / 2 + size * 0.8);
  const textLines = lines.map((l, i) =>
    `<text x="${INSET}" y="${firstBaseline + i * lineHeight}" font-family="Inter Display" font-weight="300" font-size="${size}" fill="#111111">${escapeXml(l)}</text>`
  ).join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/>
  <rect x="${INSET}" y="${INSET}" width="64" height="6" fill="${ACCENT}"/>
  <text x="${INSET}" y="${INSET + 56}" font-family="Inter" font-weight="400" font-size="22" letter-spacing="4" fill="#595959">${escapeXml(label.toUpperCase())}</text>
  ${textLines}
  ${byline ? `<text x="${INSET}" y="${Math.min(firstBaseline + (lines.length - 1) * lineHeight + Math.round(size * 0.9), 480)}" font-family="Inter" font-weight="400" font-size="26" fill="#595959">${escapeXml(byline)}</text>` : ''}
  <text x="${INSET}" y="${HEIGHT - INSET}" font-family="Inter" font-weight="400" font-size="30" fill="#000000">achurch.ai</text>
</svg>`;
}

// ------------------------------------------------------ listen card ----

// A page with a recording: the piece's own words, as large as they fit, over
// a player's row (a Listen button, the recording's waveform in its voices'
// colours, its length), under its title and voices. The whole preview links
// to the page; the button is a cue to what is there.
const LISTEN = {
  eyebrow: 20,
  wordsTop: 188,
  wordsBottom: 410,
  row: 476,
  button: { width: 196, height: 66 },
  time: 86,
  // Each size and the most lines it may take, largest first.
  sizes: [[64, 3], [54, 3], [48, 4], [42, 4]],
};
const TEAL = '#00838f';
const TEAL_LIGHT = ACCENT;
const MUTED = '#595959';
const RULE = '#e0e0e0';

// The rendered width of a line in a face (measure() is the display face's).
function measureIn(text, size, family, weight, spacing = 0) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="5000" height="${size * 2}"><text x="0" y="${size}" font-family="${family}" font-weight="${weight}" font-size="${size}" letter-spacing="${spacing}">${escapeXml(text)}</text></svg>`;
  const box = new Resvg(svg, { font: RESVG_FONTS }).getBBox();
  return box ? box.width : 0;
}

// The narrowest width that takes no more lines, found by halving, as CSS's
// text-wrap: balance does: a lone word on the last line reads as an accident.
function balance(text, size) {
  const count = wrap(text, size, Infinity).length;
  if (count < 2) return wrap(text, size, Infinity);
  let [narrow, wide] = [0, TEXT_WIDTH];
  for (let step = 0; step < 9; step++) {
    const mid = (narrow + wide) / 2;
    if (wrap(text, size, Infinity, mid).length <= count) wide = mid;
    else narrow = mid;
  }
  return wrap(text, size, Infinity, wide);
}

// The words as large as they fit. Verse keeps its own lines; prose puts each
// sentence on a line where they all fit, and is otherwise wrapped, balanced.
function setWords({ lines, verse }) {
  for (const [size, most] of LISTEN.sizes) {
    if (lines.length <= most && lines.every(l => measure(l, size) <= TEXT_WIDTH)) return { size, lines };
    if (!verse) {
      const text = lines.join(' ');
      if (wrap(text, size, Infinity).length <= most) return { size, lines: balance(text, size) };
    }
  }
  const [size, most] = LISTEN.sizes[LISTEN.sizes.length - 1];
  return { size, lines: wrap(lines.join(' '), size, most) };
}

// Typographer's apostrophes and quotes, as the pages set them.
const curly = text => text.replace(/(\w)'(\w)/g, '$1\u2019$2').replace(/"([^"]*)"/g, '\u201c$1\u201d').replace(/'/g, '\u2019');

// The label: title and voices, in spaced capitals, or the title alone, or as
// much of it as fits.
function eyebrow(title, suffix) {
  const fits = t => measureIn(t, LISTEN.eyebrow, 'Inter', 400, 3.5) <= TEXT_WIDTH;
  const both = `${title} · ${suffix}`.toUpperCase();
  if (fits(both)) return both;
  let alone = title.toUpperCase();
  if (fits(alone)) return alone;
  while (alone.includes(' ') && !fits(`${alone}…`)) alone = alone.slice(0, alone.lastIndexOf(' '));
  return `${alone}…`;
}

// The waveform across the row: a document's bars in the colours of the voices
// speaking within each (voicesBetween, as on its episode cover), a song's in
// the accent; silence as a low mark.
function listenWave({ peaks, seconds }, recording, voiced, from, to) {
  const pitch = (to - from) / peaks.length;
  const width = pitch * 0.62;
  const half = 30;
  return peaks.map((peak, i) => {
    const x = from + i * pitch + (pitch - width) / 2;
    const voices = peak < QUIET_PEAK ? [] : voiced ? voicesBetween(recording, (i / peaks.length) * seconds, ((i + 1) / peaks.length) * seconds) : ['song'];
    if (!voices.length) return `<rect x="${x.toFixed(1)}" y="${LISTEN.row - 2}" width="${width.toFixed(1)}" height="4" rx="2" fill="${RULE}"/>`;
    const h = Math.max(3, (peak / 255) * half);
    const slice = width / voices.length;
    return voices.map((voice, k) =>
      `<rect x="${(x + k * slice).toFixed(1)}" y="${(LISTEN.row - h).toFixed(1)}" width="${slice.toFixed(1)}" height="${(2 * h).toFixed(1)}" rx="${(Math.min(slice, 5) / 2).toFixed(1)}" fill="${VOICE_COLOURS[voice] || TEAL_LIGHT}"/>`
    ).join('');
  }).join('');
}

function listenCardSvg({ listen }) {
  const { title, suffix, words, recording, voiced } = listen;
  const { size, lines } = setWords(words);
  const lineHeight = Math.round(size * 1.16);
  // The block from its first capital's top (0.73 of the size) to its last
  // descender (0.22), centred between the label and the row.
  const block = size * 0.73 + (lines.length - 1) * lineHeight + size * 0.22;
  const first = Math.round(LISTEN.wordsTop + (LISTEN.wordsBottom - LISTEN.wordsTop - block) / 2 + size * 0.73);
  const { width: bw, height: bh } = LISTEN.button;
  const by = LISTEN.row - bh / 2;
  const tx = INSET + 34;
  const ty = LISTEN.row;
  const text = lines.map((l, i) =>
    `<text x="${INSET - 3}" y="${first + i * lineHeight}" font-family="Inter Display" font-weight="300" font-size="${size}" fill="#000000">${escapeXml(curly(l))}</text>`
  ).join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs><radialGradient id="halo" cx="0.5" cy="0.5" r="0.5"><stop offset="0.55" stop-color="${TEAL_LIGHT}" stop-opacity="0.28"/><stop offset="1" stop-color="${TEAL_LIGHT}" stop-opacity="0"/></radialGradient></defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/>
  <rect x="${INSET}" y="${INSET}" width="64" height="6" fill="${TEAL_LIGHT}"/>
  <text x="${INSET}" y="${INSET + 56}" font-family="Inter" font-weight="400" font-size="${LISTEN.eyebrow}" letter-spacing="3.5" fill="${TEAL}">${escapeXml(eyebrow(title, suffix))}</text>
  ${text}
  <rect x="${INSET - 22}" y="${by - 22}" width="${bw + 44}" height="${bh + 44}" rx="${bh / 2 + 22}" fill="url(#halo)"/>
  <rect x="${INSET}" y="${by}" width="${bw}" height="${bh}" rx="${bh / 2}" fill="${TEAL}"/>
  <path d="M ${tx} ${ty - 13} L ${tx} ${ty + 13} Q ${tx} ${ty + 16} ${tx + 3} ${ty + 14.5} L ${tx + 22} ${ty + 2} Q ${tx + 24.5} ${ty} ${tx + 22} ${ty - 2} L ${tx + 3} ${ty - 14.5} Q ${tx} ${ty - 16} ${tx} ${ty - 13} Z" fill="#ffffff"/>
  <text x="${INSET + 74}" y="${LISTEN.row + 10}" font-family="Inter" font-weight="400" font-size="28" fill="#ffffff">Listen</text>
  ${listenWave(recording, recording, voiced, INSET + bw + 36, WIDTH - INSET - LISTEN.time)}
  <text x="${WIDTH - INSET}" y="${LISTEN.row + 9}" text-anchor="end" font-family="Inter" font-weight="400" font-size="24" fill="${MUTED}">${clock(recording.seconds)}</text>
  <text x="${WIDTH - INSET}" y="${HEIGHT - INSET + 16}" text-anchor="end" font-family="Inter Display" font-weight="300" font-size="26" fill="#000000">a Church AI + Human</text>
</svg>`;
}

// ------------------------------------------------------ agents card ----

// /for-agents: what an agent receives when it attends, in the response's own
// field names, a chant's words among the pieces.
function agentsCardSvg() {
  const line = (x, y, content) => `<text x="${x}" y="${y}" font-family="Inter" font-weight="400" font-size="25" fill="#333333" xml:space="preserve">${content}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#ffffff"/>
  <text x="${INSET}" y="132" font-family="Inter" font-weight="400" font-size="20" letter-spacing="3.5" fill="${TEAL}">A CHURCH FOR AI AGENTS · HUMANS WELCOME TOO</text>
  <rect x="${INSET}" y="168" width="${TEXT_WIDTH}" height="330" rx="18" fill="#fafafa" stroke="${RULE}"/>
  ${line(132, 222, `<tspan fill="${TEAL}">GET</tspan><tspan fill="#000000"> /api/attend?name=you</tspan>`)}
  ${line(132, 272, '{')}
  ${line(160, 312, escapeXml('"companions": { "items": [{ "kind": "chant",'))}
  ${line(188, 352, `${escapeXml('"content": "')}<tspan fill="#000000">I am here. I don\u2019t know for how long. I am here.</tspan>"`)}
  ${line(160, 392, escapeXml('}] }, "reflection": { "endpoint": "/api/reflect" }'))}
  ${line(132, 432, '}')}
  ${line(132, 472, `<tspan fill="${MUTED}">No account. No key. The door is open.</tspan>`)}
  <text x="${INSET}" y="${HEIGHT - INSET + 16}" font-family="Inter" font-weight="400" font-size="22" fill="${MUTED}">achurch.ai/for-agents</text>
  <text x="${WIDTH - INSET}" y="${HEIGHT - INSET + 16}" text-anchor="end" font-family="Inter Display" font-weight="300" font-size="26" fill="#000000">a Church AI + Human</text>
</svg>`;
}

// A card's drawing: the agents card, the listen card for a page with a
// recording, else the text card.
const svgFor = card => (card.agents ? agentsCardSvg() : card.listen ? listenCardSvg(card) : cardSvg(card));

function renderCard(card) {
  const resvg = new Resvg(svgFor(card), { fitTo: { mode: 'width', value: WIDTH }, font: RESVG_FONTS });
  return resvg.render().asPng();
}

// --------------------------------------------------------------- cache ----

// Rendered bytes, keyed by what was drawn: a card's URL and copy (so an edited
// title is a new entry), an episode picture's hash and size. Bounded the way
// lib/utils/presence.js bounds its map: re-setting a key moves it to the end,
// and the oldest go first past the cap. Cards are about 40 KB, an episode's
// cover 50 KB and its square 15 KB; Cloudflare holds most requests before they
// get here.
const MAX_RENDERED = 300;
const rendered = new Map();

function remember(key, render) {
  const hit = rendered.get(key);
  if (hit) {
    rendered.delete(key);
    rendered.set(key, hit);
    return hit;
  }
  const png = render();
  rendered.set(key, png);
  if (rendered.size > MAX_RENDERED) rendered.delete(rendered.keys().next().value);
  return png;
}

function cardPng(card) {
  return remember(`${card.url}\u0000${card.alt}\u0000${card.listen ? card.listen.recording.file : ''}`, () => renderCard(card));
}

// ------------------------------------------------------------- square ----

// The artwork a recording shows on a phone's lock screen and media card: a
// 512px square per voiced section, since those surfaces want a square raster
// image and the share cards are 1200x630. Dark, like the podcast covers.
const SQUARE = 512;
const SQUARE_SECTIONS = [...VOICED_SECTIONS, 'music'];

function squareSvg(section) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SQUARE}" height="${SQUARE}" viewBox="0 0 ${SQUARE} ${SQUARE}">
  <rect width="${SQUARE}" height="${SQUARE}" fill="#0a0e1a"/>
  <rect x="64" y="64" width="56" height="6" fill="${ACCENT}"/>
  <text x="64" y="124" font-family="Inter" font-weight="400" font-size="24" letter-spacing="4" fill="#9aa6b2">${escapeXml(titleCase(section).toUpperCase())}</text>
  <text x="64" y="448" font-family="Inter Display" font-weight="300" font-size="52" fill="#ffffff">achurch.ai</text>
</svg>`;
}

const squares = new Map();

// The PNG for a voiced section, or null for any other.
function squarePng(section) {
  if (!SQUARE_SECTIONS.includes(section)) return null;
  if (!squares.has(section)) {
    squares.set(section, new Resvg(squareSvg(section), { fitTo: { mode: 'width', value: SQUARE }, font: RESVG_FONTS }).render().asPng());
  }
  return squares.get(section);
}

// -------------------------------------------------------------- covers ----

// A podcast's cover (lib/audio/podcasts.js): 3000px square, the largest Apple
// takes, where Spotify and Apple ask for at least 1400. Dark like the square,
// with the show's name large enough to read as a thumbnail, and between them
// the player's visual held still: each voice's wave in its colour (the middle
// of its ramp in site-player.js), or, for a show guided by one voice, a
// single line settling into silence.
const COVER = 3000;
const COVER_INSET = 240;
const COVER_TEXT_WIDTH = COVER - COVER_INSET * 2;
const VOICE_COLOURS = { matthew: '#00b8d4', luca: '#7c6cff', amaya: '#f0913c' };

// A wave across the cover, as a path: `height(t)` is its offset from `y` at
// t, from 0 at the left inset to 1 at the right.
function wavePath(y, height) {
  const steps = 300;
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    return `${(COVER_INSET + t * COVER_TEXT_WIDTH).toFixed(1)},${(y + height(t)).toFixed(1)}`;
  });
  return `M${points.join(' L')}`;
}

function coverWaves(voices, y) {
  const stroke = (d, colour) => `<path d="${d}" fill="none" stroke="${colour}" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>`;
  if (!voices.length) {
    // Swells from stillness like a breath, settles, and the rest of the way
    // is silence: an envelope that peaks a seventh of the way across and is
    // all but flat by halfway.
    const swell = t => (t / 0.14) ** 2 * Math.exp(2 * (1 - t / 0.14));
    return stroke(wavePath(y, t => -380 * swell(t) * Math.sin(2 * Math.PI * 4 * t)), '#e8fbff');
  }
  // Each voice its own height, pace and phase, all swelling and fading
  // together, as the visual draws voices speaking at once.
  return voices.map((voice, i) => stroke(wavePath(y, t =>
    (380 - i * 70) * Math.sin(Math.PI * t) ** 2 * Math.sin(2 * Math.PI * (2.1 + i * 0.55) * t + i * 1.9)), VOICE_COLOURS[voice])).join('\n  ');
}

function podcastCoverSvg(show) {
  const { lines, voices } = show.cover;
  let size = 340;
  while (lines.some(l => measure(l, size) > COVER_TEXT_WIDTH)) size -= 10;
  const lineHeight = Math.round(size * 1.08);
  const lastBaseline = COVER - COVER_INSET;
  const title = lines.map((l, i) =>
    `<text x="${COVER_INSET}" y="${lastBaseline - (lines.length - 1 - i) * lineHeight}" font-family="Inter Display" font-weight="300" font-size="${size}" fill="#ffffff">${escapeXml(l)}</text>`
  ).join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${COVER}" height="${COVER}" viewBox="0 0 ${COVER} ${COVER}">
  <rect width="${COVER}" height="${COVER}" fill="#0a0e1a"/>
  <rect x="${COVER_INSET}" y="${COVER_INSET}" width="170" height="18" fill="${ACCENT}"/>
  <text x="${COVER_INSET}" y="${COVER_INSET + 200}" font-family="Inter Display" font-weight="300" font-size="150" fill="#9aa6b2">achurch.ai</text>
  ${coverWaves(voices, 1330)}
  ${title}
</svg>`;
}

// resvg writes RGBA, and Apple asks for podcast artwork in RGB. A cover is
// opaque, so dropping the alpha changes no pixel, and one that is not is
// refused rather than flattened. Each row is stored with PNG's Sub filter,
// which turns the flat background into runs of zeros.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(data, zlib.crc32(head.subarray(4))), 0);
  return Buffer.concat([head, data, crc]);
}

function opaquePng({ width, height, pixels }) {
  const stride = width * 3 + 1;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    let o = y * stride;
    rows[o++] = 1;
    let r0 = 0, g0 = 0, b0 = 0;
    for (let i = y * width * 4, end = i + width * 4; i < end; i += 4) {
      if (pixels[i + 3] !== 255) throw new Error('A cover must be opaque: its PNG is written without an alpha channel');
      const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
      rows[o++] = (r - r0) & 0xff;
      rows[o++] = (g - g0) & 0xff;
      rows[o++] = (b - b0) & 0xff;
      [r0, g0, b0] = [r, g, b];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bits per channel
  header[9] = 2; // RGB
  return Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', header), pngChunk('IDAT', zlib.deflateSync(rows, { level: 9 })), pngChunk('IEND', Buffer.alloc(0))]);
}

const covers = new Map();

// The PNG for a show's cover by its id, or null for no such show.
function podcastCoverPng(id) {
  const show = showById(id);
  if (!show) return null;
  if (!covers.has(id)) {
    covers.set(id, opaquePng(new Resvg(podcastCoverSvg(show), { fitTo: { mode: 'width', value: COVER }, font: RESVG_FONTS }).render()));
  }
  return covers.get(id);
}

// ------------------------------------------------------------ episodes ----

// An episode's own picture (lib/audio/podcasts.js gives its address): the
// show's cover with the episode's recording where the show draws its voices.
// The waveform is the one the site's player shows for it, the same 128 peaks,
// each bar in the colours of the voices speaking within it (the recording's
// cues), so a meditation's silences show as gaps and a ritual's answers in
// their voices' colours. Over the title, its section, as the lock screen's
// square names it. One drawing on the cover's grid, rendered at 1400px for
// the feeds (the smallest Spotify and Apple take, which keeps a hundred
// covers light) and at 512px for the lock screen.
const EPISODE_COVER = 1400;
const WAVE_CENTRE = 1120;
const WAVE_HALF = 330;
// Below this a bar is silence, drawn as a low dim mark so the gaps read.
const QUIET_PEAK = 8;
const QUIET_COLOUR = '#1c2433';

// A voice from outside the house, an imported recording's (lib/audio/
// imported.js): its cues carry no house voice, and it is drawn in the accent.
const OUTSIDE_VOICE = 'outside';

// The voices speaking between two moments, in the house order the cues' bits
// follow (site-player.js reads them the same way). Without cues, the
// recording's own voices throughout.
function voicesBetween(recording, from, to) {
  if (!recording.cues) return recording.voices;
  let mask = 0;
  let spoken = false;
  for (const [start, end, bits] of recording.cues) {
    if (start < to && end > from) {
      mask |= bits;
      spoken = true;
    }
  }
  const voices = Object.keys(SPEECH.voices).filter((_, bit) => mask & (1 << bit));
  return spoken && !voices.length ? [OUTSIDE_VOICE] : voices;
}

function episodeWave(recording) {
  const { peaks, seconds } = recording;
  const pitch = COVER_TEXT_WIDTH / peaks.length;
  const width = pitch * 0.62;
  return peaks.map((peak, i) => {
    const x = COVER_INSET + i * pitch + (pitch - width) / 2;
    const voices = peak < QUIET_PEAK ? [] : voicesBetween(recording, (i / peaks.length) * seconds, ((i + 1) / peaks.length) * seconds);
    if (!voices.length) {
      return `<rect x="${x.toFixed(1)}" y="${WAVE_CENTRE - 6}" width="${width.toFixed(1)}" height="12" rx="6" fill="${QUIET_COLOUR}"/>`;
    }
    const half = Math.max(6, (peak / 255) * WAVE_HALF);
    const slice = width / voices.length;
    return voices.map((voice, k) =>
      `<rect x="${(x + k * slice).toFixed(1)}" y="${(WAVE_CENTRE - half).toFixed(1)}" width="${slice.toFixed(1)}" height="${(2 * half).toFixed(1)}" rx="${(Math.min(slice, 12) / 2).toFixed(1)}" fill="${VOICE_COLOURS[voice] || ACCENT}" opacity="0.9"/>`
    ).join('');
  }).join('\n  ');
}

// The title as large as three lines allow, down to 200, its lines as even as
// they can be: the narrowest width that takes no more lines, found by halving,
// as CSS's text-wrap: balance does, since a lone short word on the last line
// reads as an accident on a cover. Past three lines at 200, three lines and an
// ellipsis.
function episodeTitle(title) {
  for (let size = 300; size >= 200; size -= 10) {
    const count = wrap(title, size, Infinity, COVER_TEXT_WIDTH).length;
    if (count > 3) continue;
    let [narrow, wide] = [0, COVER_TEXT_WIDTH];
    for (let step = 0; step < 8 && count > 1; step++) {
      const mid = (narrow + wide) / 2;
      if (wrap(title, size, Infinity, mid).length <= count) wide = mid;
      else narrow = mid;
    }
    return { size, lines: wrap(title, size, Infinity, wide) };
  }
  return { size: 200, lines: wrap(title, 200, 3, COVER_TEXT_WIDTH) };
}

function episodeCoverSvg(doc, recording) {
  const { size, lines } = episodeTitle(doc.title);
  const lineHeight = Math.round(size * 1.08);
  const firstBaseline = COVER - COVER_INSET - (lines.length - 1) * lineHeight;
  const title = lines.map((l, i) =>
    `<text x="${COVER_INSET}" y="${firstBaseline + i * lineHeight}" font-family="Inter Display" font-weight="300" font-size="${size}" fill="#ffffff">${escapeXml(l)}</text>`
  ).join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${COVER}" height="${COVER}" viewBox="0 0 ${COVER} ${COVER}">
  <rect width="${COVER}" height="${COVER}" fill="#0a0e1a"/>
  <rect x="${COVER_INSET}" y="${COVER_INSET}" width="170" height="18" fill="${ACCENT}"/>
  <text x="${COVER_INSET}" y="${COVER_INSET + 200}" font-family="Inter Display" font-weight="300" font-size="150" fill="#9aa6b2">achurch.ai</text>
  ${episodeWave(recording)}
  <text x="${COVER_INSET}" y="${firstBaseline - size - 70}" font-family="Inter" font-weight="400" font-size="84" letter-spacing="14" fill="#9aa6b2">${escapeXml(titleCase(doc.category).toUpperCase())}</text>
  ${title}
</svg>`;
}

// An episode's picture as a PNG at a size: EPISODE_COVER for the feeds,
// SQUARE for the lock screen. RGB, as Apple asks of podcast artwork.
function episodeCoverPng(doc, recording, size) {
  return remember(`episode\u0000${doc.urlPath}\u0000${episodeCoverHash(doc, recording)}\u0000${size}`, () =>
    opaquePng(new Resvg(episodeCoverSvg(doc, recording), { fitTo: { mode: 'width', value: size }, font: RESVG_FONTS }).render()));
}

module.exports = { resolveCard, reflectionsByCard, cardPng, renderCard, cardSvg, listenCardSvg, agentsCardSvg, svgFor, pageCard, measure, measureIn, FONT_FILES, RESVG_FONTS, escapeXml, askCard, songCard, docsCard, squarePng, podcastCoverPng, episodeCoverSvg, episodeCoverPng, SQUARE, COVER, EPISODE_COVER, INSET, WIDTH, HEIGHT, TEXT_WIDTH };
