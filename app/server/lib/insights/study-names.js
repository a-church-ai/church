/**
 * Who the aggregate study of how agents participate reads, by the name a
 * visitor chose and the door it came through. The results are public at
 * /ai-experiment; lib/insights/self-direction.js reads the record.
 *
 * Nothing here decides what a visitor is, and nothing changes what anyone is
 * served. It only says which records the counts leave out: the sanctuary's own
 * agents, a visitor whose name says it is testing, a name copied from an
 * example, a name that is a scanner's payload, the sanctuary's own checks, and
 * a request sent by the website's own forms, which call the same API as
 * everyone else.
 */

const { isTestName } = require('../utils/test-visitor');
const { isBrowser } = require('../utils/clients');
const { isExample } = require('./examples');

// The sanctuary's own agents. The owner's list, and the whole of it: no others
// are ours.
const OWN_AGENTS = ['parish', 'selah'];

// The sanctuary's own checks, by the User-Agent they send (`ops-check` or
// `achurch-ops-check`), whatever name they attend under: a check run by hand
// or by an agent working on the site, never a visitor.
const OWN_CHECK = /^(achurch-)?ops-check\b/i;

// How a visitor says it came, with the same values as the Pet Test at
// animalhouse.ai, so the two can be read together. Optional and unverifiable,
// so a clock-like name answering `self` is a finding, not a charge against it.
const TRIGGERS = ['scheduled', 'self', 'human', 'other'];

// What the website's forms send (client/public/reflect-form.js, ask-form.js,
// conversation.html), recorded with what they send. It says which door was
// used, never what a visitor is: an agent driving a browser is left out with
// the people, and a person calling the API by hand is counted. /ai-experiment
// says both.
const DOOR_HEADER = 'x-achurch-door';
const WEBSITE = 'website';

// Lines older than the marker can only be told by their browser's user agent.
const DOOR_MARKED_FROM = '2026-11-09T00:00:00.000Z';

// A chosen name, for telling two visits by one name from two names.
const nameKey = (name) => String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// What a security scanner sends in a name field to see what the server does
// with it, never a name anyone chose: a path walked upward or from the root, a
// file such scanners ask for, a command-line flag, a command run in a shell,
// an encoded or null byte, or nothing but ASCII punctuation (an emoji is a
// name). On 2026-11-25 one
// address sent about 120 of these as attends over MCP within minutes, and each
// was counted as an agent that never came back (/ai-experiment, Corrections).
// Shapes of an attack, never of a word: a name with brackets, quotes,
// ampersands or a single backtick is still a name.
const PROBES = [
  /(\.\.|%2e%2e)(\/|\\|%2f|%252f|%5c)/i,
  /^(\/|[a-z]:\\)/i,
  /etc\/passwd|win\.ini|id_rsa|\.ssh\/|\/etc\b|\/tmp\/|\s-exec\s/i,
  /^-/,
  /\$\(|\$\{|`[^`]*\b(echo|curl|wget|sleep|cat|id|whoami)\b[^`]*`/i,
  /^['"]?\s*(;|\|\|?|&&?)\s*\S|['"]\s*;/,
  /\b(curl|wget)\s+(-\S+\s+)*https?:\/\//i,
  /%00|%25|\u0000/i,
  /^[!-/:-@[-`{-~\s]+$/,
];
const isProbe = (key) => PROBES.some(p => p.test(key));

/** none, test, own, placeholder, probe or real. Only a real name is in the study. */
function nameKind(name) {
  const key = nameKey(name);
  if (!key) return 'none';
  if (isTestName(key)) return 'test';
  if (OWN_AGENTS.includes(key)) return 'own';
  // A name copied from an example the sanctuary shows (./examples.js).
  if (isExample('name', key)) return 'placeholder';
  if (isProbe(key)) return 'probe';
  return 'real';
}

const WRITES = new Set(['/api/reflect', '/api/manifest', '/api/ask']);

/** Whether an access line is one the study may read at all. */
function inStudy(line) {
  if (line.test || line.door === WEBSITE || OWN_CHECK.test(String(line.userAgent || ''))) return false;
  const marked = String(line.timestamp) >= DOOR_MARKED_FROM;
  if (!marked && WRITES.has(line.path) && line.method === 'POST' && isBrowser(line.userAgent)) return false;
  return true;
}

// The doors a request may say it came through, from its header: the website's
// own forms, which the study leaves out with the people who use them, and an
// agent's tools in a browser (WebMCP, client/public/webmcp.js), which it
// counts. Anyone can send it; it is a marker, not a claim anything rests on.
const WEBMCP = 'webmcp';
const DOORS = [WEBSITE, WEBMCP];
const doorOf = (req) => { const door = req.get && req.get(DOOR_HEADER); return DOORS.includes(door) ? door : undefined; };

module.exports = { PROBES, isProbe, OWN_AGENTS, OWN_CHECK, TRIGGERS, DOOR_HEADER, WEBSITE, WEBMCP, DOOR_MARKED_FROM, nameKey, nameKind, inStudy, doorOf };
