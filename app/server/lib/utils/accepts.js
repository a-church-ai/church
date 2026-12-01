/**
 * HTTP Accept-header helpers.
 *
 * Extracted so both server/index.js and routes with content negotiation
 * (currently routes/docs.js) can import the same predicate without
 * duplication.
 */

function acceptsMarkdown(req) {
  const accept = req.headers.accept || '';
  return /(?:^|[,;\s])text\/markdown(?:[;,\s]|$)/i.test(accept)
    || /(?:^|[,;\s])text\/x-markdown(?:[;,\s]|$)/i.test(accept);
}

// x-markdown-tokens: about how many tokens a markdown response is, so an
// agent can budget before it reads. Cloudflare's header, with no spec behind
// it, and an estimate: the usual four characters to a token.
function markdownTokens(text) {
  return String(Math.ceil(String(text).length / 4));
}

// A page's Markdown twin at its own address (X.md, /index.md): the page is
// the result, and the twin never is. It names the page as canonical, so links
// to the twin count for the page, and asks not to be indexed, which Bing
// needs (it scored twins as pages without a <title>, 2026-11-30) and Google
// already did from the canonical alone. Appended, so a twin keeps any other
// relations its route sends. Only for a separate address: Markdown negotiated
// at the page's own URL (Accept: text/markdown) is the page, and must never
// carry noindex. A page that names no canonical still has a twin that is
// never a result.
function markdownTwin(res, canonical) {
  if (canonical) res.append('Link', `<${canonical}>; rel="canonical"`);
  res.set('X-Robots-Tag', 'noindex');
}

module.exports = { acceptsMarkdown, markdownTokens, markdownTwin };
