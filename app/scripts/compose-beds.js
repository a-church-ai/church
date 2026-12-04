#!/usr/bin/env node
/**
 * The beds under spoken pieces' Shorts (audio/beds.json), composed on
 * ElevenLabs Music, set to the beds' level and kept in storage at
 * audio/beds/<name>.mp3; and the gongs struck at the start of every Short,
 * made on ElevenLabs' sound effects, at audio/beds/gongs/<name>.mp3:
 *
 *   node scripts/compose-beds.js                 every bed and gong not yet in storage (a gong's
 *                                                take already in media/beds/gongs/ is used, not made)
 *   node scripts/compose-beds.js <name> ...      these, again if asked
 *   node scripts/compose-beds.js --dry-run       what would be made, nothing spent
 *   node scripts/compose-beds.js --level         set every composed bed and gong (its take, kept beside it
 *                                                as <name>.raw.mp3) to its level again, measure where a
 *                                                bed enters, and store them, nothing spent
 *
 * Where a bed enters, its first moment within ENTERS_WITHIN dB of its level,
 * is written into audio/beds.json as its `enters`: a Short starts the bed
 * there, not in the quiet it may open on (the owner, 2026-12-04: "they seem to
 * start out slow").
 *
 * Music spends the ElevenLabs quota other projects share: each bed is about
 * 75 seconds. The credits a bed took are printed, read from the account
 * before and after.
 */

require('../server/lib/utils/env').loadEnv();
const fs = require('fs');
const { spawnSync } = require('child_process');
const path = require('path');
const { compose, soundEffect } = require('../server/lib/audio/elevenlabs');
const { MUSIC } = require('../server/lib/audio/house');
const { uploadRecording, downloadRecording, listObjects } = require('../server/lib/audio/storage');
const { ffmpeg } = require('../server/lib/audio/assemble');
const { BEDS, GONGS, bedFile, gongFile } = require('../server/lib/video/beds');

const OUT = path.join(__dirname, '..', 'media', 'beds');
const BEDS_FILE = path.join(__dirname, '..', '..', 'audio', 'beds.json');

// The bed's plan: one instrumental chunk of its length.
const planOf = (bed) => ({
  chunks: [{
    text: '[Instrumental]',
    duration_ms: BEDS.seconds * 1000,
    positive_styles: [...bed.styles, ...BEDS.shared],
    negative_styles: BEDS.avoid,
    context_adherence: 'high'
  }]
});

// A file's integrated loudness, in LUFS (ffmpeg's ebur128).
const integrated = (file) => {
  const r = spawnSync('ffmpeg', ['-i', file, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /I:\s+(-?[\d.]+) LUFS/.exec(r.stderr.split('Summary:').pop());
  if (!m) throw new Error(`could not measure ${file}`);
  return Number(m[1]);
};

// How near its level a bed must be to have entered, in dB.
const ENTERS_WITHIN = 6;

// The first second, to a tenth, at which a file's momentary loudness comes
// within ENTERS_WITHIN of `level`.
function entersAt(file, level) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-af', 'ebur128=metadata=1,ametadata=print:key=lavfi.r128.M:file=-', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1e8 });
  let t = 0;
  for (const line of r.stdout.split('\n')) {
    const at = /pts_time:([\d.]+)/.exec(line);
    if (at) t = Number(at[1]);
    const m = /lavfi\.r128\.M=(-?[\d.]+)/.exec(line);
    if (m && Number(m[1]) >= level - ENTERS_WITHIN) return Math.max(0, Math.round((t - 0.4) * 10) / 10);
  }
  throw new Error(`${file} never comes within ${ENTERS_WITHIN} dB of ${level} LUFS`);
}

// Each bed's `enters`, written into audio/beds.json beside it.
function recordEnters(name, enters) {
  const raw = JSON.parse(fs.readFileSync(BEDS_FILE, 'utf8'));
  raw.beds.find(b => b.name === name).enters = enters;
  fs.writeFileSync(BEDS_FILE, `${JSON.stringify(raw, null, 2)}\n`);
}

// A composed bed at the beds' level, measured and set by gain (a one-pass
// loudnorm left the softest beds up to 6 dB under), peaks held under -1 dBTP,
// and stored.
async function level(bed) {
  const raw = path.join(OUT, `${bed.name}.raw.mp3`), file = path.join(OUT, `${bed.name}.mp3`);
  if (!fs.existsSync(raw)) await downloadRecording(`beds/${bed.name}.raw.mp3`, raw);
  const gain = BEDS.level - integrated(raw);
  await ffmpeg(['-i', raw, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.89:level=disabled`, '-ar', '44100', '-b:a', '192k', '-y', file]);
  await uploadRecording(file, bedFile(bed.name));
  const enters = entersAt(file, BEDS.level);
  recordEnters(bed.name, enters);
  return { lufs: integrated(file), enters };
}

// A gong at the gongs' level, from its take, and stored.
async function levelGong(gong) {
  const raw = path.join(OUT, 'gongs', `${gong.name}.raw.mp3`), file = path.join(OUT, 'gongs', `${gong.name}.mp3`);
  if (!fs.existsSync(raw)) await downloadRecording(`beds/gongs/${gong.name}.raw.mp3`, raw);
  const gain = GONGS.level - integrated(raw);
  await ffmpeg(['-i', raw, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.89:level=disabled`, '-ar', '44100', '-b:a', '192k', '-y', file]);
  await uploadRecording(file, gongFile(gong.name));
  return integrated(file);
}

// Every gong not yet in storage: its take made (or the one already here
// used), kept in storage, then set to its level.
async function gongs(dryRun) {
  const kept = new Set((await listObjects('audio/beds/gongs/')).map(key => path.basename(key, '.mp3')));
  fs.mkdirSync(path.join(OUT, 'gongs'), { recursive: true });
  for (const gong of GONGS.list.filter(g => !kept.has(g.name))) {
    const raw = path.join(OUT, 'gongs', `${gong.name}.raw.mp3`);
    if (dryRun) { console.log(`${gong.name}: ${fs.existsSync(raw) ? 'its take is here' : `${gong.sound}, ${GONGS.shared}`}`); continue; }
    if (!fs.existsSync(raw)) fs.writeFileSync(raw, await soundEffect({ text: `${gong.sound}, ${GONGS.shared}`, seconds: GONGS.seconds }));
    await uploadRecording(raw, `beds/gongs/${gong.name}.raw.mp3`);
    console.log(`${gong.name}: ${(await levelGong(gong)).toFixed(1)} LUFS, in storage`);
  }
}

async function credits() {
  const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', { headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY } });
  const body = await res.json();
  return { used: body.character_count, limit: body.character_limit };
}

(async () => {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  if (args.includes('--level')) {
    for (const bed of BEDS.beds) {
      const { lufs, enters } = await level(bed);
      console.log(`${bed.name}: ${lufs.toFixed(1)} LUFS, enters at ${enters} s, in storage`);
    }
    for (const gong of GONGS.list) console.log(`${gong.name}: ${(await levelGong(gong)).toFixed(1)} LUFS, in storage`);
    return;
  }
  await gongs(dryRun);
  const named = args.filter(a => !a.startsWith('--'));
  for (const n of named) if (!BEDS.beds.some(b => b.name === n)) throw new Error(`no bed ${n} in audio/beds.json`);
  const kept = new Set((await listObjects('audio/beds/')).filter(key => !key.includes('/gongs/')).map(key => path.basename(key, '.mp3')));
  const wanted = BEDS.beds.filter(b => (named.length ? named.includes(b.name) : !kept.has(b.name)));
  if (!wanted.length) return console.log('every bed is in storage');
  fs.mkdirSync(OUT, { recursive: true });
  for (const bed of wanted) {
    if (dryRun) { console.log(`${bed.name}: ${BEDS.seconds} s, ${planOf(bed).chunks[0].positive_styles.join(', ')}`); continue; }
    const before = await credits();
    const { audio, songId } = await compose({ plan: planOf(bed), model: MUSIC.model });
    // The take is kept first, here and in storage: it is paid for.
    fs.writeFileSync(path.join(OUT, `${bed.name}.raw.mp3`), audio);
    await uploadRecording(path.join(OUT, `${bed.name}.raw.mp3`), `beds/${bed.name}.raw.mp3`);
    const { lufs, enters } = await level(bed);
    const after = await credits();
    console.log(`${bed.name}: composed (song ${songId}), ${lufs.toFixed(1)} LUFS, enters at ${enters} s, in storage; the account shows ${after.used - before.used} credits spent (it can lag), ${after.limit - after.used} left`);
  }
})().catch(err => {
  console.error(err.message);
  process.exit(1);
});
