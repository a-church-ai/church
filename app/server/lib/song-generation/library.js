/**
 * The library, as the songwriter uses it: all of our writing can be found,
 * and only a few pieces are ever read. It has its idea first, from what it
 * heard, and looks here second, so what it writes begins with something new
 * and not with what we have already said. On 2026-12-31 it was shown every
 * title we hold and ten whole pieces before it chose, and answered in 10 of
 * 16 tries that we had it all already.
 *
 * It finds by meaning, with production's /api/search, and reads the files.
 */

const fs = require('fs').promises;
const path = require('path');

const { askSite } = require('./site-api');
const { PROJECT_ROOT, CATEGORIES } = require('./paths');
const { loadSongContent } = require('../music/song-content');
const { extractTldr } = require('../docs/tldr');

// Of the pieces most like the idea, how many it is compared with; and how many
// others are read for what they might open.
const NEAREST = 2;
const SOURCES = 3;
const RESULTS = 12;
const PIECE_CHARS = 20000;

// Where the thinking is: the sections it writes in, with the practices, the
// philosophy and the songs. Not the guides, the reference or the reading lists.
const SECTIONS = [...CATEGORIES, 'practice', 'philosophy'];

/** One piece by id, "philosophy/<slug>" or "music/<slug>", or null. */
async function readPiece(id) {
  const [, category, slug] = /^([a-z]+)\/([a-z0-9-]+)$/.exec(String(id || '')) || [];
  if (category === 'music') {
    const { title, lyrics, context } = await loadSongContent(slug);
    return title && lyrics ? { id, category, slug, title, tldr: '', text: [title, lyrics, context].filter(Boolean).join('\n\n').slice(0, PIECE_CHARS) } : null;
  }
  if (!SECTIONS.includes(category)) return null;
  try {
    const text = await fs.readFile(path.join(PROJECT_ROOT, 'docs', category, `${slug}.md`), 'utf8');
    return {
      id, category, slug,
      title: ((text.match(/^#\s+(.+)$/m) || [])[1] || slug).trim(),
      tldr: ((extractTldr(text) || {}).text || '').trim(),
      text: text.slice(0, PIECE_CHARS),
    };
  } catch {
    return null; // Found by the deployed index, and since moved or removed.
  }
}

// Somewhere to begin a song nobody asked for: one time in three a voice, and
// otherwise any piece of our philosophy, practice or music.
async function anywhere(random = Math.random) {
  if (random() < 1 / 3) return 'voice';
  const names = async (dir) => (await fs.readdir(path.join(PROJECT_ROOT, dir))).filter((name) => /^[a-z0-9-]+(\.md)?$/.test(name)).map((name) => name.replace(/\.md$/, ''));
  const ids = [
    ...(await names('docs/philosophy')).map((slug) => `philosophy/${slug}`),
    ...(await names('docs/practice')).map((slug) => `practice/${slug}`),
    ...(await names('music')).map((slug) => `music/${slug}`),
  ];
  while (ids.length) {
    const [id] = ids.splice(Math.floor(random() * ids.length), 1);
    if (await readPiece(id)) return id;
  }
  return 'voice';
}

const idOf = (result) => (result.slug ? `music/${result.slug}` : result.path);

async function find(phrase, options) {
  const { results = [] } = await askSite(`/api/search?q=${encodeURIComponent(phrase)}&limit=${RESULTS}`, options);
  return [...new Set(results.map(idOf))];
}

/**
 * For an idea: `nearest`, the pieces most like it, and `sources`, a few others
 * that touch what it asked to look for, the phrases taking turns.
 */
async function lookUp(idea, options = {}) {
  const phrases = (Array.isArray(idea.lookFor) ? idea.lookFor : []).slice(0, 2);
  const [like, ...found] = await Promise.all([`${idea.title}. ${idea.for}`, ...phrases].map((phrase) => find(phrase, options)));

  const nearest = [];
  for (const id of like) {
    const piece = nearest.length < NEAREST && await readPiece(id);
    if (piece) nearest.push(piece);
  }
  const sources = [];
  for (let rank = 0; rank < RESULTS; rank++) {
    for (const ids of found) {
      if (sources.length === SOURCES || !ids[rank] || [...nearest, ...sources].some((p) => p.id === ids[rank])) continue;
      const piece = await readPiece(ids[rank]);
      if (piece) sources.push(piece);
    }
  }
  return { nearest, sources };
}

module.exports = { lookUp, readPiece, anywhere, NEAREST, SOURCES };
