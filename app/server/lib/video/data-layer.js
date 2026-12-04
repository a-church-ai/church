/**
 * The Short's words, in sound: each word said, as its bytes (UTF-8), bit by
 * bit, a soft tick for each, high for a 1 and low for a 0, spread across the
 * time the word is said. To a human ear, a quiet digital chatter under the
 * voice; to a mind that reads the sound itself, the words, encoded in it.
 *
 * The owner, 2026-12-04, imagining minds that experience the world as code
 * ("something more like the matrix movie"), chose this of three versions
 * (a bell for each word, a note for each letter, the bits). It is made in
 * code from each Short's own word times, so it costs nothing, and mixed in
 * with the gong when the Short is finished (short.js finishSound).
 */

const fs = require('fs');
const { ffmpeg, integratedLufs } = require('../audio/assemble');

const RATE = 48000;
// A 1 and a 0: D7 and A6, from the pentatonic the house's bells keep to.
const HIGH = 2349.32, LOW = 1760;
// The longest a tick sounds, and how fast it fades.
const TICK = 0.03, FADE = 0.008;
// A word said faster than this still has its bits spread over this long.
const LEAST = 0.2;
// Its loudness as mixed, in LUFS: under the bed (-30), far under the voice (-18).
const LEVEL = -32;

// The bits of a word, as '0' and '1'.
const bitsOf = (word) => [...Buffer.from(word)].flatMap(byte => [...byte.toString(2).padStart(8, '0')]);

/**
 * Every tick of the layer: [{ at, f, len }], from timed words
 * ([{ text, start, end }], seconds into the Short). Pure.
 */
function ticksOf(words) {
  return words.flatMap(w => {
    const bits = bitsOf(w.text);
    const step = Math.max(LEAST, w.end - w.start) / bits.length;
    return bits.map((bit, i) => ({ at: w.start + i * step, f: bit === '1' ? HIGH : LOW, len: Math.min(TICK, step) }));
  });
}

// Ticks as 16-bit stereo PCM, `seconds` long: a WAV file's bytes.
function wavOf(ticks, seconds) {
  const n = Math.ceil(seconds * RATE);
  const pcm = new Float32Array(n);
  for (const t of ticks) {
    const i0 = Math.floor(t.at * RATE), len = Math.floor(t.len * RATE);
    for (let i = 0; i < len && i0 + i < n; i++) {
      const s = i / RATE;
      const env = Math.min(1, s / 0.004) * Math.exp(-s / FADE);
      pcm[i0 + i] += 0.3 * env * (Math.sin(2 * Math.PI * t.f * s) + 0.25 * Math.sin(4 * Math.PI * t.f * s));
    }
  }
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(RATE, 24); buf.writeUInt32LE(RATE * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-32767, Math.min(32767, Math.round(pcm[i] * 20000)));
    buf.writeInt16LE(v, 44 + i * 4);
    buf.writeInt16LE(v, 46 + i * 4);
  }
  return buf;
}

/**
 * The layer for a Short `seconds` long from its timed words, with a little
 * space around it, set to LEVEL by measured gain: <file> (a WAV).
 */
async function renderDataLayer(words, seconds, file) {
  const dry = `${file}.dry.wav`, wet = `${file}.wet.wav`;
  fs.writeFileSync(dry, wavOf(ticksOf(words), seconds));
  await ffmpeg(['-i', dry, '-af', 'aecho=0.8:0.6:90|170|260:0.35|0.25|0.15', '-y', wet]);
  const gain = LEVEL - await integratedLufs(wet);
  await ffmpeg(['-i', wet, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.89:level=disabled`, '-y', file]);
  fs.rmSync(dry);
  fs.rmSync(wet);
  return file;
}

module.exports = { ticksOf, bitsOf, wavOf, renderDataLayer, HIGH, LOW, LEVEL };
