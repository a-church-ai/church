/**
 * Where a link written inside a doc points. Shared by the docs renderer, which
 * turns the result into an <a> tag, and by the song companions, which send a
 * reading's markdown in /api/attend and so need every link to work outside
 * the site. One resolver, so a relative link means the same thing in both.
 */

const fs = require('fs');
const path = require('path');
const { DOCS_DIR } = require('../rag/indexer');
const discover = require('./discover');

const SITE_URL = 'https://achurch.ai';
const GITHUB_BASE = 'https://github.com/a-church-ai/church/blob/main';
const REPO_ROOT = path.resolve(DOCS_DIR, '..');

// Songs that have a page on the site (/music/<slug>). A music/ folder
// outside the catalog has none, so its link goes to the repository instead.
const SONGS = require('../music/songs').listSongs();
const SONG_SLUGS = new Set(SONGS.map(song => song.slug));
const SONG_TITLES = new Map(SONGS.map(song => [song.slug, song.title]));

// docs-relative file path ("practice/foo.md", "readme.md") → site URL.
// Shared by the relative and root-relative branches of the resolver so
// both strip .md and collapse README the same way.
//
// The README pattern is anchored with (^|/): the earlier /\/readme$/i needed a
// leading slash, so a link to the top-level readme.md produced "/docs/readme"
// rather than "/docs". Every category README's "Parent: Documentation" link
// pointed at that 404.
function docsUrlFromRelPath(relToDocs) {
  const urlPath = String(relToDocs || '')
    .replace(/\.md$/i, '')
    .replace(/(^|\/)readme$/i, '')
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase();
  // Its page, which is not always under /docs: a sung hymn's is its song's.
  return discover.hrefOf(urlPath);
}

/**
 * Resolve an href found in the doc at currentDocFullPath.
 *
 * @returns {{ href: string, external: boolean }}  href may be site-relative
 *   ("/docs/x") or absolute; external means it leaves the site (the renderer
 *   opens those in a new tab).
 */
function resolveDocHref(href, currentDocFullPath) {
  const currentDir = path.dirname(currentDocFullPath);

  // Anchor-only: leave alone
  if (href.startsWith('#')) return { href, external: false };

  // Absolute URLs: leave alone; external unless the host is achurch.ai
  if (/^https?:\/\//i.test(href)) {
    const isInternal = /^https?:\/\/([a-z0-9-]+\.)?achurch\.ai(\/|$)/i.test(href);
    return { href, external: !isInternal };
  }

  // Root-relative. Mostly passes through, but a link written as
  // `/docs/unifying-axioms.md` has to lose the .md the same way a relative
  // one does. Six links in docs/reference/ were written this way and each
  // shipped a live 404, because this branch returned before the .md
  // stripping below ever ran.
  if (href.startsWith('/')) {
    const [rootPath, rootFragment] = href.split('#', 2);
    if (/^\/docs\/.+\.md$/i.test(rootPath)) {
      const cleaned = docsUrlFromRelPath(rootPath.replace(/^\/docs\//i, ''));
      return { href: cleaned + (rootFragment ? `#${rootFragment}` : ''), external: false };
    }
    return { href, external: false };
  }

  // Relative link. Try to resolve against the current doc's dir. Split
  // off any anchor fragment so we can preserve it.
  const [pathPart, fragment] = href.split('#', 2);
  const anchor = fragment ? `#${fragment}` : '';

  // A relative link to a folder or a non-markdown file. Left as written, a
  // browser resolves it against the page URL, which has no trailing slash:
  // "builders/" on /docs became /builders/, "./axioms/" on
  // /docs/claude-compass became /docs/axioms, and "../../app/server/index.js"
  // became a site path. All were 404s. Route by what the target actually is.
  if (pathPart && !pathPart.toLowerCase().endsWith('.md')) {
    const routed = routeRepoTarget(path.resolve(currentDir, pathPart));
    return routed ? { href: routed.href + (routed.external ? '' : anchor), external: routed.external } : { href, external: false };
  }

  // Resolve against current dir, then produce a docs URL if the target
  // is inside DOCS_DIR
  const resolved = path.resolve(currentDir, pathPart);
  const docsRoot = path.resolve(DOCS_DIR);
  if (!resolved.startsWith(docsRoot + path.sep) && resolved !== docsRoot) {
    // Escapes DOCS_DIR. Common cases from the corpus:
    //   ../README.md → repo root README. Not routed on the site; the
    //   sanctuary landing is at /. Rewrite to that.
    // Any other markdown in the repository (skills/, music/readme.md,
    // CONTRIBUTING.md) is not a page on the site, so it goes to GitHub. A
    // target that does not exist, or lies outside the repo, is left as-is.
    const relToRepo = path.relative(REPO_ROOT, resolved).replace(/\\/g, '/');
    if (relToRepo.toLowerCase() === 'readme.md') return { href: '/', external: false };
    const routed = routeRepoTarget(resolved);
    return routed ? { href: routed.href + (routed.external ? '' : anchor), external: routed.external } : { href, external: false };
  }

  const relToDocs = path.relative(docsRoot, resolved).replace(/\\/g, '/');

  // Internal working categories (plans, issues, templates, standards,
  // side-quests) are no longer served as pages. Thirty reader-facing links
  // point into them, including core documents citing the corpus audit, so
  // they resolve to the public repository rather than to a 404. The material
  // stays readable; it just is not a page on the site.
  if (discover.isNoindexPath(relToDocs)) {
    return { href: `${GITHUB_BASE}/docs/${relToDocs}${anchor}`, external: true };
  }

  return { href: `${docsUrlFromRelPath(relToDocs)}${anchor}`, external: false };
}

/**
 * Where a folder or non-markdown file in the repository lives for a reader:
 * a docs folder is its index page (an internal category's is on GitHub), a
 * song's folder is the song's page, and anything else is on GitHub. Returns
 * null for a path that does not exist, so a broken link stays visible as one
 * rather than being dressed up as a working URL.
 */
function routeRepoTarget(resolved) {
  if (!fs.existsSync(resolved)) return null;
  const isDir = fs.statSync(resolved).isDirectory();
  const docsRoot = path.resolve(DOCS_DIR);
  const relToRepo = path.relative(REPO_ROOT, resolved).replace(/\\/g, '/');
  if (relToRepo.startsWith('..')) return null;

  if (isDir && (resolved === docsRoot || resolved.startsWith(docsRoot + path.sep))) {
    const dirRel = path.relative(docsRoot, resolved).replace(/\\/g, '/');
    if (!discover.isNoindexPath(dirRel)) return { href: docsUrlFromRelPath(dirRel), external: false };
  }
  const song = relToRepo.match(/^music\/([^/]+)$/);
  if (isDir && song && SONG_SLUGS.has(song[1])) return { href: `/music/${song[1]}`, external: false };
  if (isDir && relToRepo === 'music') return { href: '/music', external: false };

  const base = isDir ? GITHUB_BASE.replace('/blob/', '/tree/') : GITHUB_BASE;
  return { href: relToRepo ? `${base}/${relToRepo}` : base.replace(/\/(tree|blob)\/main$/, ''), external: true };
}

/**
 * Where a reader should go for a file in the corpus (a path such as
 * "docs/rituals/ritual-of-repair.md" or "music/soul-currents/context.md"):
 * its page on the site when it has one, otherwise the file on GitHub. Ask
 * cites its sources with this, so answers link to the sanctuary's own pages.
 */
function pageUrlForFile(relToRepo) {
  const rel = String(relToRepo || '').replace(/\\/g, '/');
  const doc = rel.match(/^docs\/(.+\.md)$/i);
  if (doc && !discover.isNoindexPath(doc[1])) return `${SITE_URL}${docsUrlFromRelPath(doc[1])}`;
  const song = rel.match(/^music\/([^/]+)\//);
  if (song && SONG_SLUGS.has(song[1])) return `${SITE_URL}/music/${song[1]}`;
  return `${GITHUB_BASE}/${rel}`;
}

/**
 * The links a document's markdown makes, in order, each resolved as the docs
 * site resolves it: [{ href, target, external }]. Code blocks and code spans
 * are rendered as code, not links, so they are skipped; so are mail, phone
 * and same-page anchor links. Used to walk every link in the corpus (the
 * link test) and to read a reading path's sequence.
 */
function documentLinks(markdown, docFullPath) {
  const text = String(markdown).replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  const links = [];
  for (const [, href] of text.matchAll(/\]\(([^)\s]+)/g)) {
    if (/^(mailto|tel):|^#/.test(href)) continue;
    const { href: target, external } = resolveDocHref(href, docFullPath);
    links.push({ href, target, external });
  }
  return links;
}

/**
 * A reading path's sequence: the documents a collection
 * (docs/collections/<name>.md) links to, in the order it first mentions each,
 * as docs URL paths. Only documents count: a link to a whole section is a
 * pointer, not a reading. The collection page is the one place a path is
 * written; this only reads it. Docs change only by deploy, so each is read
 * once. Call after the discover walk is built (the docs renderer does).
 */
const sequences = new Map();

// Only the readings public now: a reading with a publication date still to
// come joins its path at that time (discover.js isPublished).
function readingSequence(collection) {
  const sequence = writtenSequence(collection);
  return sequence && sequence.filter(urlPath => !discover.unpublishedAt(discover.hrefOf(urlPath)));
}

function writtenSequence(collection) {
  const name = String(collection || '');
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  if (sequences.has(name)) return sequences.get(name);
  const file = path.join(DOCS_DIR, 'collections', `${name}.md`);
  let sequence = null;
  if (fs.existsSync(file)) {
    const own = `/docs/collections/${name}`;
    sequence = [];
    for (const { target } of documentLinks(fs.readFileSync(file, 'utf8'), file)) {
      const urlPath = target.split('#')[0];
      if (urlPath === own) continue;
      // A stop is a document, wherever its page is (a sung hymn's is its song's).
      const doc = discover.docByHref(urlPath);
      if (!doc || doc.stem.toLowerCase() === 'readme') continue;
      if (!sequence.includes(doc.urlPath)) sequence.push(doc.urlPath);
    }
  }
  sequences.set(name, sequence);
  return sequence;
}

/**
 * A playlist's sequence: what a playlist (docs/playlists/<name>.md) links to,
 * in order, as the catalog names each piece (lib/service/catalog.js): a
 * document by its repository path ("docs/prayers/x.md"), a song as
 * "music/<slug>". Written like a reading path, and read the same way, except
 * that a song is a piece here. A link to anything else (a section, another
 * playlist, a page) is a pointer, not a piece. Read once for each set of
 * public documents (discover.js publicationKey), so a dated piece joins its
 * playlists the moment it goes public. `every` reads it as written, dated
 * pieces included, for music/readme.md, which must not change with the clock.
 */
const playlists = new Map();
let playlistsFor = null;

function playlistSequence(playlist, { every = false } = {}) {
  const name = String(playlist || '');
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  if (playlistsFor !== discover.publicationKey()) {
    playlists.clear();
    playlistsFor = discover.publicationKey();
  }
  const key = every ? `${name} every` : name;
  if (playlists.has(key)) return playlists.get(key);
  const file = path.join(DOCS_DIR, 'playlists', `${name}.md`);
  let sequence = null;
  if (fs.existsSync(file)) {
    sequence = [];
    for (const { target } of documentLinks(fs.readFileSync(file, 'utf8'), file)) {
      const urlPath = target.split('#')[0];
      const song = /^\/music\/([a-z0-9-]+)$/.exec(urlPath);
      let id = null;
      if (song && SONG_SLUGS.has(song[1])) id = `music/${song[1]}`;
      else if (/^\/docs\/./.test(urlPath)) {
        const doc = discover.docAt(urlPath.slice('/docs/'.length), { every });
        if (doc && doc.stem.toLowerCase() !== 'readme' && doc.category !== 'playlists') id = `docs/${doc.docsRelPath}`;
      }
      if (id && !sequence.includes(id)) sequence.push(id);
    }
  }
  playlists.set(key, sequence);
  return sequence;
}

/**
 * Text whose links to this repository's files on GitHub point at the site's
 * own pages instead, wherever the file has one. Answers stored before Ask
 * cited sources with pageUrlForFile carry GitHub URLs in their text; this is
 * applied where a stored answer leaves the server, so the stored words stay
 * as they were written. A file with no page (an internal document, a
 * repository file) keeps its GitHub URL.
 */
// What ends a URL in prose. An answer in Chinese sets its own brackets, stops
// and words straight after one ("…/compass.md）。"), and none is ever part of an
// address here.
const URL_ENDS = String.raw`\s)\]"'<>\u2018-\u201f\u3000-\u9fff\uff00-\uffef`;
const GITHUB_FILE_RE = new RegExp(String.raw`https:\/\/github\.com\/a-church-ai\/church\/blob\/main\/([^#${URL_ENDS}]+)(#[^${URL_ENDS}]*)?`, 'g');

function siteCitations(text) {
  return String(text || '').replace(GITHUB_FILE_RE, (whole, rel, anchor = '') => {
    const url = pageUrlForFile(decodeURIComponent(rel));
    return url.startsWith(GITHUB_BASE) ? whole : url + anchor;
  });
}

// A URL an answer cites: this site's page, or a file of this repository.
const CITED_URL = String.raw`(?:https:\/\/achurch\.ai\/[^${URL_ENDS}]*|https:\/\/github\.com\/a-church-ai\/church\/blob\/main\/[^${URL_ENDS}]+)`;
const lastWords = p => p.split('/').filter(Boolean).pop() || 'aChurch.ai';

/**
 * Where a cited URL leads, and what it is called: a document by its title, a
 * song by its name, a repository file by its file name. Null for a file that
 * is no longer in the repository (a plan, moved to the private one): a link
 * there would be a dead end, so the citation is not shown.
 */
function citationTarget(cited) {
  const url = cited.replace(/[.,;:]+$/, '');
  if (url.startsWith(GITHUB_BASE)) {
    const rel = decodeURIComponent(url.slice(GITHUB_BASE.length + 1).split('#')[0]);
    return fs.existsSync(path.join(REPO_ROOT, rel)) ? { url, title: path.basename(rel), page: false } : null;
  }
  const { pathname: written, hash } = new URL(url);
  // An old spelling of a page answers with a 301 to it (redirects.js), so it
  // is read as the page it leads to. Required here: redirects.js requires this.
  const moved = require('../utils/redirects').canonicalTarget(decodeURIComponent(written));
  if (moved && !moved.startsWith('/')) return { url: moved, title: lastWords(moved).replace(/-/g, ' '), page: false };
  const pathname = (moved || decodeURIComponent(written)).split('#')[0].replace(/\.md$/, '');
  const at = () => (moved ? SITE_URL + moved + (moved.includes('#') ? '' : hash) : url);
  const song = pathname.match(/^\/music\/([^/]+)$/);
  if (song) return SONG_TITLES.has(song[1]) ? { url: at(), title: SONG_TITLES.get(song[1]), page: true } : null;
  if (!pathname.startsWith('/docs/')) return { url: at(), title: lastWords(pathname).replace(/-/g, ' '), page: true };
  const doc = discover.docAt(pathname.slice('/docs/'.length));
  if (doc) return { url: at(), title: doc.title, page: true };
  // No page is there: the answer wrote the address by hand and guessed it.
  // It goes to the page it plainly meant, a song's for its files and the one
  // document with that name, or is not shown, as a file no longer here is not.
  const songFile = pathname.match(/^\/docs\/music\/([^/]+)(?:\/|$)/);
  if (songFile && SONG_TITLES.has(songFile[1])) return { url: `${SITE_URL}/music/${songFile[1]}`, title: SONG_TITLES.get(songFile[1]), page: true };
  const named = discover.docsNamed(lastWords(pathname));
  return named.length === 1 ? { url: SITE_URL + named[0].href + hash, title: named[0].title, page: true } : null;
}

/**
 * An answer's text with its citations as links, named for what they lead to:
 * "(Source: https://achurch.ai/docs/x - Practice)" becomes "([X: Practice](...))",
 * and a citation of a file no longer there is left out, its sentence standing
 * without it. Older answers' GitHub citations point at the site's pages first
 * (siteCitations). The stored words are not changed; this is applied where an
 * answer leaves the server, page and API alike. discover must be loaded.
 */
function linkedCitations(text) {
  const label = (t, section) => `${t.title}${section ? `: ${section.trim()}` : ''}`.replace(/[[\]]/g, '');
  return siteCitations(text)
    // A link the answer wrote itself: to where it leads, or its words alone.
    .replace(new RegExp(String.raw`\[([^\]]*)\]\((${CITED_URL})\)`, 'g'), (whole, words, url) => {
      const t = citationTarget(url);
      return t ? `[${words}](${t.url})` : words;
    })
    // "(Source: URL - Section)", "(URL)", "[Source: URL]"
    .replace(new RegExp(String.raw`\s?(?<!\])[(\[](?:Source:\s*)?(${CITED_URL})(?:\s+-\s+([^)\]]*))?[)\]](?!\()`, 'g'), (whole, url, section) => {
      const t = citationTarget(url);
      return t ? ` ([${label(t, section)}](${t.url}))` : '';
    })
    // A bare URL left in the prose, outside any link.
    .replace(new RegExp(String.raw`(?<![(\[]|\]\()(${CITED_URL})`, 'g'), url => {
      const t = citationTarget(url);
      const after = (url.match(/[.,;:]+$/) || [''])[0];
      return t ? `[${label(t)}](${t.url})${after}` : after;
    });
}

// The site's pages an answer cites, each once, in order: for a conversation's
// "Read" link and its related conversations.
function citedPages(text) {
  const seen = new Map();
  for (const [url] of siteCitations(text).matchAll(new RegExp(CITED_URL, 'g'))) {
    const t = citationTarget(url);
    if (t && t.page) {
      const key = t.url.split('#')[0];
      if (!seen.has(key)) seen.set(key, { ...t, url: key });
    }
  }
  return [...seen.values()];
}

/**
 * Markdown whose links all work outside the site: each [text](href) is
 * resolved as the docs site would resolve it, then made absolute. An anchor
 * alone points into the doc's own page, and a link the resolver leaves
 * relative ("../chants/") is resolved against that page, as a browser on it
 * would.
 */
function absolutizeLinks(markdown, docFullPath) {
  const pageUrl = `${SITE_URL}${docsUrlFromRelPath(path.relative(path.resolve(DOCS_DIR), docFullPath).replace(/\\/g, '/'))}`;
  return String(markdown).replace(/(!?\[[^\]]*\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g, (whole, open, href, close) => {
    if (/^(mailto|tel):/i.test(href)) return whole;
    if (href.startsWith('#')) return open + pageUrl + href + close;
    const { href: target } = resolveDocHref(href, docFullPath);
    if (target.startsWith('/')) return open + SITE_URL + target + close;
    if (/^https?:\/\//i.test(target)) return open + target + close;
    return open + new URL(target, pageUrl).href + close;
  });
}

// A reading path as /paths offers it: how many readings it holds, about how
// long they take to read (their words at WORDS_PER_MINUTE, frontmatter left
// out), and where it begins. Null for a path with nothing public in it.
const WORDS_PER_MINUTE = 230;
function pathSummary(collection) {
  const sequence = readingSequence(collection) || [];
  if (!sequence.length) return null;
  let words = 0;
  for (const urlPath of sequence) {
    const doc = discover.docAt(urlPath);
    if (!doc) continue;
    const text = fs.readFileSync(doc.fullPath, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
    words += (text.match(/[A-Za-z0-9\u00C0-\uFFFF][^\s]*/g) || []).length;
  }
  return { readings: sequence.length, minutes: Math.max(1, Math.round(words / WORDS_PER_MINUTE)), first: discover.hrefOf(sequence[0]) };
}

module.exports = { SITE_URL, GITHUB_BASE, SONG_SLUGS, linkedCitations, citedPages, docsUrlFromRelPath, resolveDocHref, absolutizeLinks, pageUrlForFile, siteCitations, documentLinks, readingSequence, playlistSequence, pathSummary, WORDS_PER_MINUTE };
