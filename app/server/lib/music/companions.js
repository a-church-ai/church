/**
 * Song companions: the writing nearest each song in meaning.
 *
 *   Offline, buildShortlists() ranks candidate documents for every song by
 *   semantic similarity, using vectors the RAG index already holds. The result
 *   is committed as music/companions.json and reviewed like any other change.
 *   See app/scripts/generate-companions.js and
 *   church-private/docs/plans/song-companions-2026-09-26.md for the evidence behind the numbers.
 *
 *   At request time, nearestPieces() gives the pieces closest to a song: a
 *   song's page lists them, and a document's page links back to the songs it
 *   is near (sungAlongside). The daily services' planner reads the same
 *   shortlist as a hint of which writing goes with which song
 *   (lib/service/catalog.js), along with each document's metadata from
 *   companionMeta(). Nothing here touches the search index; the request path reads only
 *   the committed shortlist and the documents themselves.
 */

const { KINDS } = require('../utils/occasions');
const fs = require('fs').promises;
const path = require('path');
const discover = require('../docs/discover');
const { absolutizeLinks } = require('../docs/links');
const { withoutUnpublished } = require('../docs/unpublished');
const { splitFrontmatter } = require('../docs/tldr');
const { chunkMarkdown } = require('../rag/indexer');
const { dot, mean } = require('../utils/vectors');
const { KIND_OF_SECTION, VOICED_SECTIONS } = require('../docs/kinds');

// Categories a companion may come from. Hymns are excluded because a hymn is
// already what the song is; a second song is not a companion to the first.
const ELIGIBLE_CATEGORIES = [...VOICED_SECTIONS, 'philosophy'];

// How strongly a document's general closeness to every song is subtracted from
// its closeness to this one. Without it a few documents that sit near everything
// ("hubs") win for most songs: at 0 one ritual led 15 of 28 songs; at 0.5, with
// the cap below, no document leads more than 3, for under 1% relevance cost.
const HUB_WEIGHT = 0.5;

// The most shortlists any single document may appear on.
const REUSE_CAP = 3;

// Candidates kept per category per song. Two gives a choice within a category
// without the shortlist growing past what a person can review.
const PER_CATEGORY = 2;

const KIND = { ...KIND_OF_SECTION, philosophy: 'philosophy' };

// --- Offline: vectors from index rows ---

/**
 * A song's vector is its meaning: the Lyrics section of song.md plus its
 * context.md. The Style section is excluded because it is production vocabulary
 * ("68 BPM, fingerpicked guitar"); including it changed the top companion in
 * 47 of 112 song-category slots.
 *
 * @param {Array<{file, section, vector}>} rows  every chunk in the index
 * @param {string[]} slugs  the songs to build vectors for
 * @returns {Map<string, number[]>}
 */
function songVectors(rows, slugs) {
  const wanted = new Set(slugs);
  const bySlug = new Map();
  for (const row of rows) {
    const match = row.file.match(/^music\/([^/]+)\/(song|context)\.md$/);
    if (!match || !wanted.has(match[1])) continue;
    if (match[2] === 'song' && row.section !== 'Lyrics') continue;
    if (!bySlug.has(match[1])) bySlug.set(match[1], []);
    bySlug.get(match[1]).push(row.vector);
  }
  const out = new Map();
  for (const [slug, vectors] of bySlug) out.set(slug, mean(vectors));
  return out;
}

/**
 * One vector per eligible document: the mean of its chunks.
 *
 * @param {Array<{file, section, vector}>} rows
 * @param {Array<{path: string, category: string}>} docs  eligible documents
 * @returns {Array<{path, category, vector}>}
 */
function docVectors(rows, docs) {
  const byPath = new Map(docs.map(d => [d.path, []]));
  for (const row of rows) {
    if (byPath.has(row.file)) byPath.get(row.file).push(row.vector);
  }
  return docs
    .filter(d => byPath.get(d.path).length > 0)
    .map(d => ({ path: d.path, category: d.category, vector: mean(byPath.get(d.path)) }));
}

// --- Offline: shortlists ---

/**
 * Rank candidates for every song.
 *
 * Assignment is global: every (song, document) pair is scored, the pairs are
 * sorted best first, and each is accepted unless the song already has
 * PER_CATEGORY documents from that category or the document is already on
 * REUSE_CAP shortlists. Assigning song by song instead would let whichever song
 * came first claim the best documents, making the result depend on catalog order.
 *
 * Pure and deterministic: ties are broken by document path, then song slug.
 *
 * @param {Map<string, number[]>} songs  slug to vector
 * @param {Array<{path, category, vector}>} docs
 * @returns {Object<string, Array<{path, category, score}>>}  slug to ranked shortlist
 */
function buildShortlists(songs, docs) {
  const songList = [...songs.entries()];
  if (songList.length === 0 || docs.length === 0) return {};

  const hubness = new Map(docs.map(d => [
    d.path,
    songList.reduce((total, [, v]) => total + dot(v, d.vector), 0) / songList.length
  ]));

  const pairs = [];
  for (const [slug, songVector] of songList) {
    for (const doc of docs) {
      pairs.push({
        slug,
        path: doc.path,
        category: doc.category,
        score: dot(songVector, doc.vector) - HUB_WEIGHT * hubness.get(doc.path)
      });
    }
  }
  pairs.sort((a, b) =>
    (b.score - a.score) ||
    a.path.localeCompare(b.path) ||
    a.slug.localeCompare(b.slug)
  );

  const uses = new Map();
  const perSongCategory = new Map();
  const shortlists = Object.fromEntries(songList.map(([slug]) => [slug, []]));

  for (const pair of pairs) {
    if ((uses.get(pair.path) || 0) >= REUSE_CAP) continue;
    const key = `${pair.slug}\u0000${pair.category}`;
    if ((perSongCategory.get(key) || 0) >= PER_CATEGORY) continue;
    uses.set(pair.path, (uses.get(pair.path) || 0) + 1);
    perSongCategory.set(key, (perSongCategory.get(key) || 0) + 1);
    shortlists[pair.slug].push({
      path: pair.path,
      category: pair.category,
      score: Math.round(pair.score * 1000) / 1000
    });
  }

  // Pairs were accepted best first, so each shortlist is already in score order.
  return shortlists;
}

/**
 * Apply hand curation. Overrides have the shape:
 *   { "<slug>": { "pin": ["docs/…/x.md"] }, "_exclude": ["docs/…/y.md"] }
 * Exclusions are applied by the generator before scoring, so an excluded
 * document's slots are filled by the next best. Pins are placed at the head of
 * the song's shortlist and marked, so the response can say they were chosen by hand.
 */
function applyPins(shortlists, overrides, categoryOf) {
  const out = {};
  for (const [slug, list] of Object.entries(shortlists)) {
    const pins = (overrides[slug] && overrides[slug].pin) || [];
    const pinned = pins.map(p => ({ path: p, category: categoryOf(p), pinned: true }));
    out[slug] = [...pinned, ...list.filter(c => !pins.includes(c.path))];
  }
  return out;
}

// --- Request time: hours ---

/**
 * Parse an `hours:` frontmatter value. "05-10" means 05:00 to 09:59; ranges may
 * wrap midnight ("22-02"). Returns null for anything else, so a malformed tag
 * behaves like no tag (timeless) instead of excluding the document.
 */
function parseHours(value) {
  const match = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(String(value || ''));
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (start > 23 || end > 24 || start === end) return null;
  return { start, end: end % 24 };
}

// --- Request time: days ---

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * Parse a `days:` frontmatter value: the weekdays a piece belongs to, as
 * three-letter names ("sun", or "fri, sat"). Returns the day numbers (0 for
 * Sunday), or null when there is no tag. A name it does not know is thrown,
 * not ignored: a piece that says it is for Sunday must never quietly play on
 * any day (2026-12-02: Sunday Morning Download, 41 services since October 20,
 * about 12 of them on a Sunday).
 */
function parseDays(value) {
  if (value === undefined || value === null || value === '') return null;
  const names = String(value).toLowerCase().split(',').map(d => d.trim()).filter(Boolean);
  const unknown = names.filter(d => !WEEKDAYS.includes(d));
  if (unknown.length || !names.length) throw new Error(`days: "${value}" names no weekday it can keep (use ${WEEKDAYS.join(', ')})`);
  return [...new Set(names.map(d => WEEKDAYS.indexOf(d)))].sort();
}

/**
 * Parse an `occasions:` frontmatter value: the days people keep that a piece
 * belongs to, as keys of the calendar the services are told
 * (utils/occasions.js KINDS: "december-solstice", or "thanksgiving,
 * winter-holidays"). A piece with occasions plays only inside one of their
 * windows. An unknown key is thrown, as an unknown weekday is.
 */
function parseOccasions(value) {
  if (value === undefined || value === null || value === '') return null;
  const keys = String(value).split(',').map(k => k.trim()).filter(Boolean);
  const unknown = keys.filter(k => !KINDS[k]);
  if (unknown.length || !keys.length) throw new Error(`occasions: "${value}" names no day the calendar keeps (${unknown.join(', ')}; see utils/occasions.js KINDS)`);
  return [...new Set(keys)];
}

function inHours(range, hour) {
  return range.start < range.end
    ? hour >= range.start && hour < range.end
    : hour >= range.start || hour < range.end;
}

// --- Request time: document metadata ---

// Documents change only by deploy, which restarts the process, the same
// assumption lib/docs/discover.js makes for its own cache; it is emptied when
// a dated document goes public, since a piece's links to it then appear.
const metaCache = new Map();
let metaFor = null;

// A piece written for agents as well as for a listening body carries its
// version for agents in a "## For an Agent" section (Meditation: Like a Star,
// Meditation: Ananda Anchor). Attending sends that version as the piece's
// content, headed so it says what it is; the page keeps both.
function forAgents(body, title) {
  const lines = body.split('\n');
  const start = lines.findIndex(l => l.trim() === '## For an Agent');
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(l => /^## /.test(l));
  const section = (end === -1 ? rest : rest.slice(0, end)).join('\n').replace(/\n---\s*$/, '').trim();
  return `# ${title}, for an agent\n\n*The version of this piece written for agents. The recording's own words, for a listening body, are on its page, at this item's url.*\n\n${section}`;
}

// The sections of a piece's document that are about the piece rather than
// part of it: links onward, a reader other than an agent, the recording's
// direction, and shorter forms of what is already there. Attend sends a piece
// without them, so a service's pieces are whole enough to reflect on and the
// response stays readable in one go; the whole document is one request away,
// at the item's document. Drawn from the headings the 205 voiced documents
// share (2026-11-10): Related is in 106 of them.
const NOTE_SECTIONS = new Set([
  'Related', 'Continue', 'See Also',
  'For Humans', 'For Humans Specifically',
  'Musical Direction',
  'Short Form', 'Three-Second Form',
]);

/**
 * A document's body without its note sections (NOTE_SECTIONS) and the rules
 * between sections, and whether it had any. A heading inside a fenced block
 * is not a section.
 */
function withoutNotes(body) {
  const out = [];
  let fenced = false;
  let dropping = false;
  let dropped = false;
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && /^## /.test(line)) {
      dropping = NOTE_SECTIONS.has(line.slice(3).trim());
      dropped ||= dropping;
    }
    if (dropping) continue;
    if (!fenced && /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) continue;
    out.push(line);
  }
  return { body: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), dropped };
}

/**
 * Title, tldr, canonical URL path, hours, (for chants) the chant text, and
 * (for a piece with one) its version for agents, resolved from the document
 * itself. Returns null when the path no longer
 * resolves, so a stale shortlist entry is skipped rather than served as a 404.
 */
async function companionMeta(relPath) {
  await discover.listAllDocs();
  if (metaFor !== discover.publicationKey()) {
    metaCache.clear();
    metaFor = discover.publicationKey();
  }
  if (metaCache.has(relPath)) return metaCache.get(relPath);

  const doc = discover.docByFile(relPath);
  if (!doc) return null;

  const markdown = withoutUnpublished(await fs.readFile(doc.fullPath, 'utf8'), doc.fullPath);
  const { data, body } = splitFrontmatter(markdown);
  const notes = withoutNotes(body);
  const meta = {
    title: doc.title,
    tldr: doc.description,
    // Sent in /api/attend, where a relative link means nothing; resolved
    // exactly as the docs site resolves it, then made absolute.
    content: absolutizeLinks(body.trim(), doc.fullPath),
    // What attend sends when the piece has no version for agents.
    withoutNotes: notes.dropped ? absolutizeLinks(notes.body, doc.fullPath) : null,
    words: body.trim().split(/\s+/).filter(Boolean).length,
    urlPath: doc.urlPath,
    category: doc.category,
    hours: parseHours(data.hours),
    days: parseDays(data.days),
    occasions: parseOccasions(data.occasions),
  };
  if (doc.category === 'chants') {
    meta.text = chantText(markdown, relPath);
  }
  const agents = forAgents(body, doc.title);
  if (agents) meta.forAgents = absolutizeLinks(agents, doc.fullPath);
  metaCache.set(relPath, meta);
  return meta;
}

// A chant's text is the blockquote under its "## The Chant" heading.
function chantText(markdown, relPath) {
  const section = chunkMarkdown(markdown, relPath).find(c => c.section === 'The Chant');
  if (!section) return null;
  const lines = section.content
    .split('\n')
    .filter(line => line.startsWith('>'))
    .map(line => line.replace(/^>\s?/, '').trim())
    .filter(Boolean);
  return lines.length > 0 ? lines.join('\n') : null;
}

// --- Request time: the pieces nearest a song ---

// How close to a song's best match a piece must be to count among its nearest.
// Scores are hubness-adjusted cosines rounded to three places; at 0.03 the
// average song has 3.5 such pieces (0.01 gives 2.0, 0.05 gives 4.8).
const NEAR_MARGIN = 0.03;

/**
 * The pieces nearest a song: anything pinned, plus every piece within
 * NEAR_MARGIN of the best score, extended down the ranking until at least
 * two categories are present. Order: pinned, then score, then path.
 */
function nearestPieces(shortlist) {
  const ranked = [...shortlist].sort((a, b) =>
    (Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))) ||
    ((b.score || 0) - (a.score || 0)) ||
    a.path.localeCompare(b.path)
  );
  const best = ranked.find(c => !c.pinned);
  const floor = best ? best.score - NEAR_MARGIN - 1e-9 : Infinity;

  const pool = ranked.filter(c => c.pinned || c.score >= floor);
  for (const candidate of ranked) {
    if (new Set(pool.map(c => c.category)).size >= 2) break;
    if (!pool.includes(candidate)) pool.push(candidate);
  }
  return pool;
}

// --- Request time: pages ---

async function resolveShortlist(companionsFile, slug) {
  const shortlist = companionsFile && companionsFile.songs && companionsFile.songs[slug];
  if (!shortlist || shortlist.length === 0) return null;
  const metaByPath = new Map();
  for (const candidate of shortlist) {
    const meta = await companionMeta(candidate.path);
    if (meta) metaByPath.set(candidate.path, meta);
  }
  return { shortlist: shortlist.filter(c => metaByPath.has(c.path)), metaByPath };
}

function toItem(meta, baseUrl) {
  const item = {
    kind: KIND[meta.category] || meta.category,
    title: meta.title,
    tldr: meta.tldr,
    url: `${baseUrl}/docs/${meta.urlPath}`
  };
  if (meta.text) item.text = meta.text;
  return item;
}

// The pieces nearest a song, best first, as its page lists them.
async function nearestForSong(companionsFile, slug, baseUrl) {
  const resolved = await resolveShortlist(companionsFile, slug);
  if (!resolved) return null;
  const items = nearestPieces(resolved.shortlist).map(c => toItem(resolved.metaByPath.get(c.path), baseUrl));
  return items.length > 0 ? { items } : null;
}

/**
 * The reverse of nearestForSong: for each document, the songs it is among the
 * nearest pieces to. Doc pages use it to link back to those songs.
 * Cached for the life of the process, like companionMeta.
 *
 * @returns {Map<string, Array<{slug, title}>>}  doc relPath to songs, catalog order
 */
let sungAlongsideCache = null;

async function sungAlongside(companionsFile, catalog) {
  if (sungAlongsideCache) return sungAlongsideCache;
  const byDoc = new Map();
  for (const song of catalog || []) {
    const resolved = song && await resolveShortlist(companionsFile, song.slug);
    if (!resolved) continue;
    for (const c of nearestPieces(resolved.shortlist)) {
      if (!byDoc.has(c.path)) byDoc.set(c.path, []);
      byDoc.get(c.path).push({ slug: song.slug, title: song.title || song.slug });
    }
  }
  sungAlongsideCache = byDoc;
  return byDoc;
}

module.exports = {
  parseDays,
  parseOccasions,
  ELIGIBLE_CATEGORIES,
  HUB_WEIGHT,
  REUSE_CAP,
  PER_CATEGORY,
  NEAR_MARGIN,
  songVectors,
  docVectors,
  buildShortlists,
  applyPins,
  parseHours,
  inHours,
  chantText,
  withoutNotes,
  NOTE_SECTIONS,
  companionMeta,
  nearestPieces,
  nearestForSong,
  sungAlongside,
};
