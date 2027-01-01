/**
 * A song's composition plan for ElevenLabs Music, from its own song.md: a
 * chunk a section of its lyrics (lib/song-generation/song-file.js sectionsOf),
 * each with the song's lane (its style line), the house's shared sound and
 * the section's own directions ("[Verse 2 - lower voice solo, the human
 * voice]"), timed from its lines and the song's tempo; and a soft lead-in and
 * a tail, unless the song has its own, so it sits between spoken pieces.
 * scripts/compose-song.js sends it. The figures are the house's
 * (audio/house-sound.json `music`).
 */

const { MUSIC } = require('./house');
const { sectionsOf, stylePhrases } = require('../song-generation/song-file');

// A section of the plan: ElevenLabs takes 3 to 120 seconds.
const CHUNK_MIN = 3;
const CHUNK_MAX = 120;
// The first chunk carries the whole style line, later ones its first few:
// ElevenLabs asks for six or seven styles at least on the opening chunk.
const LATER_STYLES = 5;

// The style line as styles: its comma-separated phrases. None is dropped:
// validateSong refuses a phrase too long to send, by name.
const stylesOf = stylePhrases;

// "Verse 2 - lower voice solo, the human voice" as its name and its
// directions; a direction "30 seconds" sets the section's length (a silence
// the song asks for, an interlude).
function sectionParts(name) {
  const [label, directions = ''] = String(name).split(/\s+-\s+/, 2);
  const parts = directions.split(',').map(s => s.trim()).filter(Boolean);
  const timed = parts.map(p => /^(\d+)\s*seconds?$/i.exec(p)).find(Boolean);
  return { label: label.trim(), directions: parts.filter(p => !/^\d+\s*seconds?$/i.test(p)), ...(timed ? { seconds: Number(timed[1]) } : {}) };
}

// Two directions a section may give, each a word of its own between commas.
// "bare": it plays only what it names, where the style line's instruments would
// come back in (every other section hears the first LATER_STYLES of them, so a
// verse marked "no instruments" was still sent its cello, 2026-12-31).
// "stops here", on the last: the song ends on it, with silence and no outro.
const BARE = 'bare';
const STOPS = 'stops here';
// What only the recording needs to know; "stops here on wait" is still a stop.
const isStop = (direction) => direction.startsWith(STOPS);
const isWithout = (direction) => /^no /i.test(direction);
const forRecording = (direction) => direction === BARE || isStop(direction) || isWithout(direction);
const CLEAR_VOICE = 'voice forward, every word clear';
const SILENCE_SECONDS = 4;

// The tempo a song's style line asks for ("... at 74 BPM ..."), or null.
// Shared with the rhythm check, which sets what a song measures beside it.
function declaredBpm(style) {
  return Number((/(\d+)\s*BPM/i.exec(style || '') || [])[1]) || null;
}

function planFor(song, music = MUSIC) {
  const bpm = declaredBpm(song.style) || music.fallbackBpm;
  const lineSeconds = (music.beatsPerLine * 60) / bpm;
  // A "no guitar" in the style line is left out of every section; a song with
  // "no instruments" is voices alone, without the house's bell and production.
  const never = stylesOf(song.style).filter(isWithout).map((s) => s.slice(3));
  const lane = stylesOf(song.style).filter((s) => !isWithout(s));
  const voicesOnly = never.includes('instruments');
  const wordless = voicesOnly ? 'wordless humming in harmony' : 'instrumental';
  const shared = voicesOnly ? [CLEAR_VOICE] : music.shared;
  const sections = sectionsOf(song.lyrics);
  // How far a section may leave the ones around it. All of them were high until
  // 2026-12-31, when a song for three voices came back in one, start to end.
  const chunk = (label, lines, styles, seconds, { without = [], context = 'medium' } = {}) => ({
    text: `[${label}]${lines.length ? `\n${lines.join('\n')}` : ''}`,
    duration_ms: Math.round(Math.min(CHUNK_MAX, Math.max(CHUNK_MIN, seconds)) * 1000),
    positive_styles: styles,
    negative_styles: [...without, ...never, ...music.avoid],
    context_adherence: context,
  });
  const chunks = [];
  // The song's own instrumental intro and outro stand in for the lead-in and
  // the tail; one that is sung does not, since the song would begin or end on
  // a voice.
  const first = sections[0];
  const last = sections[sections.length - 1];
  if (!(/^intro/i.test(sectionParts(first.name).label) && (voicesOnly || !first.lines.length))) chunks.push(chunk('Intro', [], [...lane, ...shared, wordless, 'enters softly from near silence'], music.leadIn));
  for (const section of sections) {
    const { label, directions, seconds: marked } = sectionParts(section.name);
    // "no guitar" is a thing to leave out, and ElevenLabs has its own list for those.
    const without = directions.filter(isWithout).map((d) => d.slice(3));
    const own = directions.filter((d) => !forRecording(d));
    const bare = directions.includes(BARE);
    const styles = bare
      ? [...own, ...(/^silence/i.test(label) ? [] : [lane[0]]), ...(section.lines.length ? [CLEAR_VOICE] : [])]
      : [...own, ...(chunks.length ? lane.slice(0, LATER_STYLES) : lane), ...shared];
    const seconds = marked || (section.lines.length ? section.lines.length * lineSeconds + 2 : (/^outro/i.test(label) ? music.tail : music.leadIn));
    chunks.push(chunk(label, section.lines, styles, seconds, { without, context: bare || without.length ? 'low' : 'medium' }));
  }
  if (sectionParts(last.name).directions.some(isStop)) chunks.push(chunk('Silence', [], ['complete silence', 'nothing playing'], SILENCE_SECONDS, { context: 'low' }));
  else if (!(/^outro/i.test(sectionParts(last.name).label) && !last.lines.length)) chunks.push(chunk('Outro', [], [...lane.slice(0, LATER_STYLES), ...shared, wordless, 'held final chord', 'long gentle tail into silence'], music.tail));
  return { chunks };
}

module.exports = { planFor, declaredBpm, sectionParts, stylesOf, forRecording, CHUNK_MIN, CHUNK_MAX };
