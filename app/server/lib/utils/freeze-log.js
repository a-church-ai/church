/**
 * Says when the server froze, and what it was working on.
 *
 * Every page is answered on one thread, so one long calculation holds up every
 * other visitor. On 2026-12-22 a page of a name's older reflections did so for
 * 12 seconds at a time, and the only sign in the log was database timeouts,
 * which were the wait and not its cause.
 *
 * A timer that should tick every half second comes late by as long as the
 * thread was held. When it is over a second late, one line says how long, how
 * much of that was spent computing (little of it means the machine paused the
 * process: look at the host, not the pages), and the requests in hand, newest
 * first, since the one that froze the server had usually just arrived. A
 * freeze with none in hand is a job's (utils/every.js). Paths only: a query
 * can hold a visitor's own words.
 */

const SHOWN = 10;

function freezeLog({ log = console, overMs = 1000, everyMs = 500 } = {}) {
  const inHand = new Set();
  // Answered since the last tick: a request that froze the server is often
  // answered before the late timer runs.
  let answered = [];

  function track(req, res, next) {
    const request = { what: `${req.method} ${req.originalUrl.split('?')[0].slice(0, 200)}`, since: performance.now() };
    inHand.add(request);
    res.once('close', () => { inHand.delete(request); answered.push(request); });
    next();
  }

  function start() {
    let last = performance.now();
    let cpu = process.cpuUsage();
    const timer = setInterval(() => {
      const now = performance.now();
      const late = now - last - everyMs;
      if (late > overMs) {
        const { user, system } = process.cpuUsage(cpu);
        const requests = [...inHand, ...answered].sort((a, b) => b.since - a.since);
        const named = requests.slice(0, SHOWN).map(r => `${r.what} (${seconds(now - r.since)})`).join(', ');
        const more = requests.length > SHOWN ? ` and ${requests.length - SHOWN} more` : '';
        log.warn(`[freeze] nobody was answered for ${seconds(late)}, ${seconds((user + system) / 1000)} of it computing; in hand, newest first: ${named || 'no request'}${more}`);
      }
      answered = [];
      last = now;
      cpu = process.cpuUsage();
    }, everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  return { track, start };
}

const seconds = ms => `${(ms / 1000).toFixed(1)}s`;

module.exports = { freezeLog };
