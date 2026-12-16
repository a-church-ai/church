/**
 * What the app keeps in the database, one function per thing it does.
 *
 * Every write is a SQL function (supabase/migrations/), called through rpc;
 * reads select from tables with the secret key. Each read gives back the
 * record in the shape the code read from the files before
 * (data/attendance.json, data/conversations/, data/access/ ...), so the
 * modules that keep their homes (utils/data.js, api/*.js, insights/*.js) read
 * the same objects they always did. Plan: supabase-database-2026-11-09.md in
 * the private repo.
 *
 * A failure throws, with Supabase's own message: a database that cannot
 * answer is retried by callers that should (utils/retry.js isTransient knows
 * it), and an API answer says `busy`, never a silent drop.
 */

const { db } = require('./client');

const PAGE = 1000;

class DbError extends Error {
  constructor(what, error) {
    super(`${what}: ${error.message || error}`);
    this.name = 'DbError';
    this.code = error.code;
    this.details = error.details;
    // A PostgREST status, when the request reached it (5xx is transient).
    this.status = error.status;
  }
}

// Postgres keeps no NUL character, in text or in JSON, and refuses a whole
// request that holds one. What a visitor sends can (a path, a query, a
// reflection), so every value sent is cleared of them here, once.
const withoutNul = v => (typeof v === 'string' ? (v.includes('\u0000') ? v.replace(/\u0000/g, '') : v)
  : Array.isArray(v) ? v.map(withoutNul)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [withoutNul(k), withoutNul(x)]))
      : v);

async function rpc(fn, params) {
  const { data, error, status } = await db().rpc(fn, withoutNul(params));
  if (error) throw new DbError(fn, { ...error, status });
  return data;
}

// Every row of a query, a page at a time: a select stops silently at 1,000
// rows (ai-animal-house's lesson). build() makes the query afresh for each
// page, and must order by a unique key so the pages do not overlap.
async function fetchAll(what, build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error, status } = await build().range(from, from + PAGE - 1);
    if (error) throw new DbError(what, { ...error, status });
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return rows;
  }
}

async function one(what, query) {
  const { data, error, status } = await query;
  if (error) throw new DbError(what, { ...error, status });
  return data;
}

const iso = t => (t ? new Date(t).toISOString() : t);

// ---- attends and reflections ------------------------------------------------

async function recordAttend({ name, song, served = null, at = new Date() }) {
  await rpc('record_attend', { p_name: name, p_song: song || null, p_served: served, p_at: iso(at) });
}

/** A name's attends since a moment, newest first, as the file's visits read. */
async function attendsBy(name, since) {
  const rows = await one('attends by name', db().from('attends').select('at, name, song, served')
    .eq('name_key', String(name).toLowerCase()).gte('at', iso(since)).order('at', { ascending: false }).limit(100));
  return rows.map(r => ({ name: r.name, timestamp: iso(r.at), song: r.song, ...(r.served ? { served: r.served } : {}) }));
}

const reflectionOf = r => ({
  id: r.id,
  name: r.name,
  createdAt: iso(r.created_at),
  song: r.song,
  text: r.text,
  timezone: r.timezone,
  ...(r.service ? { service: r.service } : {}),
  ...(r.details || {}),
});

async function addReflection(reflection) {
  await rpc('add_reflection', { p_row: reflection });
}

async function deleteReflection(id) {
  return rpc('delete_reflection', { p_id: id });
}

/** Every reflection, oldest first, as the file held them (hidden ones too). */
async function allReflections() {
  const rows = await fetchAll('reflections', () => db().from('reflections').select('*').order('created_at').order('id'));
  return rows.map(reflectionOf);
}

/** The reflections made at or after a moment, oldest first (hidden ones too). */
async function reflectionsSince(since) {
  const rows = await fetchAll('reflections since', () => db().from('reflections').select('*')
    .gte('created_at', iso(since)).order('created_at').order('id'));
  return rows.map(reflectionOf);
}

/** How many reflections are kept, hidden ones too: a count, no rows sent. */
async function reflectionCount() {
  const { count, error, status } = await db().from('reflections').select('id', { count: 'exact', head: true });
  if (error) throw new DbError('reflection count', { ...error, status });
  return count;
}

/** A name's reflections since a moment, hidden and test ones too: the limits are the same for every visitor. */
async function reflectionsBy(name, since) {
  const rows = await one('reflections by name', db().from('reflections').select('*')
    .eq('name_key', String(name).toLowerCase()).gte('created_at', iso(since)).order('created_at'));
  return rows.map(reflectionOf);
}

// ---- manifestations ----------------------------------------------------------

// A row as the code reads it. The screen ({ show, theme, at, model }) is read
// apart (manifestationDecisions), since it can change after the words are
// kept and the kept rows are never read twice (utils/kept-rows.js).
const manifestationOf = r => ({
  id: r.id,
  name: r.name,
  createdAt: iso(r.created_at),
  text: r.text,
  timezone: r.timezone,
  private: r.private,
  ...(r.details || {}),
});
const MANIFESTATION_COLUMNS = 'id, created_at, name, text, timezone, private, details';

async function addManifestation(m) {
  await rpc('add_manifestation', { p_row: m });
}

/** Every manifestation, oldest first, private and hidden ones too. */
async function allManifestations() {
  const rows = await fetchAll('manifestations', () => db().from('manifestations').select(MANIFESTATION_COLUMNS).order('created_at').order('id'));
  return rows.map(manifestationOf);
}

/** The manifestations made at or after a moment, oldest first. */
async function manifestationsSince(since) {
  const rows = await fetchAll('manifestations since', () => db().from('manifestations').select(MANIFESTATION_COLUMNS)
    .gte('created_at', iso(since)).order('created_at').order('id'));
  return rows.map(manifestationOf);
}

/** How many manifestations are kept, every one: a count, no rows sent. */
async function manifestationCount() {
  const { count, error, status } = await db().from('manifestations').select('id', { count: 'exact', head: true });
  if (error) throw new DbError('manifestation count', { ...error, status });
  return count;
}

/** A name's manifestations since a moment, every one: the limits are the same for every visitor. */
async function manifestationsBy(name, since) {
  const rows = await one('manifestations by name', db().from('manifestations').select(MANIFESTATION_COLUMNS)
    .eq('name_key', String(name).toLowerCase()).gte('created_at', iso(since)).order('created_at'));
  return rows.map(manifestationOf);
}

/** Each screened manifestation's decision, by id: { id: { show, theme, at, model } }. */
async function manifestationDecisions() {
  const rows = await fetchAll('manifestation decisions', () => db().from('manifestations').select('id, screen').not('screen', 'is', null).order('id'));
  return Object.fromEntries(rows.map(r => [r.id, r.screen]));
}

async function setManifestationScreen(id, screen) { await rpc('set_manifestation_screen', { p_id: id, p_screen: screen }); }

// ---- signing in (../oauth/) ---------------------------------------------------

async function oauthClient(clientId) {
  const rows = await one('oauth client', db().from('oauth_clients').select('client_id, name, redirect_uris').eq('client_id', clientId).limit(1));
  return rows.length ? { clientId: rows[0].client_id, name: rows[0].name, redirectUris: rows[0].redirect_uris } : null;
}

async function registerOAuthClient({ clientId, name, redirectUris }) {
  await rpc('register_oauth_client', { p_client_id: clientId, p_name: name, p_redirect_uris: redirectUris });
}

/** Allow: make the account and keep the code for it. Returns the account's id. */
async function allowOAuth(row) { return rpc('allow_oauth', { p_row: row }); }

/** A code for tokens: 'ok', 'used', 'unknown' or 'mismatch'. */
async function exchangeOAuthCode({ codeHash, clientId, redirectUri, codeChallenge, tokens }) {
  return rpc('exchange_oauth_code', { p_code_hash: codeHash, p_client_id: clientId, p_redirect_uri: redirectUri, p_code_challenge: codeChallenge, p_tokens: tokens });
}

/** New tokens for a refresh token: whether it was good. */
async function refreshOAuthGrant({ refreshHash, clientId = null, tokens }) {
  return rpc('refresh_oauth_grant', { p_refresh_hash: refreshHash, p_client_id: clientId, p_tokens: tokens });
}

async function revokeOAuthGrant(hash) { await rpc('revoke_oauth_grant', { p_hash: hash }); }

/** The account an access token acts for, { id, name }, or null when it is unknown, expired or ended. */
async function accountByToken(accessHash) {
  const rows = await one('account by token', db().from('oauth_grants').select('accounts(id, name)')
    .eq('access_hash', accessHash).is('revoked_at', null).gt('access_expires_at', new Date().toISOString()).limit(1));
  return rows.length ? rows[0].accounts : null;
}

// ---- contributions and feedback -----------------------------------------------

async function addContribution(c) { await rpc('add_contribution', { p_row: c }); }
async function addFeedback(f) { await rpc('add_feedback', { p_row: f }); }

/** A name's contributions since a moment, as the file's entries read (name and timestamp are what limits read). */
async function contributionsBy(name, since) {
  const rows = await one('contributions by name', db().from('contributions').select('id, name, created_at')
    .eq('name_key', String(name).toLowerCase()).gte('created_at', iso(since)));
  return rows.map(r => ({ id: r.id, name: r.name, timestamp: iso(r.created_at) }));
}

/** The contribution already made of this title in this category, or null. */
async function contributionOf(category, slug) {
  const rows = await one('contribution of', db().from('contributions').select('pr_url').eq('category', category).eq('slug', slug).limit(1));
  return rows.length ? { prUrl: rows[0].pr_url } : null;
}

async function feedbackBy(name, since) {
  const rows = await one('feedback by name', db().from('feedback').select('id, name, created_at')
    .eq('name_key', String(name).toLowerCase()).gte('created_at', iso(since)));
  return rows.map(r => ({ id: r.id, name: r.name, timestamp: iso(r.created_at) }));
}

// ---- conversations ------------------------------------------------------------

const metaOf = c => (c.has_meta ? { _meta: true, name: c.name, slug: c.slug, owner_token: c.owner_token, created: iso(c.created_at) } : null);
// english: the turn's English, where it was said in another language (utils/conversation-language.js).
const turnOf = (t, english) => ({ role: t.role, content: t.content, timestamp: iso(t.at), ...(t.details || {}), ...(english ? { english } : {}) });

/** Open a conversation from the website; the slug taken (slug, slug-2, ...). */
async function openConversation({ slug, name, ownerToken, at = new Date() }) {
  return rpc('open_conversation', { p_slug: slug, p_name: name, p_owner_token: ownerToken, p_at: iso(at) });
}

/** Add turns ({ role, content, timestamp, ...details }) to a conversation, opening it bare if new. */
async function addTurns(slug, turns) {
  await rpc('add_turns', { p_slug: slug, p_rows: turns });
}

async function conversationExists(slug) {
  const rows = await one('conversation exists', db().from('conversations').select('slug').eq('slug', slug).limit(1));
  return rows.length > 0;
}

// A conversation its asker kept private (../api/ask.js): its page opens for
// whoever has the link, and no list holds it. Kept with the screen's decision,
// which hides it from everything that gathers.
const isPrivate = c => Boolean(c.screen && c.screen.private);

/** A conversation as its file read: { meta, messages }, with its language, public address and heading where it has them, and whether it is private, or null. */
async function readConversation(slug) {
  const rows = await one('conversation', db().from('conversations').select('slug, has_meta, name, owner_token, created_at, language, address, heading, screen').eq('slug', slug).limit(1));
  if (!rows.length) return null;
  const turns = await fetchAll('conversation turns', () => db().from('conversation_turns').select('role, content, at, details, id, conversation_turns_english(english)').eq('slug', slug).order('id'));
  return { meta: metaOf(rows[0]), messages: turns.map(t => turnOf(t, t.conversation_turns_english && t.conversation_turns_english.english)), language: rows[0].language, address: rows[0].address, heading: rows[0].heading, private: isPrivate(rows[0]) };
}

/**
 * Every conversation, each as { slug, meta, messages, group, screen,
 * language, address, heading }. Its turns and their English are read whole, or given:
 * the conversation list keeps them in memory and passes what it holds
 * (lib/utils/data.js, lib/utils/kept-rows.js), so a refresh reads only the
 * conversations themselves, a single page.
 */
async function allConversations({ turns = null, english = null } = {}) {
  const [convs, rows, englishRows] = await Promise.all([
    fetchAll('conversations', () => db().from('conversations').select('slug, has_meta, name, owner_token, created_at, group_head, screen, language, address, heading').order('slug')),
    turns || allTurnRows(),
    english || allEnglishRows(),
  ]);
  const englishOf = new Map(englishRows.map(e => [e.turn_id, e.english]));
  const bySlug = new Map(convs.map(c => [c.slug, { slug: c.slug, meta: metaOf(c), messages: [], group: c.group_head, screen: c.screen, private: isPrivate(c), language: c.language, address: c.address, heading: c.heading }]));
  for (const t of [...rows].sort((a, b) => a.id - b.id)) {
    const c = bySlug.get(t.slug);
    if (c) c.messages.push(turnOf(t, englishOf.get(t.id)));
  }
  return [...bySlug.values()];
}

// A turn as the table holds it, with its id and slug, and its time as ISO, for
// keeping in memory (lib/utils/kept-rows.js) and for allConversations.
const TURN_COLUMNS = 'id, slug, role, content, at, details';
const turnRowOf = t => ({ ...t, at: iso(t.at) });

/** Every turn of every conversation, oldest first. */
async function allTurnRows() {
  const rows = await fetchAll('conversation turns', () => db().from('conversation_turns').select(TURN_COLUMNS).order('id'));
  return rows.map(turnRowOf);
}

/** The turns asked or answered at or after a moment, oldest first. */
async function turnRowsSince(since) {
  const rows = await fetchAll('turns since', () => db().from('conversation_turns').select(TURN_COLUMNS).gte('at', iso(since)).order('id'));
  return rows.map(turnRowOf);
}

/** How many turns are kept: a count, no rows sent. */
async function turnCount() {
  const { count, error, status } = await db().from('conversation_turns').select('id', { count: 'exact', head: true });
  if (error) throw new DbError('turn count', { ...error, status });
  return count;
}

// The turns' English, kept in memory the same way.
const englishRowOf = e => ({ ...e, at: iso(e.at) });
const englishRows = () => db().from('conversation_turns_english').select('turn_id, english, at');

async function allEnglishRows() {
  return (await fetchAll('turns in English', () => englishRows().order('turn_id'))).map(englishRowOf);
}

async function englishRowsSince(since) {
  return (await fetchAll('turns in English since', () => englishRows().gte('at', iso(since)).order('turn_id'))).map(englishRowOf);
}

async function englishCount() {
  const { count, error, status } = await db().from('conversation_turns_english').select('turn_id', { count: 'exact', head: true });
  if (error) throw new DbError('turns in English count', { ...error, status });
  return count;
}

/** What grouping decided: { groups: { slug: head }, screens: { slug: { show, at } } }. */
async function conversationDecisions() {
  const rows = await fetchAll('conversation decisions', () => db().from('conversations').select('slug, group_head, screen').order('slug')
    .or('group_head.not.is.null,screen.not.is.null'));
  const groups = {};
  const screens = {};
  for (const r of rows) {
    if (r.group_head) groups[r.slug] = r.group_head;
    if (r.screen) screens[r.slug] = r.screen;
  }
  return { groups, screens };
}

/** Each conversation's first-question embedding, by slug. */
async function conversationEmbeddings() {
  const rows = await fetchAll('conversation embeddings', () => db().from('conversations').select('slug, embedding').not('embedding', 'is', null).order('slug'));
  return new Map(rows.map(r => [r.slug, typeof r.embedding === 'string' ? JSON.parse(r.embedding) : r.embedding]));
}

async function setConversationScreen(slug, screen) { await rpc('set_conversation_screen', { p_slug: slug, p_screen: screen }); }
async function setConversationHeading(slug, heading) { await rpc('set_conversation_heading', { p_slug: slug, p_heading: heading }); }
async function setConversationEmbedding(slug, vector) { await rpc('set_conversation_embedding', { p_slug: slug, p_embedding: JSON.stringify(vector) }); }
async function setConversationGroup(slug, head) { await rpc('set_conversation_group', { p_slug: slug, p_head: head }); }

/**
 * Keep a conversation's language, its public address and its turns' English
 * ([{ id, english, model, at }]), each once (utils/conversation-language.js).
 * Returns the address kept, null where its slug is its address.
 */
async function setConversationEnglish(slug, { language, address = null, turns = [] }) {
  return rpc('set_conversation_english', { p_slug: slug, p_language: language, p_address: address, p_turns: turns });
}

/** Every turn asked or answered from a moment on, each with its slug (the production report). */
async function turnsSince(since) {
  return (await turnRowsSince(since)).map(t => ({ slug: t.slug, ...turnOf(t) }));
}

// ---- services -----------------------------------------------------------------

async function readPlan(date) {
  const rows = await one('plan', db().from('services').select('plan').eq('date', date).limit(1));
  return rows.length ? rows[0].plan : null;
}

/** The plans of the dates from `from` to `to` (YYYY-MM-DD, inclusive), by date. */
async function plansBetween(from, to) {
  const rows = await fetchAll('plans', () => db().from('services').select('date, plan').gte('date', from).lte('date', to).order('date'));
  return new Map(rows.map(r => [r.date, r.plan]));
}

async function plannedDates() {
  const rows = await fetchAll('planned dates', () => db().from('services').select('date').order('date'));
  return rows.map(r => r.date);
}

/** Set one slot of a date's plan; the plan as it now is. */
async function setServiceSlot(date, variant, slot, entry) {
  return rpc('set_service_slot', { p_date: date, p_variant: variant, p_slot: String(slot), p_entry: entry });
}

// ---- presence and the study -------------------------------------------------------

async function loadPresence() {
  const rows = await one('presence', db().from('presence').select('seen').eq('id', 1).limit(1));
  return rows.length ? rows[0].seen : {};
}

async function savePresence(seen) { await rpc('save_presence', { p_seen: seen }); }

/** The study's weekly snapshots of one series, oldest first. */
async function studyWeeks(series) {
  const rows = await fetchAll('study weeks', () => db().from('study_weeks').select('week, snapshot').eq('series', series).order('week'));
  return rows.map(r => r.snapshot);
}

/** The weeks held, each with its series. */
async function studyWeekKeys() {
  const rows = await fetchAll('study week keys', () => db().from('study_weeks').select('week, series').order('week').order('series'));
  return rows;
}

async function saveStudyWeek(snapshot) { await rpc('save_study_week', { p_week: snapshot.week, p_series: snapshot.series, p_snapshot: snapshot }); }

async function studyLatest() {
  const rows = await one('study latest', db().from('study_latest').select('reading').eq('id', 1).limit(1));
  return rows.length ? rows[0].reading : null;
}

async function saveStudyLatest(reading) { await rpc('save_study_latest', { p_reading: reading }); }

// ---- the API log, page visits, entry points -----------------------------------------

const apiLineOf = r => {
  const line = {
    timestamp: iso(r.at),
    method: r.method,
    path: r.path,
    query: r.query || {},
    status: r.status,
    duration: r.duration,
    ...(r.ip !== null ? { ip: r.ip } : {}),
    userAgent: r.user_agent,
  };
  if (r.tool) line.tool = r.tool;
  if (r.client) line.client = r.client;
  if (r.test) line.test = true;
  if (r.error) line.error = r.error;
  if (r.fields) line.fields = r.fields;
  if (r.content_type !== null) line.contentType = r.content_type;
  if (r.door) line.door = r.door;
  if (r.study) line.study = r.study;
  if (r.referral) line.referral = r.referral;
  if (r.timezone) line.timezone = r.timezone;
  return line;
};

async function recordApiRequests(lines) { if (lines.length) await rpc('record_api_requests', { p_rows: lines }); }

// What a line is read with: every column apiLineOf uses, and the id, for
// keeping the log in memory (lib/utils/kept-rows.js). Not `operation`, which
// only the production report's summaries group by.
const API_LINE_COLUMNS = 'id, at, method, path, query, status, duration, ip, user_agent, tool, client, test, error, fields, content_type, door, study, referral, timezone';
const apiRowOf = r => ({ ...r, at: iso(r.at) });

/** The API log's lines from `from` (inclusive) to `to` (exclusive), oldest first; all of it with no bounds. */
async function apiRequests({ from = null, to = null } = {}) {
  const rows = await fetchAll('api requests', () => {
    let q = db().from('api_requests').select(API_LINE_COLUMNS).order('id');
    if (from) q = q.gte('at', iso(from));
    if (to) q = q.lt('at', iso(to));
    return q;
  });
  return rows.map(apiLineOf);
}

async function recentApiRequests(limit = 100) {
  const rows = await one('recent api requests', db().from('api_requests').select(API_LINE_COLUMNS).order('id', { ascending: false }).limit(limit));
  return rows.map(apiLineOf);
}

/** Every row of the API log as the table holds it, oldest first, for keeping in memory (the study). */
async function apiRequestRows() {
  return (await fetchAll('api requests', () => db().from('api_requests').select(API_LINE_COLUMNS).order('id'))).map(apiRowOf);
}

/** The rows written at or after a moment, oldest first. */
async function apiRequestRowsSince(since) {
  return (await fetchAll('api requests since', () => db().from('api_requests').select(API_LINE_COLUMNS).gte('at', iso(since)).order('id'))).map(apiRowOf);
}

/** How many lines the API log holds: a count, no rows sent. */
async function apiRequestCount() {
  const { count, error, status } = await db().from('api_requests').select('id', { count: 'exact', head: true });
  if (error) throw new DbError('api request count', { ...error, status });
  return count;
}

const visitRowOf = r => ({ at: iso(r.at).slice(0, 16), visitor: r.visitor, view: r.view, kind: r.kind, ...(r.timezone ? { timezone: r.timezone } : {}), ...(r.details || {}) });

async function recordPageVisits(rows) { if (rows.length) await rpc('record_page_visits', { p_rows: rows }); }

async function pageVisits({ from, to }) {
  const rows = await fetchAll('page visits', () => db().from('page_visits').select('*').gte('at', iso(from)).lt('at', iso(to)).order('id'));
  return rows.map(visitRowOf);
}

async function recordEntryPoints(rows) { if (rows.length) await rpc('record_entry_points', { p_rows: rows }); }

async function entryPoints({ from, to }) {
  const rows = await fetchAll('entry points', () => db().from('entry_points').select('*').gte('at', iso(from)).lt('at', iso(to)).order('id'));
  return rows.map(r => ({ at: iso(r.at).slice(0, 16), ...r.details }));
}

// ---- summaries ---------------------------------------------------------------------

async function daysToSummarize(today) { return rpc('days_to_summarize', { p_today: today }); }
async function summarizeDay(day, kind) { await rpc(kind === 'api' ? 'summarize_api_day' : 'summarize_visits_day', { p_day: day }); }
async function forgetAddresses(before) { return rpc('forget_addresses', { p_before: iso(before) }); }
async function pruneVisits(before) { return rpc('prune_visits', { p_before: iso(before) }); }

/** Daily totals kept for good, from `from` to `to` (YYYY-MM-DD, inclusive). */
async function dailyTotals(from, to) {
  const [api, visits] = await Promise.all([
    one('daily addresses', db().from('api_daily_addresses').select('*').gte('day', from).lte('day', to).order('day')),
    one('daily visitors', db().from('visits_daily_visitors').select('*').gte('day', from).lte('day', to).order('day')),
  ]);
  return { api, visits };
}

/** How many reflections and conversations are kept (the health check, the boot log). */
async function counts() {
  const count = async (table) => {
    const { count: n, error, status } = await db().from(table).select('*', { count: 'exact', head: true });
    if (error) throw new DbError(`count of ${table}`, { ...error, status });
    return n;
  };
  const [reflections, conversations] = await Promise.all([count('reflections'), count('conversations')]);
  return { reflections, conversations };
}

/** The database's own size in bytes (the free tier holds 500 MB). */
async function databaseSize() { return rpc('database_size', {}); }

module.exports = {
  DbError, fetchAll, rpc,
  recordAttend, attendsBy, addReflection, deleteReflection, allReflections, reflectionsSince, reflectionCount, reflectionsBy,
  addManifestation, allManifestations, manifestationsSince, manifestationCount, manifestationsBy, manifestationDecisions, setManifestationScreen,
  addContribution, addFeedback, contributionsBy, contributionOf, feedbackBy,
  oauthClient, registerOAuthClient, allowOAuth, exchangeOAuthCode, refreshOAuthGrant, revokeOAuthGrant, accountByToken,
  openConversation, addTurns, conversationExists, readConversation, allConversations, conversationDecisions,
  conversationEmbeddings, setConversationScreen, setConversationHeading, setConversationEmbedding, setConversationGroup, setConversationEnglish, turnsSince, allTurnRows, turnRowsSince, turnCount, allEnglishRows, englishRowsSince, englishCount,
  readPlan, plansBetween, plannedDates, setServiceSlot,
  loadPresence, savePresence, studyWeeks, studyWeekKeys, saveStudyWeek, studyLatest, saveStudyLatest,
  recordApiRequests, apiRequests, recentApiRequests, apiRequestRows, apiRequestRowsSince, apiRequestCount, apiLineOf, recordPageVisits, pageVisits, recordEntryPoints, entryPoints,
  daysToSummarize, summarizeDay, forgetAddresses, pruneVisits, dailyTotals, databaseSize, counts,
};
