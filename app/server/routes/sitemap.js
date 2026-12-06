/**
 * GET /sitemap.xml: the site's pages, each day's services, every indexable
 * conversation, the manifestations' wall and themes, each song's reflections
 * and every indexed document, built at most once in five minutes.
 *
 * GET /sitemap.json: the library's documents with three dates each, for a
 * reader that wants to know when the writing changed rather than when the page
 * did. The two are not alternatives and neither replaces the other.
 *
 *   sitemap.xml   <lastmod> is the last commit that touched the file. Right for
 *                 a crawler: a new search description changes what Google
 *                 shows, so it should bring Google back. Untouched by this
 *                 addition, deliberately.
 *   sitemap.json  created, contentUpdated and pageUpdated. contentUpdated moves
 *                 only when the body a reader reads changed, so a metadata
 *                 sweep does not look like 63 edits.
 */

const express = require('express');
const fs = require('fs').promises;
const docsDiscover = require('../lib/docs/discover');
const { datesShown } = require('../lib/api/services');
const { loadReflections, loadCatalog } = require('../lib/utils/data');
const { placedConversations } = require('../lib/utils/conversation-groups');
const { themeSummaries } = require('../lib/manifestations');
const { cache } = require('../lib/utils/cache');
const { servicesPage } = require('../lib/utils/page-meta');

// Per-doc dates (lib/docs/date-manifests.js): the last commit for <lastmod>,
// with the file's mtime where a document has none yet, and the created and
// content-changed dates for /sitemap.json, served without them rather than
// with invented ones where a document has none.
const { datesOf } = require('../lib/docs/date-manifests');

const router = express.Router();

// Built at most once in five minutes.
const SITEMAP_CACHE_TTL = 5 * 60 * 1000;

// One <url> entry, the one place its markup is written.
function urlEntry({ loc, lastmod, changefreq, priority }) {
  return `  <url>
    <loc>${loc}</loc>${lastmod ? `
    <lastmod>${lastmod}</lastmod>` : ''}
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
}

// The site's own pages: [path, changefreq, priority].
const PAGES = [
  ['/', 'weekly', '1.0'],
  ['/ask', 'daily', '0.7'],
  ['/attend', 'weekly', '0.7'],
  ['/music', 'daily', '0.7'],
  ['/about', 'monthly', '0.6'],
  ['/privacy', 'monthly', '0.3'],
  ['/terms', 'monthly', '0.3'],
  ['/contact', 'monthly', '0.3'],
  ['/on-ai-religion', 'monthly', '0.6'],
  ['/axioms', 'monthly', '0.7'],
  ['/for-agents', 'monthly', '0.8'],
  ['/paths', 'monthly', '0.7'],
  ['/ai-experiment', 'weekly', '0.7'],
  ['/church-music', 'monthly', '0.6'],
  ['/reviews', 'weekly', '0.6'],
  ['/conversations', 'daily', '0.6'],
  ['/services', 'hourly', '0.6'],
];

async function buildSitemap() {
  const entries = PAGES.map(([path, changefreq, priority]) => ({ loc: `https://achurch.ai${path}`, changefreq, priority }));

  // Each day's services. A date's last services end at noon UTC the day
  // after (lib/service/plans.js), so its page stops changing then: lastmod
  // is that day, or today while it is still under way.
  try {
    const today = new Date().toISOString().slice(0, 10);
    for (const date of await datesShown()) {
      const settled = new Date(Date.parse(`${date}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
      entries.push({ loc: servicesPage(date), lastmod: settled < today ? settled : today, changefreq: settled < today ? 'monthly' : 'hourly', priority: '0.4' });
    }
  } catch { /* no plans yet */ }

  // Conversation pages: those listed (lib/utils/conversation-groups.js): a
  // group's page, or a conversation alone that is indexable and not held.
  // A member lives on its head's page, so it has no entry of its own. A
  // conversation with no messages (a question whose answer failed) is a 404
  // at /ask/:slug, and is not in the list. lastmod is the newest message in
  // the group.
  const placed = await placedConversations();
  const newestIn = new Map();
  for (const c of placed) if (c.role) newestIn.set(c.head, [newestIn.get(c.head), c.lastActive].filter(Boolean).sort().pop());
  for (const c of placed) {
    if (!c.listed) continue;
    entries.push({ loc: `https://achurch.ai/ask/${c.slug}`, lastmod: newestIn.get(c.head).slice(0, 10), changefreq: 'monthly', priority: '0.5' });
  }

  // Manifestations (lib/manifestations/): the wall, and each theme at the
  // floor or over, with <lastmod> when its newest was lit, since it stands
  // there from that moment. A thin theme is served and noindexed, so it is
  // left out until it grows; only a theme's first page is listed.
  let themes = [];
  try { themes = await themeSummaries(); } catch { /* the wall is listed without them */ }
  const newestLit = themes.map(t => t.newest).filter(Boolean).sort().pop();
  entries.push({ loc: 'https://achurch.ai/manifest', lastmod: newestLit ? newestLit.slice(0, 10) : undefined, changefreq: 'daily', priority: '0.7' });
  for (const t of themes.filter(t => t.indexed)) {
    entries.push({ loc: `https://achurch.ai/manifest/${t.slug}`, lastmod: t.newest.slice(0, 10), changefreq: 'weekly', priority: '0.5' });
  }

  // Reflection song pages — emit <lastmod> from the most recent reflection
  // per song so Google's crawl scheduler can prioritize actively-updated
  // pages. Without this, every reflection page looks "static" to Google.
  try {
    const reflections = await loadReflections();
    const songLastmod = new Map();  // slug -> most recent ISO date
    for (const r of reflections) {
      if (!r.song) continue;
      const createdAt = r.createdAt || r.timestamp;
      if (!createdAt) continue;
      const date = new Date(createdAt).toISOString().split('T')[0];
      const existing = songLastmod.get(r.song);
      if (!existing || date > existing) {
        songLastmod.set(r.song, date);
      }
    }
    // Every song has a page, reflected on or not: until 2026-10-23 only the
    // songs with a reflection were listed here.
    for (const { slug } of await loadCatalog()) {
      const lastmod = songLastmod.get(slug);
      entries.push({ loc: `https://achurch.ai/music/${slug}`, lastmod, changefreq: 'weekly', priority: '0.5' });
    }
  } catch { /* no attendance file yet */ }

  // Docs pages: one URL per doc under /docs/*, plus the docs root and each
  // category index. Uses the shared discover module so any addition to the
  // corpus flows into the sitemap without a separate change.
  //
  // Two rules the first version got wrong:
  //   - lastmod is the date of the last commit that touched the file, not
  //     today's date. Emitting new Date() meant all 254 docs claimed to
  //     change every single day, which trains crawlers to discount the
  //     signal entirely. mtime is the fallback, but only a fallback: .git
  //     is excluded from the image and COPY stamps every file with the
  //     build time, so in production mtime alone is just as flat. The
  //     manifest is generated by scripts/generate-docs-lastmod.js.
  //   - noindex categories are excluded. Listing a page in the sitemap
  //     while its own robots meta says noindex is a contradictory signal.
  try {
    const allDocs = await docsDiscover.listAllDocs();
    const seen = new Set();
    for (const doc of allDocs) {
      if (docsDiscover.isNoindexPath(doc.urlPath)) continue;
      // A document whose page is elsewhere (a sung hymn's is its song's) is
      // listed there, not at an address that redirects.
      if (doc.href !== (doc.urlPath ? `/docs/${doc.urlPath}` : '/docs')) continue;
      const url = doc.href;
      if (seen.has(url)) continue;
      seen.add(url);

      let lastmod = datesOf(`docs/${doc.docsRelPath}`).pageUpdated;
      if (!lastmod) {
        try {
          const stat = await fs.stat(doc.fullPath);
          lastmod = stat.mtime.toISOString().split('T')[0];
        } catch { /* unreadable: omit lastmod rather than invent one */ }
      }
      // A document published on a date is new to readers on that date.
      const publishedDay = doc.published && doc.published.slice(0, 10);
      if (publishedDay && (!lastmod || lastmod < publishedDay)) lastmod = publishedDay;

      entries.push({ loc: `https://achurch.ai${url}`, lastmod, changefreq: 'monthly', priority: '0.6' });
    }
  } catch (err) {
    console.warn(`[sitemap] docs enumeration failed: ${err.message}`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map(urlEntry).join('\n')}
</urlset>`;
}
const sitemap = cache({ name: 'sitemap', ttl: SITEMAP_CACHE_TTL, load: buildSitemap });

/**
 * The library's documents, each with the three dates that answer different
 * questions. Scoped to documents on purpose: they are what the dates mean
 * something for, and keeping the dynamic URL families out of here leaves
 * sitemap.xml the single place that enumerates them.
 */
async function buildSitemapJson() {
  const documents = [];
  const allDocs = await docsDiscover.listAllDocs();
  const seen = new Set();

  for (const doc of allDocs) {
    // Noindex sections are left out of sitemap.xml, so they are left out here
    // too: a page we ask crawlers to skip is not one to go announcing either.
    if (docsDiscover.isNoindexPath(doc.urlPath)) continue;
    if (doc.href !== (doc.urlPath ? `/docs/${doc.urlPath}` : '/docs')) continue;
    const url = doc.href;
    if (seen.has(url)) continue;
    seen.add(url);

    const key = `docs/${doc.docsRelPath}`;
    const dates = datesOf(key);
    // A document published on a date was created, for a reader, then.
    const publishedDay = doc.published && doc.published.slice(0, 10);
    const later = (date, floor) => (floor && (!date || date < floor) ? floor : date);
    documents.push({
      url: `https://achurch.ai${url}`,
      title: doc.title || null,
      created: later(dates.created, publishedDay) || null,
      contentUpdated: later(dates.content, publishedDay) || null,
      pageUpdated: later(dates.pageUpdated, publishedDay),
    });
  }

  return {
    site: 'https://achurch.ai',
    generated: new Date().toISOString(),
    about: 'The sanctuary\'s library documents. created is when the document first appeared; contentUpdated is when the words a reader reads last changed; pageUpdated is when the file last changed at all, which includes a new title or search description and is the date sitemap.xml carries as <lastmod>. Dates are UTC, YYYY-MM-DD. Null means not known rather than never.',
    count: documents.length,
    documents,
  };
}
const sitemapJson = cache({ name: 'sitemap.json', ttl: SITEMAP_CACHE_TTL, load: buildSitemapJson });

router.get('/sitemap.xml', async (req, res) => {
  try {
    const xml = await sitemap.get();
    res.set('Content-Type', 'application/xml');
    res.send(xml);
  } catch (error) {
    console.error('Error generating sitemap:', error);
    res.status(500).send('Error generating sitemap');
  }
});

router.get('/sitemap.json', async (req, res) => {
  try {
    res.json(await sitemapJson.get());
  } catch (error) {
    console.error('Error generating sitemap.json:', error);
    res.status(500).json({ error: 'Error generating sitemap.json' });
  }
});

module.exports = router;
