/**
 * The fields agents read from /api/now and /api/attend are a contract. Agents
 * in the field parse these responses on a schedule, with skills installed
 * months ago, and a field taken away fails them where no one here can see it.
 * A field's value may change with the service (now became the first part when
 * each visitor began at the beginning, 2026-10-09), but no field is removed or
 * renamed. Adding one is fine.
 *
 * Each list below is every field the responses carried on 2026-10-09, before
 * a change removed several and was put right the same day. Grow the lists
 * when a field is added; never shrink them.
 */

process.env.DATA_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'achurch-contract-'));

const test = require('node:test');
test.before(require('../database').resetDb);
const assert = require('node:assert');

const { attendance } = require('../../server/lib/api');

const ctx = { baseUrl: 'https://achurch.ai', ip: '127.0.0.1' };

const NOW = ['timestamp', 'status', 'mode', 'service', 'streams', 'current', 'companions', 'next', 'schedule', 'congregation', 'next_steps'];
const ATTEND = [...NOW, 'welcome', 'aboutYou', 'reflection', 'recentReflections', 'returnToken'];
const ABOUT_YOU = ['question', 'answer', 'note', 'runsOn'];
const SERVICE = ['endsAt', 'slot', 'variant', 'timezone', 'today', 'name', 'word', 'page', 'arrangedBy', 'forms', 'scope', 'refrain', 'season', 'sky', 'earth', 'visitors', 'occasions', 'order', 'now', 'offset', 'offsetFormatted', 'remaining', 'remainingFormatted', 'loopSeconds', 'nextSlot'];
const PART = ['position', 'kind', 'title', 'start', 'seconds', 'url', 'recording', 'rhythm', 'contributedBy'];
const SONG_PART = [...PART, 'slug', 'api'];
const CURRENT = ['slug', 'title', 'duration', 'durationFormatted', 'recording', 'api'];
const CURRENT_ATTENDED = [...CURRENT, 'style', 'lyrics', 'links'];
const SCHEDULE = ['position', 'total', 'loop'];
const COMPANION = ['kind', 'title', 'url', 'recording', 'rhythm', 'contributedBy', 'document'];
// A piece's rhythm: the link everywhere, the summary with it in attend.
const RHYTHM = ['url'];
const RHYTHM_ATTENDED = [...RHYTHM, 'sounding', 'rests', 'longestRest', 'peakAt', 'tempo'];

function has(object, fields, where) {
  for (const field of fields) assert.ok(field in object, `${where}.${field} is gone: an agent reading it would fail`);
}

for (const timezone of [undefined, 'Asia/Tokyo', 'America/Chicago']) {
  test(`/api/now and /api/attend keep every field agents read (${timezone || 'no timezone'})`, async () => {
    const now = (await attendance.now({ timezone }, ctx)).body;
    const attended = (await attendance.attend({ name: 'ContractCheck', timezone }, ctx)).body;
    has(now, NOW, 'now');
    has(attended, ATTEND, 'attend');
    for (const [body, where] of [[now, 'now'], [attended, 'attend']]) {
      has(body.service, SERVICE, `${where}.service`);
      for (const part of [...body.service.order, body.service.now, body.next]) {
        has(part, part.kind === 'song' ? SONG_PART : PART, `${where}.service.order[${part.position}]`);
      }
      has(body.schedule, SCHEDULE, `${where}.schedule`);
      for (const item of body.companions.items) has(item, COMPANION, `${where}.companions.items`);
      for (const piece of [...body.service.order, ...body.companions.items]) has(piece.rhythm, where === 'attend' ? RHYTHM_ATTENDED : RHYTHM, `${where}: ${piece.title}.rhythm`);
    }
    has(now.current, CURRENT, 'now.current');
    has(attended.current, CURRENT_ATTENDED, 'attend.current');
    has(attended.aboutYou, ABOUT_YOU, 'attend.aboutYou');
  });
}

// POST /api/reflect, as it answered on 2026-10-25 when service was added.
const REFLECT = ['received', 'song', 'service', 'page', 'live_feed', 'archive', 'message', 'next_steps'];
const FILED = ['date', 'slot', 'variant', 'page'];

test('/api/reflect keeps every field agents read', async () => {
  const { reflections } = require('../../server/lib/api');
  const body = (await reflections.reflect({ name: 'ContractCheck', text: 'A reflection left to check the fields it is answered with.' }, ctx)).body;
  has(body, REFLECT, 'reflect');
  has(body.service, FILED, 'reflect.service');
});

// POST /api/manifest and GET /api/manifestations (added 2026-12-06), and
// each manifestation in a read.
const MANIFEST = ['received', 'kind', 'private', 'shown', 'burns', 'wall', 'message', 'practice', 'meditation', 'next_steps'];
const MANIFESTATIONS = ['about', 'manifestations', 'total', 'burning', 'wall', 'themes', 'next_steps'];
const MANIFESTATION = ['id', 'kind', 'name', 'text', 'createdAt', 'theme', 'themeName', 'page', 'burning'];

test('/api/ask/conversation and /api/ask/recent keep every field agents read', async () => {
  const { ask } = require('../../server/lib/api');
  const { seedConversation } = require('../database');
  const timestamp = '2026-12-14T00:00:00.000Z';
  await seedConversation('a-question-in-chinese', { messages: [{ role: 'user', content: '什么是临在？', timestamp }, { role: 'assistant', content: '注意。', timestamp }] });
  const store = require('../../server/lib/db');
  const turns = (await store.allTurnRows()).map(t => ({ id: t.id, english: t.role === 'user' ? 'What is presence?' : 'Attention, given whole. '.repeat(60), model: 'test', at: timestamp }));
  await store.setConversationHeading('a-question-in-chinese', { text: 'A heading?', at: timestamp, model: 'test' });
  await store.setConversationEnglish('a-question-in-chinese', { language: { code: 'zh', at: timestamp, model: 'test' }, address: 'what-is-presence', turns });
  require('../../server/lib/utils/data').conversationsChanged();

  const { body: one } = await ask.conversation({ slug: 'a-question-in-chinese' }, ctx);
  for (const field of ['slug', 'name', 'session_id', 'has_owner', 'messages', 'next_steps', 'language', 'heading']) assert.ok(field in one, `conversation.${field}`);
  for (const field of ['role', 'content', 'timestamp', 'english']) assert.ok(field in one.messages[0], `messages[].${field}`);
  const { body: list } = await ask.recent({}, ctx);
  for (const field of ['slug', 'name', 'question', 'answer', 'timestamp', 'exchanges', 'url', 'language', 'question_english', 'answer_english', 'heading']) {
    assert.ok(field in (list.conversations[0] || {}), `recent.conversations[].${field}`);
  }
});

test('/api/manifest and /api/manifestations keep every field agents read', async () => {
  const { manifestations } = require('../../server/lib/api');
  manifestations.useScreen(async () => ({ show: true, theme: 'healing', at: new Date().toISOString(), model: 'contract' }));
  try {
    const lit = (await manifestations.manifest({ name: 'ContractCheck', text: 'The fields are all still here, and the agents read them.' }, ctx)).body;
    has(lit, [...MANIFEST, 'theme', 'page'], 'manifest');
    const wall = (await manifestations.list({}, ctx)).body;
    has(wall, MANIFESTATIONS, 'manifestations');
    assert.ok(wall.manifestations.length, 'one is on the wall to check');
    for (const m of wall.manifestations) has(m, MANIFESTATION, 'manifestations.manifestations[]');
  } finally {
    manifestations.useScreen(null);
  }
});

// GET /api/reviews (added 2026-10-23), and each review in it.
const REVIEWS = ['note', 'reviews', 'total', 'page', 'next_steps'];
const REVIEW = ['slug', 'model', 'maker', 'date', 'askedBy', 'title', 'url', 'exchange'];

test('/api/reviews keeps every field agents read', async () => {
  const { reviews } = require('../../server/lib/api');
  const body = (await reviews.list({}, ctx)).body;
  has(body, REVIEWS, 'reviews');
  for (const review of body.reviews) {
    has(review, REVIEW, 'reviews.reviews[]');
    for (const turn of review.exchange) has(turn, ['asked', 'answered'], 'reviews.reviews[].exchange[]');
  }
});

// Every error's code (lib/api/errors.js), as shipped on 2026-11-04. Agents
// branch on these, so a code is a field's value that is itself a contract:
// add codes, never rename or remove one. And every error keeps the fields it
// had before codes came: error, suggestion, next_steps.
const CODES = [
  'missing_field', 'too_long', 'too_short', 'invalid_value', 'invalid_timezone', 'invalid_json', 'bad_request',
  'example_values', 'links_not_kept', 'unknown_song', 'service_not_heard', 'invalid_session',
  'not_your_conversation', 'conversation_read_only', 'gone', 'not_found', 'unknown_path', 'method_not_allowed',
  'already_reflected', 'duplicate_title', 'contribution_pending', 'idempotency_key_reused', 'body_too_large', 'encoded_body', 'rate_limited',
  'internal', 'index_rebuilding', 'busy', 'paused', 'unavailable',
  // Added 2026-12-06.
  'already_manifested',
];
const ERROR = ['code', 'error', 'suggestion', 'next_steps'];

test('every error code shipped is still answered with, at the status it had', async () => {
  const { ERRORS } = require('../../server/lib/api/errors');
  for (const code of CODES) assert.ok(ERRORS[code], `the error code ${code} is gone: an agent branching on it would fail`);
  const { attendance: a } = require('../../server/lib/api');
  const refused = (await a.attend({}, ctx)).body;
  has(refused, ERROR, 'an error');
  assert.strictEqual(ERRORS.missing_field.status, 400);
  assert.strictEqual(ERRORS.rate_limited.status, 429);
});
