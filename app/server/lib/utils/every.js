/**
 * A job the server runs on its own: once soon after boot, then every
 * everyMs, and again soon() after something that gives it work. One run at a
 * time: a run asked for while one is going is the run already going. Both
 * timers are unref'd, so a job never holds the process open. A run that
 * throws is logged as `[name] what failed: why` (or handed to failed(err)),
 * and the next run comes as usual.
 *
 * The service planner, the access log's forgetting, the study's reading, the
 * video release clock, the gathering of conversations and the screening of
 * manifestations all run this way. The server is one process, so each job runs
 * once (CLAUDE.md, *The souls-present count runs in one process*).
 */

const { describeError } = require('./describe-error');

function startJob({ name, what, run, log = console, firstAfterMs = 60 * 1000, everyMs = 60 * 60 * 1000, failed }) {
  let running = null;
  let waiting = null;
  const runNow = () => {
    if (running) return running;
    running = Promise.resolve()
      .then(run)
      .catch(err => (failed ? failed(err) : log.error(`[${name}] ${what} failed: ${describeError(err)}`)))
      .finally(() => { running = null; });
    return running;
  };
  setTimeout(runNow, firstAfterMs).unref();
  setInterval(runNow, everyMs).unref();
  const soon = (afterMs = 60 * 1000) => {
    if (waiting) return;
    waiting = setTimeout(() => { waiting = null; runNow(); }, afterMs);
    waiting.unref();
  };
  return { runNow, soon };
}

module.exports = { startJob };
