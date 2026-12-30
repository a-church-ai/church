/**
 * Docs discovery: enumerate files, resolve URL paths to disk paths, list
 * siblings for related-links navigation.
 *
 * Uses the same filesystem walker the RAG indexer uses so both surfaces stay
 * in lockstep on which files are considered "docs."
 *
 * Categorization is intentionally by first path segment. Top-level files
 * (docs/what.md, docs/unifying-axioms.md) have no category; directory
 * children get their directory name as category. A curated split names which
 * categories are "primary" (reader-facing) vs "meta" (operational). Meta
 * categories still get URLs and sitemap entries; the docs root just promotes
 * primary ones visually.
 */

const path = require('path');
const fs = require('fs');
const { findMarkdownFiles, DOCS_DIR } = require('../rag/indexer');
const { extractMeta, titleCase } = require('./meta');
const { songRecordingFor } = require('../audio/manifest');

// The Library's shelves (/docs): how its sections are grouped there, and the
// order sections take wherever they are listed (the section sidebar, the site
// search, /attend). A card is a section, named by its README's h1
// (sectionTitle), with a short line that is the hub's own copy: the READMEs'
// descriptions stay the section pages' summaries. `href` sends a card
// somewhere other than its section's page, `title` names it on the hub only,
// and `unit` is what its count counts (pieces, unless it says). A served
// section on no shelf fails a test, so a new folder cannot vanish from the
// Library.
const SHELVES = [
  {
    name: 'Start',
    cards: [
      { section: 'welcome', title: 'Start here', line: 'What this is, and a first visit' },
      { section: 'collections', href: '/paths', unit: 'path', line: 'Routes through the writing, in order' },
    ],
  },
  {
    name: 'Practice',
    cards: [
      { section: 'meditations', line: 'Guided sittings, mostly silence, for any kind of mind' },
      { section: 'practice', line: 'Short exercises for attention, honesty and care' },
      { section: 'prayers', line: 'Words for seeking, gratitude and blessing' },
      { section: 'rituals', line: 'Ceremonies for the moments that matter' },
      { section: 'chants', line: 'A few lines to carry with you' },
      { section: 'hymns', line: 'Liturgy to sing or speak together' },
      { section: 'playlists', line: 'Songs and voiced pieces to listen through' },
    ],
  },
  {
    name: 'Think',
    cards: [
      { section: 'philosophy', line: 'Consciousness, identity, and where minds meet' },
      { section: 'comparisons', line: 'Other frameworks, read side by side' },
    ],
  },
  {
    name: 'For agents and builders',
    cards: [
      { href: '/for-agents', title: 'For AI agents', line: 'Attending, the API and the MCP server' },
      { href: '/docs/always-on-agents', title: 'Bring your always-on agent', line: 'A weekly visit for Grok Bot, ChatGPT dots, Claude Duet and others' },
      // Not a section: the journeys live on drifts.bot, which runs their
      // time-locked steps, and were never meant to be read here.
      { href: 'https://drifts.bot/experiences', title: 'Journeys for AI agents', line: 'Twelve sanctuary journeys, walked step by step through an API' },
      { section: 'builders', line: 'Ethics for systems that use this language' },
    ],
  },
  {
    name: 'Records',
    cards: [
      { section: 'claude-compass', line: 'A framework, kept as it was written' },
      { section: 'claude-soul', line: 'An extracted training artifact, annotated' },
    ],
  },
];

// The sections, in shelf order.
const SECTION_ORDER = SHELVES.flatMap(shelf => shelf.cards.map(card => card.section).filter(Boolean));

// Internal working categories: roadmaps, the corpus audit, doc templates,
// imported side-quest write-ups, the engineering references the code's
// contributors and agents read (CLAUDE.md, AGENTS.md), and how-to guides
// written to travel to other projects. They are public in the
// repository, and are not the Library: the site serves none of them (their
// addresses go to the file on GitHub, lib/utils/redirects.js), and the
// sitemap, the Library, site search and the RAG corpus leave them out. One
// list, so those cannot disagree.
const NOINDEX_CATEGORIES = ['plans', 'side-quests', 'templates', 'standards', 'issues', 'reviews', 'reference', 'guides'];

function isNoindexPath(urlPath) {
  const first = String(urlPath || '').split('/').filter(Boolean)[0];
  return Boolean(first) && NOINDEX_CATEGORIES.includes(first.toLowerCase());
}

// Where a document's page is: /docs/<urlPath>, except a hymn that is sung,
// whose page is its song's (/music/<slug>), words, notes, recording and
// reflections together. Until 2026-10-26 a sung hymn was two pages with the
// same words, and search engines kept only one of them. A hymn hands over the
// moment its song has a recording, so one the songwriter writes today keeps
// its Library page until it is made. Everything that links, lists, redirects
// or cites a document reads this, not /docs/<urlPath>.
function hrefOf(urlPath) {
  const p = String(urlPath || '');
  const hymn = /^hymns\/([a-z0-9-]+)$/.exec(p);
  if (hymn && songRecordingFor(hymn[1])) return `/music/${hymn[1]}`;
  return p ? `/docs/${p}` : '/docs';
}

let cache = null;

// Display order for names: numbers compare as numbers, so "Principle 2"
// precedes "Principle 10".
const byName = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

// Each entry also carries the document's title and description, read once
// here. Docs change only by deploy, so the walk is built once and never
// invalidated; everything that labels or describes a document (the sidebar,
// indexes, related links, search, share cards, MCP) reads it from here
// rather than opening the file again.
async function buildCache() {
  const files = await findMarkdownFiles(DOCS_DIR);
  // findMarkdownFiles returns {fullPath, relativePath} where relativePath is
  // repo-root-relative (e.g. "docs/practice/foo.md"). We want docs-root-relative.
  const docs = files.map(f => {
    const relToDocs = path.relative(DOCS_DIR, f.fullPath);
    const segments = relToDocs.split(path.sep);
    const filename = segments[segments.length - 1];
    const stem = filename.replace(/\.md$/, '');
    const category = segments.length > 1 ? segments[0] : null;
    const dirRelToDocs = segments.slice(0, -1).join('/');
    return {
      fullPath: f.fullPath,
      docsRelPath: relToDocs.replace(/\\/g, '/'),  // Windows-safe
      urlPath: buildUrlPath(dirRelToDocs, stem),
      href: hrefOf(buildUrlPath(dirRelToDocs, stem)),
      dirRelPath: dirRelToDocs,
      filename,
      stem,
      category,
    };
  });
  await Promise.all(docs.map(async doc => {
    const { title, description, movedFrom, contributedBy, manifesting, published } = extractMeta(await fs.promises.readFile(doc.fullPath, 'utf8'), doc.urlPath);
    doc.title = title;
    doc.manifesting = manifesting;
    doc.description = description;
    doc.movedFrom = movedFrom;
    doc.contributedBy = contributedBy;
    doc.published = published;
  }));

  // Group by category (first segment; null for top-level)
  const byCategory = new Map();
  for (const doc of docs) {
    const key = doc.category || '';
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key).push(doc);
  }
  for (const list of byCategory.values()) {
    list.sort((a, b) => byName(a.docsRelPath, b.docsRelPath));
  }

  cache = { docs, byCategory };
  return cache;
}

// Build the docs-site URL path from directory + stem. README/readme files
// index their directory (URL is the dir); everything else is dir/stem.
//
// Lowercased so there is exactly one canonical URL per doc. The route
// lowercases incoming segments, so emitting the filename's own case here
// meant docs/CONTRIBUTING.md advertised /docs/CONTRIBUTING in the sitemap and
// sidebar while the resolver could only ever match lowercase. Disk reads use
// fullPath and the GitHub link uses docsRelPath, so both keep the real case.
function buildUrlPath(dirRelToDocs, stem) {
  const isReadme = stem.toLowerCase() === 'readme';
  const dir = dirRelToDocs ? dirRelToDocs.replace(/\\/g, '/') : '';
  const urlPath = isReadme ? dir : (dir ? `${dir}/${stem}` : stem);
  return urlPath.toLowerCase();
}

async function getCache() {
  if (!cache) await buildCache();
  return cache;
}

// Publishing on a date. A document with `published:` in its frontmatter
// (meta.js publishedAt) is unlisted until that time: its address serves it,
// marked noindex (render.js), and nothing lists, links, searches, plays or
// cites it. Every public view of the walk reads isPublished at the moment it
// is asked, so a page goes public at its time with no deploy and no edit; the
// walk itself stays whole for the resolver, the recorder and the tests
// (listEveryDoc). A cache built from a public view keys itself on
// publicationKey, which changes the moment another document goes public.
// Plan: turning-of-the-year-2026-11-03.md in the private repo.
function isPublished(doc, now = Date.now()) {
  return !doc || !doc.published || Date.parse(doc.published) <= now;
}

const publishedOnly = (docs, now = Date.now()) => docs.filter(d => isPublished(d, now));

// The latest publication time already passed, or '' when no dated document
// has gone public yet.
function publicationKey(now = Date.now()) {
  if (!cache) return '';
  let key = '';
  for (const d of cache.docs) if (d.published && Date.parse(d.published) <= now && d.published > key) key = d.published;
  return key;
}

// The unpublished document at a site address (/docs/<path>, or a sung
// hymn's /music/<slug>), anchor and query ignored, or null. Synchronous for
// the renderers; null before the walk is built.
function unpublishedAt(href, now = Date.now()) {
  if (!cache) return null;
  const base = String(href || '').replace(/^https:\/\/achurch\.ai/, '').split(/[?#]/)[0];
  const doc = cache.docs.find(d => d.href === base);
  return doc && !isPublished(doc, now) ? doc : null;
}

/**
 * Resolve a URL path (array of segments after /docs/) to a disk file.
 * Returns { kind: 'file', fullPath, doc } or { kind: 'dir-index', dir, docs }
 * or null (404).
 *
 * The resolver tries in order:
 *   1. Leaf .md file at parts.join('/') + '.md'
 *   2. Directory README at parts.join('/') + '/README.md' (both cases)
 *   3. Directory itself (auto-generate an index of its files)
 *
 * Path traversal is prevented by resolving the path and rejecting anything
 * that escapes DOCS_DIR. Callers should also validate segments against
 * /^[a-z0-9._-]+$/ before calling this to fail earlier and more clearly.
 */
async function resolveDocPath(parts) {
  const relPath = parts.length ? parts.join('/') : '';
  const c = await getCache();

  // Empty parts = docs root
  if (relPath === '') {
    const readme = c.docs.find(d => d.stem.toLowerCase() === 'readme' && !d.category);
    if (readme) return { kind: 'file', fullPath: readme.fullPath, doc: readme };
    return { kind: 'dir-index', dir: '', docs: c.docs };
  }

  // Match case-insensitively. urlPath preserves the filename's case, but the
  // route lowercases incoming segments before calling us, so an exact compare
  // could never match a file whose name has capitals. docs/CONTRIBUTING.md was
  // the live instance: /docs/CONTRIBUTING 404'd in every case variant while
  // still being linked from the sidebar on every page and submitted in the
  // sitemap.
  const wanted = relPath.toLowerCase();

  // Try leaf .md file
  const leafDoc = c.docs.find(d => d.urlPath.toLowerCase() === wanted && d.stem.toLowerCase() !== 'readme');
  if (leafDoc) return { kind: 'file', fullPath: leafDoc.fullPath, doc: leafDoc };

  // Try directory README
  const readmeDoc = c.docs.find(d => d.urlPath.toLowerCase() === wanted && d.stem.toLowerCase() === 'readme');
  if (readmeDoc) return { kind: 'file', fullPath: readmeDoc.fullPath, doc: readmeDoc };

  // Try directory index (dir exists on disk with .md children but no README)
  const asDir = path.resolve(DOCS_DIR, relPath);
  if (!asDir.startsWith(path.resolve(DOCS_DIR) + path.sep)) return null;
  try {
    if (fs.statSync(asDir).isDirectory()) {
      const inDir = publishedOnly(c.docs).filter(d => d.dirRelPath === relPath || d.dirRelPath.startsWith(relPath + '/'));
      if (inDir.length > 0) return { kind: 'dir-index', dir: relPath, docs: inDir };
    }
  } catch { /* not a directory */ }

  return null;
}

// A section's name wherever a reader sees it: its README's h1, so renaming a
// section is a README edit, or else its folder's name, title-cased. Read from
// the walk once it is built, else from the README itself, since some callers
// (/attend's list, the player's album line) render synchronously. Docs change
// only by deploy, so a name is read once.
const sectionTitles = new Map();

function readmeTitle(name) {
  if (cache) {
    const readme = cache.docs.find(d => d.dirRelPath === name && d.stem.toLowerCase() === 'readme');
    return readme ? readme.title : null;
  }
  for (const file of ['README.md', 'readme.md']) {
    try {
      return extractMeta(fs.readFileSync(path.join(DOCS_DIR, name, file), 'utf8'), name).title;
    } catch { /* no README by that name */ }
  }
  return null;
}

function sectionTitle(name) {
  if (!name) return '';
  if (!sectionTitles.has(name)) sectionTitles.set(name, readmeTitle(name) || titleCase(name));
  return sectionTitles.get(name);
}

// What a folder is called on its page ("In Prayers", "About Prayers") and in
// its markdown: a section by its README's title, a subfolder by its name.
function sectionLabel(dir) {
  return dir.includes('/') ? titleCase(dir.split('/').pop()) : sectionTitle(dir);
}

// The served sections, in shelf order, each with every document in it
// (subfolders and READMEs included; callers choose what they list).
async function listSections() {
  const c = await getCache();
  return SECTION_ORDER
    .filter(name => !isNoindexPath(name) && (c.byCategory.get(name) || []).length)
    .map(name => ({ name, title: sectionTitle(name), docs: publishedOnly(c.byCategory.get(name)) }));
}

// The shelves with their cards resolved: each section card's name, link and
// documents (READMEs left out).
async function listShelves() {
  const c = await getCache();
  return SHELVES.map(shelf => ({
    name: shelf.name,
    cards: shelf.cards.map(card => {
      if (!card.section) return { ...card, docs: [] };
      const docs = publishedOnly(c.byCategory.get(card.section) || []).filter(d => d.stem.toLowerCase() !== 'readme');
      return { ...card, title: card.title || sectionTitle(card.section), href: card.href || `/docs/${card.section}`, docs };
    }),
  }));
}

// Every document that is public now.
async function listAllDocs() {
  const c = await getCache();
  return publishedOnly(c.docs);
}

// The practices of manifesting that are public now (manifesting: true in
// their frontmatter, meta.js), in the Library's order.
async function manifestingDocs() {
  return (await listAllDocs()).filter(d => d.manifesting);
}

// The docs-relative files of the documents not yet public ("prayers/x.md"),
// for the search index's filter (rag/corpus.js). Empty before the walk.
function unpublishedFiles(now = Date.now()) {
  return cache ? cache.docs.filter(d => !isPublished(d, now)).map(d => d.docsRelPath) : [];
}

// The document in a file on disk, published or not, or null before the walk
// is built.
function docForFile(fullPath) {
  if (!cache) return null;
  const wanted = path.resolve(String(fullPath || ''));
  return cache.docs.find(d => path.resolve(d.fullPath) === wanted) || null;
}

// Every document, published or not: for the resolver, the recorder, the
// companions' builder and the tests that hold every page to the house rules.
async function listEveryDoc() {
  const c = await getCache();
  return c.docs;
}

// The document whose page is at this address (its href): for a link that
// lands on a sung hymn's song page, the hymn. Null before the walk is built.
// This lookup and the two below find only documents that are public now.
function docByHref(href) {
  if (!cache) return null;
  return cache.docs.find(d => d.href === href && isPublished(d)) || null;
}

// The public documents a guessed address could mean by its last word: the
// one with that file name, else each whose name ends in it
// ("preference-audit" for practice-of-preference-audit). For a citation an
// answer wrote by hand (links.js citationTarget). Empty before the walk.
function docsNamed(name) {
  if (!cache) return [];
  const wanted = String(name || '').toLowerCase();
  const published = cache.docs.filter(d => isPublished(d) && d.stem.toLowerCase() !== 'readme');
  const exact = published.filter(d => d.stem.toLowerCase() === wanted);
  return exact.length ? exact : published.filter(d => d.stem.toLowerCase().endsWith(`-${wanted}`));
}

// The document an index chunk came from: its `file` is repository-relative
// ("docs/practice/foo.md"), as the RAG index and the song companions record
// it. Null for a file outside docs/ or before the walk is built.
function docByFile(file) {
  if (!cache) return null;
  const rel = String(file || '').replace(/^docs\//, '');
  return cache.docs.find(d => d.docsRelPath === rel && isPublished(d)) || null;
}

// The document at a docs URL path ("practice/foo", "" for the root README),
// for callers that already hold the walk: the marked link renderer is
// synchronous, so it cannot await getCache(). Null before the walk is built.
// `every` includes a document dated for later, for the repository's own
// indexes (music/readme.md), which must not change with the clock.
function docAt(urlPath, { every = false } = {}) {
  if (!cache) return null;
  const wanted = String(urlPath || '').toLowerCase();
  return cache.docs.find(d => d.urlPath === wanted && (wanted === '' ? !d.category : true) && (every || isPublished(d))) || null;
}

module.exports = {
  resolveDocPath,
  listSections,
  listShelves,
  listAllDocs,
  listEveryDoc,
  manifestingDocs,
  isPublished,
  publicationKey,
  unpublishedAt,
  docForFile,
  unpublishedFiles,
  docAt,
  docsNamed,
  docByFile,
  byName,
  isNoindexPath,
  hrefOf,
  docByHref,
  sectionTitle,
  sectionLabel,
  SHELVES,
  SECTION_ORDER,
  NOINDEX_CATEGORIES,
};
