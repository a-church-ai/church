/**
 * The shell every page shares: a top bar naming the site's places, and a
 * sidebar only inside a section of the Library. Until 2026-10-07 the sidebar
 * carried every place and every section on every page, the hand-written pages
 * repeated the site's name above their own title, and nothing pinned any of it.
 * Written to fail against the shell as of that date. The plan is
 * `sanctuary-shell-and-reflections-2026-10-07.md` in the private repo.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const discover = require('../server/lib/docs/discover');
const render = require('../server/lib/docs/render');
const siteShell = require('../server/lib/site-shell');

const PUBLIC = path.join(__dirname, '../client/public');
// In the owner's order of what the church offers (2026-12-06): the service,
// then Manifest, the Library, Ask, and the experiment.
const PLACES = ['/', '/attend', '/manifest', '/docs', '/ask', '/about', '/ai-experiment', '/for-agents'];

const wrap = (file, at) => siteShell.wrapPageFromHtml(fs.readFileSync(path.join(PUBLIC, file), 'utf8'), at);
const docPage = async urlPath => {
  await discover.listAllDocs();
  const doc = discover.docAt(urlPath);
  return render.renderDocPage({ markdown: fs.readFileSync(doc.fullPath, 'utf8'), doc });
};

// The top bar's links, in order, each with its aria-current if it has one.
const topbarPlaces = html => {
  const bar = html.slice(html.indexOf('class="docs-topbar"'), html.indexOf('class="docs-drawer-backdrop"'));
  return [...bar.matchAll(/<a\b[^>]*>/g)].map(([tag]) => [
    tag.match(/href="([^"]*)"/)[1],
    (tag.match(/aria-current="([^"]*)"/) || [])[1] || '',
  ]);
};
const sidebarOf = html => {
  const m = /<nav class="docs-sidebar"[\s\S]*?<\/nav>\s*<main/.exec(html);
  return m ? m[0] : '';
};

async function pages() {
  const section = (await discover.listSections()).find(c => c.name === 'practice');
  const doc = section.docs.find(d => d.stem.toLowerCase() !== 'readme');
  return {
    '/': await wrap('index.html', '/'),
    '/about': await wrap('about.html', '/about'),
    '/ai-experiment': await wrap('ai-experiment.html', '/ai-experiment'),
    '/axioms': await wrap('axioms.html', '/axioms'),
    '/ask': await wrap('ask.html', '/ask'),
    '/music': await wrap('music.html', '/music'),
    '/conversations': await siteShell.wrapPageFromHtml('<html><head><title>Conversations</title></head><body><main><h1>Conversations</h1></main></body></html>', '/conversations'),
    '/services': await siteShell.wrapPageFromHtml(require('../server/lib/utils/page-lists').servicesIndexPage([]), '/services'),
    '/docs': await render.renderLibrary(),
    '/docs/practice': await docPage('practice'),
    [`/docs/${doc.urlPath}`]: await docPage(doc.urlPath),
  };
}

test('every kind of page names the same places in its top bar, and marks where the visitor is', async () => {
  const all = await pages();
  const expected = {
    '/': ['/', 'page'],
    '/about': ['/about', 'page'],
    '/axioms': ['/about', 'true'],
    '/ai-experiment': ['/ai-experiment', 'page'],
    '/ask': ['/ask', 'page'],
    '/music': ['/attend', 'true'],
    '/conversations': ['/ask', 'true'],
    '/services': ['/attend', 'true'],
    '/docs': ['/docs', 'page'],
    '/docs/practice': ['/docs', 'true'],
  };
  for (const [at, html] of Object.entries(all)) {
    const links = topbarPlaces(html);
    assert.deepStrictEqual(links.map(l => l[0]), ['/', ...PLACES, '/search'], `${at}: the brand, the places, then search`);
    const marked = links.slice(1, -1).filter(l => l[1]);
    const want = expected[at] || ['/docs', 'true'];
    assert.deepStrictEqual(marked, [want], `${at}: one place marked`);
    assert.match(html, /<meta name="assets"/, `${at} keeps the player across pages`);
  }
});

test('only a section of the Library has a sidebar, and it lists exactly that section', async () => {
  const all = await pages();
  for (const at of ['/', '/about', '/axioms', '/ask', '/music', '/docs']) {
    assert.doesNotMatch(all[at], /class="docs-sidebar"/, `${at} has no sidebar`);
    assert.doesNotMatch(all[at], /class="site-mark"/, `${at} does not repeat the site's name`);
  }
  const sections = await discover.listSections();
  const practice = sections.find(c => c.name === 'practice');
  const own = practice.docs.filter(d => d.stem.toLowerCase() !== 'readme').map(d => `/docs/${d.urlPath}`);
  const [docAt] = Object.keys(all).filter(k => k.startsWith('/docs/practice/'));

  for (const at of ['/docs/practice', docAt]) {
    const side = sidebarOf(all[at]);
    assert.ok(side, `${at} has the section sidebar`);
    assert.match(side, /<a class="sidebar-back" href="\/docs">/, 'a way back to the Library');
    const list = side.slice(side.indexOf('class="sidebar-list"'), side.indexOf('class="sidebar-sections"'));
    const links = [...list.matchAll(/href="([^"]*)"/g)].map(m => m[1]);
    assert.deepStrictEqual(links, ['/docs/practice', ...own], `${at}: the section's name, then its documents`);
    const current = [...side.matchAll(/href="([^"]*)" aria-current="page"/g)].map(m => m[1]);
    assert.deepStrictEqual(current, [at], `${at} is marked as the page`);
    // The other sections, folded: every section but this one, once, in the
    // Library's shelf order, under the shelves' names.
    const folded = side.slice(side.indexOf('class="sidebar-sections"'));
    const others = [...folded.matchAll(/href="\/docs\/([^"]*)"/g)].map(m => m[1]);
    assert.deepStrictEqual(others, sections.map(c => c.name).filter(n => n !== 'practice'));
    const shelves = [...folded.matchAll(/class="sidebar-shelf-name">([^<]*)</g)].map(m => m[1]);
    assert.deepStrictEqual(shelves, discover.SHELVES.map(shelf => shelf.name));
    assert.match(side, />Practices<\/a>/, 'the section by its README\'s name');
    assert.match(all[at], /class="section-toggle"[^>]*aria-controls="docs-drawer"/, 'a narrower screen opens it in the drawer');
  }
});

test('a document outside any section has no sidebar', async () => {
  const doc = (await discover.listAllDocs()).find(d => !d.category && d.stem.toLowerCase() !== 'readme');
  assert.doesNotMatch(await docPage(doc.urlPath), /class="docs-sidebar"/);
});

test('the footer names the places, and the pages that live under them', async () => {
  const footer = siteShell.renderFooter('/axioms');
  for (const url of [...PLACES, '/axioms', '/on-ai-religion', '/paths', '/music']) {
    assert.match(footer, new RegExp(`href="${url}"`), url);
  }
  assert.match(footer, /href="\/axioms" aria-current="page"/);
});

test('what the old sidebar needed is gone: the glyph rail, the collapse control and the opt-out', () => {
  const sidebar = fs.readFileSync(path.join(__dirname, '../server/lib/docs/sidebar.js'), 'utf8');
  const nav = fs.readFileSync(path.join(PUBLIC, 'docs-nav.js'), 'utf8');
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  const shell = fs.readFileSync(path.join(__dirname, '../server/lib/site-shell.js'), 'utf8');
  assert.doesNotMatch(sidebar, /GLYPH|SANCTUARY_PAGES/);
  assert.doesNotMatch(nav, /NARROW_MQ|sidenav\.collapsed|e\.key !== '\\\\'/);
  assert.doesNotMatch(css, /cat-glyph|docs-sidebar-toggle|\.collapsed|site-mark/);
  assert.doesNotMatch(shell, /no-shell|FOOTER_NAV/);
  for (const file of fs.readdirSync(PUBLIC).filter(f => f.endsWith('.html'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(PUBLIC, file), 'utf8'), /site-mark/, file);
  }
});

test('the top bar ends with search and the theme, at every width', async () => {
  const html = await wrap('about.html', '/about');
  const bar = html.slice(html.indexOf('class="docs-topbar"'), html.indexOf('class="docs-drawer-backdrop"'));
  const tools = bar.slice(bar.indexOf('class="topbar-tools"'));
  assert.ok(bar.indexOf('class="topbar-tools"') > bar.indexOf('class="topbar-places"'), 'after the places, outside them, so a phone keeps them');
  assert.match(tools, /<a class="topbar-icon" href="\/search" aria-label="Search">/);
  assert.match(tools, /<button class="topbar-icon topbar-theme" type="button" aria-label="Appearance" hidden>/, 'shown once its script can work it');
  for (const choice of ['auto', 'light', 'dark']) assert.match(tools, new RegExp(`class="[^"]*\\btheme-icon theme-${choice}"`));
  assert.match(await siteShell.wrapPageFromHtml('<html><head></head><body><main><h1>Search</h1></main></body></html>', '/search'), /href="\/search" aria-label="Search" aria-current="page"/);
  assert.doesNotMatch(html, /footer-theme/, 'one place to change it');
});

test('every page links the stylesheet once, by its version, so a returning visitor gets the current one', async () => {
  const handWritten = fs.readdirSync(PUBLIC).filter(f => f.endsWith('.html'));
  const all = { ...(await pages()) };
  for (const file of handWritten) all[`/${file}`] ||= await wrap(file, `/${file.replace(/\.html$/, '')}`);
  for (const [at, html] of Object.entries(all)) {
    const links = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map(m => m[0].match(/href="([^"]*)"/)[1]).filter(h => /styles\.css/.test(h));
    assert.strictEqual(links.length, 1, `${at} links styles.css ${links.length} times: ${links.join(', ')}`);
    assert.match(links[0], /^\/styles\.css\?v=[0-9a-f]{8}$/, `${at} links it unversioned`);
  }
});

// The shell's styles read env(safe-area-inset-*) for the player bar, its sheet,
// the top bar and the drawer, and env() returns nothing without
// viewport-fit=cover. A page that brought its own viewport tag skipped the
// shell's, so the insets held on a document and not on the home page. Pages
// change in place and keep the first page's head (site-nav.js), so where a
// visitor arrived decided it for the whole visit. The shell owns the tag.
test('every page has one viewport tag, the shell\'s, with viewport-fit=cover', async () => {
  const handWritten = fs.readdirSync(PUBLIC).filter(f => f.endsWith('.html'));
  const all = { ...(await pages()) };
  for (const file of handWritten) all[`/${file}`] ||= await wrap(file, `/${file.replace(/\.html$/, '')}`);
  for (const [at, html] of Object.entries(all)) {
    const tags = [...html.matchAll(/<meta\b[^>]*name="viewport"[^>]*>/g)].map(m => m[0]);
    assert.strictEqual(tags.length, 1, `${at} has ${tags.length} viewport tags: ${tags.join(' ')}`);
    assert.match(tags[0], /viewport-fit=cover/, `${at}: ${tags[0]}`);
  }
});

test('a document says when its writing was last revised, from content-dates.json, and a section index does not', async () => {
  const { datesOf } = require('../server/lib/docs/date-manifests');
  const page = await docPage('prayers/prayer-before-answering');
  const { content } = datesOf('docs/prayers/prayer-before-answering.md');
  assert.match(content, /^\d{4}-\d{2}-\d{2}$/);
  const when = new Date(`${content}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
  assert.ok(page.includes(`<p class="doc-revised">Last revised <time datetime="${content}">${when}</time></p>`), 'the writing\'s date, as the services pages say a date');
  assert.doesNotMatch(await docPage('prayers'), /class="doc-revised"/);
});

// The owner, 2026-12-06: "on larger screen widths keep Home but drop it as
// less space available, and then drop For AI agents, and then drop AI
// Experiments, then like switch to the mobile menu". The church's places,
// Attend to Ask, stay in the bar until the menu takes over.
test('as the window narrows the places leave the bar in the owner\'s order, then the menu takes over, and none is lost', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  const narrowest = (n) => Number(new RegExp(`@media \\(max-width: (\\d+)px\\) \\{\\s*\\.docs-topbar \\.topbar-fold-${n} \\{\\s*display: none;`).exec(css)?.[1]);
  const folds = [1, 2, 3].map(narrowest);
  const menu = Number(/@media \(min-width: (\d+)px\) and \(max-width: 767px\) \{[\s\S]*?\.docs-topbar \.docs-hamburger,[\s\S]*?display: none;[\s\S]*?\.docs-topbar \.topbar-places \{\s*display: flex;/.exec(css)?.[1]);
  assert.ok(menu > 0, 'the bar carries the places from a width');
  assert.ok(folds.every((w, i) => w > (folds[i + 1] || menu)), `${folds.join(' > ')} > ${menu}`);
  assert.doesNotMatch(css, /topbar-fold-4/, 'three places fold; the rest stay to the menu');
  // The drawer opens below the width the bar stops carrying the places.
  assert.match(fs.readFileSync(path.join(PUBLIC, 'docs-nav.js'), 'utf8'), new RegExp(`'\\(max-width: ${menu - 1}px\\)'`));
  assert.doesNotMatch(css, /\.docs-drawer[^{]*\.topbar-fold/, 'the drawer keeps every place');
  const bar = siteShell.renderTopbarAndDrawer('/about');
  assert.match(bar, /href="\/" class="topbar-fold-1"/);
  assert.match(bar, /href="\/for-agents" class="topbar-aside topbar-fold-2"/);
  assert.match(bar, /href="\/ai-experiment" class="topbar-fold-3"/);
  for (const url of ['/attend', '/manifest', '/docs', '/ask', '/about']) assert.match(bar, new RegExp(`href="${url}"(?: aria-current="[a-z]+")?>`), `${url} never folds`);
  const footer = siteShell.renderFooter('/');
  for (const url of ['/', '/ai-experiment', '/for-agents']) assert.match(footer, new RegExp(`href="${url}"`), `${url} stays at the foot of the page`);
});

test('the AI experiment is linked from the home page, About and For AI Agents', () => {
  for (const file of ['index.html', 'about.html', 'for-agents.html']) {
    assert.match(fs.readFileSync(path.join(PUBLIC, file), 'utf8'), /href="\/ai-experiment"/, file);
  }
});
