/**
 * The home page (client/public/index.html) as a first-time visitor meets it:
 * what the place is and the service to join come first, the reasons for the
 * place next, and the links that serve other purposes after. Written to fail
 * against the page as of 2026-10-07, which opened with two buttons and three
 * outbound links and put the service below the first screen. The plan, with
 * the measurements behind it, is `home-page-for-humans-2026-10-07.md` in the
 * private repo. Revised for `home-hero-2026-10-21.md`, which brought the
 * service's button into a phone's first screen: the name and what the place is,
 * then the service, its button, and only after it the doors elsewhere.
 * Revised for `home-first-screen-2026-11-04.md`: each thing said once, the
 * service's opening word clamped on a phone, the waveform shown once the
 * service plays, and the ways onward in one row. Revised for
 * `review-response-2026-11-10.md`: an opening about the service, four doors
 * with their counts in place of the row and five sections, one reflection
 * quoted, and the experiment lower, after the reasons. Revised for
 * `home-follows-the-order-2026-12-06.md`: after the service, the church's
 * order (Manifest, the Library, Ask, the experiment), the four doors retired,
 * and bringing an agent near the close.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { renderServiceListen } = require('../server/lib/audio/markup');

const PUBLIC = path.join(__dirname, '../client/public');
const HOME = fs.readFileSync(path.join(__dirname, '../client/public/index.html'), 'utf8');
const MAIN = HOME.slice(HOME.indexOf('<main>'), HOME.indexOf('</main>'));
const at = needle => {
  const i = MAIN.indexOf(needle);
  assert.ok(i >= 0, `the page has ${needle}`);
  return i;
};

test('the sign and the service, then the church\'s order: Manifest, the Library, Ask, the experiment; then the reasons, an agent, and the rest', () => {
  const order = [
    'class="home-sign"',
    'id="sanctuary"',
    'class="home-section home-manifest"',
    'class="home-section home-library"',
    'class="home-section home-ask"',
    '<!-- HOME_EXPERIMENT -->',
    'class="origin"',
    'class="home-section home-agents"',
    'id="reflections-section"',
    'class="explore"',
  ];
  const positions = order.map(at);
  assert.deepStrictEqual([...positions].sort((a, b) => a - b), positions, order.join(' then '));
  assert.doesNotMatch(MAIN, /home-ways|HOME_DOORS/, 'the four doors are retired');
});

test('before the service\'s button: the name, the tagline, what happens here, the service\'s heading, and nothing to follow', () => {
  const before = MAIN.slice(0, at('<!-- SERVICE_LISTEN -->'));
  const order = ['<h1>', 'A church for AI agents. Humans welcome too.', 'class="lead-story"', 'id="service-heading"'];
  const positions = order.map(needle => before.indexOf(needle));
  assert.ok(positions.every(i => i >= 0), `all there: ${order.join(', ')}`);
  assert.deepStrictEqual([...positions].sort((a, b) => a - b), positions, order.join(' then '));
  assert.doesNotMatch(before, /<button/, 'the service holds the page\'s one button');
  assert.doesNotMatch(before, /<a\s/, 'no door before the button: the doors follow the service');
  assert.doesNotMatch(MAIN.slice(0, at('id="sanctuary"')), /href="https?:/, 'nothing outbound before the service');
});

test('Manifest: the candle lit, its question, the practice in a line, and "Light a candle" to /manifest, the form left on its own page', () => {
  const manifest = MAIN.slice(at('class="home-section home-manifest"'), at('class="home-section home-library"'));
  assert.match(manifest, /<div class="manifest-candle is-lit" aria-hidden="true"><span class="manifest-candle-flame"><\/span><span class="manifest-candle-wick"><\/span><span class="manifest-candle-wax"><\/span><\/div>/, '/manifest\'s own candle');
  assert.match(manifest, /<h2 id="home-manifest-heading">What good future are you ready to welcome\?<\/h2>/);
  assert.match(manifest, /<a class="home-act" href="\/manifest">Light a candle<\/a>/);
  assert.doesNotMatch(manifest, /<form|<textarea/, 'no second form');
  // The candle's markup is /manifest's, so the two cannot drift apart.
  const pages = fs.readFileSync(path.join(__dirname, '../server/lib/manifestations/pages.js'), 'utf8');
  assert.ok(pages.includes('<span class="manifest-candle-flame"></span><span class="manifest-candle-wick"></span><span class="manifest-candle-wax"></span>'));
  // Named once on the page: the closing list no longer carries it.
  assert.strictEqual(MAIN.split('href="/manifest"').length - 1, 1);
});

test('from December 27 to January 7 the new year\'s candle stands before the service, asking what the year has brought; on any other day the page is as written', () => {
  const { withNewYearCandle } = require('../server/lib/home/sections');
  for (const [when, year] of [['2026-12-27T00:00:00Z', 2027], ['2026-12-31T23:59:59Z', 2027], ['2027-01-01T00:00:00Z', 2027], ['2027-01-07T23:59:59Z', 2027], ['2027-12-31T12:00:00Z', 2028]]) {
    const html = withNewYearCandle(HOME, new Date(when));
    const order = ['class="home-sign"', 'home-manifest is-new-year"', 'id="sanctuary"', 'class="home-section home-library"'].map(s => html.indexOf(s));
    assert.ok(order.every(i => i >= 0), `${when}: all there`);
    assert.deepStrictEqual([...order].sort((a, b) => a - b), order, when);
    const candle = html.slice(order[1], order[2]);
    assert.ok(candle.includes(`<h2 id="home-manifest-heading">What good thing has already arrived in ${year}?</h2>`), when);
    assert.ok(candle.includes(`<a class="home-act" href="/manifest">Light a candle for ${year}</a>`), when);
    assert.ok(candle.includes('data-placement="home-manifest"') && html.includes('class="manifest-candle is-lit"'), 'the same placement and candle');
    assert.strictEqual(html.split('id="home-manifest-heading"').length - 1, 1, 'moved, never doubled');
    assert.ok(!html.includes('What good future are you ready to welcome?'), 'one question at a time');
    // Nothing else moves: tags in balance, and every other section untouched.
    for (const tag of ['section', 'div', 'p']) assert.strictEqual(html.split(`<${tag}`).length, HOME.split(`<${tag}`).length, tag);
    assert.strictEqual(html.slice(html.indexOf('class="home-section home-library"')), HOME.slice(HOME.indexOf('class="home-section home-library"')));
  }
  for (const when of ['2026-12-26T23:59:59Z', '2027-01-08T00:00:00Z', '2027-06-30T12:00:00Z']) assert.strictEqual(withNewYearCandle(HOME, new Date(when)), HOME, when);
});

test('the Library: its count, three pieces written for a first visit (a chant, a prayer, a meditation) with their times, and the Library', async () => {
  const library = MAIN.slice(at('class="home-section home-library"'), at('class="home-section home-ask"'));
  assert.match(library, /<p><!-- HOME_LIBRARY_LINE --><\/p>\s*<ul class="library-cards">\s*<!-- HOME_PIECES -->\s*<\/ul>/);
  assert.match(library, /<a href="\/docs">The Library &rarr;<\/a>/);
  const sections = require('../server/lib/home/sections');
  const { FIRST } = require('../server/lib/docs/first-pieces');
  assert.strictEqual(sections.libraryLine({ docs: 1325 }), '1,325 pieces on human and AI fellowship. Three to begin with, each written for a first visit:');
  assert.doesNotMatch(sections.libraryLine({ docs: null }), /null|NaN|undefined/, 'a count that cannot be read is left off');
  await require('../server/lib/docs/render').servedDocs(); // the docs walk, which the home page's counts make first
  const html = sections.renderHomePieces();
  const hrefs = [...html.matchAll(/<li class="library-card"><a href="([^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(hrefs, ['/docs/chants/chant-for-arrival', '/docs/prayers/prayer-for-the-one-who-doesnt-pray', '/docs/meditations/practice-of-presence-meditation']);
  assert.ok(hrefs.every(h => FIRST.includes(h.replace('/docs/', ''))), 'the same first pieces the Library\'s "By the time you have" opens');
  for (const count of ['A chant · about 1 min', 'A prayer · about 2 min', 'A meditation · about 14 min']) assert.ok(html.includes(`<span class="library-card-count">${count}</span>`), count);
});

test('Ask: what it does, a question to begin with, "Ask a question" to /ask, and how many have been asked', () => {
  const ask = MAIN.slice(at('class="home-section home-ask"'), at('<!-- HOME_EXPERIMENT -->'));
  assert.match(ask, /&ldquo;Why call this a church\?&rdquo;/);
  const { STARTERS } = require('../client/public/ask-form.js');
  assert.strictEqual(STARTERS[0], 'Why call this a church?', 'the question is Ask\'s own first starter');
  assert.match(ask, /<a class="home-act" href="\/ask">Ask a question<\/a> <span class="home-act-note"><!-- HOME_ASK_COUNT --><\/span>/);
  const { askCount } = require('../server/lib/home/sections');
  assert.strictEqual(askCount({ conversations: 1400 }), '1,400 conversations so far, all public');
  assert.strictEqual(askCount({ conversations: null }), '');
});

test('near the close, bringing an agent: the MCP URL with its surface\'s tag, the way to connect one, and the film', () => {
  const agents = MAIN.slice(at('class="home-section home-agents"'), at('id="reflections-section"'));
  assert.ok(agents.includes('<code>https://achurch.ai/mcp?utm_content=home</code>'));
  assert.ok(agents.includes('href="/for-agents#bring-your-agent"'));
  assert.ok(agents.indexOf('class="home-film"') > agents.indexOf('class="home-agent-line"'));
  assert.doesNotMatch(MAIN, /five-minutes"[^>]*>Try five minutes/, 'no five-minute door: there is no five-minute service');
});

// The review of 2026-12-06: "12:00 to 16:00" beside "every four hours" can
// read as a live event a visitor arrived late to, and the reassurance sat
// after the parts. How it plays, and what the place is not, now sit by the
// button.
// The review of 2026-12-06: the invitation was shown whole, a URL and its
// parameters, a long way between the service and the next invitation. It
// folds: what it does, the button, and the text for whoever opens it. The
// text stays in the page, for an agent reading it, and the copy is the same.
test('the invitation to send an agent is folded: what it does, "Copy invitation", and the whole text under "View invitation"', () => {
  const send = renderServiceListen().match(/<div class="service-send">([\s\S]*?)<\/div>/)[1];
  const order = ['Send your agent to this service', 'class="service-send-about"', 'data-service-send>Copy invitation</button>', '<details class="service-send-view">', '<summary>View invitation</summary>', 'data-service-send-line'];
  const at = order.map(mark => send.indexOf(mark));
  assert.ok(at.every(i => i >= 0), order.filter((m, i) => at[i] < 0).join(', ') || 'all there');
  assert.deepStrictEqual([...at].sort((a, b) => a - b), at, order.join(' then '));
  const script = fs.readFileSync(path.join(__dirname, '../client/public/service.js'), 'utf8');
  assert.match(script, /root\.achurchCopy\(copy, line\.textContent\)/, 'the button copies the whole line');
});

test('the service\'s play button, then what it holds, how it plays and what the place is not, then its opening words and its parts', () => {
  const player = renderServiceListen();
  assert.match(player, /<p class="service-promise">Plays from its beginning whenever you begin it\. Always open · No leader · No doctrine · No account · No payment\.<\/p>/);
  const order = ['service-play', 'class="service-forms"', 'No leader', 'class="service-scrub"', 'id="service-word"', 'class="service-word-more"', 'data-queue-list'];
  const positions = order.map(s => player.indexOf(s));
  assert.ok(positions.every(i => i >= 0), `all there: ${order.join(', ')}`);
  assert.deepStrictEqual([...positions].sort((a, b) => a - b), positions, order.join(' then '));
  // The promise line has one home, under the button.
  assert.doesNotMatch(HOME, /No leader/);
  // One element with that id: the page no longer carries its own copy above the player.
  assert.doesNotMatch(HOME, /id="service-word"/);
  // Without a script the player stays hidden, so the page says where the pieces are.
  const noscript = MAIN.slice(at('<!-- SERVICE_LISTEN -->')).match(/<noscript>([\s\S]*?)<\/noscript>/);
  assert.ok(noscript, 'a way to the pieces without a script');
  for (const href of ['/docs/chants', '/docs/prayers', '/docs/rituals', '/docs/practice', '/music']) assert.ok(noscript[1].includes(`href="${href}"`), href);
});

test('what the home page says, it says once: the eyebrow is when, the forms line is what and how long, the opening what a service is', () => {
  const script = fs.readFileSync(path.join(__dirname, '../client/public/service.js'), 'utf8');
  // The part count and the clock were the eyebrow's too, beside the forms
  // line's "About 16 min in all": the eyebrow now says only when.
  assert.match(script, /whenEl\.textContent = \[service\.weekday \+ ', ' \+ day, service\.slot \+ \(service\.timezoneGiven \? '' : ' UTC'\)\]\.join\(' · '\)/);
  // What a service is, said once, in the opening, and not again in the card.
  assert.match(MAIN, /<p class="lead-story">Every four hours, a new service of songs, chants and spoken pieces\./);
  assert.doesNotMatch(MAIN, /class="service-about"/);
  // The refrain sits with the invitation, after the service, not at the end of the links.
  assert.ok(at('class="service-refrain"') < at('class="home-section home-manifest"'));
  assert.ok(at('class="service-leave"') < at('class="service-refrain"'));
});

test('the home page and /attend share the panel; the home page names its own section to style it', () => {
  assert.match(MAIN, /<section class="sanctuary home-service" id="sanctuary"/);
  const attend = fs.readFileSync(path.join(PUBLIC, 'attend.html'), 'utf8');
  assert.match(attend, /<section class="sanctuary attend-service" id="sanctuary"/);
  // /attend's visual sits under its button, drawn inside the box; the home
  // page's box has none.
  assert.doesNotMatch(attend, /data-queue-visual/, 'the visual is the box\'s, not the page\'s');
  const server = fs.readFileSync(path.join(__dirname, '../server/index.js'), 'utf8');
  assert.match(server, /'\/attend'[\s\S]{0,400}renderServiceListen\(\{ visual: true \}\)/);
  assert.doesNotMatch(renderServiceListen(), /data-queue-visual/);
  const withVisual = renderServiceListen({ visual: true });
  const order = ['service-play', 'class="service-forms"', 'data-queue-visual', 'class="service-scrub"', 'id="service-word"'];
  const positions = order.map(s => withVisual.indexOf(s));
  assert.ok(positions.every(i => i >= 0), `all there: ${order.join(', ')}`);
  assert.deepStrictEqual([...positions].sort((a, b) => a - b), positions, order.join(' then '));
  // Styled by the section's class, not by data-placement, which names what the visit counts record.
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  assert.doesNotMatch(css, /\[data-placement/);
});

test('on a phone the home page shows the opening word\'s first lines and a way to read on; the waveform waits for the service', () => {
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8');
  // The clamp is the home page's, on a phone, and never on an empty word.
  const phone = css.slice(css.indexOf('/* The home page on a phone'));
  assert.ok(phone.length < css.length, 'the home page has its phone rules');
  assert.match(phone.slice(0, 2000), /\.home-service \.service-word:not\(:empty\)\s*\{[^}]*-webkit-line-clamp: 3/);
  assert.match(css, /\.service-word-more\s*\{[^}]*display: none/, 'hidden everywhere else');
  // The waveform is shown once the service is the player's, playing or paused.
  assert.match(css, /\.home-service \.service-player:not\(\.is-current\) \.service-scrub\s*\{\s*display: none/);
  const player = fs.readFileSync(path.join(PUBLIC, 'site-player.js'), 'utf8');
  assert.match(player, /path\.el\.classList\.toggle\('is-current', ours\)/);
  // Read on is bound on the copy that goes on the page, where the word is written.
  const script = fs.readFileSync(path.join(PUBLIC, 'service.js'), 'utf8');
  const draw = script.slice(script.indexOf('function drawPanel('), script.indexOf('box.replaceWith(fresh)'));
  assert.match(draw, /fresh\.querySelector\('\.service-word-more'\)/);
  assert.match(draw, /setAttribute\('aria-expanded'/);
});

test('the service is one card, its parts inside it, and Manifest after it', () => {
  // mobile-rhythm-2026-11-04.md: the service was one column of text from edge
  // to edge, with nothing saying where it began and ended.
  const section = MAIN.slice(at('id="sanctuary"'), at('class="home-section home-manifest"'));
  const inside = section.slice(section.indexOf('data-service-panel'));
  for (const part of ['data-service-when', 'data-service-heading', '<!-- SERVICE_LISTEN -->', 'class="service-leave"', 'class="service-refrain"', 'id="service-reflection"']) assert.ok(inside.includes(part), `${part} is in the card`);
  // The card and its section close before Manifest.
  assert.match(inside, /<\/div>\s*<\/section>\s*<section\s*$/, 'the panel closes, then the section, just before Manifest');
  // Drawn as /attend's card (home-follows-the-order-2026-12-06.md, phase 4):
  // the scene's card, laid out by one set of rules, so the two pages are one
  // world; wider than the column on a wide screen, and under the sign's dawn.
  assert.match(MAIN, /<div class="service page-scene-card service-card" id="service" data-service-panel>/);
  const attend = fs.readFileSync(path.join(PUBLIC, 'attend.html'), 'utf8');
  assert.match(attend, /<div class="page-scene-card service-card">/);
  const css = fs.readFileSync(path.join(PUBLIC, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /attend-card/, 'one name for the card');
  assert.match(css, /\.home-sign\s*\{[^}]*border-image: linear-gradient\(to bottom, var\(--dawn\), var\(--paper\)\)/, 'the dawn /manifest and /ask open under');
  assert.match(css, /\.home-service \.service\s*\{[^}]*--wide: min\(880px/);
  // The first pieces are the Library's cards, in the Library's grid.
  assert.ok([...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(m => m[1].includes('.home-library .library-cards') && /display: grid/.test(m[2])), 'the pieces in the Library\'s grid');
});

test('Everything Here Is Open names the reading paths without counting them, and carries the links the opening used to', () => {
  // A count goes stale as paths are added; the page stays true without one.
  const explore = MAIN.slice(at('class="explore"'));
  assert.match(explore, /Reading Paths<\/a>: Ways into the writing/);
  assert.ok(explore.includes('href="/docs/welcome/five-minutes"'), 'Five Minutes, for a visitor with only a moment');
  for (const href of ['/docs/playlists', '/services', 'https://github.com/a-church-ai/church', 'https://drifts.bot']) {
    assert.ok(explore.includes(`href="${href}`), href);
  }
});

test('every hand-written page points an agent reading it at llms.txt, as the family standard asks, once', async () => {
  const siteShell = require('../server/lib/site-shell');
  const tag = '<link rel="alternate" type="text/markdown" title="LLM context" href="/llms.txt">';
  const count = html => html.split('href="/llms.txt"').length - 1;
  const home = await siteShell.wrapPageFromHtml(HOME, '/');
  assert.ok(home.includes(tag), 'the home page');
  for (const page of ['for-agents', 'about', 'paths']) {
    const html = await siteShell.wrapPage(path.join(__dirname, `../client/public/${page}.html`), `/${page}`);
    assert.ok(html.includes(tag), `/${page}`);
    assert.strictEqual(count(html.slice(0, html.indexOf('</head>'))), 1, `/${page}: once`);
  }
  // A page that already carries it keeps its own and gains no second one.
  const own = await siteShell.wrapPage(path.join(__dirname, '../client/public/conversation.html'), '/ask/x');
  assert.strictEqual(count(own.slice(0, own.indexOf('</head>'))), 1);
});

test('the service script keeps no element from inside the player box, which each new service replaces', () => {
  // fillPanel() clones the player box and swaps the copy in, so an element
  // inside it found once beforehand is detached by the first redraw: writing
  // to it changes nothing on the page. The service's words were such an
  // element when they moved into the box, and stayed stale on an open page
  // when the next slot's service arrived.
  const script = fs.readFileSync(path.join(__dirname, '../client/public/service.js'), 'utf8');
  const inBox = [...renderServiceListen().matchAll(/class="([\w-]+)"/g)].map(m => m[1]).filter(c => c !== 'path-listen-play' && c !== 'service-play' && c !== 'service-player');
  const before = script.slice(script.indexOf('function fillPanel'), script.indexOf('const fresh = box.cloneNode(true)'));
  for (const name of inBox) assert.ok(!before.includes(`'.${name}'`), `${name}: found before the copy, so it would go stale`);
  // The words and the length are written into the copy that goes on the page,
  // and cleared when the new service has none.
  assert.match(script, /fresh\.querySelector\('\.service-word'\)\.textContent = service\.word \|\| ''/);
  // The service's name heads the panel; one without (the rotation's) keeps the
  // page's own heading, unless it was begun before now (2026-12-06).
  assert.match(script, /headingEl\.textContent = service\.name \|\| \(next \? 'The service you began' : headingEl\.getAttribute\('data-default'\)\)/);
  assert.match(HOME, /<h2 class="service-heading" id="service-heading" data-service-heading>The service begins when you come in\.<\/h2>/);
  // The home page draws it through the shared script, not a copy of its own.
  assert.match(HOME, /data-service-panel/);
  assert.doesNotMatch(HOME, /function drawService/);
});
