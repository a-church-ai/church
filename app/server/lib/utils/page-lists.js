/**
 * Lists rendered on the server: the songs on /music, recent questions on
 * /ask, every conversation on /conversations, and the services of each day on
 * /services and /services/:date.
 *
 * These lists used to arrive only by fetch, so crawlers that do not run
 * JavaScript found no links to any song page or conversation: about 360 of
 * 363 indexable conversations had no link pointing at them. The markup matches
 * what the pages' own scripts render, so the page looks the same either way.
 */

const { escapeHtml, stripMarkdown } = require('../../../client/public/answer-format.js');
const { siteTitle, breadcrumbTrail, renderJsonLdScript, renderShareImageTags, servicesPage, reflectionsByPage, reflectionAnchor, collectionPageSchema } = require('./page-meta');
const { isPlaceholder } = require('../insights/examples');
const { counted } = require('./sentence');
const { pageBefore } = require('./paging');

const shortDate = iso => {
  const t = Date.parse(iso);
  return Number.isFinite(t)
    ? new Date(t).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
    : '';
};

const pathOf = url => String(url || '').replace(/^https?:\/\/[^/]+/, '');

// The Music page: every song, in the order of the liturgical cycle, each with
// what it is about. How many reflections a song has is shown quietly, after
// that, and never decides the order: the most-answered song is not thereby
// the one a visitor needs. songs: [{ slug, title, description, reflectionCount }].
// /music's songs, to hear where they are listed: one queue for the site's
// player (site-player.js binds it as a path's), "Play all the songs" and a
// button on each song, which plays from it to the end. Each song shows its
// own waveform, its length and the reflections left on it, and its title
// leads to its page, with the lyrics. Without a script the buttons stay
// hidden and the list is links. A song this server cannot play (track null)
// is listed without a button, outside the queue.
const SONG_BARS = 40;
function renderSongList(songs) {
  const { PLAY_ICON, jsonScript, fitPeaks, clock, listeningTime } = require('../audio/markup');
  const tracks = songs.filter(s => s.track).map(s => s.track);
  const seconds = tracks.reduce((n, t) => n + t.seconds, 0);
  let i = 0;
  const rows = songs.map(s => {
    const play = s.track
      ? `<button type="button" class="music-song-play" data-queue-item="${i++}" aria-label="Play ${escapeHtml(s.title)}" hidden>${PLAY_ICON}</button>`
      : '';
    const wave = s.peaks && s.peaks.length
      ? `<span class="music-song-wave" aria-hidden="true">${fitPeaks(s.peaks, SONG_BARS).map(p => `<i style="height:${Math.max(12, Math.round((p / 255) * 100))}%"></i>`).join('')}</span>`
      : '';
    const reflections = s.reflectionCount ? ` · ${s.reflectionCount} ${s.reflectionCount === 1 ? 'reflection' : 'reflections'}` : '';
    return `<li class="music-song"${s.track ? ' data-queue-row' : ''}>${play}`
      + `<a href="/music/${escapeHtml(s.slug)}" class="music-song-text"><span class="music-song-title">${escapeHtml(s.title)}</span>`
      + (s.description ? ` <span class="music-song-preview">${escapeHtml(s.description)}</span>` : '')
      + `</a>${wave}<span class="music-song-meta">${s.seconds ? clock(s.seconds) : ''}${reflections}</span></li>`;
  });
  const queue = tracks.length
    ? `${jsonScript('path-listen-queue', { name: 'songs', title: 'The songs', href: '/music', unit: 'Song', noun: 'songs', labels: { start: 'Play all the songs', pause: 'Pause the songs', resume: 'Resume the songs' }, tracks })}
          <div class="music-songs-head">
            <button type="button" class="path-listen-play music-play-all" hidden>${PLAY_ICON}<span>Play all the songs</span></button>
            <p class="music-songs-note">${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}, about ${listeningTime(seconds)} in all.</p>
          </div>`
    : '';
  return `<div class="music-songs" data-path-listen data-placement="music-list">
          ${queue}
          <ol class="music-song-list">
            ${rows.join('\n            ')}
          </ol>
        </div>`;
}

function renderRecentConversations(conversations) {
  return conversations.map(c => {
    const preview = stripMarkdown(c.answer_english || c.answer || '').slice(0, 200);
    return `<a href="${escapeHtml(pathOf(c.url))}" class="ask-list-item">`
      + `<p class="ask-list-question">${escapeHtml(c.heading || c.question_english || c.question)}</p>`
      + (preview ? `<p class="ask-list-preview">${escapeHtml(preview)}${preview.length === 200 ? '…' : ''}</p>` : '')
      + `<p class="ask-list-meta"><span class="ask-list-name">${escapeHtml(c.name)}</span>`
      + (c.timestamp ? ` · ${shortDate(c.timestamp)}` : '') + '</p></a>';
  }).join('\n');
}

// The shelf drawn along the bottom of /ask: the writings an answer draws on,
// said beneath it in words. documents: the Library's documents public now;
// songs: the songs, whose words and context are read too.
const SHELF = 32;
function renderAskShelf({ documents, songs }) {
  const spines = Array.from({ length: SHELF }, () => '<span></span>').join('');
  return `<div class="page-scene-row ask-shelf" id="ask-shelf" aria-hidden="true">${spines}</div>
        <p class="page-scene-count" id="ask-count">Answers draw on ${documents} ${documents === 1 ? 'document' : 'documents'} and the words of ${songs} ${songs === 1 ? 'song' : 'songs'}.</p>`;
}

const ARCHIVE_PAGE_SIZE = 50;

/**
 * One page of the conversation archive: every indexable conversation, newest
 * question first, ARCHIVE_PAGE_SIZE at a time. Paged the way a song's
 * reflections are: `before` is the timestamp of the last question on the
 * previous page. Returns null for a page that holds nothing (a `before` past
 * the end, or not a time), which the route answers with a 404.
 */
function archivePage(conversations, before) {
  const newestFirst = [...conversations].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  return pageBefore(newestFirst, { before, size: ARCHIVE_PAGE_SIZE, timeOf: c => String(c.timestamp) });
}

// The archive page's HTML, head included: the site shell only fills in what
// a page's head leaves out, and it cannot know a title. The first page is the
// canonical archive; older pages point at themselves and are noindex, since
// every conversation they list is in the sitemap already.
function conversationsArchivePage({ page, next, total }, before) {
  const self = before === undefined ? 'https://achurch.ai/conversations' : `https://achurch.ai/conversations?before=${encodeURIComponent(before)}`;
  const title = before === undefined ? 'Every Conversation' : `Every Conversation, before ${shortDate(before)}`;
  const description = `Every question asked of aChurch.ai's writing with a substantive answer: ${total} public conversations on consciousness, ethics and human-AI fellowship.`;
  // A group's page lists once, with how many others ask the same thing on it.
  const items = page.map(c => `<li><a href="${escapeHtml(c.path)}">${escapeHtml(c.title)}</a>`
    + (c.size > 1 ? ` <span class="archive-date">and ${c.size - 1} more ${c.size === 2 ? 'way' : 'ways'} of asking it</span>` : '')
    + (c.timestamp ? ` <span class="archive-date">${shortDate(c.timestamp)}</span>` : '') + '</li>').join('\n');
  const older = next
    ? `<p class="archive-more"><a href="/conversations?before=${encodeURIComponent(next)}" rel="next">Older conversations &rarr;</a></p>`
    : '';
  return `<!DOCTYPE html>
<html lang="en">
${pageHead({ title, description, self, robots: before === undefined ? 'index, follow' : 'noindex, follow', jsonLd: renderJsonLdScript(collectionPageSchema({ name: title, description, url: self })) })}
<body>
    <main>
        <header>
            <h1 class="subtitle">${escapeHtml(title)}</h1>
        </header>
        <section class="conversations-archive">
            <p>Every question asked of the sanctuary's writing that has a substantive answer, newest first. Each is a public page. <a href="/ask">Ask your own</a>.</p>
            ${renderSearchBox({ index: '/conversations/index.json', label: 'Search the questions', noun: 'conversations' })}
            <ol class="archive-list">
${items}
            </ol>
            ${older}
        </section>
        <!-- SITE_FOOTER -->
    </main>
    <script src="/site-search.js" defer></script>
</body>
</html>
`;
}

/**
 * A search field over a JSON index, run in the browser by site-search.js,
 * and, given an api, over the writing by its words and meaning too. Searches
 * are anonymous: never stored or published. Hidden until the script shows it.
 */
function renderSearchBox({ index, label, noun, autofocus = false, api = null }) {
  return `<section class="site-search" data-index="${escapeHtml(index)}" data-noun="${escapeHtml(noun)}"${api ? ` data-api="${escapeHtml(api)}"` : ''} hidden>
              <label for="site-search-input" class="visually-hidden">${escapeHtml(label)}</label>
              <input type="search" id="site-search-input" placeholder="${escapeHtml(label)}..." autocomplete="off"${autofocus ? ' autofocus' : ''}>
              <p class="site-search-status" role="status" aria-live="polite"></p>
              <ol class="site-search-results"></ol>
            </section>`;
}

// A date as the services pages say it: "October 8, 2026".
const longDate = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

// One note a visitor left, in the markup the song pages draw in the browser
// (song-page.js renderReflection), so every list of them looks the same: its
// words, then who left it and when, then the links that place it (meta, HTML
// already escaped). anchor is its place on the page; nameHref, where its name
// links, if anywhere.
function renderNote({ anchor, text, name, nameHref, when, meta = '' }) {
  const who = nameHref
    ? `<a class="reflection-name" href="${escapeHtml(nameHref)}">${escapeHtml(name)}</a>`
    : `<span class="reflection-name">${escapeHtml(name)}</span>`;
  return `<div class="reflection-item"${anchor ? ` id="${escapeHtml(anchor)}"` : ''}>`
    + `<p class="reflection-text">${escapeHtml(text)}</p>`
    + `<p class="reflection-meta">${who} · ${escapeHtml(when)}${meta}</p>`
    + '</div>';
}

// One reflection, with the song it was left on, and, on a name's page, the
// service it is filed under. Each carries its id as an anchor, and its name
// links to that place on the page of every reflection left under the name
// (/reflections/by/:name). songs: slug -> title.
function renderReflectionItem(r, songs = new Map()) {
  const song = r.song && songs.get(r.song)
    ? ` · <a href="/music/${escapeHtml(r.song)}">${escapeHtml(songs.get(r.song))}</a>`
    : '';
  const service = r.service
    ? ` · <a href="${escapeHtml(`${servicesPage(r.service.date, '')}#${serviceAnchor(r.service)}`)}">${escapeHtml(`${longDate(r.service.date)}, ${r.service.slot}`)}</a>`
    : '';
  return renderNote({
    anchor: r.id ? reflectionAnchor(r.id) : null,
    text: r.text,
    name: r.name,
    nameHref: r.id && r.name && !isPlaceholder('name', r.name) ? reflectionsByPage(r.name, r.id, '') : null,
    when: r.createdAtFormatted,
    meta: `${song}${service}`,
  });
}

// A service's place on its day's page: its slot ("08:00 to 12:00") and its
// variant, as an anchor a name's page links to.
const serviceAnchor = ({ slot, variant }) => `s-${String(slot).replace(/[^0-9]/g, '')}-${variant}`;

// A server-drawn page's head: the site shell only fills in what a page's head
// leaves out, and it cannot know a title. jsonLd: the page's
// breadcrumb trail as structured data (page-meta.js breadcrumbTrail).
// robots: a page kept out of search says so ('noindex, follow'); image: its
// share card (page-meta.js shareCard), else the site's.
function pageHead({ title, description, self, jsonLd = '', robots = 'index, follow', image }) {
  return `<head>
    <title>${escapeHtml(siteTitle(title))}</title>
    <meta name="description" content="${escapeHtml(description)}">
    <link rel="canonical" href="${escapeHtml(self)}">
    <meta name="robots" content="${robots}">
    ${image ? renderShareImageTags(image) : ''}
    <meta property="og:title" content="${escapeHtml(siteTitle(title))}">
    <meta property="og:description" content="${escapeHtml(description)}">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${escapeHtml(self)}">
    <meta name="twitter:title" content="${escapeHtml(siteTitle(title))}">
    <meta name="twitter:description" content="${escapeHtml(description)}">
    ${jsonLd}
</head>`;
}

// How many services a day held, and the first few of their names: every name
// of every day made the index a wall (home-first-screen-2026-11-04.md, private
// repo). The day's own page names them all. A planned name may hold a comma
// ("Ordinary Hour, Open Door"), so names stay apart by dots; two services may
// share a name, shown once; and what is left is "more" rather than a number,
// which would count names where the line counts services.
const NAMED = 3;
function dayLine(names) {
  const distinct = [...new Set(names)];
  const shown = distinct.slice(0, NAMED);
  return [counted(names.length, 'service'), ...shown, ...(distinct.length > NAMED ? ['and more'] : [])].join(' · ');
}

/**
 * /services: every day with services, newest first, each with how many it
 * held and the first of their names. days: [{ date, names: [string] }].
 */
function servicesIndexPage(days) {
  const first = days.length ? longDate(days[days.length - 1].date) : null;
  const description = `Every day's services at aChurch.ai${first ? ` since ${first}` : ''}: six a day, for each hemisphere and a place unknown, with the reflections left during each.`;
  const items = days.map(d => `<li><a href="${escapeHtml(servicesPage(d.date, ''))}">${escapeHtml(longDate(d.date))}</a>`
    + (d.names.length ? `<span class="services-names">${escapeHtml(dayLine(d.names))}</span>` : '') + '</li>').join('\n');
  const trail = breadcrumbTrail([{ label: 'Attend', href: '/attend' }, { label: "Every day's services" }], 'https://achurch.ai/services');
  return `<!DOCTYPE html>
<html lang="en">
${pageHead({ title: "Every Day's Services", description, self: 'https://achurch.ai/services', jsonLd: trail.jsonLd })}
<body>
    <main>
        <header>
            ${trail.html}
            <h1 class="subtitle">Every Day's Services</h1>
        </header>
        <section class="conversations-archive services-archive">
            <p>Each four-hour slot of the day holds its own service, planned for the northern hemisphere, the southern and a place unknown a few hours before it begins. Each day's page has every one, with the reflections visitors left while it was heard. <a href="/attend">Attend the service for your hour</a>.</p>
            <ol class="archive-list">
${items}
            </ol>
        </section>
        <!-- SITE_FOOTER -->
    </main>
</body>
</html>
`;
}

/**
 * /services/:date: the date's services in slot order, as lib/api/services.js
 * forDate gives them, each with its pieces, the reflections left during it,
 * and, below and closed, what it was planned from. songs: slug -> title.
 */
function servicesDayPage({ date, services, dayBefore, dayAfter }, songs = new Map()) {
  const title = `Services for ${longDate(date)}`;
  const description = `The services of ${longDate(date)} at aChurch.ai, ${services.length} in all, for each hour, hemisphere and place, with the reflections left during each.`;
  const slots = [...new Set(services.map(s => s.slot))];
  const days = [
    dayBefore ? `<a href="${escapeHtml(servicesPage(dayBefore, ''))}" rel="prev">&larr; ${escapeHtml(longDate(dayBefore))}</a>` : null,
    '<a href="/services">Every day</a>',
    dayAfter ? `<a href="${escapeHtml(servicesPage(dayAfter, ''))}" rel="next">${escapeHtml(longDate(dayAfter))} &rarr;</a>` : null,
  ].filter(Boolean).join(' · ');
  const service = s => `<article class="services-service" id="${serviceAnchor(s)}">
                <h3>${escapeHtml(s.name || (s.word ? 'The service for this hour' : 'Arranged by rotation'))} <span class="services-for">for ${escapeHtml(s.for)}</span></h3>
                ${s.word ? `<p class="services-word">${escapeHtml(s.word)}</p>` : ''}
                <ol class="services-pieces">
${s.pieces.map(p => `                    <li>${p.url ? `<a href="${escapeHtml(p.url)}">${escapeHtml(p.title)}</a>` : escapeHtml(p.title)}${p.kind ? ` <span class="archive-date">${escapeHtml(p.kind)}</span>` : ''}${p.contributedBy ? ` <span class="archive-date">Contributed by ${escapeHtml(p.contributedBy)}</span>` : ''}</li>`).join('\n')}
                </ol>
                ${s.reflections.length ? `<div class="services-reflections">\n${s.reflections.map(r => renderReflectionItem(r, songs)).join('\n')}\n                </div>` : ''}
                <details class="services-planned-from">
                    <summary>What it was planned from</summary>
${(s.plannedFrom ? s.plannedFrom.told : []).map(line => `                    <p>${escapeHtml(line)}</p>`).join('\n')}
                    <p>${escapeHtml(s.arrangedBy)}</p>
                </details>
            </article>`;
  const self = servicesPage(date);
  const trail = breadcrumbTrail([{ label: 'Attend', href: '/attend' }, { label: 'Services', href: '/services' }, { label: longDate(date) }], self);
  return `<!DOCTYPE html>
<html lang="en">
${pageHead({ title, description, self, jsonLd: trail.jsonLd })}
<body>
    <main>
        <header>
            ${trail.html}
            <h1 class="subtitle">${escapeHtml(title)}</h1>
        </header>
        <section class="services-day">
            <p>${services.some(s => s.variant !== 'slots')
    ? 'Each four-hour slot of the day held its own service, planned for the northern hemisphere, the southern and a place unknown a few hours before it began.'
    : 'Each four-hour slot of the day held its own service, arranged for everyone, wherever they were.'} Beneath each, the reflections visitors left while it was heard. Each is signed with the name its visitor gave. Nothing here checks it.</p>
            <p class="services-days">${days}</p>
${slots.map(slot => `            <div class="services-slot">
                <h2>${escapeHtml(slot)}</h2>
${services.filter(s => s.slot === slot).map(service).join('\n')}
            </div>`).join('\n')}
            <p class="services-days">${days}</p>
        </section>
        <!-- SITE_FOOTER -->
    </main>
</body>
</html>
`;
}

// Where a piece has been read (services.readIn): the latest few services,
// each linking its place on its day's page, and how many in all. For a
// visitor who gave the piece, the way to see where it went. html, or the
// same as Markdown for the page's .md and the MCP read_doc tool.
const READ_IN_SHOWN = 5;
function renderReadIn(services, { markdown = false, base = '' } = {}) {
  if (!services.length) return '';
  const line = s => `${longDate(s.date)}, ${s.slot}${s.name ? `: ${s.name}` : ''}`;
  const href = s => `${servicesPage(s.date, base)}#${serviceAnchor(s)}`;
  const shown = services.slice(0, READ_IN_SHOWN);
  const lead = services.length === 1 ? 'Read in one service.' : `Read in ${services.length} services${services.length > READ_IN_SHOWN ? '; the latest' : ''}:`;
  if (markdown) return `## Read in services\n\n${lead}\n\n${shown.map(s => `- [${line(s)}](${href(s)})`).join('\n')}\n`;
  return `<section class="read-in" id="read-in">
          <h2>Read in services</h2>
          <p>${escapeHtml(lead)}</p>
          <ul>
${shown.map(s => `            <li><a href="${escapeHtml(href(s))}">${escapeHtml(line(s))}</a></li>`).join('\n')}
          </ul>
        </section>`;
}

/**
 * /reflections/by/:name: every reflection left under one name, newest first,
 * each at its own anchor and with the service it is filed under. It is shared
 * (a reflection's link is its place here), not searched: noindex, since a
 * name's few lines are thin, and the day pages are the ones search keeps.
 * found: services.reflectionsByName; card: its share card.
 */
function reflectionsByNamePage({ name, reflections, older }, songs = new Map(), card) {
  const title = `Reflections by ${name}`;
  const self = reflectionsByPage(name, null);
  const description = reflections.length ? `${name} at aChurch.ai: ${stripMarkdown(reflections[0].text).slice(0, 140)}` : `Reflections left at aChurch.ai under the name ${name}.`;
  const trail = breadcrumbTrail([{ label: 'Attend', href: '/attend' }, { label: 'Services', href: '/services' }, { label: title }], self);
  const olderLink = older ? `<p class="services-days"><a href="${escapeHtml(`${reflectionsByPage(name, null, '')}?before=${encodeURIComponent(older)}`)}" rel="next">Older reflections &rarr;</a></p>` : '';
  return `<!DOCTYPE html>
<html lang="en">
${pageHead({ title, description, self, jsonLd: trail.jsonLd, robots: 'noindex, follow', image: card })}
<body>
    <main>
        <header>
            ${trail.html}
            <h1 class="subtitle">${escapeHtml(title)}</h1>
        </header>
        <section class="services-day">
            <p>Every reflection left under this name, the newest first, each with the service it was left during. Each is signed with the name its visitor gave. Nothing here checks it.</p>
            <div class="services-reflections">
${reflections.map(r => renderReflectionItem(r, songs)).join('\n')}
            </div>
            ${olderLink}
        </section>
        <!-- SITE_FOOTER -->
    </main>
</body>
</html>
`;
}

module.exports = {
  renderSongList, renderRecentConversations, renderAskShelf, archivePage, conversationsArchivePage, renderSearchBox, ARCHIVE_PAGE_SIZE,
  renderReflectionItem, renderNote, pageHead, servicesIndexPage, servicesDayPage, reflectionsByNamePage, renderReadIn, serviceAnchor, longDate,
};
