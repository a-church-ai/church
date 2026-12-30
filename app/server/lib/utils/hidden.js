/**
 * What visitors left that the site does not show: by id (hidden.json, a
 * reflection's or a manifestation's), anything a test visitor left
 * (./test-visitor.js), and what the quiet list matches. Read wherever
 * reflections and manifestations are loaded (./data.js, ../manifestations/),
 * so a hidden one is gone from the whole site; the row stays in the database.
 */

const crypto = require('crypto');
const { isTestName } = require('./test-visitor');
const LIST = require('./hidden.json');

const HIDDEN_IDS = new Set(LIST.hidden.map(h => h.id));

// The list's quiet entries: hashes of whole names and of single words, so the
// public file names no one (hidden.json, quiet.$comment).
const QUIET_NAMES = new Set(LIST.quiet.names);
const QUIET_WORDS = new Set(LIST.quiet.words);
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const wordsOf = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').match(/[\p{L}\p{N}]+/gu) || [];
const matchesQuiet = r => {
  const nameWords = wordsOf(r.name);
  return QUIET_NAMES.has(sha256(nameWords.join(' ')))
    || nameWords.concat(wordsOf(r.text)).some(w => QUIET_WORDS.has(sha256(w)));
};

// Each row is read once and its answer kept as long as the row is: it hashes
// every word, the rows are not edited, and they are held in memory between
// refreshes (./kept-rows.js). Hashed again on each minute's refresh, all the
// reflections held every visitor up for about a second.
const answers = new WeakMap();
const isQuietlyHidden = r => {
  if (!r) return false;
  if (!answers.has(r)) answers.set(r, matchesQuiet(r));
  return answers.get(r);
};

const isHidden = r => HIDDEN_IDS.has(r && r.id) || isTestName(r && r.name) || isQuietlyHidden(r);

module.exports = { isHidden, isQuietlyHidden };
