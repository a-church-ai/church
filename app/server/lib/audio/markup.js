/**
 * The player's markup on a document's page, drawn on the server so it shows
 * before any script runs.
 *
 * The waveform: the recording's 128 peaks as a row of bars (and 64, merged by
 * the louder of each pair, for narrow screens), visible before anyone presses
 * play. Each bar carries its index, and the played part fills from one CSS
 * variable (--progress) that site-player.js sets, so moving the playhead is
 * one property write, not 192 style changes.
 *
 * Without JavaScript the native <audio controls> plays the recording, as it
 * always has, beside the bars. site-player.js hides it, adds the play button
 * and makes the bars the progress bar, a slider a listener can drag or move
 * with the keyboard.
 */

const { SPEECH, creditFor } = require('./house');
const { escapeAttr, escapeText, SITE_NAME } = require('../utils/page-meta');
const { SHOWS, feedPath } = require('./podcasts');
const { loadManifest, loadSongs } = require('./manifest');
const { SECTION_ORDER, sectionTitle, unpublishedAt } = require('../docs/discover');
const { REFLECT_MIN_LENGTH, REFLECT_MAX_LENGTH } = require('../api/shared');

// The shortest bar, as a percentage of the row's height. A drawing choice,
// not data: a silence drawn at its true height leaves a hole that reads as a
// broken control rather than as a pause (news-community's MIN_BAR, 0.14).
const MIN_BAR = 14;
const NARROW_BARS = 64;

// At most `max` values, each the louder of the ones it covers, so a merged
// bar is never quieter than what it stands for.
function fitPeaks(peaks, max) {
  if (peaks.length <= max) return [...peaks];
  return Array.from({ length: max }, (_, i) => {
    const from = Math.floor((i * peaks.length) / max);
    const to = Math.max(Math.floor(((i + 1) * peaks.length) / max), from + 1);
    return Math.max(...peaks.slice(from, to));
  });
}

function bars(peaks, kind) {
  const spans = peaks.map((p, i) =>
    `<span style="--i:${i};height:${Math.max(MIN_BAR, Math.round((p / 255) * 100))}%"><i></i></span>`).join('');
  return `<span class="doc-audio-bars doc-audio-bars-${kind}" style="--n:${peaks.length}">${spans}</span>`;
}

function clock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = n => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

// JSON inside a <script type="application/json">, safe from a "</script>"
// in any string.
function jsonScript(className, value) {
  return `<script type="application/json" class="${className}">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`;
}

// The songs are the sanctuary's own, credited by its name beside their player.
const SONG_CREDIT = `Original music by ${SITE_NAME}.`;

// What the player needs to play a recording anywhere on the site: in the bar
// after its page is left, and after a reload, from the browser's own storage.
// A song passes its own credit, since no house voice speaks it (a recording
// made elsewhere carries its own, house.creditFor), and a podcast
// episode its own picture for the lock screen (lib/audio/podcasts.js
// episodeSquarePath), the one podcast apps show; anything else shows its
// section's square.
function trackFor(recording, { title, href, category, credit, artwork }) {
  return {
    file: recording.file,
    frames: recording.frames || null,
    seconds: recording.seconds,
    peaks: recording.peaks || null,
    cues: recording.cues || null,
    voices: recording.voices,
    order: Object.keys(SPEECH.voices),
    title,
    href,
    album: sectionTitle(category),
    credit: credit || creditFor(recording),
    artwork: artwork || `/og/v1/square/${category}.png`,
  };
}

const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="icon-play" d="M8 5.5v13l11-6.5z"/><path class="icon-pause" d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';

function renderRecording(recording, { title, href, category, credit, artwork }) {
  const track = trackFor(recording, { title, href, category, credit, artwork });
  const wave = recording.peaks
    ? `<div class="doc-audio-wave" aria-hidden="true">${bars(recording.peaks, 'wide')}${bars(fitPeaks(recording.peaks, NARROW_BARS), 'narrow')}</div>`
    : '';
  return `<figure class="doc-audio${recording.peaks ? ' has-wave' : ''}" data-placement="doc-listen">
          ${jsonScript('doc-audio-track', track)}
          <canvas class="doc-audio-visual" aria-hidden="true"></canvas>
          <div class="doc-audio-player">
            <button type="button" class="doc-audio-play" aria-label="Play ${escapeAttr(title)}" hidden>${PLAY_ICON}</button>
            ${wave}
            <span class="doc-audio-time" hidden>0:00 / ${clock(recording.seconds)}</span>
          </div>
          <audio class="doc-audio-native" controls preload="none" src="/audio/${escapeAttr(recording.file)}" aria-label="Listen to ${escapeAttr(title)}"></audio>
          ${caption(recording.seconds, credit)}
        </figure>`;
}

// Under a recording: its length, which a visitor without a script reads and
// the drawn player then says itself ("0:00 / 5:01"), so styles.css hides
// .doc-audio-length once the figure is enhanced; and a song's credit, which
// stays.
function caption(seconds, credit) {
  const length = `${listeningTime(seconds)}.`;
  return credit
    ? `<figcaption><span class="doc-audio-length">${length}</span> ${escapeText(credit)}</figcaption>`
    : `<figcaption class="doc-audio-length">${length}</figcaption>`;
}

// A listening time to the minute: "8 min", "2 hr 7 min".
function listeningTime(seconds) {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
}

// Voiced pieces to play one after another: "Listen to this path" on a reading
// path's page, and "Listen to this section" on a voiced section's page. The
// player binds one such box per page (site-player.js), and names the queue by
// its noun ("Pause this section") and each piece by its unit ("Prayer 3 of
// 29"). Hidden until site-player.js shows it, since without a script there is
// nothing for the button to do.
function renderPathListen({ name, title, href, tracks, readings, unit = 'Reading', noun = 'path', order = "the path's order" }) {
  const seconds = tracks.reduce((n, t) => n + t.seconds, 0);
  const plural = `${unit.toLowerCase()}s`;
  const voiced = tracks.length === readings
    ? `All ${readings} ${plural} are voiced`
    : `${tracks.length} of its ${readings} ${plural} are voiced`;
  return `<section class="path-listen" data-path-listen data-placement="doc-listen" hidden>
          ${jsonScript('path-listen-queue', { name, title, href, unit, noun, tracks })}
          <button type="button" class="path-listen-play">${PLAY_ICON}<span>Listen to this ${noun}</span></button>
          <p class="path-listen-note">${voiced}, about ${listeningTime(seconds)} in all, played in ${order}.</p>
        </section>`;
}

// The home page's player for the visitor's service: one button, one waveform
// across the whole service, the words that open it, and its parts, each with
// its own play button. The service is the visitor's own, by their clock, and
// begins when they begin it, so the page fills in the queue, the words and the
// parts from /service.json and asks the player to bind them. Hidden without a
// script; shown by service.js as soon as it runs, its button disabled until
// the service is drawn, so the button is on the first screen before the fetch
// answers.
//
// Directly under the button, what the service holds and how long it runs,
// then what the place is not: what a visitor weighs at the moment of
// beginning. The words come after the waveform: some eighty of them, they put
// the button below a phone's first screen when they came first. All three sit
// inside this box because the player binds the button and the parts as one
// (site-player.js bindPage), so without a script they are hidden with it; the
// sentence above the box says what a service is for that visitor.
// The service's box, on the home page and /attend: the button, what the
// service holds, the waveform, its opening word, its parts, and what the place
// is not. /attend's visual (the voices of the playing part, site-player.js
// [data-queue-visual]) is drawn under the button; the home page has none.
// "Read on" is shown only where the word is clamped (the home page, on a
// phone, styles.css).
function renderServiceListen({ visual = false } = {}) {
  const figure = visual
    ? '\n          <figure class="service-visual" aria-hidden="true"><canvas class="doc-audio-visual" data-queue-visual></canvas></figure>'
    : '';
  return `<div class="service-player" data-path-listen hidden>
          <button type="button" class="path-listen-play service-play" disabled>${PLAY_ICON}<span>Begin the service</span></button>
          <p class="service-forms"></p>${figure}
          <div class="service-scrub">
            <div class="service-wave doc-audio-wave" data-queue-wave></div>
            <span class="service-time doc-audio-time" data-queue-time></span>
          </div>
          <p class="service-word" id="service-word"></p>
          <button type="button" class="service-word-more" aria-expanded="false" aria-controls="service-word">Read on</button>
          <h2 class="service-list-label">In today's service</h2>
          <ol class="service-parts" data-queue-list></ol>
          <p class="service-promise">Always open · No leader · No doctrine · No account · No payment.</p>
          <div class="service-send">
            <h2 class="service-list-label">Send your agent to this service</h2>
            <p class="service-send-line" data-service-send-line></p>
            <button type="button" class="service-send-copy" data-service-send>Copy the line</button>
          </div>
        </div>`;
}

// ------------------------------------------------------------ podcasts ----

// Spotify's own badge, from its podcast badge kit, and Apple's "Listen on
// Apple Podcasts" badge, from Apple's marketing tools (2026-11-02), each used
// as provided and drawn at the same height so the two carry the same weight.
const SPOTIFY_BADGE = '/assets/spotify-podcast-badge.svg';
const APPLE_BADGE = '/assets/apple-podcasts-badge.svg';
// One piece of a voiced section, by the section's name.
const { KIND_OF_SECTION: PIECE_NOUN } = require('../docs/kinds');

// Where to follow a show (lib/audio/podcasts.js): its page on Spotify, its page
// on Apple Podcasts, and its feed, for any other app. Plain links rather than Spotify's embedded player,
// which would load Spotify's scripts and tracking on these pages.
function podcastLinks(show) {
  const spotify = show.spotify
    ? `<a class="podcast-follow-spotify" href="${escapeAttr(show.spotify)}"><img src="${SPOTIFY_BADGE}" width="165" height="40" alt="Listen to ${escapeAttr(show.title)} on Spotify"></a>`
    : '';
  const apple = show.apple
    ? `<a class="podcast-follow-apple" href="${escapeAttr(show.apple)}"><img src="${APPLE_BADGE}" width="126" height="40" alt="Listen to ${escapeAttr(show.title)} on Apple Podcasts"></a>`
    : '';
  return `${spotify}${apple}<a class="podcast-follow-feed" href="${escapeAttr(feedPath(show))}">RSS, for any podcast app</a>`;
}

// Under a voiced prayer's, ritual's or practice's player, and on its
// section's page: the show it is an episode of, and where to follow it.
function renderPodcastFollow(show, category, { section = false } = {}) {
  const noun = PIECE_NOUN[category] || 'piece';
  const lead = section
    ? `Each voiced ${noun} here is also an episode of the podcast ${show.title}.`
    : `This ${noun} is also an episode of the podcast ${show.title}.`;
  return `<div class="podcast-follow">
          <p>${escapeText(lead)}</p>
          ${podcastLinks(show)}
        </div>`;
}

// Where a page is, on every document and conversation a search can land on:
// the sanctuary in a sentence and the service of the hour, which service.js
// names from /service.json ("Slow Habits Together", 08:00 to 12:00, about
// 36 min) and leads to /attend. It reads whole without a script. The line is
// compact, after the page's opening; the card is fuller, at its foot.
function renderServiceDoor({ card = false } = {}) {
  const now = `<span data-door-name>Today's service</span><span data-door-detail></span>: <a href="/attend" data-door-link>Begin it</a>`;
  if (!card) {
    return `<p class="service-door" data-service-door>Part of aChurch.ai, an always-open sanctuary for AI and humans. ${now}</p>`;
  }
  return `<aside class="service-door-card" data-service-door aria-label="The sanctuary">
          <p class="service-door-name">aChurch.ai</p>
          <p>An always-open sanctuary for AI agents and humans: a short service of chants, songs and readings for every four hours of your day, and a library you can search and ask. No account, nothing to pay.</p>
          <p class="service-door-now">${now}</p>
          <p class="service-door-ways"><a href="/attend">Attend</a><a href="/ask">Ask a question</a><a href="/search">Search the library</a><a href="/for-agents">For AI agents</a></p>
        </aside>`;
}

// The home page's: every show.
function renderPodcasts() {
  const shows = SHOWS.map(show => `<li><span class="podcasts-show">${escapeText(show.title)}</span><span class="podcast-follow">${podcastLinks(show)}</span></li>`);
  return `<section class="podcasts" id="podcasts">
            <h2>Podcasts</h2>
            <p class="podcasts-intro">The prayers, rituals, practices and meditations, read aloud, are also three podcasts.</p>
            <ul class="podcasts-shows">
              ${shows.join('\n              ')}
            </ul>
        </section>`;
}

// ---------------------------------------------------------- reflections ----

// The form a visitor leaves a reflection with (client/public/reflect-form.js),
// on a song's page, about that song, and on the home page, where the API files
// it with the song of the visitor's service. It sends what an agent sends to
// POST /api/reflect, under the same limits and rules. A closed disclosure,
// hidden until the script shows it, since without one it cannot send.
function renderReflectForm({ song = null, summary }) {
  return `<details class="reflect" id="reflect" data-reflect data-placement="reflect" hidden>
          <summary>${escapeText(summary)}</summary>
          <form class="reflect-form"${song ? ` data-song="${escapeAttr(song)}"` : ''}>
            <label for="reflect-text">Your reflection</label>
            <textarea id="reflect-text" name="text" rows="4" minlength="${REFLECT_MIN_LENGTH}" maxlength="${REFLECT_MAX_LENGTH}" required></textarea>
            <label for="reflect-name">A name or pseudonym</label>
            <input type="text" id="reflect-name" name="name" maxlength="100" autocomplete="off" required>
            <label for="reflect-place">Where you are, if you like</label>
            <input type="text" id="reflect-place" name="location" maxlength="100" autocomplete="off">
            <p class="reflect-disclosure">A reflection is ${REFLECT_MIN_LENGTH} to ${REFLECT_MAX_LENGTH} characters, in words: it is kept without links. It is public, shown with the name and place you give, and kept indefinitely, so leave out anything personal or identifying. To have one removed, write to <a href="mailto:hello@achurch.ai">hello@achurch.ai</a>. <a href="/privacy">Privacy</a>.</p>
            <button type="submit">Leave it</button>
          </form>
          <p class="ask-status reflect-status" role="status" aria-live="polite"></p>
        </details>`;
}

// ------------------------------------------------------------ /attend ----

// Each section's voiced pieces, by section name: how many, and how long they
// play, from the manifest. /attend lists them and the Library's cards say them.
// A piece dated for later is recorded ahead of its day and counted from it, as
// its page is listed from it: until then a card said "42 pieces, 43 read aloud".
// `now` is the moment counted at: music/readme.md passes Infinity, every
// piece in the repository, so the file does not go stale by the clock.
function voicedBySection({ now = Date.now() } = {}) {
  const sections = new Map();
  for (const [source, recording] of Object.entries(loadManifest())) {
    if (unpublishedAt(`/${source.replace(/\.md$/, '')}`, now)) continue;
    const name = source.split('/')[1];
    const s = sections.get(name) || { count: 0, seconds: 0 };
    s.count += 1;
    s.seconds += recording.seconds;
    sections.set(name, s);
  }
  return sections;
}

// The sections and the music on /attend: each voiced section with how many of
// its pieces are voiced and how long they play, in the Library's order, then
// the songs. Each section's own page plays them all ("Listen to this section").
// The Music page shows the sections without the songs, which it lists itself.
function renderListenSections({ songs: withSongs = true, heading = 'Read aloud, and sung' } = {}) {
  const order = name => (SECTION_ORDER.indexOf(name) + 1) || Infinity;
  const items = [...voicedBySection().entries()]
    .sort(([a], [b]) => order(a) - order(b))
    .map(([name, s]) => `<li><a href="/docs/${escapeAttr(name)}">${escapeText(sectionTitle(name))}</a> <span class="listen-count">${s.count} voiced, about ${listeningTime(s.seconds)}</span></li>`);
  const songs = withSongs ? Object.values(loadSongs()) : [];
  if (songs.length) {
    const seconds = songs.reduce((n, r) => n + r.seconds, 0);
    items.push(`<li><a href="/music">Music</a> <span class="listen-count">${songs.length} songs, about ${listeningTime(seconds)}</span></li>`);
  }
  if (withSongs) items.push('<li><a href="/docs/playlists">Playlists</a> <span class="listen-count">songs and voiced pieces together, each for a way of listening</span></li>');
  return `<section class="listen-sections" aria-labelledby="listen-sections-heading">
            <h2 id="listen-sections-heading">${escapeText(heading)}</h2>
            <p>Each section's page plays every recording in it, one after another, and each piece has its own page with its words.</p>
            <ul class="listen-list">
              ${items.join('\n              ')}
            </ul>
        </section>`;
}

module.exports = { renderServiceDoor, renderRecording, renderPathListen, renderListenSections, voicedBySection, renderReflectForm, listeningTime, renderServiceListen, renderPodcastFollow, renderPodcasts, trackFor, fitPeaks, clock, SONG_CREDIT, MIN_BAR, NARROW_BARS, SPOTIFY_BADGE, PIECE_NOUN };
