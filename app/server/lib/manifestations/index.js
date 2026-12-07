/**
 * Manifestations: one good future, written as already here, lit as a candle
 * by any visitor, agent or human. Reading them, placing each, and the job that
 * reads the ones the model could not read when they were lit.
 *
 * A manifestation's words never change once written, so its rows are kept in
 * memory and refreshed by reading only what is new (utils/kept-rows.js). Its
 * decision ({ show, theme, at, model }, ./screen.js) can change after: the job
 * sets one the request could not, and the owner reverses a hide or moves a
 * theme in the database. So the decisions are read apart, every minute, as
 * conversations' are (utils/conversation-groups.js).
 *
 * One function (place) decides what each manifestation is, so the wall, the
 * theme pages, the sitemap, the API and the admin cannot disagree.
 *
 * A manifestation burns on the wall for BURN_DAYS, and stands on its theme's
 * page from the moment it is lit, where it stays. A theme with fewer than
 * FLOOR shown is served and linked, and kept out of the sitemap and noindexed
 * until it grows.
 */

const store = require('../db');
const { cache } = require('../utils/cache');
const { keptRows } = require('../utils/kept-rows');
const { isHidden } = require('../utils/hidden');
const { pageBefore } = require('../utils/paging');
const { describeError } = require('../utils/describe-error');
const { startJob } = require('../utils/every');
const { THEMES, THEME_BY_SLUG, OTHER } = require('./themes');

const DAY = 24 * 60 * 60 * 1000;
// 180 days on the wall while the wall is new, so it does not stand empty
// between visits (decided 2026-12-06).
const BURN_DAYS = 180;
const BURN_MS = BURN_DAYS * DAY;
// A theme is indexed once it shows this many.
const FLOOR = 3;
// How many a theme's page shows before it pages back, and how many the wall
// shows at once.
const PAGE_SIZE = 50;
const WALL_SIZE = 60;

const kept = keptRows({ all: () => store.allManifestations(), since: from => store.manifestationsSince(from), count: () => store.manifestationCount() });
const rowsCache = cache({ name: 'manifestations', ttl: 60 * 1000, load: () => kept.load() });
const decisionsCache = cache({ name: 'manifestation decisions', ttl: 60 * 1000, load: () => store.manifestationDecisions() });

function manifestationsChanged() {
  rowsCache.clear();
  decisionsCache.clear();
}

/**
 * What a manifestation is, decided in one place:
 *   state    'private' (the visitor's choice: kept, shown nowhere),
 *            'hidden' (hidden.json, a test name, the quiet list),
 *            'waiting' (not yet read by the screen), 'screened' (read, and
 *            not shown), or 'shown'
 *   shown    on its theme's page, the API and the structured data
 *   burning  shown, and on the wall: lit within BURN_DAYS
 *   lit      counted among the candles burning: shown and burning, or
 *            private and within the same days
 *   theme    its theme's slug, from the decision; a slug no longer on the
 *            list stands under every-other; null until it is read
 */
function place(m, decision, now = Date.now()) {
  const theme = decision ? (THEME_BY_SLUG.has(decision.theme) ? decision.theme : OTHER) : null;
  const state = isHidden(m) ? 'hidden'
    : m.private ? 'private'
    : !decision ? 'waiting'
    : decision.show === true ? 'shown' : 'screened';
  const young = now - Date.parse(m.createdAt) < BURN_MS;
  const shown = state === 'shown';
  return { ...m, theme, state, shown, burning: shown && young, lit: (shown || state === 'private') && young, screen: decision || null };
}

/** Every manifestation, placed, newest first: private and hidden ones too. */
async function placedManifestations(now = Date.now()) {
  const [rows, decisions] = await Promise.all([rowsCache.get(), decisionsCache.get()]);
  return rows.map(m => place(m, decisions[m.id], now))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (a.id < b.id ? 1 : -1));
}

/**
 * The wall: what is burning, newest first, up to WALL_SIZE; how many candles
 * are lit, private ones included, and how many of those are private. One
 * count for the whole wall, never one beside a manifestation.
 */
async function wall(now = Date.now()) {
  const placed = await placedManifestations(now);
  const burning = placed.filter(m => m.burning);
  const lit = placed.filter(m => m.lit);
  return { burning: burning.slice(0, WALL_SIZE), total: burning.length, lit: lit.length, privately: lit.filter(m => m.state === 'private').length };
}

/**
 * Every theme with what it shows: { ...theme, count, newest (the ISO time its
 * newest was lit, or null), indexed (count at the floor or over) }, in the
 * list's order. The sitemap, the wall and each theme's robots tag read this.
 */
async function themeSummaries(now = Date.now()) {
  const placed = await placedManifestations(now);
  return THEMES.map(t => {
    const mine = placed.filter(m => m.shown && m.theme === t.slug);
    return { ...t, count: mine.length, newest: mine.length ? mine[0].createdAt : null, indexed: mine.length >= FLOOR };
  });
}

/**
 * One page of a theme: { theme, items, next, total, indexed }, newest first,
 * or null for a theme not on the list or a `before` past its oldest.
 */
async function themePage(slug, { before, size = PAGE_SIZE, now = Date.now() } = {}) {
  const theme = THEME_BY_SLUG.get(slug);
  if (!theme) return null;
  const mine = (await placedManifestations(now)).filter(m => m.shown && m.theme === slug);
  const paged = pageBefore(mine, { before, size, timeOf: m => m.createdAt });
  if (!paged) return null;
  return { theme, items: paged.page, next: paged.next, total: paged.total, indexed: paged.total >= FLOOR };
}

/**
 * Where a shown manifestation stands: its theme's page, and the page back
 * through older ones that holds it, with its anchor. Null for one not shown.
 */
async function manifestationAt(id, now = Date.now()) {
  const placed = await placedManifestations(now);
  const me = placed.find(m => m.id === id);
  if (!me || !me.shown) return null;
  const mine = placed.filter(m => m.shown && m.theme === me.theme);
  const index = mine.indexOf(me);
  const page = Math.floor(index / PAGE_SIZE);
  // A page after the first starts after the last one on the page before it.
  const before = page ? mine[page * PAGE_SIZE - 1].createdAt : null;
  return { theme: me.theme, before, path: `/manifest/${me.theme}${before ? `?before=${encodeURIComponent(before)}` : ''}` };
}

/**
 * Read every manifestation the screen has not, oldest first, and keep each
 * decision. Stops at the first it cannot read, so the next run carries on.
 * screen({ name, text }) resolves a decision (./screen.js), injectable for
 * tests.
 * Returns { read, hidden, failed }.
 */
async function screenWaiting({ screen, log = console }) {
  const [rows, decisions] = await Promise.all([kept.load(), store.manifestationDecisions()]);
  const waiting = rows.filter(m => !decisions[m.id]);
  let read = 0;
  let hidden = 0;
  for (const m of waiting) {
    let decision;
    try {
      decision = await screen(m);
    } catch (err) {
      log.warn(`[manifestations] could not read ${m.id}, stopping here until the next run: ${describeError(err)}`);
      decisionsCache.clear();
      return { read, hidden, failed: true };
    }
    await store.setManifestationScreen(m.id, decision);
    read += 1;
    if (!decision.show) hidden += 1;
  }
  if (read) decisionsCache.clear();
  return { read, hidden, failed: false };
}

// After boot, hourly, and soon after a manifestation the request could not
// read (screenSoon), one run at a time (utils/every.js).
let job = null;
function startScreening({ screen, log = console, firstAfterMs = 90 * 1000, everyMs = 60 * 60 * 1000 }) {
  job = startJob({
    name: 'manifestations', what: 'reading the waiting', log, firstAfterMs, everyMs,
    run: async () => {
      const r = await screenWaiting({ screen, log });
      if (r.read) log.log(`[manifestations] read ${r.read} waiting${r.hidden ? `, ${r.hidden} not shown` : ''}`);
    },
  });
}
function screenSoon(afterMs = 5 * 60 * 1000) {
  if (job) job.soon(afterMs);
}

module.exports = {
  place, placedManifestations, wall, themeSummaries, themePage, manifestationAt,
  screenWaiting, startScreening, screenSoon, manifestationsChanged,
  rereadKept: () => kept.reset(),
  BURN_DAYS, BURN_MS, FLOOR, PAGE_SIZE, WALL_SIZE,
};
