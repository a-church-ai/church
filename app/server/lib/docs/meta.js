/**
 * Title and description for a doc, shared by the docs renderer, the sidebar
 * and the song companions. Kept apart from render.js so that modules render.js
 * itself depends on can use it without a circular require.
 */

const tldr = require('./tldr');

// Words that are acronyms, so a slug like "a-note-to-ai-safety-researchers"
// reads "AI", not "Ai", and "faq" reads "FAQ".
const ACRONYMS = new Set(['ai', 'api', 'faq', 'mcp', 'rag', 'llm', 'llms', 'ted']);

function titleCase(slug) {
  return String(slug || '')
    .split(/[-_]/)
    .map(s => (ACRONYMS.has(s.toLowerCase()) ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1)))
    .join(' ');
}

// Pull the title (first h1) and a TLDR-shaped description.
//
// The description goes through lib/docs/tldr.js, which implements the TLDR
// distillation methodology for the meta-description surface: plain text only,
// self-contained, one or two sentences, clamped to the band in
// docs/reference/seo-conventions.md. It replaces an earlier heuristic that
// only recognized *italic* subtitles; 78 of 87 docs added in Aug 2026 write
// their subtitle as plain text, so that heuristic fell through to raw body
// truncation and leaked horizontal rules and headings into 82 descriptions.
//
// Run `node scripts/audit-tldr.js` to see what every page resolves to and
// which ones want an explicit `tldr:` in frontmatter.
// Title precedence: the body's first h1, then the URL slug title-cased. Every
// document in the corpus opens with an h1, and test/navigation.test.js holds
// every served page to exactly one. (A `name:`/`title:` frontmatter tier sat
// between the two for the drifts.bot journeys, which had no h1; it went with
// them on 2026-10-18.)
function extractMeta(markdown, urlPath) {
  const { data, body } = tldr.splitFrontmatter(markdown);
  const titleMatch = body.match(/^#\s+(.+)$/m);
  const slug = String(urlPath || '').split('/').filter(Boolean).pop();
  const title = (titleMatch && titleMatch[1].trim())
    || (slug ? titleCase(slug) : '')
    || 'Docs';
  const { text: description } = tldr.extractTldr(markdown, { title });
  // Where a document that moved to another section was (moved_from:
  // practice/<file>.md): its old address redirects (utils/redirects.js) and
  // its podcast episode keeps its guid (audio/podcasts.js).
  // A film shown under the title (video: its YouTube id, with video_title,
  // video_description, video_seconds and video_date, its upload time with a
  // zone, as Google asks), its poster at /assets/video/<id>.jpg.
  const video = data.video ? { id: data.video, title: data.video_title || title, description: data.video_description || null, seconds: Number(data.video_seconds) || null, date: data.video_date || null } : null;
  // Who offered it, when a visitor did (contributed_by:, written by
  // /api/contribute): the services credit them beside the piece.
  const contributedBy = typeof data.contributed_by === 'string' && data.contributed_by.trim() ? data.contributed_by.trim() : null;
  // A practice of manifesting (manifesting: true): attend offers a candle on
  // the wall after it, and the theme pages of /manifest link to it.
  const manifesting = /^(true|yes)$/i.test(String(data.manifesting || '').trim());
  return { title, description, hasH1: Boolean(titleMatch), body, movedFrom: data.moved_from || null, contributedBy, video, manifesting, published: publishedAt(data.published) };
}

// When a document goes public (published: 2026-11-20T14:00:00Z, or a date,
// read as its first moment in UTC), as an ISO time, or null for one that has
// always been public. Until then it is unlisted (discover.js isPublished). A
// value that is not a time throws, so a typo never publishes a page early.
function publishedAt(value) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim().replace(/^["']|["']$/g, '');
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text);
  const ms = Date.parse(dateOnly ? `${text}T00:00:00Z` : text);
  if (!(dateOnly || zoned) || Number.isNaN(ms)) throw new Error(`published: "${text}" is not a date or a time with its zone`);
  return new Date(ms).toISOString();
}

module.exports = { titleCase, extractMeta, publishedAt };
