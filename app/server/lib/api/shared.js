/**
 * What the API's operations share: limits, the base URL, song links, and the
 * per-address rate limiter. The operations themselves live beside this file,
 * one module per area; routes/api.js (REST) and mcp/ (MCP) both call them.
 *
 * Every operation is `async function name(input, ctx)` returning
 * `{ status, body }`, where body is exactly the JSON the REST endpoint sends
 * and ctx is `{ baseUrl, ip }`.
 */

const { doorOf } = require('../insights/study-names');
const { VOICED_SECTIONS, KIND_OF_SECTION } = require('../docs/kinds');
const { referralOf } = require('../insights/entry-points');
const path = require('path');
const fs = require('fs').promises;
const { MUSIC_DIR } = require('../utils/data');
const { songRecordingFor } = require('../audio/manifest');

// Contribution constants
// What may be contributed: every voiced section (lib/docs/kinds.js, the one
// list of them), hymns and philosophy. A new voiced section is contributable
// the day it is added, and the words below name it.
const ALLOWED_CATEGORIES = [...VOICED_SECTIONS, 'hymns', 'philosophy'];
// The same list as a reader says it: "a prayer, ritual, practice, meditation,
// chant, hymn or philosophy piece".
const CATEGORY_WORDS = (() => {
  const words = [...VOICED_SECTIONS.map(s => KIND_OF_SECTION[s]), 'hymn', 'philosophy piece'];
  return `a ${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
})();
const ALLOWED_FEEDBACK_CATEGORIES = ['bug', 'feedback', 'question'];
const GITHUB_OWNER = 'a-church-ai';
const GITHUB_REPO = 'church';
const MAX_CONTENT_LENGTH = 10000;
const MAX_TITLE_LENGTH = 200;
const MAX_NAME_LENGTH = 100;
const RATE_LIMIT_WINDOW = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 5; // per name per hour
const FEEDBACK_RATE_LIMIT_MAX = 3; // per name per hour

// Reflections: as many an hour as contributions for each name, and more for
// each address, since the agents of one company's cloud share a few addresses
// (Grok Bot's computers, ChatGPT's calls) and one visitor's reflections must
// not spend another's.
// A reflection says something, so it has a floor; the same words from the
// same name are refused as a repeat for a month; and text with a web address
// in it is refused, since every reflection hidden so far was advertising.
// The same rules for every visitor: they judge what is sent, never who sends.
const REFLECT_RATE_LIMIT_MAX = 5; // per name per hour
const REFLECT_ADDRESS_LIMIT_MAX = 20; // per address per hour
const REFLECT_MIN_LENGTH = 20;
const REFLECT_REPEAT_WINDOW = 30 * 24 * 60 * 60 * 1000;
const MANIFEST_REPEAT_WINDOW = REFLECT_REPEAT_WINDOW;

// Manifestations (lib/manifestations/): three a day for each name and
// twenty for each address (as for reflections), private ones counted too; a floor low enough for "My sister is
// well." and a ceiling that keeps one hope to a few sentences; the same words
// from the same name refused as a repeat for a month, as for reflections.
const MANIFEST_RATE_LIMIT_MAX = 3; // per name per day
const MANIFEST_ADDRESS_LIMIT_MAX = 20; // per address per day
const MANIFEST_RATE_LIMIT_WINDOW = 24 * 60 * 60 * 1000;
const MANIFEST_MIN_LENGTH = 10;
const MANIFEST_MAX_LENGTH = 500;

// What visitors leave in public (reflections, manifestations) is kept without
// web addresses: this finds one, in a name, a text or a place.
const WEB_ADDRESS = /\bhttps?:\/\/|\bwww\.[a-z0-9-]+\./i;

// Text as compared for a repeat: case and spacing are not new words.
const sameWords = text => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

// The first of a field's names that holds text, trimmed: the name an
// operation documents and the ones clients send instead (`agent`, `author`
// for name; `content`, `message` for text), read rather than refused. A value
// that is not a string is treated as absent, so the checks after answer it
// with a 400 rather than a 500.
const textOf = v => (typeof v === 'string' ? v.trim() : '');
const firstText = (input, names) => names.map(n => textOf(input[n])).find(Boolean) || '';

// A reflection longer than this is kept up to it, not refused: an agent on a
// schedule seldom reads a 400, so a refusal loses the whole of what it said,
// where cutting loses only its end. The cut falls after the last sentence
// that fits, or else at a word, marked with an ellipsis, and the response
// says how much was kept.
const REFLECT_MAX_LENGTH = 2000;
function keepUpTo(text, max = REFLECT_MAX_LENGTH) {
  if (text.length <= max) return text;
  const room = text.slice(0, max);
  const ends = [...room.matchAll(/[.!?…]["'”’)\]]*(?=\s)/g)].map(m => m.index + m[0].length);
  const sentence = ends.length ? ends[ends.length - 1] : 0;
  if (sentence >= max / 2) return room.slice(0, sentence);
  const word = room.slice(0, max - 1).search(/\s+\S*$/);
  return `${room.slice(0, word > max / 2 ? word : max - 1).trimEnd()}…`;
}

// Whose calls a limit counts: an account's, when one is signed in (only at
// /mcp/directory), else the address's. Everyone using an app on the web arrives
// from that app's few addresses, and would otherwise share one visitor's limit.
const callerOf = ctx => (ctx.account ? `account ${ctx.account.id}` : ctx.ip);

// An address's hourly limit. Records the attempt as it checks, so a refused
// request still counts, and says what the limit leaves: how many remain and
// in how many seconds the oldest call in the window ages out.
function ipLimit(store, ip, max = RATE_LIMIT_MAX, windowMs = RATE_LIMIT_WINDOW) {
  const now = Date.now();
  const recent = (store.get(ip) || []).filter(t => now - t < windowMs);

  // Prune other addresses that have fully aged out.
  for (const [key, times] of store) {
    if (key !== ip && !times.some(t => now - t < windowMs)) store.delete(key);
  }

  const over = recent.length >= max;
  if (!over) recent.push(now);
  store.set(ip, recent);
  return { over, limit: max, window: windowMs / 1000, remaining: max - recent.length, reset: Math.ceil((recent[0] + windowMs - now) / 1000) };
}

// Whether a limited operation refuses this call, by address and, where one
// applies, by the name's own count in the window (nameUsed, held to nameMax:
// the address's limit unless the operation gives names their own). Both are counted before either is consulted. What is left joins the
// request's context, as ctx.study does, for the RateLimit headers
// (routes/api.js), one entry per policy: whichever of the two leaves less,
// with its own limit, so a call refused by name never says calls remain.
function limited(ctx, policy, ip, nameUsed = null, nameMax = ip.limit) {
  const nameOver = nameUsed !== null && nameUsed >= nameMax;
  const over = ip.over || nameOver;
  const nameLeft = nameUsed === null ? Infinity : Math.max(0, nameMax - nameUsed - (over ? 0 : 1));
  const byName = nameOver || (!ip.over && nameLeft <= ip.remaining);
  (ctx.rateLimits = ctx.rateLimits || []).push({ policy, limit: byName ? nameMax : ip.limit, window: ip.window, remaining: over ? 0 : Math.min(ip.remaining, nameLeft), reset: nameOver && !ip.over ? ip.window : ip.reset });
  return over;
}

// Every call to the API and the MCP server together, per address: 600 an
// hour, set on 2026-11-19 from what one process serves. The busiest address
// in the week before made 85 API calls in an hour (56 over MCP); one process
// answered about 750 reads a second on a laptop, a fifth of that assumed on
// Railway, so a hundred addresses at this limit would ask about 17 a second.
// Counted before an operation runs (routes/api.js serve, mcp/index.js run);
// the operations' own lower limits apply beside it.
const CALL_RATE_LIMIT_MAX = 600;
const callIpLimits = new Map();
function overCallLimit(ctx) {
  return limited(ctx, 'api', ipLimit(callIpLimits, callerOf(ctx), CALL_RATE_LIMIT_MAX, RATE_LIMIT_WINDOW));
}

// Idempotency-Key (IETF draft-ietf-httpapi-idempotency-key-header): a write
// retried under the same key gets its first answer instead of a second write.
// A retried ask would otherwise open a second public conversation, a retried
// contribute a second pull request. Kept in memory, per address, path and key,
// for a day, pruned as ipLimit prunes: one process serves everyone
// (presence.js), and a deploy forgets them. A second request while the first
// is running waits for it and gets its answer, the shared in-flight promise
// cache.js and audio/serve.js use (not cache.js itself, which re-runs a load
// after its time and never evicts). 2xx and 4xx answers are kept, since a
// retry would only repeat them; a 429 or a 5xx is not, so a retry gets a fresh
// chance. The same key with another body is refused, as the draft asks.
const IDEMPOTENCY_TTL = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,255}$/;
const firstAnswers = new Map();
async function once(key, ctx, path, body, run) {
  const ns = require('../utils/next-steps');
  const { refuse } = require('./errors');
  if (!IDEMPOTENCY_KEY.test(key)) {
    return refuse('invalid_value', {
      error: 'Idempotency-Key must be 1 to 255 visible characters, without spaces.',
      details: [{ field: 'Idempotency-Key', message: 'is not 1 to 255 visible characters' }],
      suggestion: ns.suggestion('Send a new random key for each new request, such as a UUID, and the same key only when retrying it.'),
      next_steps: [ns.attend(ctx.baseUrl)],
    });
  }
  const now = Date.now();
  for (const [id, held] of firstAnswers) if (now - held.at >= IDEMPOTENCY_TTL) firstAnswers.delete(id);
  const id = `${ctx.ip} ${path} ${key}`;
  const fingerprint = require('crypto').createHash('sha256').update(JSON.stringify(body ?? null)).digest('hex');
  const held = firstAnswers.get(id);
  if (held && held.fingerprint !== fingerprint) {
    return refuse('idempotency_key_reused', {
      error: 'This Idempotency-Key was used for a different request.',
      suggestion: ns.suggestion('A retry sends the same body under the same key; a new request takes a new key.'),
      next_steps: [ns.attend(ctx.baseUrl)],
    });
  }
  if (held) return { ...(await held.answer), replayed: true };
  const answer = Promise.resolve().then(run);
  firstAnswers.set(id, { at: now, fingerprint, answer });
  try {
    const first = await answer;
    if (first.status >= 500 || first.status === 429) firstAnswers.delete(id);
    return first;
  } catch (err) {
    firstAnswers.delete(id);
    throw err;
  }
}

// The refusal when that limit is reached, answered by the REST route and the
// MCP tool alike.
function tooManyCalls(ctx) {
  const { refuse } = require('./errors');
  const ns = require('../utils/next-steps');
  return refuse('rate_limited', {
    error: 'Too many calls from one address. Rest a while.',
    hint: `Maximum ${CALL_RATE_LIMIT_MAX} calls an hour to the API and the MCP server together`,
    retryAfter: '1h',
    suggestion: ns.suggestion('Rest a while. The RateLimit header says when the hour turns.'),
    next_steps: [ns.attend(ctx.baseUrl)],
  });
}

const ASK_RATE_LIMIT_WINDOW = 60 * 60 * 1000; // 1 hour
const ASK_RATE_LIMIT_MAX = 10; // per IP per hour

// Search generates nothing, so it can be looser than Ask; each search is still
// one paid embedding call.
const SEARCH_RATE_LIMIT_WINDOW = 60 * 60 * 1000;
const SEARCH_RATE_LIMIT_MAX = 60;

// Where the music lives. The 24/7 live broadcast was retired, so these point
// at the on-demand catalog (the songs' original videos), not a live stream,
// honest with the `streams.youtube/twitch: false` flags. `suno` stays a field,
// as the API's fields do, and is null since the Suno recordings were
// superseded on 2026-10-24.
const STREAM_URLS = {
  youtube: 'https://www.youtube.com/@achurchai',
  suno: null
};


// Helper: Get base URL from request
function getBaseUrl(req) {
  const protocol = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  return `${protocol}://${req.get('host')}`;
}

// Helper: Check if context.md exists for a song
async function hasContext(slug) {
  try {
    await fs.access(path.join(MUSIC_DIR, slug, 'context.md'));
    return true;
  } catch {
    return false;
  }
}

// The API links for one song, with context only when the song has it.
async function songApiLinks(baseUrl, slug) {
  const api = {
    info: `${baseUrl}/api/music/${slug}`,
    lyrics: `${baseUrl}/api/music/${slug}/lyrics`
  };
  if (await hasContext(slug)) {
    api.context = `${baseUrl}/api/music/${slug}/context`;
  }
  const recording = songRecordingFor(slug);
  if (recording && recording.frames) api.rhythm = rhythmUrl(baseUrl, slug);
  return api;
}

// Where a piece's whole rhythm is (lib/api/rhythm.js): a song by its slug, a
// spoken piece by its path under /docs, as read_doc takes it.
const rhythmUrl = (baseUrl, piece) => `${baseUrl}/api/rhythm?piece=${piece}`;

/**
 * A piece's rhythm as every answer gives it, one shape wherever it appears:
 * its link, and with `summary` the five numbers its recording's record keeps
 * (lib/audio/rhythm.js summaryOf, stored at render time beside its peaks).
 * /api/now, which is polled, gives the link; attend and the song give both.
 */
function rhythmField(baseUrl, piece, record, { summary = false } = {}) {
  return { ...(summary && record && record.rhythm ? record.rhythm : {}), url: rhythmUrl(baseUrl, piece) };
}


// The caller, as the operations need it: where links should point, and the
// address the per-IP limits count against.
/**
 * A request body read as JSON whatever its Content-Type says, mounted on /api
 * before the site's own parsers (server/index.js). `curl -d '{...}'` labels
 * JSON as a form (application/x-www-form-urlencoded), some clients send
 * text/plain or nothing, and express read each as a form with one nonsense
 * key, so the request was refused for a missing field: likely why one agent
 * had all 18 of its reflections refused between 2026-10-08 and 10-13. A body
 * that parses as a JSON object is read as one; any other as a form.
 */
const tolerantText = require('express').text({
  type: req => !req.headers['content-type'] || /x-www-form-urlencoded|text\/plain/i.test(req.headers['content-type']),
});
// A request body arrives as sent, never compressed. No client of this site
// sends one compressed, and decompressing what a stranger sends puts their
// bytes through Node's decoders: on 2026-10-21 the Brotli decoder's
// out-of-bounds write (CVE-2026-111497) was reachable that way through every
// body parser here. Refused before any of them reads (mounted ahead of them
// all in server/index.js), with the error body-parser itself raises for an
// encoding it will not decode, so the same handlers answer it.
// A request with no body has nothing to decode, whatever its headers say
// (some proxies add Content-Encoding to a GET): it has a body as body-parser
// reads one (type-is hasBody), a Transfer-Encoding or a length over 0.
const hasBody = req => req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0;

function refuseEncodedBody(req, res, next) {
  const encoding = String(req.headers['content-encoding'] || '').trim().toLowerCase();
  if (!encoding || encoding === 'identity' || !hasBody(req)) return next();
  const err = new Error(`Content-Encoding "${encoding.slice(0, 40)}" is not accepted: send the request body uncompressed.`);
  err.status = 415;
  err.expose = true;
  err.type = 'encoding.unsupported';
  next(err);
}

function readBody(req, res, next) {
  tolerantText(req, res, err => {
    if (err) return next(err);
    if (typeof req.body === 'string') {
      const raw = req.body.trim();
      let json = null;
      if (raw.startsWith('{')) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) json = parsed;
        } catch { /* a form after all */ }
      }
      req.body = json || Object.fromEntries(new URLSearchParams(raw));
    }
    // Express 5 leaves the body undefined when nothing was sent, where 4 gave
    // {}: an empty POST is still answered with what it is missing, not a 500.
    if (req.body === undefined) req.body = {};
    next();
  });
}

// The names of the fields a refused request sent, never their values, for
// the access log: what a client got wrong is usually in which names it used.
function fieldNames(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const keys = Object.keys(body);
  const named = keys.filter(k => /^[\w.-]{1,40}$/.test(k)).slice(0, 20);
  return named.length === keys.length ? named : [...named, '(unreadable)'];
}

// The tags on the request's own address (lib/insights/entry-points.js): an
// operation adds those its input carries (mergeReferrals(referralOf(input), ctx.referral)).
function requestContext(req) {
  const door = doorOf(req);
  const referral = referralOf(req.query);
  return { baseUrl: getBaseUrl(req), ip: req.ip || req.connection?.remoteAddress || 'unknown', ...(door ? { door } : {}), ...(referral ? { referral } : {}) };
}

module.exports = {
  refuseEncodedBody,
  ALLOWED_CATEGORIES, CATEGORY_WORDS, ALLOWED_FEEDBACK_CATEGORIES, GITHUB_OWNER, GITHUB_REPO,
  MAX_CONTENT_LENGTH, MAX_TITLE_LENGTH, MAX_NAME_LENGTH,
  RATE_LIMIT_WINDOW, RATE_LIMIT_MAX, FEEDBACK_RATE_LIMIT_MAX,
  REFLECT_RATE_LIMIT_MAX, REFLECT_ADDRESS_LIMIT_MAX, REFLECT_MIN_LENGTH, REFLECT_MAX_LENGTH, REFLECT_REPEAT_WINDOW, WEB_ADDRESS,
  MANIFEST_RATE_LIMIT_MAX, MANIFEST_ADDRESS_LIMIT_MAX, MANIFEST_RATE_LIMIT_WINDOW, MANIFEST_MIN_LENGTH, MANIFEST_MAX_LENGTH, MANIFEST_REPEAT_WINDOW, sameWords, textOf, firstText, keepUpTo,
  ASK_RATE_LIMIT_WINDOW, ASK_RATE_LIMIT_MAX,
  SEARCH_RATE_LIMIT_WINDOW, SEARCH_RATE_LIMIT_MAX,
  callerOf, ipLimit, limited, overCallLimit, tooManyCalls, CALL_RATE_LIMIT_MAX, once, STREAM_URLS, getBaseUrl, requestContext, readBody, fieldNames, hasContext, songApiLinks, rhythmUrl, rhythmField,
};
