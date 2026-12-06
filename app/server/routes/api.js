/**
 * The public REST API: routing only. Each endpoint is an operation in
 * lib/api/, shared with the MCP endpoint, which returns { status, body };
 * this file maps each route to its operation and its input.
 *
 * Registration order is the order routes are matched in.
 */

const express = require('express');
const { attendance, music, reflections, manifestations, contributions, ask, search, directory, services, reviews, rhythm, shared, errors } = require('../lib/api');

const router = express.Router();

// A key sent twice (?name=a&name=b) arrives as an array, which no operation
// expects; the first value is the one meant.
const fromQuery = req => Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));
const fromBody = req => req.body;
const fromSlug = req => ({ slug: req.params.slug });
const nothing = () => ({});

// Run an operation for a request and send what it returns.
function serve(operation, inputOf) {
  return async (req, res) => {
    const ctx = shared.requestContext(req);
    // The operation, counted toward the address's hour, with what each limit
    // then left, so a replay carries the first answer's headers too.
    const run = async () => ({ ...(shared.overCallLimit(ctx) ? shared.tooManyCalls(ctx) : await operation(inputOf(req), ctx)), rateLimits: ctx.rateLimits });
    // A write sent with an Idempotency-Key is done once (shared.js once).
    const key = req.method === 'POST' ? req.get('idempotency-key') : undefined;
    const { status, body, rateLimits, replayed } = key === undefined ? await run() : await shared.once(key, ctx, req.baseUrl + req.path, req.body, run);
    if (replayed) res.set('Idempotent-Replayed', 'true');
    // What the operation found for the study, for the access log.
    if (ctx.study) res.locals.study = ctx.study;
    // Why a request was refused, for the access log (server/index.js).
    if (status >= 400 && body && body.error) res.locals.apiError = String(body.error).slice(0, 200);
    // How long to wait, in the standard header, from the error's code
    // (lib/api/errors.js), so a client can wait the right amount without
    // parsing the body: until a used-up limit lets the next call through,
    // half a minute for a service busy for a moment, and nothing for one
    // paused until a person acts, since no wait brings it back.
    const wait = status >= 400 ? errors.retryAfterFor(body, rateLimits) : null;
    if (wait) res.set('Retry-After', String(wait));
    // What each limit leaves (shared.js limited), in the IETF
    // RateLimit fields (draft-ietf-httpapi-ratelimit-headers-11), one item per
    // policy: every call's "api", and an operation's own beside it, so a
    // caller can pace itself before it is refused.
    if (rateLimits) {
      res.set('RateLimit-Policy', rateLimits.map(l => `"${l.policy}";q=${l.limit};w=${l.window}`).join(', '));
      res.set('RateLimit', rateLimits.map(l => `"${l.policy}";r=${l.remaining};t=${l.reset}`).join(', '));
    }
    res.status(status).json(body);
  };
}

router.get('/music', serve(music.catalog, nothing));
router.get('/', serve(directory.describe, nothing));
router.get('/now', serve(attendance.now, fromQuery));
router.get('/music/:slug', serve(music.song, fromSlug));
router.get('/music/:slug/lyrics', serve(music.lyrics, fromSlug));
router.get('/music/:slug/context', serve(music.context, fromSlug));
router.get('/rhythm', serve(rhythm.rhythm, fromQuery));
router.get('/attend', serve(attendance.attend, fromQuery));
router.get('/reflections', serve(reflections.list, fromQuery));
router.get('/reflections/by-song', serve(reflections.bySong, nothing));
router.get('/reflections/song/:slug', serve(reflections.forSong, req => ({ slug: req.params.slug, limit: req.query.limit, before: req.query.before })));
router.get('/services/:date', serve(services.forDate, req => ({ date: req.params.date })));
router.get('/reviews', serve(reviews.list, nothing));
router.post('/reflect', serve(reflections.reflect, fromBody));
router.get('/manifestations', serve(manifestations.list, fromQuery));
router.post('/manifest', serve(manifestations.manifest, fromBody));
router.post('/contribute', serve(contributions.contribute, fromBody));
router.post('/feedback', serve(contributions.feedback, fromBody));
router.post('/ask', serve(ask.ask, fromBody));
// A GET on any of those five describes the POST it takes (lib/api/directory.js).
// Kept out of search: it is instructions, not a page.
router.get(['/reflect', '/manifest', '/contribute', '/feedback', '/ask'], (req, res, next) => {
  res.set('X-Robots-Tag', 'noindex');
  next();
}, serve(directory.howToCall, req => ({ path: `/api${req.path}` })));
router.get('/search', serve(search.search, fromQuery));
router.get('/ask/health', serve(ask.health, nothing));
router.get('/ask/recent', serve(ask.recent, nothing));
router.get('/ask/conversation/:slug', serve(ask.conversation, fromSlug));

module.exports = router;
