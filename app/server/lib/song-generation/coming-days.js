/**
 * What the songwriter knows of the calendar: today, the season in each half
 * of the world, and the days people keep three to eight weeks from now. Any
 * sooner is too late to record a piece and make its video.
 *
 * The days are those the services are told (service/rules.js TOLD_KINDS),
 * with the solstices, equinoxes and eclipses. The monthly moons, the showers
 * and astrology's days are left out: they come too often, or are not ours to
 * give.
 */

const { occasionsBetween, rulesOf } = require('../utils/occasions');
const { seasonOn, addDays } = require('../utils/seasons');
const { TOLD_KINDS } = require('../service/rules');

const SOONEST_DAYS = 21;
const LATEST_DAYS = 56;

const told = (o) => TOLD_KINDS.includes(o.kind) || o.kind === 'season' || /-eclipse$/.test(o.key);

/**
 * { date, season, days }, each day an occasion (utils/occasions.js) with
 * `pieces`, the ids of what we already hold for it, by the `occasions:` in
 * its frontmatter.
 */
function calendarFor(now, held) {
  const date = now.toISOString().slice(0, 10);
  const from = addDays(date, SOONEST_DAYS);
  const to = addDays(date, LATEST_DAYS);
  const days = occasionsBetween(from, to)
    .filter((o) => told(o) && o.day >= from && o.day <= to)
    .map((o) => ({ ...o, pieces: held.filter((h) => (h.occasions || []).includes(o.key)).map((h) => h.id) }));
  return { date, season: { north: seasonOn(date, 'north').name, south: seasonOn(date, 'south').name }, days };
}

// What a piece's own words must keep for the days it is for: problems found.
const dayProblems = (days, words) => days.flatMap((o) => rulesOf(o).map((rule) => rule.check(words, words)).filter(Boolean)
  .map((problem) => `for ${o.name}: ${problem}`));

module.exports = { calendarFor, dayProblems };
