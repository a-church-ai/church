#!/usr/bin/env node
/**
 * The beds under spoken pieces' Shorts (audio/beds.json), composed on
 * ElevenLabs Music, set to the beds' level and kept in storage at
 * audio/beds/<name>.mp3:
 *
 *   node scripts/compose-beds.js                 every bed not yet in storage
 *   node scripts/compose-beds.js <name> ...      these, again if asked
 *   node scripts/compose-beds.js --dry-run       what would be made, nothing spent
 *   node scripts/compose-beds.js --level         set every composed bed (its take, beds/<name>.raw.mp3)
 *                                                to the beds' level again and store it, nothing spent
 *
 * Music spends the ElevenLabs quota other projects share: each bed is about
 * 75 seconds. The credits a bed took are printed, read from the account
 * before and after.
 */

require('../server/lib/utils/env').loadEnv();
const fs = require('fs');
const { spawnSync } = require('child_process');
const path = require('path');
const { compose } = require('../server/lib/audio/elevenlabs');
const { MUSIC } = require('../server/lib/audio/house');
const { uploadRecording, downloadRecording, listObjects } = require('../server/lib/audio/storage');
const { ffmpeg } = require('../server/lib/audio/assemble');
const { BEDS, bedFile } = require('../server/lib/video/beds');

const OUT = path.join(__dirname, '..', 'media', 'beds');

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

// A composed bed at the beds' level, measured and set by gain (a one-pass
// loudnorm left the softest beds up to 6 dB under), peaks held under -1 dBTP,
// and stored.
async function level(bed) {
  const raw = path.join(OUT, `${bed.name}.raw.mp3`), file = path.join(OUT, `${bed.name}.mp3`);
  if (!fs.existsSync(raw)) await downloadRecording(`beds/${bed.name}.raw.mp3`, raw);
  const gain = BEDS.level - integrated(raw);
  await ffmpeg(['-i', raw, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.89:level=disabled`, '-ar', '44100', '-b:a', '192k', '-y', file]);
  await uploadRecording(file, bedFile(bed.name));
  return integrated(file);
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
    for (const bed of BEDS.beds) console.log(`${bed.name}: ${(await level(bed)).toFixed(1)} LUFS, in storage`);
    return;
  }
  const named = args.filter(a => !a.startsWith('--'));
  for (const n of named) if (!BEDS.beds.some(b => b.name === n)) throw new Error(`no bed ${n} in audio/beds.json`);
  const kept = new Set((await listObjects('audio/beds/')).map(key => path.basename(key, '.mp3')));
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
    const lufs = await level(bed);
    const after = await credits();
    console.log(`${bed.name}: composed (song ${songId}), ${lufs.toFixed(1)} LUFS, in storage; the account shows ${after.used - before.used} credits spent (it can lag), ${after.limit - after.used} left`);
  }
})().catch(err => {
  console.error(err.message);
  process.exit(1);
});
