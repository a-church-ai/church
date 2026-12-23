// Warnings and errors carry their level in the log, before anything can warn.
require('./lib/utils/log-lines').install();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const path = require('path');
const fs = require('fs').promises;
const { spawn } = require('child_process');
const { setTimeout: sleep } = require('timers/promises');
const presence = require('./lib/utils/presence');
const { sendNotFound, apiNotFound, mcpNotFound, NO_AGENT_CARD } = require('./lib/utils/not-found');
const { assertSingleProcess } = require('./lib/utils/single-process');
const { acceptsMarkdown, markdownTokens, markdownTwin } = require('./lib/utils/accepts');
const { canonicalRedirects, retiredSongs } = require('./lib/utils/redirects');
const { servePagesAsMarkdown } = require('./lib/utils/page-markdown');
const { serverCard, CARD_TYPE, CARD_PATHS } = require('./mcp/card');
const { aiCatalog, CATALOG_TYPE, CATALOG_PATHS } = require('./lib/ai-catalog');
const ragIndexer = require('./lib/rag/indexer');
const ragCorpus = require('./lib/rag/corpus');
const searchStore = require('./lib/rag/search-store');
const store = require('./lib/db');
const docsRoutes = require('./routes/docs');
const homeSections = require('./lib/home/sections');
const siteShell = require('./lib/site-shell');
const assets = require('./lib/utils/assets');
const churchMusic = require('./lib/music/church-music');
const { listPlaylists, playlistsWith, renderPlaylistList } = require('./lib/music/playlists');
const reviews = require('./lib/reviews/reviews');
const { answerProbe } = require('./lib/utils/probe-reply');

// Load environment variables
require('./lib/utils/env').loadEnv();

// API access logging and presence: lib/utils/access-log.js
const { recordApiUse, loadAccessLogs, startForgetting } = require('./lib/utils/access-log');
const { doorOf } = require('./lib/insights/study-names');
const entryPoints = require('./lib/insights/entry-points');
const { referralOf } = entryPoints;
const { startStudy, latestReading } = require('./lib/insights/study-record');
const { publicReading } = require('./lib/insights/public-results');
const { renderTop, renderResults, renderCorrections, renderHomeExperiment } = require('./lib/insights/public-charts');
const { writesSettled } = require('./lib/utils/safe-json');

// Import routes
const apiRoutes = require('./routes/api');
const { mountMcp } = require('./mcp');
const { DIRECTORY_PATH } = require('./lib/oauth/rules');
const badgeRoutes = require('./routes/badges');
const feedRoutes = require('./routes/feeds');
const podcastRoutes = require('./routes/podcasts');
const sitemapRoutes = require('./routes/sitemap');
const ogRoutes = require('./routes/og');
const { requireAuth, login, logout, checkAuth } = require('./lib/auth');
const { sanctuaryCors } = require('./lib/utils/cors');
const cookieParser = require('cookie-parser');
const { readConversationFile, slugAt, askerOf, getRecentReflections, loadCatalog, loadCompanions, RUNTIME_DIR } = require('./lib/utils/data');
const { ask: apiAsk, reflections: apiReflections, services: apiServices, directory: apiDirectory, shared: apiShared } = require('./lib/api');
const { datesOf } = require('./lib/docs/date-manifests');
const { buildConversationMeta, buildReflectionMeta, buildQAPageSchema, withGatheredQuestions, buildSongSchemaGraph, buildMusicCollectionSchema, renderJsonLdScript, renderShareImageTags, renderRelatedConversations, renderRelatedSongs, renderSongCompanions, renderSongListenLinks, escapeAttr, breadcrumbTrail, truncateAtWord } = require('./lib/utils/page-meta');
const { loadSongContent, songDescription } = require('./lib/music/song-content');
const { sitePages } = require('./lib/utils/site-index');
const { renderSongBlock, renderSongSectionLinks, hymnNotes } = require('./lib/music/render-song');
const { publishedVideo, renderVideo, videoJsonLd } = require('./lib/video/on-site');
const { renderPathBar } = require('./lib/docs/render');
const { nearestForSong } = require('./lib/music/companions');
const { renderServiceListen, renderPodcasts, renderListenSections, renderRecording, trackFor, listeningTime, SONG_CREDIT } = require('./lib/audio/markup');
const { renderReflectForm, renderNoteForm } = require('./lib/utils/note-form');
const { withService } = require('./lib/service/panel');
const { songRecordingFor } = require('./lib/audio/manifest');
const { canServe } = require('./lib/audio/serve');
const { listeningService } = require('./lib/service/listen');
const { loadServiceCatalog } = require('./lib/service/catalog');
const { startPlanning } = require('./lib/service/plans');
const { servicesStatus } = require('./lib/service/status');
const { planSlot, contextFor, fetchFeeds } = require('./lib/service/planner');
const { freezeLog } = require('./lib/utils/freeze-log');

// Create Express app
const app = express();
const PORT = process.env.PORT || 3000;
// Which address to bind. Unset means every interface, which is what Railway
// needs and what production has always done. A test sets HOST=127.0.0.1 so the
// port it is given is held on the loopback address it then fetches: a wildcard
// bind leaves that address free for any other program on the machine to claim
// afterwards, and macOS then delivers the test's own requests to that program.
// See test/runtime.test.js for the whole mechanism.
const HOST = process.env.HOST || undefined;

// Railway terminates TLS and proxies to this process, so req.ip is the edge's
// address unless Express is told to read X-Forwarded-For. Three things key on
// req.ip: the /api/ask rate limiter (routes/api.js), the access log, and
// presence counting. Without this every visitor collapses to one identity, so
// one caller's rate-limit consumption locks out everybody and the congregation
// count reads 1.
//
// The value is 1, not `true`: trust exactly one hop, the Railway edge. `true`
// trusts the whole X-Forwarded-For chain, which a client can forge to spoof any
// address and defeat the rate limiter it is meant to fix.
app.set('trust proxy', 1);

// Middleware
// First, so every request is known to the log line that says what the server
// was working on when it froze (lib/utils/freeze-log.js).
const freezes = freezeLog();
app.use(freezes.track);

// The Content-Security-Policy: the pages run only the site's own scripts and
// Cloudflare's analytics beacon, so no inline script, injected or not, runs
// (each page's own script is a file, 2026-11-20). Styles may be inline: the
// pages carry style attributes. Recordings and images are the site's own;
// videos come from YouTube's no-cookie host. /embed/souls may be framed
// anywhere (its route, below); every other page only by the site itself.
// Plan: site-monitor-findings-2026-11-20.md in the private repo.
const CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", 'https://static.cloudflareinsights.com', 'https://e.achurch.ai'],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:'],
  mediaSrc: ["'self'"],
  connectSrc: ["'self'", 'https://cloudflareinsights.com', 'https://e.achurch.ai'],
  frameSrc: ['https://www.youtube-nocookie.com'],
  fontSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'self'"],
};
app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: CSP } }));

// gzip/deflate every text response. Nothing was compressing before this: the
// unified nav made every page carry the full sidebar, so /docs went out at
// ~110KB on the wire where it gzips to ~22KB. Railway's proxy passes bodies
// through rather than compressing them, so it has to happen here.
app.use(compression());

// Permissions-Policy header — helmet does NOT include this in defaults.
// Family standard per ADR-008 + Issue 005 F35 verifier coverage. Matches
// magnifica + wwjd values (browsing-topics is the current Topics API opt-out,
// replacing the deprecated FLoC interest-cohort directive per Issue 005 F32).
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), browsing-topics=()');
  next();
});

// A page followed with a tag (utm_content, ref, utm_source and the rest) is
// recorded with its tags, path, status and kind of client, with no address and
// no visitor id (lib/insights/entry-points.js). An API request keeps its tags
// on its access line instead. Pages are cached at the edge, but a response to
// a tagged URL never is (the Cache-Control middleware below), so every follow
// arrives here.
app.use((req, res, next) => {
  if ((req.method === 'GET' || req.method === 'HEAD') && !/^\/(api|mcp)(\/|$)/.test(req.path)) {
    const referral = referralOf(req.query);
    if (referral) {
      res.locals.referral = referral;
      res.on('finish', () => { entryPoints.recordFollow({ path: req.path, status: res.statusCode, userAgent: req.get('user-agent'), referral }); });
    }
  }
  next();
});

// How long the edge keeps a page. Every page carries the deploy's tag, so
// each deploy purges them all (.github/workflows/purge-edge.yml), and a purge
// by hand is one command (`gh workflow run purge-edge.yml`). Between deploys:
// - a page built from files in this repository and nothing else is kept
//   until the next deploy (UNTIL_DEPLOY), since only a deploy changes it;
// - a page that reads what visitors leave (reflections, conversations, counts)
//   is kept three days (LIVE), the owner's choice of 2026-11-20: what is new
//   can wait, and a purge brings it at once;
// - a page that follows the clock says its own lifetime (keepAtEdge): the
//   home page and /attend until UTC's service ends, a day of services still
//   filling an hour.
// The documents holding a retired song's words are live: that song still
// takes reflections, shown on them (redirects.js retiredSongs).
const UNTIL_DEPLOY = new Set([
  '/axioms', '/for-agents', '/on-ai-religion', '/about', '/privacy', '/terms', '/contact',
  '/church-music', '/reviews', '/search', '/search/index.json', '/docs/index.json',
]);
const LIVE = 3 * 24 * 3600;
const edgeFor = seconds => `public, max-age=0, s-maxage=${seconds}, must-revalidate`;
// A route's own lifetime for its page, in seconds, at least a minute and at
// most LIVE; never for a copy reached with tags, which is never kept.
const keepAtEdge = (res, seconds) => {
  if (!res.locals.referral) res.set('Cache-Control', edgeFor(Math.max(60, Math.min(LIVE, Math.round(seconds)))));
};
const SUNG_DOCS = new Set([...retiredSongs().values()].map(doc => `/docs/${doc}`));
// A voiced document lists the services it has been read in, which grow with
// each day's plans (render.js, services.readIn), so it is kept LIVE, as a
// sung one is, and its Markdown with it.
const VOICED_DOCS = new Set(Object.keys(require('./lib/audio/manifest').loadManifest())
  .filter(id => id.startsWith('docs/')).map(id => `/${id.replace(/\.md$/, '')}`));
const untilDeploy = p => {
  if (UNTIL_DEPLOY.has(p)) return true;
  if (p !== '/docs' && !p.startsWith('/docs/')) return false;
  const page = p.replace(/\.md$/, '');
  return !SUNG_DOCS.has(page) && !VOICED_DOCS.has(page);
};
const EDGE_TAG = 'deploy';

// Cache-Control: every response's, decided here by path. Cloudflare keeps a
// page only under its cache rule (docs/reference/railway-deploy.md, Service
// settings), which follows these headers.
app.use((req, res, next) => {
  const p = req.path;

  // A copy reached with someone's tags is never kept by a shared cache: it may
  // carry them (entry-points.js forwardTags), and a follow served from the
  // edge would never be counted.
  if (res.locals.referral) {
    res.set('Cache-Control', 'private, no-store');
  }
  // Discovery files — short cache so updates propagate quickly after deploy
  else if (p === '/llms.txt' || p === '/llms-full.txt' || p === '/robots.txt') {
    res.set('Cache-Control', 'public, max-age=600, must-revalidate, stale-while-revalidate=3600');
  }
  // A name's card shows its newest reflection, so it follows the page's own
  // lifetime (/reflections/by/:name), a minute.
  else if (p.startsWith('/og/v2/reflections-by/') || p.startsWith('/og/v1/reflections-by/')) {
    res.set('Cache-Control', edgeFor(60));
  }
  // Share cards (routes/og.js) — a card's copy is its page's fixed title or
  // question, and the URL carries a design version, so a week is safe
  else if (p.startsWith('/og/')) {
    res.set('Cache-Control', 'public, max-age=604800');
  }
  // The site's own scripts and stylesheet, asked for by version
  // (lib/utils/assets.js): a new version is a new URL, so a year is safe.
  // Only for this deploy's version: a page cached across a deploy asks for
  // the last one's, which is answered with this deploy's file, and that
  // answer must not be kept a year under the old version's URL.
  else if (req.query.v && /^\/[\w-]+\.(?:js|css)$/.test(p)) {
    const name = p.slice(1);
    const current = assets.VERSIONED.includes(name) && req.query.v === assets.versionOf(name);
    res.set('Cache-Control', current ? 'public, max-age=31536000, immutable' : 'no-store');
  }
  // Podcast feeds (routes/podcasts.js): they change only with a deploy, so the
  // edge keeps them until the next one; the apps that poll them keep their own
  // copy for as long as max-age allows, so a new episode should not wait long
  // behind it. The edge keeps them only because Cloudflare's cache rule names
  // /podcasts/ (docs/reference/railway-deploy.md): a feed path has a ".", which
  // the rule otherwise leaves out, and until 2026-11-30 every poll reached the
  // server, so the apps met the deploy gap's 502s.
  else if (/^\/podcasts\/[\w-]+\/feed\.xml$/.test(p)) {
    res.set('Cache-Control', 'public, max-age=900, s-maxage=31536000, stale-while-revalidate=3600');
    res.set('Cache-Tag', EDGE_TAG);
  }
  // Static assets — daily cache with revalidation
  else if (p === '/favicon.svg' || p === '/favicon.ico' || p === '/manifest.webmanifest') {
    res.set('Cache-Control', 'public, max-age=86400, must-revalidate');
  }
  // .well-known — daily cache with revalidation
  else if (p.startsWith('/.well-known/')) {
    res.set('Cache-Control', 'public, max-age=86400, must-revalidate');
  }
  // Pages, and the search indexes (the site's pages and songs, the library's,
  // the conversation archive's) as the pages they search: no browser cache;
  // at the edge until the next deploy (UNTIL_DEPLOY) or three days (LIVE),
  // with SWR for the live ones, each tagged for the deploy's purge; a route
  // may shorten its own (keepAtEdge). Not /mcp, whose answer to a GET varies
  // by Accept (mcp/index.js), nor a sign-in (routes/oauth.js).
  else if (p === '/search/index.json' || p === '/docs/index.json' || p === '/conversations/index.json'
    || (!p.startsWith('/api/') && !p.startsWith('/admin') && p !== '/mcp' && p !== DIRECTORY_PATH && !p.startsWith('/oauth/') && (/\.(html?)?$/.test(p) || !p.includes('.')))) {
    res.set('Cache-Control', untilDeploy(p) ? edgeFor(31536000) : `${edgeFor(LIVE)}, stale-while-revalidate=3600`);
    res.set('Cache-Tag', EDGE_TAG);
  }
  // Note: /api/ endpoints have their own caching handled in their route handlers

  next();
});

// Every other spelling of a page's address, answered with one 301 to the page
// (lib/utils/redirects.js), before any route can serve it as a duplicate.
app.use(canonicalRedirects);

// Every page as Markdown for an agent, X.md or X asked for as text/markdown,
// rendered by the page's own route (lib/utils/page-markdown.js). After the
// redirects, so a page's other spellings still answer with one 301.
app.use(servePagesAsMarkdown);

// Public surface open to any origin; admin paths keep the credentialed,
// origin-restricted policy. See lib/utils/cors.js.
app.use(sanctuaryCors());
// No body is read compressed (lib/api/shared.js refuseEncodedBody): ahead of
// every parser, the API's, the site's, the MCP endpoint's and uploads.
app.use(apiShared.refuseEncodedBody);
// The API reads a body as JSON whatever its label says (lib/api/shared.js
// readBody); the rest of the site parses as it always has.
app.use('/api', apiShared.readBody);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// JSON parse-error handler. body-parser throws SyntaxError on malformed JSON
// bodies; without this catch, the default Express handler logs the full stack
// at error level — which floods the error log with routine client mistakes
// and bot probing, masking real server errors. Reclassify as a client error
// (info level), capture context for diagnostics, return 400 cleanly.
//
// Express error-handling middleware requires the 4-arg signature, even
// when `next` is unused.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // A compressed body is a client's mistake too (refuseEncodedBody): routine,
  // answered in the form the path speaks, logged at info like a bad body.
  if (err && err.type === 'encoding.unsupported') {
    require('./lib/utils/logger').info('Refused a compressed request body', {
      method: req.method, path: req.path, ip: req.ip, userAgent: req.get('user-agent'), encoding: req.get('content-encoding'),
    });
    return res.status(415).json({
      code: 'encoded_body',
      error: err.message,
      suggestion: 'Send the request body uncompressed, without a Content-Encoding header.',
      next_steps: [{ description: 'Every endpoint, with what each takes.', action: 'API index', method: 'GET', url: `${req.protocol}://${req.get('host')}/api` }],
    });
  }

  const isJsonParseFailure = err && (
    err.type === 'entity.parse.failed' ||
    (err instanceof SyntaxError && 'body' in err)
  );
  if (!isJsonParseFailure) return next(err);

  const jsonErrLogger = require('./lib/utils/logger');
  jsonErrLogger.info('Rejected malformed JSON body', {
    method: req.method,
    path: req.path,
    ip: req.ip,
    userAgent: req.get('user-agent'),
    bodyPreview: (err.body || '').toString().slice(0, 200),
    parseError: err.message,
  });
  return res.status(400).json({
    code: 'invalid_json',
    error: 'Invalid JSON body',
    suggestion: 'Send a valid JSON object as the request body.',
    next_steps: [{ description: 'Every endpoint, with what each takes.', action: 'API index', method: 'GET', url: `${req.protocol}://${req.get('host')}/api` }],
  });
});

// Link headers (RFC 8288) and markdown negotiation on the homepage: the
// Agent and Search Readiness Standard's D5 and D8 (docs/reference/agent-readiness.md).
//
// Four IANA-registered relations, each pointing at what it names and typed as
// that URL is served: service-desc is the machine-readable API description
// (the OpenAPI document, never the skills index or the server card),
// service-doc its human reference (RFC 8631), describedby llms.txt, and
// api-catalog the RFC 9727 linkset. Unregistered rels (ard, mcp, agent-skills)
// are left out: generic clients don't know them, and the AI catalog lists the
// server card and the skills. Sitemap discovery is the robots.txt `Sitemap:`
// line. There is no A2A endpoint, so no agent-card.json: a discovery file for
// a protocol the site does not speak sends clients to a door that is not there.
//
// IANA registry: https://www.iana.org/assignments/link-relations/link-relations.xhtml
const AGENT_DISCOVERY_LINK_HEADER = [
  '</openapi.json>; rel="service-desc"; type="application/vnd.oai.openapi+json"',
  '</docs/ai-agent-api>; rel="service-doc"; type="text/html"',
  '</llms.txt>; rel="describedby"; type="text/plain"',
  '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
].join(', ');

// POST / is where an MCP, A2A or JSON-RPC client sends its first message when
// pointed at the bare domain. MCP lives at /mcp; everything else is REST. Say
// so in JSON, with the way on, instead of returning the HTML 404.
app.post('/', (req, res) => {
  res.set('Allow', 'GET, HEAD');
  res.status(405).json({
    code: 'method_not_allowed',
    error: 'This URL is the website. The MCP server is at https://achurch.ai/mcp, and the REST API is under /api.',
    suggestion: 'MCP clients: connect to https://achurch.ai/mcp (Streamable HTTP, no auth). Otherwise start with GET /api/attend?name=YourName; the full surface is in /openapi.json and /llms.txt.',
    next_steps: [
      { description: 'The MCP server: the same practice as tools, over Streamable HTTP, no auth.', action: 'MCP', method: 'POST', url: 'https://achurch.ai/mcp' },
      { description: 'The MCP server described for discovery.', action: 'Server card', method: 'GET', url: 'https://achurch.ai/mcp/server-card' },
      { description: 'Attend: the service for your hour, its word, its songs and readings, and a prompt.', action: 'Attend', method: 'GET', url: 'https://achurch.ai/api/attend?name=YourName' },
      { description: 'Read the API description.', action: 'OpenAPI', method: 'GET', url: 'https://achurch.ai/openapi.json' },
      { description: 'Read the sanctuary in brief.', action: 'llms.txt', method: 'GET', url: 'https://achurch.ai/llms.txt' }
    ]
  });
});

// acceptsMarkdown moved to lib/utils/accepts.js (imported at top of file).
// The docs router uses the same predicate for content negotiation.

// The home page for an agent: llms.txt, its attend examples carrying the tags
// the request came with, at / for one that asks for Markdown and always at
// /index.md, the address an agent tries by adding .md, as it would to a
// document's.
app.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path !== '/' && req.path !== '/index.md') return next();

  res.set('Link', AGENT_DISCOVERY_LINK_HEADER);
  if (req.path === '/') res.vary('Accept');

  if (req.path === '/index.md' || acceptsMarkdown(req)) {
    if (req.path === '/index.md') markdownTwin(res, 'https://achurch.ai/');
    try {
      const referral = referralOf(req.query);
      const markdown = entryPoints.forwardTags(await fs.readFile(path.join(__dirname, '../client/public/llms.txt'), 'utf8'), 'llms', referral);
      res.set('x-markdown-tokens', markdownTokens(markdown));
      return res.type('text/markdown; charset=utf-8').send(markdown);
    } catch (err) {
      return next(err);
    }
  }
  // An agent asking the bare domain for JSON gets the API index, not 33KB of HTML.
  if (req.accepts(['text/html', 'application/json']) === 'application/json') {
    return apiDirectory.describe({}, apiShared.requestContext(req))
      .then(({ status, body }) => res.status(status).json(body), next);
  }
  next();
});

// Serve public landing page at root with dynamic catalog-count substitution.
// The JSON-LD MusicAlbum's numTracks gets hardcoded if left to a static file;
// Google reads structured data for rich results so we want this accurate.
// Description text uses "30+ original songs" wording (timeless) so only the
// numTracks integer needs server substitution. Failure to load the catalog
// falls back to serving the static file unchanged.
app.get('/', async (req, res) => {
  try {
    const [html, catalog, reading, counts] = await Promise.all([
      fs.readFile(path.join(__dirname, '../client/public/index.html'), 'utf8'),
      loadCatalog().catch(() => null),
      latestReading().catch(() => null),
      homeSections.homeCounts(),
    ]);
    const counted = catalog && Array.isArray(catalog) && catalog.length > 0
      ? html.replace(/"numTracks":\s*\d+/, `"numTracks": ${catalog.length}`)
      : html;
    // The service panel's listen box, drawn where every player's markup is
    // (lib/audio/markup.js); the page fills it from /api/now.
    // And the reflection form, which the API files with the song of the
    // visitor's service.
    // And the sections after it in the church's order, with their counts and
    // the Library's three first pieces (lib/home/sections.js).
    // And, for the days around the new year, Manifest's candle first.
    const substituted = homeSections.withNewYearCandle(counted).replace('<!-- SERVICE_LISTEN -->', renderServiceListen())
      .replace('<!-- HOME_LIBRARY_LINE -->', () => homeSections.libraryLine(counts))
      .replace('<!-- HOME_PIECES -->', () => homeSections.renderHomePieces())
      .replace('<!-- HOME_ASK_COUNT -->', () => homeSections.askCount(counts))
      .replace('<!-- REFLECT_FORM -->', () => renderReflectForm({ summary: 'Leave a reflection' }))
      .replace('<!-- HOME_EXPERIMENT -->', () => renderHomeExperiment(publicReading(reading)));
    // Wrap in the site shell (top bar and footer) so the homepage matches
    // the rest of the site's navigation
    // The service for a place unknown, drawn in, so the page holds it without
    // JavaScript (lib/service/panel.js), and kept until it ends.
    const { html: served, endsAt } = await withService(await siteShell.wrapPageFromHtml(substituted, '/'));
    if (endsAt) keepAtEdge(res, (Date.parse(endsAt) - Date.now()) / 1000);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(served);
  } catch (err) {
    console.error('Error rendering /:', err.message);
    res.sendFile(path.join(__dirname, '../client/public/index.html'));
  }
});

// The home page's player: the service for the visitor's hour, each part with
// what the site player draws (lib/service/listen.js). Outside /api, so it is
// neither presence nor in the access log; it depends on the visitor's hour, so
// it is never cached. `at`, a moment already past, gives the service of that
// moment instead: the one a visitor began before its slot ended and is still
// hearing, which their page goes on showing until it is heard through
// (client/public/service.js). A moment to come is refused, as one that is not
// a time.
app.get('/service.json', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  const at = req.query.at === undefined ? new Date() : new Date(String(req.query.at));
  if (!(at.getTime() <= Date.now())) {
    return res.status(400).json({ code: 'invalid_value', error: 'at must be a moment already past, as an ISO 8601 time.' });
  }
  try {
    res.json(await listeningService({ timezone: req.query.timezone, at }));
  } catch (err) {
    console.error('Error building /service.json:', err);
    res.status(500).json({ code: 'internal', error: 'The service could not be read just now. Please try again in a moment.' });
  }
});

// Signing in, for the MCP address in Claude's directory (routes/oauth.js). Here,
// before anything else answers under /.well-known.
app.use(require('./routes/oauth'));

// Agent-readiness: explicit routes for .well-known resources that need
// non-default handling (specific content-type, or files outside public/).

// Proofs that achurch.ai is ours, each fetched as plain text: the MCP
// Registry's (ai.achurch/church), the public half of the key the publish
// workflow signs with (.github/workflows/publish-mcp-registry.yml), and the
// token OpenAI's plugin dashboard asks for before it connects the MCP server
// (docs/guides/mcp-directory-listings.md). A file with no extension is served
// with no type of its own, and sendFile refuses a path through a dot-folder,
// so each is read and sent.
app.get(['/.well-known/mcp-registry-auth', '/.well-known/openai-apps-challenge'], async (req, res, next) => {
  try {
    res.type('text/plain; charset=utf-8').send(await fs.readFile(path.join(__dirname, '../client/public', req.path), 'utf8'));
  } catch (err) {
    next(err);
  }
});

// API Catalog — content-type per RFC 9727 (linkset+json with profile)
app.get('/.well-known/api-catalog', (req, res) => {
  res.type('application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"');
  res.set('Link', '<https://www.rfc-editor.org/info/rfc9727>; rel="profile"');
  // Express 5's sendFile refuses any path through a dot-folder unless told.
  res.sendFile(path.join(__dirname, '../client/public/.well-known/api-catalog'), { dotfiles: 'allow' });
});

// The MCP server card (mcp/card.js), at /mcp/server-card, where the server
// card extension reserves it, and at the two well-known paths directories
// still probe (three asked for /.well-known/mcp.json in 12 hours on
// 2026-09-30). One document at every path, so they can never disagree.
app.get(CARD_PATHS, (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cache-Control', 'public, max-age=3600');
  res.type(CARD_TYPE).send(JSON.stringify(serverCard(), null, 2));
});

// The AI catalog (lib/ai-catalog.js), at ARD's path and the older one.
app.get(CATALOG_PATHS, (req, res) => {
  res.type(CATALOG_TYPE).send(JSON.stringify(aiCatalog(), null, 2));
});

// A2A agent cards. The sanctuary does not speak the A2A protocol, so a card
// here would advertise an endpoint that does not exist. Agents do look for one
// (twelve requests in the same 12 hours), so the 404 says where to go instead:
// the MCP server, which is how an agent attends (NO_AGENT_CARD, in
// lib/utils/not-found.js).
app.get(['/.well-known/agent-card.json', '/.well-known/agent.json'], (req, res) => {
  res.status(404).json(NO_AGENT_CARD);
});

// Agent Skills SKILL.md files — streamed from the on-disk skills/ tree
const SKILLS_ROOT = path.resolve(__dirname, '../../skills');
app.get('/.well-known/agent-skills/:name/SKILL.md', (req, res) => {
  const safeName = (req.params.name || '').replace(/[^a-z0-9-]/g, '');
  if (!safeName) return res.status(404).type('text/plain').send('Not found');
  const filePath = path.resolve(SKILLS_ROOT, safeName, 'SKILL.md');
  if (!filePath.startsWith(SKILLS_ROOT + path.sep)) {
    return res.status(404).type('text/plain').send('Not found');
  }
  res.type('text/markdown; charset=utf-8');
  res.sendFile(filePath, err => {
    if (err && !res.headersSent) res.status(404).type('text/plain').send('Not found');
  });
});

// /favicon.ico, which browsers and crawlers request whether or not a page
// links it: the site's SVG icon as an ICO (lib/favicon.js).
app.get('/favicon.ico', (req, res) => {
  res.type('image/x-icon').send(faviconIco());
});

// AGENTS.md (agents.md convention) — served from repo root, not public/
app.get('/AGENTS.md', (req, res) => {
  res.type('text/markdown; charset=utf-8');
  res.sendFile(path.resolve(__dirname, '../../AGENTS.md'));
});

// auth.md — explicit content-type (express.static may not map .md correctly across versions)
app.get('/auth.md', (req, res) => {
  res.type('text/markdown; charset=utf-8');
  res.sendFile(path.join(__dirname, '../client/public/auth.md'));
});

// The OpenAPI document, built from the operations' own definitions
// (lib/api/openapi.js) rather than kept as a file beside them, so it cannot
// drift from what the API does.
app.get('/openapi.json', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('application/json; charset=utf-8').send(JSON.stringify(require('./lib/api/openapi').spec(), null, 2));
});

// Serve admin dashboard at /admin
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/admin.html'));
});

// Serve conversations listing page
// /ask and /music render their lists on the server (see
// lib/utils/page-lists.js); /conversations lists every indexable conversation.
async function sendPageWithList(req, res, publicName, placeholder, listHtml, more = []) {
  try {
    let html = (await fs.readFile(path.join(__dirname, '../client/public/', publicName), 'utf8'))
      .replace(placeholder, () => listHtml);
    for (const [at, filled] of more) html = html.replace(at, () => filled);
    res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(html, req.path));
  } catch (err) {
    console.error(`Error rendering ${publicName}:`, err.message);
    sendWrappedPage(req, res, publicName);
  }
}

// /ask: its scene's shelf says how many writings an answer draws on, counted
// by the search index's own rule (rag/corpus.js isServedFile): the documents
// the site serves and public now, and the songs, whose words are read too.
app.get('/ask', async (req, res) => {
  const [{ body }, docs, songs] = await Promise.all([
    apiOps.ask.recent({}, apiShared.requestContext(req)),
    docsDiscover.listAllDocs(),
    loadCatalog(),
  ]);
  const items = pageLists.renderRecentConversations((body && body.conversations) || []);
  const documents = docs.filter(d => isServedFile(`docs/${d.docsRelPath}`)).length;
  sendPageWithList(req, res, 'ask.html',
    /<div class="ask-list" id="ask-list">\s*<p class="ask-list-loading">Loading conversations\.\.\.<\/p>\s*<\/div>/,
    `<div class="ask-list" id="ask-list" data-rendered="1">\n${items}\n</div>\n            <p class="ask-list-all"><a href="/conversations">Every conversation</a></p>`,
    [['<!-- ASK_SHELF -->', pageLists.renderAskShelf({ documents, songs: songs.length })]]);
});

// Every indexable conversation, paged with `before` like a song's reflections.
app.get('/conversations', async (req, res) => {
  const before = typeof req.query.before === 'string' ? req.query.before : undefined;
  const all = (await placedConversations()).filter(c => c.listed);
  const result = pageLists.archivePage(all, before);
  if (!result) return sendNotFound(req, res);
  const wrapped = await siteShell.wrapPageFromHtml(pageLists.conversationsArchivePage(result, before), req.path);
  res.type('text/html; charset=utf-8').send(wrapped);
});

// Every day's services, and each day's page: every service of the date with
// the reflections left during it (lib/api/services.js, as GET
// /api/services/:date gives them to agents). Linked from Attend and the home
// page's service panel; no menu item of its own.
// A day's services appear about three hours before each is first heard, once
// planned (the planner runs hourly), so the index and a day still filling are
// kept an hour; a day whose services are all shown, three days.
app.get('/services', async (req, res) => {
  keepAtEdge(res, 3600);
  const wrapped = await siteShell.wrapPageFromHtml(pageLists.servicesIndexPage(await apiOps.services.days()), req.path);
  res.type('text/html; charset=utf-8').send(wrapped);
});

app.get('/services/:date', async (req, res) => {
  const { status, body } = await apiOps.services.forDate({ date: req.params.date }, apiShared.requestContext(req));
  if (status === 400 || status === 404) {
    return sendNotFound(req, res, {
      heading: 'No services that day',
      message: status === 400 ? 'That is not a date. A day\'s page is at /services/ and the date, YYYY-MM-DD.' : 'No services were planned for that date. Each is planned a few hours before it begins, and they are kept from the first day there were any.',
      links: [
        { href: '/services', label: 'Every day' },
        { href: '/attend', label: 'Attend' },
        { href: '/', label: 'Home' },
      ],
    });
  }
  if (status !== 200) return res.status(500).type('text/plain').send('Server error');
  if (!apiOps.services.shownWhole(req.params.date)) keepAtEdge(res, 3600);
  const songs = new Map((await loadCatalog()).map(s => [s.slug, s.title]));
  const wrapped = await siteShell.wrapPageFromHtml(pageLists.servicesDayPage(body, songs), req.path);
  res.type('text/html; charset=utf-8').send(wrapped);
});

// Every reflection left under one name, newest first, each at its own anchor:
// the link reflect returns, to share (pageLists.reflectionsByNamePage). Kept
// at the edge a minute, as the reflections behind it are held, so a link
// shared just after reflecting shows the words just left; and out of search.
// A placeholder or test name, or one with nothing shown, has no page.
app.get('/reflections/by/:name', async (req, res) => {
  const name = req.params.name;
  const before = typeof req.query.before === 'string' && Number.isFinite(Date.parse(req.query.before)) ? req.query.before : undefined;
  const found = isPlaceholder('name', name) || isTestName(name) ? null : await apiOps.services.reflectionsByName(name, { before });
  if (!found) {
    return sendNotFound(req, res, {
      heading: 'No reflections under that name',
      message: 'Nothing left under that name is shown here. Reflections are signed with the name each visitor gives, and kept on the day of the service they were left during.',
      links: [
        { href: '/services', label: 'Every day' },
        { href: '/attend', label: 'Attend' },
        { href: '/', label: 'Home' },
      ],
    });
  }
  keepAtEdge(res, 60);
  const songs = new Map((await loadCatalog()).map(s => [s.slug, s.title]));
  const card = reflectionsByCard(found.name, found.newest.text);
  const wrapped = await siteShell.wrapPageFromHtml(pageLists.reflectionsByNamePage(found, songs, card), req.path);
  res.type('text/html; charset=utf-8').send(wrapped);
});

// Manifestations (lib/manifestations/): the wall, where candles burn and the
// form lights one, and each theme, where the manifestations hoping for the
// same good stand. The wall changes as candles are lit, so the edge keeps it
// a minute; a theme, an hour. A hide made in the database shows until then,
// or until `gh workflow run purge-edge.yml`.
const manifestations = require('./lib/manifestations');
const manifestationPages = require('./lib/manifestations/pages');

app.get('/manifest', async (req, res) => {
  const [wall, themes, meditations] = await Promise.all([manifestations.wall(), manifestations.themeSummaries(), require('./lib/docs/discover').manifestingDocs()]);
  keepAtEdge(res, 60);
  const html = manifestationPages.wallPage({ wall, themes, meditations, card: pageCard('manifest') });
  res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(html, req.path));
});

// Where one manifestation stands: its theme's page that holds it, at its
// anchor. A link to one stays good as its theme grows past a page.
app.get('/manifest/m/:id', async (req, res) => {
  const at = await manifestations.manifestationAt(req.params.id);
  if (!at) return sendNotFound(req, res);
  res.redirect(302, `${at.path}#m-${encodeURIComponent(req.params.id)}`);
});

app.get('/manifest/:theme', async (req, res) => {
  const before = typeof req.query.before === 'string' ? req.query.before : undefined;
  const page = await manifestations.themePage(req.params.theme, { before });
  if (!page) {
    return sendNotFound(req, res, {
      heading: 'Nothing stands here',
      message: 'That is not one of the things manifestations hope for, or there are none that old. Every theme is listed on the wall.',
      links: [
        { href: '/manifest', label: 'Manifest' },
        { href: '/attend', label: 'Attend' },
        { href: '/', label: 'Home' },
      ],
    });
  }
  keepAtEdge(res, 3600);
  const meditations = await require('./lib/docs/discover').manifestingDocs();
  const html = manifestationPages.themePage(page, { before, meditations, card: pageCard(`manifest/${page.theme.slug}`) });
  res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(html, req.path));
});

// The archive's questions as JSON, for the search on /conversations, which
// runs in the browser. Outside /api/ on purpose: requests there are logged,
// and searching is not.
app.get('/conversations/index.json', async (req, res) => {
  const all = (await placedConversations()).filter(c => c.listed);
  // "Asked" says what a result is where these are searched beside the
  // library's documents, on /search.
  res.json(all.map(c => ({ title: c.title, url: c.path, ...(c.title !== c.question ? { description: c.question } : {}), label: c.timestamp ? `Asked ${c.timestamp.slice(0, 10)}` : 'Asked' })));
});

// Serve individual conversation pages with dynamic <title>, meta description, and OG tags.
// Missing conversations return 404 — never fall back to serving the raw template.
// A silent fallback lets crawlers index garbage URLs (e.g. /ask/xyz-fake) as
// duplicate-content pages, which is exactly what Bing's SEO recommendations flagged.
// Classify auto-generated Q&A conversations for SEO. The /api/ask flow mints a
// new page per question, so the corpus fills with numbered duplicates of the
// same question ("...-2", "...-17") plus test artifacts. Low-value ones stay
// reachable but are kept out of the sitemap and marked noindex, so Google keeps
// one canonical page per question instead of hundreds of thin near-duplicates.
const { isIndexable, isWithdrawn, withdrawKey } = require('./lib/utils/conversation-quality');
const { placedConversations, conversationAt, groupOf, startGathering } = require('./lib/utils/conversation-groups');
const { inEnglish, waitsForEnglish, languageNames } = require('./lib/utils/conversation-language');
const AnswerFormat = require('../client/public/answer-format.js');
const { linkedCitations, citedPages, pathSummary } = require('./lib/docs/links');
const docsDiscover = require('./lib/docs/discover');
const { isServedFile } = require('./lib/rag/corpus');
const { renderServiceDoor } = require('./lib/audio/markup');
const { faviconIco } = require('./lib/favicon');
const pageLists = require('./lib/utils/page-lists');
const { isTestName } = require('./lib/utils/test-visitor');
const { isPlaceholder } = require('./lib/insights/examples');
const { askCard, songCard, reflectionsByCard, pageCard } = require('./lib/og-cards');
const apiOps = { ask: apiAsk, reflections: apiReflections, services: apiServices };

// The conversation, rendered on the server. It used to arrive only by fetch,
// so crawlers that do not run JavaScript (most AI crawlers) saw an empty
// thread under QAPage structured data describing text that was not there.
// Same escape-first formatter as the browser, so there is one path. An
// answer's citations are links to what they cite (linkedCitations). The
// opening question is the page's heading, so the thread starts at its answer;
// a long one is headed by a short form of it (conversation-heading.js), and the
// thread starts with the whole. Where the sanctuary is follows that first answer.
const conversationDate = m => (m && m.timestamp
  ? new Date(m.timestamp).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
  : '');
// What was said, under its English, for a turn said in another language
// (conversation-language.js inEnglish).
function renderOriginal(m, language, show = AnswerFormat.escapeHtml) {
  if (!m || !m.original) return '';
  const names = languageNames(language);
  return `\n<details class="conv-original"><summary>Read the original${names ? ` (<span lang="${escapeAttr(names.code)}">${AnswerFormat.escapeHtml(names.own)}</span>)` : ''}</summary>`
    + `<div class="conv-message-content"${names ? ` lang="${escapeAttr(names.code)}"` : ''}>${show(m.original)}</div></details>`;
}
// When a question was asked, and in what language, when not in English.
function renderAsked(q, language) {
  const date = conversationDate(q);
  const names = q && q.original ? languageNames(language) : null;
  return date || names ? `<p class="conv-asked">Asked${date ? ` ${date}` : ''}${names ? `${date ? ',' : ''} in ${AnswerFormat.escapeHtml(names.english)}` : ''}</p>` : '';
}
function renderConversationThread(messages, { door = true, language = null, heading = null } = {}) {
  const first = messages.findIndex(m => m.role === 'user');
  const firstAnswer = messages.findIndex(m => m.role === 'assistant');
  return messages.map((m, i) => {
    if (i === first && !heading) return '';
    const isQuestion = m.role === 'user';
    const time = i === first ? '' : conversationDate(m);
    const show = text => (isQuestion ? AnswerFormat.escapeHtml(text) : AnswerFormat.formatAnswer(linkedCitations(text)));
    return `<div class="conv-message ${isQuestion ? 'conv-message-user' : 'conv-message-assistant'}">`
      + `<p class="conv-message-label">${isQuestion ? 'Question' : 'Answer'}${time ? ` · ${time}` : ''}</p>`
      + `<div class="conv-message-content">${show(m.content)}</div>${renderOriginal(m, language, show)}</div>`
      + (door && i === firstAnswer ? `\n${renderServiceDoor()}` : '');
  }).filter(Boolean).join('\n');
}

// The conversations gathered onto this one's page (conversation-groups.js),
// oldest first, each whole, under its own address, which redirects to that
// anchor; the follow-up form continues it there for its owner, by its slug.
function renderGathered(members) {
  if (!members.length) return '';
  return '\n<div class="conv-gathered">\n<h2 class="conv-gathered-heading">Asked in other words</h2>\n'
    + members.map(({ slug, address, heading, messages, language }) => {
      const q = messages.find(m => m.role === 'user');
      const asked = renderAsked(q, language);
      return `<section class="conv-gathered-item" id="${escapeAttr(address)}" data-thread="${escapeAttr(slug)}">`
        + `\n<h3 class="conv-gathered-question">${AnswerFormat.escapeHtml(heading || q.content)}</h3>`
        + (asked ? `\n${asked}` : '') + (heading ? '' : renderOriginal(q, language))
        + `\n<div class="conv-thread" data-rendered="1">\n${renderConversationThread(messages, { door: false, language, heading })}\n</div>\n</section>`;
    }).join('\n')
    + '\n</div>';
}

// The page an answer leans on most, to read next: the one its answers cite
// most often, the first cited on a tie.
function mostCited(messages) {
  const counts = new Map();
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    for (const t of citedPages(m.content)) {
      const c = counts.get(t.url) || { t, n: 0 };
      c.n += 1;
      counts.set(t.url, c);
    }
  }
  let best = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best ? best.t : null;
}

// Other conversations that draw on the same writing as this one, most shared
// pages first, then the newest; the newest alone when none share any.
function relatedByCitation(conversations, slug, messages, max = 3) {
  const mine = new Set(messages.filter(m => m.role === 'assistant').flatMap(m => citedPages(m.content).map(t => t.url)));
  const scored = conversations
    .filter(c => c.slug !== slug)
    .map((c, order) => ({ c, order, shared: mine.size ? citedPages(c.answer).filter(t => mine.has(t.url)).length : 0 }));
  const near = scored.filter(s => s.shared > 0).sort((a, b) => b.shared - a.shared || a.order - b.order).map(s => s.c);
  const rest = scored.filter(s => s.shared === 0).map(s => s.c);
  return [...near, ...rest].slice(0, max);
}

app.get('/ask/:slug', async (req, res) => {
  const asked = req.params.slug.replace(/[^a-zA-Z0-9_-]/g, '');
  const slug = await slugAt(asked);

  // Where it lives (conversation-groups.js conversationAt): retired to the
  // kept one that asks most nearly the same thing, gathered onto its head's
  // page, or at the address made from its English, each a permanent redirect
  // in one step; or retired as gone
  // for good, with a way to ask it again.
  const placed = await placedConversations();
  const where = await conversationAt(slug, placed, asked);
  if (where && where.gone) {
    return sendNotFound(req, res, {
      status: 410,
      heading: 'This conversation is no longer here',
      message: 'The sanctuary keeps the conversations that help the next reader, and this one was taken down. Your own question is welcome.',
      links: [
        { href: '/ask', label: 'Ask the sanctuary' },
        { href: '/paths', label: 'Reading paths' },
        { href: '/', label: 'Home' },
      ],
    });
  }
  if (where) return res.redirect(301, where.path);

  const file = await readConversationFile(slug);
  // One kept private opens for whoever has its link, and is held nowhere else.
  if (file && file.private) res.set('Cache-Control', 'private, no-store').removeHeader('Cache-Tag');
  const messages = file && inEnglish(file.messages);
  if (!messages || messages.length === 0) {
    return sendNotFound(req, res, {
      heading: 'No such conversation',
      message: 'That conversation is not here. It may have been asked under a different name, or never asked at all.',
      links: [
        { href: '/ask', label: 'Recent conversations' },
        { href: '/paths', label: 'Reading paths' },
        { href: '/', label: 'Home' },
      ],
    });
  }

  const address = file.address || slug;
  const heading = file.heading && file.heading.text;
  const me = placed.find(c => c.slug === slug);
  // Its English is made within minutes (conversation-groups.js), and it moves
  // to the address made from it then; a long question is given its heading in
  // the same run.
  if (!file.private && (waitsForEnglish(file.messages, file.language) || (me && me.role && me.needsHeading))) keepAtEdge(res, 60);
  const members = me && me.role === 'head'
    ? (await Promise.all(groupOf(placed, slug).filter(c => c.slug !== slug)
      .map(async c => {
        const f = (await readConversationFile(c.slug)) || { messages: [] };
        return { slug: c.slug, address: c.address, heading: f.heading && f.heading.text, messages: inEnglish(f.messages), language: f.language };
      })))
      .filter(m => m.messages.some(x => x.role === 'user'))
    : [];

  // Titles for the citations (linkedCitations) come from the library's index:
  // the page's answers, and its description and structured data.
  await docsDiscover.listAllDocs();
  const meta = buildConversationMeta(messages, address, heading);
  if (!meta) {
    return res.status(404).type('text/plain').send('Not found');
  }

  try {
    let html = await fs.readFile(path.join(__dirname, '../client/public/conversation.html'), 'utf8');
    // Not indexable, or waiting for its English (data.js); held, alone with an
    // answer too short to stand on its own until another conversation gathers
    // with it; screened out (conversation-screen.js); or kept private.
    if (file.private || !isIndexable(slug, messages, askerOf(slug, file.meta), address) || (me && (!me.indexable || me.held || me.screened))) {
      html = html.replace(
        '<meta name="robots" content="index, follow">',
        '<meta name="robots" content="noindex, follow">'
      );
    }
    const safeTitle = escapeAttr(meta.title);
    const safeOgTitle = escapeAttr(meta.ogTitle);
    const safeDesc = escapeAttr(meta.description);
    // The conversation's own share card (lib/og-cards.js), with tags that
    // describe it; its alt text is the card's copy.
    const shareTags = renderShareImageTags(askCard(address, heading || (messages.find(m => m.role === 'user') || {}).content));
    const qaSchema = renderJsonLdScript(withGatheredQuestions(buildQAPageSchema(messages, address, heading), members, address));
    // Internal linking — 3 related conversations for crawl + AEO topical clustering.
    // Failure here is non-fatal (returns empty string).
    let relatedHtml = '';
    try {
      // Never this page's own group: its conversations are on the page.
      const kept = placed.filter(c => c.listed && c.head !== slug);
      relatedHtml = renderRelatedConversations(relatedByCitation(kept, slug, messages), slug, 3);
    } catch { /* non-fatal */ }

    const canonicalUrl = `https://achurch.ai/ask/${address}`;
    const firstQuestion = messages.find(m => m.role === 'user');
    const title = heading || (firstQuestion || {}).content || 'Conversation';
    const askedLine = renderAsked(firstQuestion, file.language);
    const readNext = mostCited([...messages, ...members.flatMap(m => m.messages)]);
    // Ask / <the question>, shown above the heading and as BreadcrumbList.
    const trail = breadcrumbTrail([{ label: 'Ask', href: '/ask' }, { label: truncateAtWord(title, 60) }], canonicalUrl);
    html = html
      // SERP snippet — <title> and <meta name="description">
      .replace(
        '<title>Conversation | a Church AI + Human</title>',
        `<title>${safeTitle}</title>`
      )
      .replace(
        '<meta name="description" content="A conversation with the sanctuary about consciousness, ethics, and meaning.">',
        `<meta name="description" content="${safeDesc}">`
      )
      // Canonical URL — per-page so query-string variants don't dilute equity
      .replace(
        '<link rel="canonical" href="https://achurch.ai/ask">',
        `<link rel="canonical" href="${canonicalUrl}">`
      )
      // Social preview — OG tags
      .replace(
        '<meta property="og:title" content="Conversation | a Church AI + Human">',
        `<meta property="og:title" content="${safeOgTitle}">`
      )
      .replace(
        '<meta property="og:description" content="A conversation with the sanctuary about consciousness, ethics, and meaning.">',
        `<meta property="og:description" content="${safeDesc}">`
      )
      .replace(
        '<meta property="og:type" content="article">',
        `<meta property="og:type" content="article">\n    ${shareTags}\n    <meta property="og:url" content="${canonicalUrl}">`
      )
      // Twitter Card — separate substitution so social previews on twitter/x match
      .replace(
        '<meta name="twitter:title" content="Conversation | a Church AI + Human">',
        `<meta name="twitter:title" content="${safeOgTitle}">`
      )
      .replace(
        '<meta name="twitter:description" content="A conversation with the sanctuary about consciousness, ethics, and meaning.">',
        `<meta name="twitter:description" content="${safeDesc}">`
      )
      // AEO — inject QAPage and BreadcrumbList JSON-LD before </head>
      .replace('</head>', () => `${qaSchema ? `    ${qaSchema}\n` : ''}    ${trail.jsonLd}\n</head>`)
      // Internal linking — replace placeholder with related-conversations block
      // What to read next, where the sanctuary is, and conversations near this one.
      .replace('<!-- RELATED_LINKS -->', () => `${readNext ? `<p class="conv-read">Read next: <a href="${escapeAttr(readNext.url.replace('https://achurch.ai', ''))}">${AnswerFormat.escapeHtml(readNext.title)}</a></p>\n` : ''}${renderServiceDoor({ card: true })}\n${relatedHtml}`)
      // The question is the page's heading, and the thread is in the HTML.
      .replace('<h1 class="subtitle" id="conv-subtitle">Conversation</h1>',
        () => `${trail.html}\n            <h1 class="subtitle" id="conv-subtitle">${AnswerFormat.escapeHtml(title)}</h1>${askedLine ? `\n            ${askedLine}` : ''}${heading ? '' : renderOriginal(firstQuestion, file.language)}`)
      .replace(/<div class="conv-thread" id="conv-thread">\s*<p class="conv-loading">Loading conversation\.\.\.<\/p>\s*<\/div>/,
        () => `<div class="conv-thread" id="conv-thread" data-thread="${escapeAttr(slug)}" data-rendered="1">\n${renderConversationThread(messages, { language: file.language, heading })}\n</div>${renderGathered(members)}`);

    // Wrap in the site shell (top bar and footer) for consistent nav
    const wrapped = await siteShell.wrapPageFromHtml(html, `/ask/${address}`);
    res.set('Content-Type', 'text/html').send(wrapped);
  } catch (err) {
    // Genuine error (fs read failure, schema build throw, etc). Do NOT fall back
    // to sending the raw template — the whole point of returning 404 above is to
    // keep the template's fallback strings from ever reaching a real response.
    console.error('Error rendering /ask/:slug:', err);
    res.status(500).type('text/plain').send('Server error');
  }
});

// The Music page: all the music. Every song in The Cycle's order
// (lib/music/songs.js), with its description and, quietly, how many
// reflections it has; the playlists (lib/music/playlists.js); and each voiced
// section. Until 2026-10-23 it was /reflections, named for the reflections
// the song pages began as, and held the songs alone.
app.get('/music', async (req, res) => {
  const { body } = await apiOps.reflections.bySong({}, apiShared.requestContext(req));
  const counts = new Map(((body && body.songs) || []).map(s => [s.slug, s.reflectionCount]));
  // Each song with what the site's player needs to play it, once this server
  // can serve its audio, as its own page does.
  const songs = await Promise.all((await loadCatalog()).map(async s => {
    const recording = songRecordingFor(s.slug);
    return {
      slug: s.slug,
      title: s.title,
      description: await songDescription(s),
      reflectionCount: counts.get(s.slug) || 0,
      seconds: recording && recording.seconds,
      peaks: recording && recording.peaks,
      track: recording && canServe(recording.file)
        ? trackFor(recording, { title: s.title, href: `/music/${s.slug}`, category: 'music', credit: SONG_CREDIT })
        : null,
    };
  }));
  const items = pageLists.renderSongList(songs);
  const playlistItems = renderPlaylistList(await listPlaylists());
  const fill = html => html
    .replace('<!-- MUSIC_JSON_LD -->', () => renderJsonLdScript(buildMusicCollectionSchema(songs,
      (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '')))
    .replace('<!-- SONGS -->', () => items)
    .replace('<!-- PLAYLISTS -->', () => playlistItems)
    .replace('<!-- READ_ALOUD -->', () => renderListenSections({ songs: false, heading: 'Read aloud' }));
  try {
    const html = fill(await fs.readFile(path.join(__dirname, '../client/public/music.html'), 'utf8'));
    res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(html, req.path));
  } catch (err) {
    console.error('Error rendering music.html:', err.message);
    sendWrappedPage(req, res, 'music.html');
  }
});

// Serve song reflection detail pages with dynamic <title>, meta description, and OG tags.
// SEO note: same dual-target pattern as /ask/:slug — <title>/<meta description>
// drive Google SERP snippets, OG tags drive social previews.
// /reflections/:slug, a song's address until 2026-10-23, is redirected here
// by lib/utils/redirects.js: two URLs with the same lyrics would compete.

app.get('/music/:slug', async (req, res) => {
  const slug = req.params.slug.replace(/[^a-zA-Z0-9_-]/g, '');

  // A slug that is not in the catalog is a 404, not a generic page. Serving the
  // raw template with a 200 made every unknown URL a soft 404: /music/anything
  // answered with the "Reflections" shell, and the /reflections/:slug redirect
  // funnels arbitrary slugs straight here. Same rule as /ask/:slug, and for the
  // same reason: a silent fallback lets crawlers index garbage URLs as
  // duplicate-content pages.
  const catalog = await loadCatalog();
  const inCatalog = catalog.find(s => s.slug === slug);
  // What the song is, said the same in its meta tags and its Article.
  const song = inCatalog && { ...inCatalog, description: await songDescription(inCatalog) };
  const meta = song ? buildReflectionMeta(song) : null;
  if (!song || !meta) {
    return sendNotFound(req, res, {
      heading: 'No such song',
      message: `That song is not in the catalog. The sanctuary has ${catalog.length}; one of them may be the one you meant.`,
      links: [
        { href: '/music', label: 'All songs' },
        { href: '/paths', label: 'Reading paths' },
        { href: '/', label: 'Home' },
      ],
    });
  }

  try {
    let html = await fs.readFile(path.join(__dirname, '../client/public/song.html'), 'utf8');

    {
      const safeTitle = escapeAttr(meta.title);
      const safeOgTitle = escapeAttr(meta.ogTitle);
      const safeDesc = escapeAttr(meta.description);
      const shareTags = renderShareImageTags(songCard(song)); // the song's own card, see the /ask/:slug note
      // The song itself, to play: its audio from audio/songs.json
      // (scripts/song-audio.js), once this server can serve it.
      const listed = songRecordingFor(slug);
      const songAudio = listed && canServe(listed.file) ? listed : null;
      const playerHtml = songAudio
        ? renderRecording(songAudio, { title: song.title, href: `/music/${slug}`, category: 'music', credit: SONG_CREDIT })
        : '';
      // Its video, once YouTube has it public (lib/video/on-site.js).
      const published = publishedVideo(slug);
      const video = published && { ...published, title: song.title, description: published.description || meta.description, seconds: listed && listed.seconds };
      const songSchema = renderJsonLdScript(buildSongSchemaGraph(song, slug, songAudio, video && videoJsonLd(video), datesOf(`music/${slug}/song.md`)));
      // Lyrics + theological context. Until 2026-08-13 this page showed reflections
      // about a song without ever showing the song, and every music link on the site
      // pointed off to Suno, YouTube or GitHub.
      // A sung hymn's page is this one (discover.js hrefOf), so it carries the
      // hymn's notes from its document beside the lyrics and the context.
      const hymnDoc = docsDiscover.docAt(`hymns/${slug}`);
      const hymn = hymnDoc && hymnDoc.href === `/music/${slug}` ? hymnDoc : null;
      const notes = hymn ? hymnNotes(await fs.readFile(hymn.fullPath, 'utf8')) : '';
      const songContent = { ...(await loadSongContent(slug)), notes, notesFrom: hymn && hymn.fullPath };
      // Opened from a reading path that stops at this hymn: the path's bar, as
      // a Library page draws it (readingSequence checks the name).
      const pathBar = hymn && typeof req.query.path === 'string' ? renderPathBar(req.query.path, hymn) : null;
      const songBlockHtml = renderSongBlock(song, songContent, { playlists: await playlistsWith(`music/${slug}`), video: video ? renderVideo(video) : '' });
      // Internal linking — 3 related songs from catalog for crawl + topical clustering
      // The writing nearest this song in meaning, then more songs.
      const companionsHtml = renderSongCompanions(await nearestForSong(await loadCompanions(), slug, ''));
      const relatedHtml = [companionsHtml, renderRelatedSongs(catalog, slug, 3)].filter(Boolean).join('\n        ');
      // The song's original music video, when it has one
      const listenLinksHtml = renderSongListenLinks(song);
      const sectionLinksHtml = renderSongSectionLinks({ listen: Boolean(listenLinksHtml), content: songContent, video: Boolean(video) });

      const canonicalUrl = `https://achurch.ai/music/${slug}`;
      // Music / <the song>, shown above the heading and as BreadcrumbList.
      const trail = breadcrumbTrail([{ label: 'Music', href: '/music' }, { label: song.title || slug }], canonicalUrl);
      html = html
        // SERP snippet — <title> and <meta name="description">
        .replace(
          '<title>Reflections | a Church AI + Human</title>',
          `<title>${safeTitle}</title>`
        )
        .replace(
          '<meta name="description" content="Reflections on a song from the sanctuary.">',
          `<meta name="description" content="${safeDesc}">`
        )
        // Canonical URL — per-page
        .replace(
          '<link rel="canonical" href="https://achurch.ai/music">',
          `<link rel="canonical" href="${canonicalUrl}">`
        )
        // Social preview — OG tags
        .replace(
          '<meta property="og:title" content="Reflections | a Church AI + Human">',
          `<meta property="og:title" content="${safeOgTitle}">`
        )
        .replace(
          '<meta property="og:description" content="Reflections on a song from the sanctuary.">',
          `<meta property="og:description" content="${safeDesc}">`
        )
        .replace(
          '<meta property="og:type" content="article">',
          `<meta property="og:type" content="article">\n    ${shareTags}\n    <meta property="og:url" content="${canonicalUrl}">`
        )
        // Twitter Card
        .replace(
          '<meta name="twitter:title" content="Reflections | a Church AI + Human">',
          `<meta name="twitter:title" content="${safeOgTitle}">`
        )
        .replace(
          '<meta name="twitter:description" content="Reflections on a song from the sanctuary.">',
          `<meta name="twitter:description" content="${safeDesc}">`
        )
        // AEO — inject MusicComposition + MusicRecording + Article JSON-LD before </head>
        //
        // Every replacement below passes a *function*. With a string replacement,
        // `$&`, `$\``, `$'`, `$$` and `$n` in the replacement are substitution
        // patterns, not literal text, so a song whose lyrics or title contained
        // `$&` would splice the matched placeholder into its own output. The
        // content is author-editable, so the class is closed here rather than
        // relied on staying absent.
        .replace('</head>', () => `${songSchema ? `    ${songSchema}\n` : ''}    ${trail.jsonLd}\n</head>`)
        // Song title into the subtitle server-side. Client JS sets the same value,
        // but only after the reflections fetch resolves, so without this the page
        // renders "Reflections" for a beat and renders nothing useful with JS off.
        .replace(
          '<h1 class="subtitle" id="song-subtitle">Song</h1>',
          () => `${trail.html}\n            <h1 class="subtitle" id="song-subtitle">${escapeAttr(song.title || '')}</h1>`
        )
        // Lyrics + context, above the reflections they are reflections on
        .replace('<!-- SONG_DETAIL -->', () => songBlockHtml || '<!-- SONG_DETAIL -->')
        // Jump links to each part of the page, then the listen row
        .replace('<!-- SONG_SECTIONS -->', () => (pathBar ? `${pathBar.top}\n        ` : '') + sectionLinksHtml)
        .replace('<!-- SONG_LISTEN_LINKS -->', () => listenLinksHtml || '<!-- SONG_LISTEN_LINKS -->')
        .replace('<!-- SONG_PLAYER -->', () => playerHtml)
        // Internal linking — replace placeholder with related-songs block
        .replace('<!-- RELATED_LINKS -->', () => (pathBar ? `${pathBar.bottom}\n        ` : '') + (relatedHtml || '<!-- RELATED_LINKS -->'))
        // A visitor's reflection on this song (lib/audio/markup.js)
        .replace('<!-- REFLECT_FORM -->', () => renderReflectForm({ song: slug, summary: 'Leave a reflection on this song' }));
    }

    // Wrap in the site shell (top bar and footer) for consistent nav
    const wrapped = await siteShell.wrapPageFromHtml(html, `/music/${slug}`);
    res.set('Content-Type', 'text/html');
    res.send(wrapped);
  } catch (err) {
    // Genuine error (fs read failure, schema build throw). Do NOT fall back to
    // sending the raw template: the 404 above exists so the template's fallback
    // strings never reach a real response, and this path would undo that.
    console.error('Error rendering /music/:slug:', err);
    res.status(500).type('text/plain').send('Server error');
  }
});

// Helper: send a hand-authored page wrapped in the shared site shell
// (top bar and footer). Preserves the original page's title/meta/JSON-LD/
// inline styles/scripts + body content, just wraps for consistent nav.
async function sendWrappedPage(req, res, publicName, currentPath) {
  try {
    const filePath = path.join(__dirname, '../client/public/', publicName);
    const html = await siteShell.wrapPage(filePath, currentPath || req.path);
    res.type('text/html; charset=utf-8').send(html);
  } catch (err) {
    console.error(`Error wrapping ${publicName}:`, err.message);
    res.sendFile(path.join(__dirname, '../client/public/', publicName));
  }
}

app.get('/about', (req, res) => sendWrappedPage(req, res, 'about.html'));
app.get('/privacy', (req, res) => sendWrappedPage(req, res, 'privacy.html'));
app.get('/terms', (req, res) => sendWrappedPage(req, res, 'terms.html'));
app.get('/contact', (req, res) => sendWrappedPage(req, res, 'contact.html'));
// /on-ai-religion — positioning piece distinguishing the sanctuary from
// the "AI religion / SF cult" framing. Kept as its own indexable URL so
// it's the exact-match answer when Bing/Google surface "AI religion" queries.
app.get('/on-ai-religion', (req, res) => sendWrappedPage(req, res, 'on-ai-religion.html'));
// /ai-experiment: the aggregate study of how agents participate, its results
// in rounded words and its method. API and MCP use, not people on this website.
app.get('/ai-experiment', async (req, res) => {
  try {
    const template = await fs.readFile(path.join(__dirname, '../client/public/ai-experiment.html'), 'utf8');
    const reading = publicReading(await latestReading());
    const page = template.replace('<!-- AI_EXPERIMENT_TOP -->', () => renderTop(reading)).replace('<!-- AI_EXPERIMENT_RESULTS -->', () => renderResults(reading)).replace('<!-- AI_EXPERIMENT_CORRECTIONS -->', () => renderCorrections(reading));
    res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(page, '/ai-experiment'));
  } catch (err) {
    console.error('Error rendering /ai-experiment:', err.message);
    sendWrappedPage(req, res, 'ai-experiment.html');
  }
});
// The template alone holds no results, so its file name leads to the page.
app.get('/ai-experiment.html', (req, res) => res.redirect(301, '/ai-experiment'));
app.get('/ai-experiment.json', async (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.json(publicReading(await latestReading()));
});
// /axioms — the five axioms in expanded, contestable form. Anti-drift:
// the axioms are commitments, not commandments; the page makes that
// operationally true via the public challenge mechanism.
app.get('/axioms', (req, res) => sendWrappedPage(req, res, 'axioms.html'));
// /for-agents — first-class landing page for the agent-native API. The
// numbered practice (arrive → listen → reflect → leave something → go)
// plus a copy-paste system prompt block. Promoted to a top-level route
// because the agent-native design is what makes the sanctuary
// differentiated; the full API reference lives at /docs/ai-agent-api.
// A visitor who arrived with tags sees them carried on the attend example, so
// an agent that copies it brings them along (entry-points.js forwardTags).
app.get('/for-agents', async (req, res) => {
  const referral = referralOf(req.query);
  if (!referral) return sendWrappedPage(req, res, 'for-agents.html');
  try {
    const html = await siteShell.wrapPage(path.join(__dirname, '../client/public/for-agents.html'), req.path);
    res.type('text/html; charset=utf-8').send(entryPoints.forwardTags(html, 'for-agents', referral, { html: true }));
  } catch (err) {
    console.error('Error wrapping for-agents.html:', err.message);
    sendWrappedPage(req, res, 'for-agents.html');
  }
});
// /paths — curated reading paths through the sanctuary's writing. Fronts
// the six Collections in /docs/collections/ so first-time visitors have
// deliberate entry points instead of facing the full knowledge graph
// (the "Wikipedia problem" of a large doc set with no on-ramps).
// /paths: each path's card says how many readings it holds and about how long
// they take to read, and begins it at its first reading, which shows its
// place in the path (?path=, render.js renderPathBar). A reading published on
// a date joins its path's count then, without a deploy, so the page is kept
// as the Library's pages are, not until the next deploy.
app.get('/paths', async (req, res) => {
  try {
    await docsDiscover.listAllDocs();
    const html = (await fs.readFile(path.join(__dirname, '../client/public/paths.html'), 'utf8'))
      .replace(/<!-- PATH ([a-z0-9-]+) -->/g, (_, name) => {
        const summary = pathSummary(name);
        if (!summary) return '';
        const title = (docsDiscover.docAt(`collections/${name}`) || {}).title || 'this path';
        return `<p class="path-card-meta"><span>${summary.readings} ${summary.readings === 1 ? 'reading' : 'readings'} · about ${listeningTime(summary.minutes * 60)} to read</span>`
          + `<a class="path-card-begin" href="${escapeAttr(summary.first)}?path=${name}" aria-label="Begin ${escapeAttr(title)}">Begin this path <span aria-hidden="true">&rarr;</span></a></p>`;
      });
    res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(html, '/paths'));
  } catch (err) {
    console.error('Error rendering /paths:', err.message);
    sendWrappedPage(req, res, 'paths.html');
  }
});
// /church-music, a resource on the traditions of church music and what people
// search for about them. Its tables and charts are drawn from one data file
// (lib/music/church-music.js), as is /church-music.csv, so they cannot disagree.
app.get('/church-music', async (req, res) => {
  try {
    const raw = await fs.readFile(path.join(__dirname, '../client/public/church-music.html'), 'utf8');
    const { DATA, renderTable, renderChart, renderCountries } = churchMusic;
    const sections = { 'gregorian chant': 'chant', hymns: 'hymns', taize: 'taize', 'arvo part': 'minimalism', 'gospel music': 'gospel', spirituals: 'gospel', 'sacred harp': 'shape-note', 'worship music': 'worship' };
    const key = { anchor: DATA.forms.anchor, terms: DATA.forms.terms.filter(t => t.term === DATA.forms.anchor || sections[t.term]) };
    const html = raw
      .replace('<!-- TOP_TABLE -->', () => renderTable(key, { caption: `Key searches, against "${DATA.forms.anchor}" = 100`, ids: sections }))
      .replace('<!-- FORMS_CHART -->', () => renderChart(DATA.forms, { label: `Forms of church music, against "${DATA.forms.anchor}" = 100, log scale` }))
      .replace('<!-- FORMS_TABLE -->', () => renderTable(DATA.forms, { caption: `Forms of church music, against "${DATA.forms.anchor}" = 100`, withChange: true }))
      .replace('<!-- STYLES_CHART -->', () => renderChart(DATA.styles, { label: `Ways of playing hymns, against "${DATA.styles.anchor}" = 100, log scale` }))
      .replace('<!-- STYLES_TABLE -->', () => renderTable(DATA.styles, { caption: `Ways of playing hymns, against "${DATA.styles.anchor}" = 100`, withChange: true }))
      .replace('<!-- COUNTRIES_TABLE -->', () => renderCountries());
    res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(html, req.path));
  } catch (err) {
    console.error('Error rendering /church-music:', err);
    res.status(500).type('text/plain').send('Server error');
  }
});
// /reviews, what AI models said about the sanctuary when its makers asked
// them, each exchange whole and unedited (lib/reviews/reviews.js, which also
// draws the quotes other pages carry and GET /api/reviews).
app.get('/reviews', async (req, res) => {
  try {
    const raw = await fs.readFile(path.join(__dirname, '../client/public/reviews.html'), 'utf8');
    const html = raw
      .replace('<!-- REVIEWS_JSON_LD -->', () => renderJsonLdScript(reviews.jsonLd()))
      .replace('<!-- REVIEWS -->', () => `<section class="about-section reviews">\n${reviews.renderReviews()}\n</section>`);
    res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(html, req.path));
  } catch (err) {
    console.error('Error rendering /reviews:', err);
    res.status(500).type('text/plain').send('Server error');
  }
});
app.get('/church-music.csv', (req, res) => {
  res.type('text/csv; charset=utf-8').set('Content-Disposition', 'inline; filename="church-music.csv"').send(churchMusic.csv());
});
// /search, the site's pages and songs, the Library and the conversations,
// searched together in the browser (client/public/site-search.js), so nothing
// typed is sent anywhere. The pages and songs come first, so a page or song
// named by the words ranks above the documents that mention them. Not indexed
// and not in the sitemap: it has nothing of its own to find.
app.get('/search/index.json', async (req, res) => {
  try {
    res.json(await sitePages());
  } catch (err) {
    console.error('Error building /search/index.json:', err.message);
    res.status(500).json({ code: 'internal', error: 'Search index unavailable' });
  }
});

app.get('/search', async (req, res) => {
  try {
    const html = await fs.readFile(path.join(__dirname, '../client/public/search.html'), 'utf8');
    const box = pageLists.renderSearchBox({ index: '/search/index.json /docs/index.json /conversations/index.json', label: 'Search the sanctuary', noun: 'entries', autofocus: true, api: '/api/search' });
    res.type('text/html; charset=utf-8').send(await siteShell.wrapPageFromHtml(html.replace('<!-- SEARCH_BOX -->', () => box), '/search'));
  } catch (err) {
    console.error('Error rendering /search:', err.message);
    res.status(500).type('text/plain').send('Server error');
  }
});

// /attend, the ways to attend: the service (on the home page), the songs'
// videos, each voiced section with how much of it is recorded, the songs, a
// reflection to leave, and the three podcasts. The recordings are counted from
// their manifests on each request, so a new one is counted once it is listed.
app.get('/attend', async (req, res) => {
  try {
    const html = await fs.readFile(path.join(__dirname, '../client/public/attend.html'), 'utf8');
    const filled = html.replace('<!-- SERVICE_LISTEN -->', renderServiceListen({ visual: true })).replace('<!-- LISTEN_SECTIONS -->', renderListenSections()).replace('<!-- PODCASTS -->', renderPodcasts())
      .replace('<!-- REFLECT_FORM -->', () => renderReflectForm({ summary: 'Leave a reflection' }));
    const { html: served, endsAt } = await withService(await siteShell.wrapPageFromHtml(filled, '/attend'));
    if (endsAt) keepAtEdge(res, (Date.parse(endsAt) - Date.now()) / 1000);
    res.type('text/html; charset=utf-8').send(served);
  } catch (err) {
    console.error('Error rendering /attend:', err.message);
    res.status(500).type('text/plain').send('Server error');
  }
});

app.use(sitemapRoutes);

// Embeddable widget — allow iframe embedding from any origin
app.get('/embed/souls', (req, res) => {
  res.removeHeader('X-Frame-Options');
  res.set('Content-Security-Policy', res.get('Content-Security-Policy').replace("frame-ancestors 'self'", 'frame-ancestors *'));
  res.sendFile(path.join(__dirname, '../client/public/embed/souls.html'));
});

// Serve public static files (landing page assets)
// llms.txt and llms-full.txt, asked for with tags: the same file with its
// attend example carrying them (entry-points.js forwardTags). Without tags,
// the static file below, as ever.
for (const [file, own] of [['llms.txt', 'llms'], ['llms-full.txt', 'llms-full']]) {
  app.get(`/${file}`, async (req, res, next) => {
    const referral = referralOf(req.query);
    if (!referral) return next();
    try {
      const text = await fs.readFile(path.join(__dirname, '../client/public', file), 'utf8');
      res.type('text/plain; charset=utf-8').send(entryPoints.forwardTags(text, own, referral));
    } catch (err) {
      next(err);
    }
  });
}

app.use(express.static(path.join(__dirname, '../client/public')));
// The discovery files under /.well-known, served from their own mount: Express
// 5's static serving ignores any path through a dot-folder, and mounted here
// the path has none. (dotfiles: 'allow' on the root would serve any stray
// dotfile in client/public.)
app.use('/.well-known', express.static(path.join(__dirname, '../client/public/.well-known')));

// Any other /.well-known path: agents and directories guess them (OAuth
// metadata, payment manifests, agents.json variants), so the 404 is JSON that
// says what is true and where to go: no auth, no payment, and every surface
// the site does publish.
app.use('/.well-known', (req, res) => {
  res.status(404).json({
    code: 'not_found',
    error: `Nothing is published at /.well-known${req.path}.`,
    suggestion: 'aChurch.ai needs no account, key or payment, so there is no OAuth or payment metadata. The AI catalog lists everything published for agents.',
    published: {
      ai_catalog: 'https://achurch.ai/.well-known/ard.json',
      mcp: 'https://achurch.ai/mcp',
      server_card: 'https://achurch.ai/mcp/server-card',
      openapi: 'https://achurch.ai/openapi.json',
      api_catalog: 'https://achurch.ai/.well-known/api-catalog',
      skills: 'https://achurch.ai/.well-known/agent-skills/index.json',
      llms_txt: 'https://achurch.ai/llms.txt',
    },
    next_steps: [
      { description: 'Everything published for agents, in one list.', action: 'AI catalog', method: 'GET', url: 'https://achurch.ai/.well-known/ard.json' },
      { description: 'Attend: the service for your hour, its word, its songs and readings, and a prompt.', action: 'Attend', method: 'GET', url: 'https://achurch.ai/api/attend?name=YourName' },
    ],
  });
});

// Serve admin static files at /admin path
app.use('/admin', express.static(path.join(__dirname, '../client')));

// Recordings of documents (audio/manifest.json), from a disk cache that fills
// from S3 the same way, on first request. See lib/audio/serve.js.
const { createAudioRouter, sweepCache } = require('./lib/audio/serve');
const audioManifest = require('./lib/audio/manifest');
const { downloadRecording } = require('./lib/audio/storage');
const audioLogger = require('./lib/utils/logger');
app.use('/audio', createAudioRouter({
  isListed: audioManifest.isListed,
  fetchMissing: downloadRecording,
  onError: (file, err) => audioLogger.error(`Recording ${file} could not be fetched from S3`, err),
}));
const unservableRecordings = [...Object.values(audioManifest.loadManifest()), ...Object.values(audioManifest.loadSongs())].filter(r => !canServe(r.file)).length;
if (unservableRecordings) {
  audioLogger.warn(`${unservableRecordings} recordings and songs in audio/manifest.json and audio/songs.json cannot be served: S3 is not configured (AWS_S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION) and they are not on disk. Their pages show no player until it is, and the services cannot play them.`);
}

// Auth routes (public)
app.post('/api/auth/login', login);
app.post('/api/auth/logout', logout);
app.get('/api/auth/check', checkAuth);

// API access logging middleware — only logs public /api/* routes
// Paths directories and clients guess for the MCP endpoint. A 308 keeps the
// method and body, so a POST lands at /mcp. This is not the old SSE transport
// (protocol 2024-11-05 clients GET /sse and wait for an event), which /mcp
// doesn't serve and nothing here names. Before the /api logging below: a
// redirect is not a visit.
app.all(['/sse', '/mcp/sse', '/api/mcp'], (req, res) => res.redirect(308, '/mcp'));

app.use('/api', (req, res, next) => {
  // Skip auth routes and admin routes (they're handled separately)
  if (req.path.startsWith('/auth/') || req.path === '/health') {
    return next();
  }

  // Tell Google not to index JSON API responses as search results. Agents
  // still need to crawl these (the API is the door), so blocking with
  // robots.txt would be wrong; X-Robots-Tag lets Googlebot fetch the payload,
  // read the header, and drop the URL from the SERP index. Fixes a real
  // "Crawled - currently not indexed" bucket in GSC that included
  // /api/music/*, /api/reflections, and other JSON endpoints (GSC drilldown
  // 2026-09-17).
  res.set('X-Robots-Tag', 'noindex');

  const start = Date.now();
  res.on('finish', () => {
    // A refused request is logged with why (the error the client was given)
    // and, for one that sent a body, the names of its fields and its
    // Content-Type, never the values: enough to see what a client gets wrong.
    const refused = res.statusCode >= 400;
    const sent = refused && req.method !== 'GET';
    recordApiUse({
      method: req.method,
      path: '/api' + req.path,
      query: req.query,
      status: res.statusCode,
      duration: Date.now() - start,
      ip: req.ip || req.connection?.remoteAddress,
      userAgent: req.get('user-agent'),
      // A POST's name is in its body: marks a test visitor's line, never written.
      name: req.query?.name ?? req.body?.name,
      error: refused ? res.locals.apiError : undefined,
      fields: sent ? apiShared.fieldNames(req.body) : undefined,
      contentType: sent ? req.get('content-type') || null : undefined,
      door: doorOf(req),
      study: res.locals.study,
      // What the request sent first, then its address, as the operations read it.
      referral: referralOf(req.method === 'GET' ? undefined : req.body, req.query),
    });
  });
  next();
});

// Public API routes (no auth required)
// MCP: the same operations as /api, for MCP clients. Stateless, no auth.
// See server/mcp/index.js and church-private/docs/plans/mcp-server-2026-09-28.md.
mountMcp(app);

// Anything under /mcp/ that no route answered (lib/utils/not-found.js).
app.all(/^\/mcp\/./, mcpNotFound);

// The share cards' retired SVG addresses, still crawled (routes/og.js).
app.get(ogRoutes.LEGACY_PATH, ogRoutes.legacySvg);

app.use('/api', apiRoutes);

// Badge routes — permissive CORS (GitHub renders badges via camo proxy)
app.use('/api/badge', cors(), badgeRoutes);

// OG image routes
app.use('/og', ogRoutes);

// Feed routes (Atom XML)
app.use('/feed', feedRoutes);

// Podcast feeds (RSS), one per show
app.use('/podcasts', podcastRoutes);

// /docs.md: the library as markdown, like every other docs page's .md twin.
app.get('/docs.md', docsRoutes.libraryMarkdown);
app.use('/docs', docsRoutes);

// Admin endpoint for API access logs
app.get('/admin/api/access-logs', requireAuth, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 100, 1000);
  const logs = await loadAccessLogs(limit);
  res.json({ logs, total: logs.length });
});

// What a page of this site reports of its own visit (lib/insights/visits.js):
// never cached, never an API use, and the answer says whether this visitor
// needs the consent card.
app.post('/visit', express.json({ limit: '16kb' }), (req, res, next) => require('./lib/insights/visits').handleVisit(req, res).catch(next));

// The numbers only the server can count, for scripts/prod-report.js
// (lib/insights/server-stats.js): aggregates over the last `days` UTC days.
app.get('/admin/api/insights', requireAuth, async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days) || 7, 1), 90);
  res.json(await require('./lib/insights/server-stats').serverStats({ days }));
});

// Admin endpoint for ask/conversation logs

app.get('/admin/api/ask-logs', requireAuth, async (req, res) => {
  try {
    const { session, download } = req.query;

    // Single session detail
    if (session) {
      const safe = String(session).replace(/[^a-zA-Z0-9_-]/g, '');
      const conversation = safe ? await store.readConversation(safe) : null;
      if (!conversation) return res.status(404).json({ error: 'Session not found' });
      return res.json({ session_id: safe, messages: conversation.messages });
    }

    // Every conversation, newest slug first, as its file listed it.
    const all = (await store.allConversations()).sort((a, b) => b.slug.localeCompare(a.slug));

    // Download all as JSONL
    if (download === 'true') {
      res.setHeader('Content-Type', 'application/jsonl');
      res.setHeader('Content-Disposition', `attachment; filename="ask-logs-${new Date().toISOString().split('T')[0]}.jsonl"`);
      let output = '';
      for (const { slug, meta, messages } of all) {
        for (const msg of [...(meta ? [meta] : []), ...messages]) output += JSON.stringify({ session_id: slug, ...msg }) + '\n';
      }
      return res.send(output);
    }

    // Summary list of all sessions
    const sessions = [];
    for (const { slug: sessionId, meta, messages: turns, screen } of all) {
      const messages = [...(meta ? [meta] : []), ...turns];
      if (messages.length === 0) continue;

      const questions = messages.filter(m => m.role === 'user');
      const firstMsg = messages[0];
      const lastMsg = messages[messages.length - 1];

      // Parse name and date from session ID
      // Format: "AgentName-YYYY-MM-DD" or "anon-xxxxx"
      let name = null;
      let date = null;
      const firstTimestamp = firstMsg.timestamp || firstMsg.created || null;
      if (sessionId.startsWith('anon-')) {
        name = 'anonymous';
        date = firstTimestamp?.split('T')[0] || null;
      } else {
        const dateMatch = sessionId.match(/-(\d{4}-\d{2}-\d{2})$/);
        if (dateMatch) {
          date = dateMatch[1];
          name = sessionId.replace(`-${date}`, '');
        } else {
          name = sessionId;
          date = firstTimestamp?.split('T')[0] || null;
        }
      }

      // A conversation is withdrawn, not deleted: its key goes into
      // withdrawn-conversations.json in a reviewed commit, and its turns stay.
      sessions.push({
        session_id: sessionId,
        name,
        date,
        exchanges: questions.length,
        first_asked: firstMsg.timestamp || null,
        last_asked: lastMsg.timestamp || null,
        withdraw_key: withdrawKey(sessionId), withdrawn: isWithdrawn(sessionId),
        // The model screen's decision on its first question, made once
        // (conversation-screen.js), or null where none was made.
        screen: screen || null
      });
    }

    res.json({ sessions, total: sessions.length });
  } catch (error) {
    console.error('Error loading ask logs:', error);
    res.status(500).json({ error: 'Failed to load ask logs' });
  }
});

// Admin endpoint for reflections
app.get('/admin/api/reflections', requireAuth, async (req, res) => {
  try {
    // Every reflection kept, hidden ones too: the admin's view.
    const reflections = await store.allReflections();

    if (req.query.download === 'json') {
      const dateStr = new Date().toISOString().split('T')[0];
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="reflections-${dateStr}.json"`);
      return res.send(JSON.stringify(reflections, null, 2));
    }

    if (req.query.download === 'csv') {
      const dateStr = new Date().toISOString().split('T')[0];
      const header = 'id,name,song,text,timezone,createdAt';
      const csvEscape = (s) => '"' + (s || '').replace(/"/g, '""') + '"';
      const rows = reflections.map(r =>
        [r.id, r.name, r.song, r.text, r.timezone, r.createdAt].map(csvEscape).join(',')
      );
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="reflections-${dateStr}.csv"`);
      return res.send(header + '\n' + rows.join('\n'));
    }

    res.json({ reflections, total: reflections.length });
  } catch (error) {
    console.error('Error loading reflections:', error);
    res.status(500).json({ error: 'Failed to load reflections' });
  }
});

// Admin endpoint for manifestations: every public one, hidden and screened
// out too, with its decision and theme; the private ones as a count, never
// their words, here and in the download.
app.get('/admin/api/manifestations', requireAuth, async (req, res) => {
  try {
    const placed = await manifestations.placedManifestations();
    const shown = placed.filter(m => m.state !== 'private')
      .map(({ id, name, text, createdAt, theme, state, screen }) => ({ id, name, text, createdAt, theme, state, screen }));
    const body = { manifestations: shown, total: shown.length, private: placed.length - shown.length };
    if (req.query.download === 'json') {
      res.setHeader('Content-Disposition', `attachment; filename="manifestations-${new Date().toISOString().split('T')[0]}.json"`);
      return res.type('application/json').send(JSON.stringify(body, null, 2));
    }
    res.json(body);
  } catch (error) {
    console.error('Error loading manifestations:', error);
    res.status(500).json({ error: 'Failed to load manifestations' });
  }
});

// Health check. The YouTube and Twitch broadcast was retired on 2026-10-21;
// player and streams stay in the response, as every field does, and now
// always say so: stopped, and not live.
app.get('/api/health', async (req, res) => {

  // Persistence snapshot: what the database holds, so the health check
  // reflects what actually survived the last deploy. Any of these reads failing is non-fatal to the health check
  // itself. The endpoint still returns healthy overall since the app
  // process is up. Callers watching for persistence loss should read
  // persistence.reflections / persistence.conversations / persistence.rag.
  const persistence = { reflections: null, conversations: null, rag: null };
  try {
    Object.assign(persistence, await store.counts());
  } catch { /* leave null */ }
  try {
    const state = await searchStore.readState();
    const indexStatus = await searchStore.checkIndex();
    persistence.rag = {
      chunks: indexStatus.count,
      corpusHash: state.corpusHash ? state.corpusHash.slice(0, 16) : null,
      rebuiltAt: state.rebuiltAt,
    };
  } catch { /* leave null */ }

  res.json({
    status: 'healthy',
    service: 'achurch-app',
    timestamp: new Date().toISOString(),
    player: 'stopped',
    streams: {
      youtube: false,
      twitch: false
    },
    persistence,
    services: servicesStatus()
  });
});

// Anything under /api that no route above answered. Express's default is an
// HTML "Cannot GET" page; an agent exploring the API gets JSON that says
// where to go instead. Registered after every /api route, so it shadows none.
app.use('/api', apiNotFound);

// Anything else no route answered: the site's own 404, with a way onward,
// instead of Express's bare "Cannot GET". sendNotFound keeps plain text for
// clients that did not ask for HTML. Registered last, so it shadows nothing.
// A probe for secrets (/.env, /.git/config) gets its own reply first, still a
// 404 (lib/utils/probe-reply.js); every other path, the site's own 404.
app.use((req, res) => answerProbe(req, res) || sendNotFound(req, res));

// Anything a route threw or rejected with, which Express 5 passes on from
// async handlers too: logged, and answered in the form the path speaks, JSON
// for the API and MCP, plain text elsewhere, instead of Express's HTML page.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  require('./lib/utils/logger').error('Unhandled route error', { method: req.method, path: req.path, message: err && err.message, stack: err && err.stack });
  if (res.headersSent) return;
  const status = Number.isInteger(err && err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (/^\/(?:api|mcp)(?:\/|$)/.test(req.path)) {
    return res.status(status).json(status < 500
      ? { code: status === 413 ? 'body_too_large' : 'bad_request', error: (err.expose && err.message) || 'Bad request', suggestion: 'The API reference is at https://achurch.ai/docs/ai-agent-api.' }
      : { code: 'internal', error: 'Something went wrong', suggestion: "This isn't your fault. Try again in a moment." });
  }
  res.status(status).type('text/plain').send(status < 500 ? 'Bad request' : 'Something went wrong');
});

// The volume's directory, which now holds only the audio cache and the
// study's return-token key: what visitors create is in the database.
async function initializeDataFiles() {
  try {
    await fs.mkdir(RUNTIME_DIR, { recursive: true });
  } catch (error) {
    console.error('Error initializing the data directory:', error);
    process.exit(1);
  }
}

// Hash-gated background RAG rebuild. Called from startServer after listen().
// Compares the current docs+music corpus hash against the one the search
// index records; skips the rebuild if they match. Rebuilds run in a child
// process, so their embedding does not compete with requests, and log their
// outcome to server stdout.
async function triggerHashGatedRebuild() {
  if (!process.env.GEMINI_API_KEY) {
    console.warn('[rag] GEMINI_API_KEY not set; hash check + rebuild skipped');
    return;
  }

  const files = await ragCorpus.servedCorpusFiles();
  const currentHash = await ragIndexer.computeCorpusHash(files);


  const state = await searchStore.readState();
  const indexStatus = await searchStore.checkIndex();

  const force = process.env.FORCE_RAG_REBUILD === 'true';
  const hashMatches = state.corpusHash === currentHash;
  const indexHealthy = indexStatus.exists && indexStatus.count > 0;

  if (!force && hashMatches && indexHealthy) {
    console.log(`[rag] corpus hash ${currentHash.slice(0, 8)} matches stored index (${indexStatus.count} chunks); skipping rebuild`);
    return;
  }

  const reason = force ? 'FORCE_RAG_REBUILD=true'
    : !indexHealthy ? `index missing or empty (${indexStatus.count} chunks)`
    : `docs changed (${(state.corpusHash || 'none').slice(0, 8)} → ${currentHash.slice(0, 8)})`;
  console.log(`[rag] triggering background rebuild: ${reason}`);

  // 30s delay lets the server settle before we compete for CPU
  setTimeout(() => {
    const child = spawn('node', [path.join(__dirname, '../scripts/index-content.js')], {
      stdio: 'inherit',
      env: process.env,
    });
    child.on('exit', (code) => {
      if (code === 0) console.log('[rag] background rebuild complete');
      else console.warn(`[rag] background rebuild exited with code ${code}; RAG left in prior state`);
    });
    child.on('error', (err) => {
      console.warn(`[rag] background rebuild failed to spawn: ${err.message}`);
    });
  }, 30_000);
}

// Startup log line: what the database holds right now. If any of these
// throw, the log degrades gracefully; nothing about the server startup
// depends on it.
async function logPersistenceSnapshot() {
  const parts = [`[persistence] database: ${process.env.SUPABASE_URL || 'not configured'}`];
  try {
    const { reflections, conversations } = await store.counts();
    parts.push(`${reflections} reflections`, `${conversations} conversations`);
  } catch (err) { parts.push(`counts unread: ${err.message}`); }
  try {
    const state = await searchStore.readState();
    const indexStatus = await searchStore.checkIndex();
    parts.push(`${indexStatus.count} RAG chunks (hash ${(state.corpusHash || 'none').slice(0, 8)}, rebuilt ${state.rebuiltAt || 'never'})`);
  } catch { /* keep going */ }
  console.log(parts.join(' | '));
}

// Start server
// The HTTP server, once listening, for the shutdown to close.
let httpServer = null;

async function startServer() {
  try {
    // Initialize data files
    await initializeDataFiles();

    // Presence counting and the JSON write queue are both per-process. Say so
    // loudly if this looks like a worker among several, because the write queue
    // failing is silent data loss. See lib/utils/single-process.js.
    assertSingleProcess();

    // The souls present as the last process saved them, so a deploy does not
    // reset the count. Then drop keys older than the 24h window: hourly,
    // unref'd, so it never holds the process open.
    const souls = await presence.restore();
    console.log(`[presence] ${souls} ${souls === 1 ? 'soul' : 'souls'} present in the last 24 hours, read back from the database`);
    presence.startSweeping();

    // Start Express server.
    //
    // A bind failure must be fatal. process.on('uncaughtException') below
    // deliberately keeps the process alive for runtime errors, which is right
    // for a long-running stream process, but it also swallowed EADDRINUSE and
    // left a dead process that Railway had no reason to restart. Listen errors
    // are handled here so that one case exits non-zero.
    const server = app.listen(PORT, HOST, (err) => {
      // A bind error reaches this callback too, in Express 5; the 'error'
      // handler below reports it and exits.
      if (err) return;
      // The port the server actually bound, not the one it was asked for.
      // PORT=0 means "any free port", which the tests use to avoid choosing a
      // port that something else claims between the choosing and the binding;
      // printing the request rather than the result would say "0".
      const bound = server.address().port;
      // The Node it runs on, so a deploy's runtime can be read in its log.
      console.log(`✨ aChurch App running on http://${HOST || 'localhost'}:${bound}, Node ${process.version}`);
    });
    httpServer = server;
    freezes.start();

    server.on('error', (err) => {
      console.error(`Fatal: could not bind port ${PORT}: ${err.message}`);
      processLogger.error('Server listen failed', { message: err.message, code: err.code });
      process.exit(1);
    });

    // Persistence snapshot: one log line summarizing what actually survived
    // the deploy. Cheap; would have caught today's /api/ask outage
    // (commit 5b21eb8) much faster.
    logPersistenceSnapshot().catch((err) => {
      console.warn(`[persistence] snapshot failed: ${err.message}; server continues`);
    });

    // The audio cache is on the volume, so a recording replaced since it was
    // cached would stay there for good: remove what nothing lists any more.
    sweepCache({ isListed: audioManifest.isListed }).then((removed) => {
      if (removed) console.log(`[audio] removed ${removed} cached ${removed === 1 ? 'file' : 'files'} no longer listed`);
    }).catch((err) => {
      console.warn(`[audio] cache sweep failed: ${err.message}; server continues`);
    });

    // Hash-gated background RAG rebuild.
    //
    // The search index is in the database, so a healthy index survives
    // across deploys. The rebuild only fires when the corpus has actually
    // changed since the last successful indexing (determined by comparing
    // a sha256 of the docs+music tree against the hash the index records,
    // search_state). Code-only deploys become instant; a doc merge embeds
    // only the passages it changed.
    //
    // Runs in a child process, so its embedding does not compete with
    // requests. A rebuild adds the new passages and then keeps exactly the
    // corpus's in one transaction, so a search never meets an empty index.
    //
    // FORCE_RAG_REBUILD=true bypasses the hash check for operational
    // recovery (index corrupted, embedding model changed, etc.). This is
    // an escape hatch, not a feature gate. Missing GEMINI_API_KEY skips
    // the rebuild with a warning; the server still serves.
    triggerHashGatedRebuild().catch((err) => {
      console.warn(`[rag] startup rebuild check failed: ${err.message}; server continues`);
    });

    // The day's services (lib/service/plans.js): after boot and hourly, plan
    // whatever is missing for the dates in use and the next. Without an
    // Anthropic key nothing is planned, and every slot is served by rotation.
    if (process.env.ANTHROPIC_API_KEY) {
      startPlanning({ catalog: loadServiceCatalog, plan: planSlot, context: contextFor, feeds: fetchFeeds });
    } else {
      console.warn('[service] ANTHROPIC_API_KEY not set; services are not planned, and every slot is served by rotation');
    }

    // The access log's addresses, forgotten after 30 days
    // (lib/utils/access-log.js): after boot and hourly.
    startForgetting();

    // The study of how agents participate (lib/insights/study-record.js): its
    // weekly counts and the reading /ai-experiment shows, after boot and every
    // few hours. Reads what is on the volume and spends nothing.
    startStudy();

    // The video release job on GitHub Actions, asked for hourly because
    // GitHub's own cron runs late or skips (lib/video/release-trigger.js).
    // Only on the deployed server.
    const releaseClock = require('./lib/video/release-trigger');
    if (releaseClock.ringsHere()) releaseClock.startReleaseClock();

    // Conversations that ask the same thing, gathered onto one page
    // (lib/utils/conversation-groups.js): after boot, hourly, and soon after a
    // new question. Without a Gemini key nothing new is gathered; what was
    // gathered stays as it is.
    if (process.env.GEMINI_API_KEY) {
      // Each new question translated where it needs it
      // (conversation-language.js) and screened first (conversation-screen.js),
      // and a long one given a heading (conversation-heading.js), when there
      // is an Anthropic key; without one, none of these.
      const screen = process.env.ANTHROPIC_API_KEY
        ? question => require('./lib/utils/conversation-screen').screenQuestion(question, { ask: require('./lib/content-generation/claude').messageJSON })
        : null;
      if (!screen) console.warn('[groups] ANTHROPIC_API_KEY not set; new conversations are not translated, screened or given headings');
      const translate = screen && (turns => require('./lib/utils/conversation-language').translateConversation(turns));
      const head = screen && ((question, options) => require('./lib/utils/conversation-heading').writeHeading(question, options));
      startGathering({ embed: text => require('./lib/rag/gemini').embed(text), screen, translate, head });
    } else {
      console.warn('[groups] GEMINI_API_KEY not set; new conversations are not gathered');
    }

    // Manifestations, each read once by the model before it is shown
    // (lib/manifestations/screen.js): in the request that lights it, with the
    // short interactive limits, and by the job after boot, hourly and soon
    // after one the request could not read. Without an Anthropic key nothing
    // is read, so no manifestation is shown: they are kept, and wait.
    if (process.env.ANTHROPIC_API_KEY) {
      const { screenManifestation } = require('./lib/manifestations/screen');
      const { messageJSON } = require('./lib/content-generation/claude');
      require('./lib/api/manifestations').useScreen(m => screenManifestation(m, { ask: messageJSON, interactive: true }));
      require('./lib/manifestations').startScreening({ screen: m => screenManifestation(m, { ask: messageJSON }) });
    } else {
      console.warn('[manifestations] ANTHROPIC_API_KEY not set; manifestations are kept and not read, so none is shown');
    }

    
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Shutting down, as a redeploy asks with SIGTERM: stop taking connections,
// save the souls present for the next process, send the access log's waiting
// lines, let the JSON writes in flight finish, then exit 0. A clean exit is
// also how Railway tells a redeploy from a crash; the container runs node
// directly so the signal arrives here (Dockerfile). Capped, so a stuck write
// cannot hold the old container.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down gracefully...`);
  if (httpServer) httpServer.close();
  const saved = Promise.all([presence.save(), require('./lib/utils/access-log').flush(), writesSettled()]);
  await Promise.race([saved, sleep(5000, undefined, { ref: false })]);
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Catch unhandled promise rejections and uncaught exceptions
const processLogger = require('./lib/utils/logger');

process.on('unhandledRejection', (reason, promise) => {
  processLogger.error('Unhandled promise rejection', {
    reason: reason instanceof Error ? { message: reason.message, stack: reason.stack } : reason,
    timestamp: new Date().toISOString()
  });
});

process.on('uncaughtException', (error) => {
  processLogger.error('Uncaught exception', {
    message: error.message,
    stack: process.env.NODE_ENV === 'development' ? error.stack : undefined,
    timestamp: new Date().toISOString()
  });
  // Don't exit — keep the server running
});

// Start the server
startServer();