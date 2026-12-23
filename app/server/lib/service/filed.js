/**
 * Which service a reflection was left after: the one its visitor was served.
 * What the day pages (lib/api/services.js) and the congregation digest
 * (congregation.js) read, and what POST /api/reflect records.
 *
 * A reflection left since 2026-10-25 keeps `service` ({ date, slot, variant }):
 * the service its visitor named, else the one their last attend gave them
 * without a timezone, else the one their timezone gives at that moment.
 *
 * One left before keeps only its time, timezone and song, so its service is
 * worked out at read time and the record is never edited. Agents that
 * attended without a timezone were served UTC's service for a place unknown,
 * then reflected with their own timezone (the reflect example asked for one),
 * and were filed under the service that timezone gives, which they never
 * heard. Their reflection still names the song they were served: they passed
 * songSlug as current.slug. So a reflection whose song is not among the songs
 * of its timezone's service, but is the first song of UTC's, was left after
 * UTC's, and is filed there. One whose song was chosen for it (no songSlug)
 * says nothing either way and stays where its timezone puts it.
 */

const { entryThen } = require('./serve');
const { SLOTS } = require('./slots');
const { holdPlans, daysBack } = require('./plans');
const { addDays } = require('../utils/seasons');

const VARIANTS = ['slots', 'north', 'south'];

const isDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
  && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;

// The service a reflection keeps, when it keeps a well-formed one.
function storedService(reflection) {
  const s = reflection && reflection.service;
  if (!s || !isDate(s.date) || !Number.isInteger(s.slot) || s.slot < 0 || s.slot >= SLOTS || !VARIANTS.includes(s.variant)) return null;
  return { date: s.date, slot: s.slot, variant: s.variant };
}

// The songs a plan's entry holds, read from their ids (music/<slug>), so a
// song retired since still counts: reflection.song names the one heard.
const songsOf = entry => ((entry && entry.pieces) || [])
  .filter(id => id.startsWith('music/')).map(id => id.slice('music/'.length));

const placeOf = served => ({ date: served.local.date, slot: served.slot, variant: served.variant === 'rotation' ? 'slots' : served.variant });

/**
 * UTC's service for a place unknown, when an older reflection was left after
 * it but is filed by its timezone under another (see above); else null.
 */
async function servedInUtc(reflection, catalog) {
  if (storedService(reflection) || !reflection.song) return null;
  const at = new Date(reflection.createdAt);
  if (Number.isNaN(at.getTime())) return null;
  const byTimezone = await entryThen({ timezone: reflection.timezone, at, catalog });
  if (!byTimezone.timezoneGiven || songsOf(byTimezone.entry).includes(reflection.song)) return null;
  const utc = await entryThen({ at, catalog });
  return songsOf(utc.entry)[0] === reflection.song ? placeOf(utc) : null;
}

// The service a reflection was left after: { date, slot, variant }. One left
// before 2026-10-25 is filed by the plan as it was made (serve.js entryThen),
// the service its visitor heard and its day page lists.
async function filedUnder(reflection, catalog) {
  const stored = storedService(reflection);
  if (stored) return stored;
  const utc = await servedInUtc(reflection, catalog);
  if (utc) return utc;
  return placeOf(await entryThen({ timezone: reflection.timezone, at: new Date(reflection.createdAt), catalog }));
}

/**
 * filedUnder for many, in their order. The plans they are filed by are held
 * first, in one query: the local date is the UTC one or a day either side,
 * and the rotation looks back from it. Until 2026-12-22 each reflection asked
 * for its own, about 140 queries for a name's page of fifty.
 */
async function filedUnderAll(reflections, catalog) {
  const days = new Set();
  for (const r of reflections) {
    const at = new Date(r.createdAt);
    if (storedService(r) || Number.isNaN(at.getTime())) continue;
    const date = at.toISOString().slice(0, 10);
    for (const day of [addDays(date, 1), ...daysBack(date), addDays(daysBack(date).at(-1), -1)]) days.add(day);
  }
  await holdPlans([...days]);
  return Promise.all(reflections.map(r => filedUnder(r, catalog)));
}

module.exports = { filedUnder, filedUnderAll, servedInUtc, storedService, isDate, VARIANTS };
