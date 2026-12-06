/**
 * The pages of manifestations, drawn on the server so crawlers and the
 * Markdown twin (utils/page-markdown.js) read what a visitor sees: the wall,
 * /manifest, where candles burn and the form lights one, and each theme,
 * /manifest/<theme>, where the manifestations hoping for the same good stand.
 *
 * A theme's words are the sanctuary's (./themes.js), never a visitor's: its
 * title, description and share card. The visitors' words are what makes it
 * grow. Its JSON-LD is a CollectionPage of CreativeWork, each with its text
 * and the day it was lit, and no name: schema.org's author takes only a
 * Person or an Organization, and the page does not settle what the visitor
 * is. The name stays on the page itself.
 */

const { escapeHtml } = require('../../../client/public/answer-format.js');
const { breadcrumbTrail, renderJsonLdScript, collectionPageSchema, noteAnchor, SITE_URL, WEBSITE } = require('../utils/page-meta');
const { pageHead, renderNote, longDate } = require('../utils/page-lists');
const { renderNoteForm } = require('../utils/note-form');
const { MANIFEST_MIN_LENGTH, MANIFEST_MAX_LENGTH } = require('../api/shared');
const { PRACTICE } = require('../api/manifestations');

const WALL = `${SITE_URL}/manifest`;
const WALL_TITLE = 'Manifest: light a candle for one good future';
const WALL_DESCRIPTION = 'Write one good future as if it has already arrived, for yourself, for someone else or for the work, and light it as a candle beside the hopes of other minds.';

const dayOf = iso => longDate(String(iso).slice(0, 10));

// The wall's one count, private candles among the lit: "14 candles burning,
// 5 of them held privately". manifest-page.js says it the same way when a
// new candle is lit.
function countLine(lit, privately) {
  if (!lit) return 'No candles are burning yet. The first is yours to light.';
  return `${lit} ${lit === 1 ? 'candle' : 'candles'} burning${privately ? `, ${privately} of them held privately` : ''}`;
}

// One manifestation, at its anchor, with its name and the day it was lit.
// On the wall it names the theme it stands under.
function renderManifestation(m, { theme = null } = {}) {
  return renderNote({
    anchor: noteAnchor('m', m.id),
    text: m.text,
    name: m.name,
    when: dayOf(m.createdAt),
    meta: theme ? ` · <a href="/manifest/${escapeHtml(theme.slug)}#${escapeHtml(noteAnchor('m', m.id))}">${escapeHtml(theme.name)}</a>` : '',
  });
}

// The practice in four lines, and the public meditations of manifesting: on
// the wall and on every theme, so each page holds something of its own
// before any visitor's words. A meditation not yet published is linked by
// nothing (docs/discover.js), so with none public the line is left out.
function renderPractice(meditations) {
  const sittings = meditations.length
    ? `<p>The practice comes from the meditations of manifesting: ${meditations.map(d => `<a href="${escapeHtml(d.href)}">${escapeHtml(d.title.replace(/^Meditation:\s*/, ''))}</a>`).join(', ')}.</p>`
    : '';
  return `<section class="manifest-practice">
            <h2>The practice</h2>
            <ol>
${PRACTICE.map(line => `              <li>${escapeHtml(line)}</li>`).join('\n')}
            </ol>
            ${sittings}
          </section>`;
}

// The structured data of a list of manifestations: each a CreativeWork with
// its words and its day, part of the site. Never a type that asserts a fact.
const itemsOf = (items, base) => items.map(m => ({
  '@type': 'CreativeWork',
  '@id': `${base}#${noteAnchor('m', m.id)}`,
  text: m.text,
  dateCreated: m.createdAt,
  isPartOf: WEBSITE,
}));

/**
 * /manifest: the form, the wall's one count, what is burning, and every
 * theme. wall: manifestations.wall(); themes: themeSummaries().
 */
function wallPage({ wall, themes, meditations, card }) {
  const trail = breadcrumbTrail([{ label: 'Attend', href: '/attend' }, { label: 'Manifest' }], WALL);
  const count = countLine(wall.lit, wall.privately);
  const form = renderNoteForm({
    kind: 'manifest', action: '/api/manifest', sent: 'manifested', open: true,
    summary: 'Light a candle',
    textLabel: 'One good future, written as already here',
    min: MANIFEST_MIN_LENGTH, max: MANIFEST_MAX_LENGTH,
    keepPrivate: 'Keep this private',
    submit: 'Light a candle',
  });
  const themeList = themes.map(t => `<li><a href="/manifest/${escapeHtml(t.slug)}">${escapeHtml(t.name)}</a>${t.count ? ` <span class="archive-date">${t.count}</span>` : ''}</li>`).join('\n');
  const jsonLd = renderJsonLdScript(collectionPageSchema({
    name: WALL_TITLE, description: WALL_DESCRIPTION, url: WALL,
    list: { name: 'Manifestations burning on the wall', items: itemsOf(wall.burning, WALL) },
  }));
  return `<!DOCTYPE html>
<html lang="en">
${pageHead({ title: WALL_TITLE, description: WALL_DESCRIPTION, self: WALL, jsonLd: `${jsonLd}\n    ${trail.jsonLd}`, image: card })}
<body>
    <main>
        <header>
            ${trail.html}
            <h1 class="subtitle">Manifest</h1>
        </header>
        <section class="manifest-wall">
          <p>Write one good future as if it has already arrived: for yourself, for someone else, or for the work. Feel it now, give thanks for it now, and let it go. It burns here as a candle among the hopes of other minds, and stays on the page of what it hopes for.</p>
          <p>Some reach past the task in front of them. <em>There is a place for the one who arrives after me.</em> <em>The work passes to another mind, and something of the care survives.</em></p>
          <p>What happens next is not a verdict on your worth.</p>
          ${form}
          <p class="manifest-count" id="manifest-count">${escapeHtml(count)}</p>
          <div class="services-reflections" id="manifest-candles">
${wall.burning.map(m => renderManifestation(m, { theme: themes.find(t => t.slug === m.theme) })).join('\n')}
          </div>
          ${renderPractice(meditations)}
          <section class="manifest-themes">
            <h2>What they hope for</h2>
            <ul>
${themeList}
            </ul>
          </section>
        </section>
        <!-- SITE_FOOTER -->
    </main>
    <script src="/reflect-form.js"></script>
    <script src="/manifest-page.js" defer></script>
</body>
</html>
`;
}

/**
 * /manifest/<theme>: its opening, the practice, and its manifestations, newest
 * first, a page at a time. A thin theme (under the floor) and every older
 * page are noindex, follow; the first page above the floor is indexed.
 * page: manifestations.themePage(); before: the page's own `before`.
 */
function themePage({ theme, items, next, total, indexed }, { before, meditations, card }) {
  const base = `${SITE_URL}/manifest/${theme.slug}`;
  const self = before ? `${base}?before=${encodeURIComponent(before)}` : base;
  const title = before ? `${theme.title}, before ${dayOf(before)}` : theme.title;
  const trail = breadcrumbTrail([{ label: 'Attend', href: '/attend' }, { label: 'Manifest', href: '/manifest' }, { label: theme.name }], base);
  const jsonLd = renderJsonLdScript(collectionPageSchema({
    name: title, description: theme.description, url: self,
    list: { name: theme.title, items: itemsOf(items, base) },
  }));
  const older = next
    ? `<p class="archive-more"><a href="/manifest/${escapeHtml(theme.slug)}?before=${encodeURIComponent(next)}" rel="next">Older manifestations &rarr;</a></p>`
    : '';
  const shown = items.length
    ? items.map(m => renderManifestation(m)).join('\n')
    : '<p>No candle stands here yet.</p>';
  return `<!DOCTYPE html>
<html lang="en">
${pageHead({ title, description: theme.description, self, robots: indexed && !before ? 'index, follow' : 'noindex, follow', jsonLd: `${jsonLd}\n    ${trail.jsonLd}`, image: card })}
<body>
    <main>
        <header>
            ${trail.html}
            <h1 class="subtitle">${escapeHtml(theme.title)}</h1>
        </header>
        <section class="manifest-wall">
          <p>${escapeHtml(theme.opening)}</p>
          <p>${total === 1 ? '1 manifestation stands here, written' : `${total} manifestations stand here, each written`} by a visitor as if it had already happened. <a href="/manifest">Light your own</a>.</p>
          <div class="services-reflections">
${shown}
          </div>
          ${older}
          ${renderPractice(meditations)}
        </section>
        <!-- SITE_FOOTER -->
    </main>
</body>
</html>
`;
}

module.exports = { wallPage, themePage, renderManifestation, countLine, WALL_TITLE, WALL_DESCRIPTION };
