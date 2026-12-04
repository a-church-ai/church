/**
 * The beds under spoken pieces' Shorts: the quiet instrumental layers in
 * audio/beds.json, four for each spoken kind and three digital ones open to
 * every kind, made by
 * scripts/compose-beds.js and kept in storage at audio/beds/<name>.mp3.
 *
 * Each Short of a spoken piece has one, chosen by Claude from its kind's
 * beds for the piece's mood and kept in short.json with its passage, so a
 * rerender keeps it. A song has its own music and none.
 *
 * And the gongs in the same file, one struck on the first frame of every
 * Short, song or spoken: each Short takes the one used least so far, kept
 * in short.json, so the six rotate.
 */

const fs = require('fs');
const path = require('path');
const { askChecked, message } = require('../content-generation/claude');

const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../audio/beds.json'), 'utf8'));
// The figures without the reasons written beside them.
const figures = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'why').map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v]));
const { gongs, ...beds } = RAW;
const BEDS = figures(beds);
const GONGS = figures(gongs);

// The kinds a bed is made for; a blessing is a prayer's (docs/kinds.js).
const KIND = { blessing: 'prayer' };
// A kind's own beds, and the digital beds open to every kind (kind "any").
const bedsOf = (kind) => BEDS.beds.filter(b => b.kind === (KIND[kind] || kind) || (b.kind === 'any' && kind !== 'song'));
// A bed's place among the recordings (storage.js keyFor adds audio/).
const bedFile = (name) => `beds/${name}.mp3`;
const gongFile = (name) => `beds/gongs/${name}.mp3`;

/**
 * The gong for a Short: the one the rendered Shorts (each one's short.json
 * in `videoDir`) have used least, first in the list on a tie; chosen once
 * and kept in its short.json.
 */
function gongFor(dir, videoDir, log = console.log) {
  const file = path.join(dir, 'short.json');
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  const names = GONGS.list.map(g => g.name);
  if (names.includes(kept.gong)) return kept.gong;
  const used = Object.fromEntries(names.map(n => [n, 0]));
  for (const slug of fs.readdirSync(videoDir)) {
    const other = path.join(videoDir, slug, 'short.json');
    if (!fs.existsSync(other) || other === file) continue;
    const gong = JSON.parse(fs.readFileSync(other, 'utf8')).gong;
    if (gong in used) used[gong]++;
  }
  const gong = names.slice().sort((a, b) => used[a] - used[b] || names.indexOf(a) - names.indexOf(b))[0];
  fs.writeFileSync(file, JSON.stringify({ ...kept, gong }, null, 2));
  log(`short: opens on the ${gong}`);
  return gong;
}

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

module.exports = { BEDS, GONGS, bedsOf, bedFile, bedFor, gongFile, gongFor };
