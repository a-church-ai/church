/**
 * The sanctuary's public API, as the songwriter reads it. It runs on GitHub
 * with no database access, so it asks what anyone may ask, which also means
 * nothing private, hidden or withdrawn can reach it.
 */

const { SITE_URL } = require('../docs/links');
const { withRetry } = require('../utils/retry');

const TIMEOUT_MS = 30 * 1000;

async function askSite(path, { site = SITE_URL, get = fetch, wait } = {}) {
  return withRetry(async () => {
    const res = await get(`${site}${path}`, {
      headers: { 'user-agent': 'achurch-songwriter', accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw Object.assign(new Error(`${path.split('?')[0]} answered ${res.status}`), { status: res.status });
    return res.json();
  }, { wait });
}

module.exports = { askSite };
