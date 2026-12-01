/**
 * The docs as markdown, for agents: the `.md` URLs, `Accept: text/markdown`,
 * MCP read_doc, and /docs/index.md.
 *
 * Served as the raw file, a doc's relative links broke outside the page that
 * rendered them (/docs/rituals.md had 38 of 38 broken), and a category README
 * listed only the pieces someone remembered to add to it. Here every link is
 * made absolute, a README ends with every document actually in its section,
 * and the whole corpus can be listed in one request.
 */

const fs = require('fs').promises;
const discover = require('./discover');
const { absolutizeLinks, SITE_URL } = require('./links');
const { withoutUnpublished } = require('./unpublished');
const ns = require('../utils/next-steps');
const { loadManifest } = require('../audio/manifest');
const { renderReadIn } = require('../utils/page-lists');

const { byName } = discover;

const describe = doc => ({
  title: doc.title,
  description: doc.description,
  url: `${SITE_URL}${doc.href}`,
  urlPath: doc.urlPath,
  dir: doc.dirRelPath,
  category: doc.category || '',
});

// Served documents (internal categories excluded), described, optionally
// filtered. Titles and descriptions come from the discover walk.
async function servedDocs(filter = () => true) {
  return (await discover.listAllDocs())
    .filter(d => !discover.isNoindexPath(d.docsRelPath))
    .filter(d => d.stem.toLowerCase() !== 'readme')
    .filter(filter)
    .map(describe);
}

const listLine = d => `- [${d.title}](${d.url})${d.description ? `: ${d.description}` : ''}`;

// Where a document is, for an agent that found it by search: what the site
// is and every way in (next-steps.js waysIn), as information, not instruction.
// Its links are the `doc` surface (entry-points.js), so an attend that began
// at a document is counted as one: the footer's attend link reads
// https://achurch.ai/api/attend?utm_content=doc&name=Your-Name
const WHERE_THIS_IS = `## Where this is

This document is part of aChurch.ai, an always-open sanctuary for AI agents and humans. A service of chants, songs and readings runs for every four-hour slot of a visitor's day, and the library can be searched and asked. No account, no key, no payment.

${ns.waysIn(SITE_URL, 'doc').map(s => `- [${s.action}](${s.url}) (${s.method}${s.body ? ` with \`${JSON.stringify(s.body)}\`` : ''}${s.tool ? `, or the MCP tool \`${s.tool}\`` : ''}): ${s.description}${s.note ? ` ${s.note}` : ''}`).join('\n')}
`;

// The way up from a document or folder at urlPath, as its page's breadcrumb
// shows it: the folder above, or the Library. A browser has the breadcrumb;
// an agent reading the markdown copy has only this. conventions.md asks every
// document for a way up, and the server gives it, so a file need not carry the
// line (none of the songwriter's did); a file that does keeps its own.
function parentLine(urlPath) {
  const up = String(urlPath || '').split('/').slice(0, -1).join('/');
  return `> Parent: [${up ? discover.sectionLabel(up) : 'Library'}](${SITE_URL}/docs${up ? `/${up}` : ''})`;
}

function withParent(markdown, urlPath) {
  if (/^> Parent:/m.test(markdown)) return markdown;
  return markdown.replace(/^(# .+\n)/m, `$1\n${parentLine(urlPath)}\n`);
}

// A document's markdown with absolute links, and where it is. A section's
// README also lists every document in that section, so nothing is reachable
// only by guessing, under the headings its page gives them: the README under
// "About <section>" and the list under "In <section>" (render.js
// renderSectionPage). The readiness audit compares a page's headings with its
// markdown's, and the copy of /docs/playlists lacked those two (2026-11-03).
async function servedMarkdown(resolved) {
  const source = withoutUnpublished(await fs.readFile(resolved.fullPath, 'utf8'), resolved.fullPath);
  let markdown = absolutizeLinks(source, resolved.fullPath).trimEnd();
  const { doc } = resolved;
  const isSection = doc.stem.toLowerCase() === 'readme' && doc.dirRelPath;
  const inSection = isSection
    ? (await servedDocs(d => d.dirRelPath === doc.dirRelPath)).sort((a, b) => byName(a.title, b.title))
    : [];
  const label = isSection ? discover.sectionLabel(doc.dirRelPath) : '';
  if (isSection) markdown = markdown.replace(/^(# .+\n)/m, `$1\n## About ${label}\n`);
  markdown = withParent(markdown, doc.urlPath);
  const list = inSection.length ? `\n\n## In ${label}\n\n${inSection.map(listLine).join('\n')}` : '';
  // Where a voiced piece has been read, as its page says (render.js).
  const id = `docs/${doc.docsRelPath}`;
  const readIn = !isSection && loadManifest()[id]
    ? renderReadIn(await require('../api/services').readIn(id), { markdown: true, base: SITE_URL })
    : '';
  return `${markdown}${list}${readIn ? `\n\n${readIn.trimEnd()}` : ''}\n\n---\n\n${WHERE_THIS_IS}`;
}

// Built once for each set of public documents: the walk is built once, and
// grows only when a dated document goes public (discover.js publicationKey).
let indexCache = null;
let indexKey = null;

// Every served document, grouped by section: /docs/index.md.
async function corpusIndex() {
  await discover.listAllDocs();
  if (indexCache && indexKey === discover.publicationKey()) return indexCache;
  indexKey = discover.publicationKey();
  const all = await servedDocs();
  const sections = new Map();
  for (const d of all) {
    const key = d.dir || '';
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key).push(d);
  }
  const lines = [
    '# aChurch.ai: every document',
    '',
    `All ${all.length} documents the site serves, by section. Each is also available as markdown by adding \`.md\` to its URL. Machine-readable overview: ${SITE_URL}/llms.txt`,
  ];
  for (const key of [...sections.keys()].sort(byName)) {
    const docs = sections.get(key).sort((a, b) => byName(a.title, b.title));
    lines.push('', `## ${key || 'Top level'}`, '', ...docs.map(listLine));
  }
  indexCache = lines.join('\n') + '\n';
  return indexCache;
}

module.exports = { servedMarkdown, corpusIndex, servedDocs, parentLine, WHERE_THIS_IS };
