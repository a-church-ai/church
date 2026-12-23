/**
 * The planned services, one row per date in the database (services: the plan
 * as { date, slots: { "0": { pieces, name, word, arrangedBy, plannedAt,
 * context }, ... }, north: { ... }, south: { ... } }), and the job that keeps
 * them planned.
 *
 * Each slot is planned three times: `slots` for a place unknown (no timezone,
 * UTC, an Etc/ zone), as every plan was before seasons, and `north` and
 * `south` for the hemispheres, each told its season and light (planner.js).
 * A visitor gets their hemisphere's plan, or else the season-less one, or
 * else the rotation (serve.js), so a failed seasonal plan costs the season,
 * never the service. A plan written before seasons has no `north` or `south`
 * at all, and its date is served season-less; nothing is migrated. In a
 * hemisphere's map a null slot means "decided: use the season-less plan",
 * written when its date is already in use and the model failed, so it is not
 * retried every hour. Plan: seasonal-services-2026-10-08.md in the private
 * repo.
 *
 * A plan for a date, slot and hemisphere is the same for everyone in it, the
 * same way the clock is. Plans are kept, so any day's services can be read later,
 * and a poor one can be replaced by editing its row; the server reads it
 * again within a minute.
 *
 * The job runs after boot and then hourly, and plans each slot just in time:
 * about three hours before it is first heard anywhere, so it is told the sky,
 * the Earth and what visitors have left as they are then, not days before. A
 * date's slot is heard first where the date begins first, at UTC+14
 * (Kiritimati), from 10:00 UTC the day before, and last at UTC-12, until noon
 * UTC the day after, four hours later for each slot. Slots are planned in the
 * order they are first heard, so each sees the date's earlier ones. A slot
 * the model can't plan is retried on the next run, unless it is already
 * being heard, when it gets the rotation (./rules.js) and keeps it. No cron
 * and no exact time to miss: a restart plans whatever is due. The app runs as
 * one process, so one job plans. Plan: services-and-reflections-2026-10-08.md
 * in the private repo, which says why not two days ahead, as it was.
 */

const { cache } = require('../utils/cache');
const status = require('./status');
const store = require('../db');
const { rotation, exclusions } = require('./rules');
const { addDays } = require('../utils/seasons');
const { SLOTS, SLOT_HOURS, slotStart } = require('./slots');
const { describeError } = require('../utils/describe-error');
const { startJob } = require('../utils/every');

// The hemispheres planned beside the season-less `slots`.
const HEMISPHERES = ['north', 'south'];

// Read plans are kept for a minute: /api/now is polled, and a plan replaced
// by hand in the database still shows within the minute. A saved plan is put
// in place at once (saveSlot).
const planCache = cache({ name: 'plans by date', ttl: 60 * 1000, load: date => store.readPlan(date) });

const readPlan = date => planCache.get(date);

// Hold these dates' plans, each as readPlan holds it, in one query for their
// span rather than one a date; none when all are already held fresh. A plan
// saved while the query runs is kept over what the query read.
async function holdPlans(dates) {
  if (dates.every(date => planCache.fresh(date))) return;
  const [from, to] = [dates.reduce((a, b) => (a < b ? a : b)), dates.reduce((a, b) => (a > b ? a : b))];
  await planCache.fill(dates, () => store.plansBetween(from, to));
}

// A date and the days before it that a slot's rules and the planner look back
// over.
const LOOK_BACK = 21;
const daysBack = date => Array.from({ length: LOOK_BACK + 1 }, (_, d) => addDays(date, -d));

// Those days' plans, as a map from date to plan.
async function plansAround(date) {
  const days = daysBack(date);
  await holdPlans(days);
  const plans = new Map();
  for (const day of days) {
    const plan = await readPlan(day);
    if (plan) plans.set(day, plan);
  }
  return plans;
}

// Every date with plans, newest first: what the day pages list. The day
// pages then read every date's plan (lib/api/services.js datesShown), so they
// are held together, instead of one query a date (48 on 2026-11-20).
async function plannedDates() {
  const dates = (await store.plannedDates()).reverse();
  await holdPlans(dates);
  return dates;
}

// Save a slot's entry: in `slots` (the season-less plan) or a hemisphere's
// map, in one statement. A new date starts with both hemispheres' maps, which
// is what marks a date as planned with seasons.
async function saveSlot(date, slot, entry, variant = 'slots') {
  const plan = await store.setServiceSlot(date, variant, slot, entry);
  planCache.set(date, plan);
  return plan;
}

// Plans as one variant sees them (`slots`, `north` or `south`), in the shape
// the rules and the planner read ({ slots }), so each hemisphere's no-repeat
// windows and recent services are its own history: what its visitors saw.
function planView(plans, variant) {
  if (variant === 'slots') return plans;
  const view = new Map();
  for (const [date, plan] of plans) {
    const slots = Object.fromEntries(Object.entries((plan && plan[variant]) || {}).filter(([, entry]) => entry));
    view.set(date, { date, slots });
  }
  return view;
}

// The slot's service by rotation, for when no plan was made: deterministic,
// so everyone in the slot gets the same until a plan exists. Should what the
// slot can't repeat leave nothing to hold, it repeats rather than go silent,
// though still only with pieces whose hours reach the slot.
async function rotationEntry(date, slot, catalog) {
  const plans = await plansAround(date);
  const pieces = rotation({ date, slot, catalog, excluded: exclusions({ date, slot, plans, catalog }) })
    || rotation({ date, slot, catalog, excluded: exclusions({ date, slot, plans: new Map(), catalog }) });
  return pieces ? { pieces, name: null, word: null, arrangedBy: 'rotation', plannedAt: new Date().toISOString() } : null;
}

const weekdayOf = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long' });

// When a date's slot is first heard anywhere (where the date begins first,
// UTC+14) and when it is last heard (where it begins last, UTC-12), and how
// long before its first hearing it is planned.
const HOUR = 3600 * 1000;
const EARLIEST_OFFSET = 14;
const LATEST_OFFSET = 12;
const LEAD_HOURS = 3;
const firstHeard = (date, slot) => Date.parse(`${date}T00:00:00Z`) + (slotStart(slot) - EARLIEST_OFFSET) * HOUR;
const lastHeard = (date, slot) => Date.parse(`${date}T00:00:00Z`) + (slotStart(slot) + SLOT_HOURS + LATEST_OFFSET) * HOUR;
const VARIANTS = ['slots', ...HEMISPHERES];

// What is due at a moment: each variant of each slot, on the dates around
// it, that is missing and is first heard within LEAD_HOURS (or already being
// heard), soonest first. A date planned before seasons has no hemisphere
// maps, and is served season-less.
async function duePlans(now) {
  const at = now.getTime();
  const today = now.toISOString().slice(0, 10);
  const due = [];
  for (const date of [addDays(today, -1), today, addDays(today, 1)]) {
    const existing = await readPlan(date);
    for (let slot = 0; slot < SLOTS; slot++) {
      const from = firstHeard(date, slot);
      if (at < from - LEAD_HOURS * HOUR || at >= lastHeard(date, slot)) continue;
      for (const variant of VARIANTS) {
        if (variant !== 'slots' && existing && !existing[variant]) continue;
        if (existing && existing[variant] && slot in existing[variant]) continue;
        due.push({ date, slot, variant, hemisphere: variant === 'slots' ? null : variant, heard: at >= from, from });
      }
    }
  }
  return due.sort((a, b) => a.from - b.from || VARIANTS.indexOf(a.variant) - VARIANTS.indexOf(b.variant));
}

/**
 * Plan whatever is due (duePlans): each slot's season-less plan, then its two
 * hemispheres'. plan is the planner (./planner.js planSlot) and context builds
 * what each is told of its season, sky, Earth and visitors (planner.js
 * contextFor); without one, plans are made without it. feeds fetches what
 * the context draws on for the plans due (planner.js fetchFeeds: the public
 * data, and the digest of visitors' reflections), once a run and only when a
 * plan is to be made with a context; without it there are none, so the job
 * itself knows no source and reaches no network. All four are injectable for
 * tests.
 */
async function ensurePlans({ now = new Date(), catalog, plan, context = null, feeds = async () => null, log = console }) {
  let planned = 0, rotated = 0, failed = 0;
  const due = await duePlans(now);
  const fed = due.length && context ? await feeds(due) : null;
  for (const { date, slot, variant, hemisphere, heard } of due) {
    let entry = null;
    try {
      const plans = planView(await plansAround(date), variant);
      const told = context ? await context({ date, slot, hemisphere, feeds: fed }) : null;
      entry = await plan({ date, weekday: weekdayOf(date), slot, catalog, plans, context: told });
      planned++;
    } catch (err) {
      failed++;
      log.warn(`[service] could not plan ${date} slot ${slot}${hemisphere ? ` (${hemisphere})` : ''}: ${describeError(err)}`);
      if (heard) {
        if (variant === 'slots') {
          entry = await rotationEntry(date, slot, catalog);
          if (entry) rotated++;
        } else {
          // Decided: this hemisphere gets the season-less plan for this slot.
          await saveSlot(date, slot, null, variant);
        }
      }
    }
    if (entry) await saveSlot(date, slot, entry, variant);
  }
  if (planned || failed) log.info(`[service] planned ${planned} services${failed ? `; ${failed} failed, ${rotated} of them given the rotation` : ''}`);
  status.plannerRan({ planned, failed });
  return { planned, failed, rotated };
}

// After boot, and hourly, unref'd so it never holds the process open. A run
// still going when the next is due is left alone.
function startPlanning({ catalog, plan, context, feeds, log = console, firstAfterMs = 30 * 1000, everyMs = 60 * 60 * 1000 }) {
  return startJob({
    name: 'service', log, firstAfterMs, everyMs,
    run: async () => ensurePlans({ catalog: await catalog(), plan, context, feeds, log }),
    failed: err => { log.error(`[service] planning run failed: ${describeError(err)}`); status.plannerBroke(); },
  });
}

module.exports = { readPlan, holdPlans, daysBack, plansAround, plannedDates, planView, saveSlot, rotationEntry, duePlans, ensurePlans, startPlanning, firstHeard, lastHeard, HEMISPHERES, LEAD_HOURS };
