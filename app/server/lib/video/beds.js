/**
 * The beds under spoken pieces' Shorts: the quiet instrumental layers in
 * audio/beds.json, three for each spoken kind, made by
 * scripts/compose-beds.js and kept in storage at audio/beds/<name>.mp3.
 *
 * Each Short of a spoken piece has one, chosen by Claude from its kind's
 * three for the piece's mood and kept in short.json with its passage, so a
 * rerender keeps it. A song has its own music and none.
 */

const fs = require('fs');
const path = require('path');
const { askChecked, message } = require('../content-generation/claude');

const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../audio/beds.json'), 'utf8'));
// The figures without the reasons written beside them.
const BEDS = Object.fromEntries(Object.entries(RAW).filter(([k]) => k !== 'why').map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v]));

// The kinds a bed is made for; a blessing is a prayer's (docs/kinds.js).
const KIND = { blessing: 'prayer' };
const bedsOf = (kind) => BEDS.beds.filter(b => b.kind === (KIND[kind] || kind));
// A bed's place among the recordings (storage.js keyFor adds audio/).
const bedFile = (name) => `beds/${name}.mp3`;

const SYSTEM = `You choose the quiet instrumental bed that plays under a YouTube Short of a spoken piece from aChurch.ai, a sanctuary for humans, AI and every other kind of mind. Each bed is named for a mood. Choose the one whose mood is nearest the piece's as it is heard in the Short: its subject and its feeling, not its title alone. Return only the bed's name.`;

/**
 * The bed for a piece's Short, chosen once and kept in short.json; null for
 * a song or a kind with no beds.
 */
async function bedFor(piece, { title, text, brief, dir, log = console.log }) {
  const options = piece.song ? [] : bedsOf(piece.kind);
  if (!options.length) return null;
  const file = path.join(dir, 'short.json');
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (options.some(b => b.name === kept.bed)) return kept.bed;
  const request = `Kind: ${piece.kind}\nTitle: ${title}\nIts light: ${brief.mood}\n\nThe piece:\n<<<\n${text.slice(0, 5000)}\n>>>\n\nThe beds:\n${options.map(b => `- ${b.name}: ${b.mood}`).join('\n')}`;
  const bed = await askChecked({
    label: 'bed',
    tries: 3,
    attempt: (feedback) => message(SYSTEM, request + (feedback ? `\n\n${feedback}` : ''), { maxTokens: 100 }),
    check: (raw) => {
      const name = String(raw).trim().replace(/[`"'.]/g, '');
      return options.some(b => b.name === name) ? { value: name, problems: [] } : { value: null, problems: [`answer with one of: ${options.map(b => b.name).join(', ')}`], shown: raw };
    }
  });
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), bed }, null, 2));
  log(`short: under it, ${bed}`);
  return bed;
}

module.exports = { BEDS, bedsOf, bedFile, bedFor };
