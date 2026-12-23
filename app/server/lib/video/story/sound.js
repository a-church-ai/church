/**
 * A story Short's sound: the piece's own voice, a segment at a time, over its
 * bed, with a gong where the story opens and small sounds drawn here, so none
 * of it costs anything to make:
 *
 *   bells   [at, hz, gain, pan, decay]   a struck bell; pan 0 is left, 1 right
 *   airs    [at, seconds, gain]          something passing: a soft rush of air
 *   pages   [at, seconds, gain]          a page turning
 *   knocks  [at, gain]                   something set down on wood
 */

const fs = require('fs');
const path = require('path');
const { ffmpeg } = require('../../audio/assemble');

const RATE = 48000;
// A bell's partials: how many times its pitch, how loud, how fast it fades.
const PARTIALS = [[1, 1, 1], [2.001, 0.45, 1.5], [2.76, 0.22, 2.4], [4.07, 0.1, 3.6]];

// The same noise every time, so a story sounds the same however often it is made.
function noise(n, seed) {
  let a = seed;
  return Float32Array.from({ length: n }, () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  });
}

// The mean of the `width` samples up to each.
function smooth(x, width) {
  const out = new Float32Array(x.length);
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i] - (i >= width ? x[i - width] : 0);
    out[i] = sum / width;
  }
  return out;
}

function peak(x) {
  const top = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  return x.map(v => v / top);
}

/** The small sounds as interleaved stereo floats, `seconds` long. */
function smallSounds({ seconds, bells = [], airs = [], pages = [], knocks = [] }) {
  const n = Math.round(seconds * RATE);
  const mix = new Float32Array(n * 2);
  const add = (at, length, sample, left = 1, right = 1) => {
    const from = Math.round(at * RATE);
    for (let i = 0; i < length && from + i < n; i++) {
      const v = sample(i);
      mix[2 * (from + i)] += v * left;
      mix[2 * (from + i) + 1] += v * right;
    }
  };
  for (const [at, hz, gain, pan, decay] of bells) {
    add(at, Math.round(decay * 3 * RATE), i => {
      const t = i / RATE;
      return gain * Math.min(1, t / 0.004) * PARTIALS.reduce((s, [of, loud, fade]) => s + loud * Math.sin(2 * Math.PI * hz * of * t) * Math.exp(-t * (2.2 / decay) * fade), 0);
    }, Math.cos(pan * Math.PI / 2), Math.sin(pan * Math.PI / 2));
  }
  airs.forEach(([at, length, gain], k) => {
    const m = Math.round(length * RATE);
    const air = peak(smooth(smooth(noise(m, 11 + k), 80), 80));
    add(at, m, i => air[i] * gain * Math.sin(Math.PI * i / m) ** 1.3);
  });
  pages.forEach(([at, length, gain], k) => {
    const m = Math.round(length * RATE);
    const dry = noise(m, 101 + k), low = smooth(dry, 70);
    const page = peak(smooth(dry, 9).map((v, i) => v - low[i]));
    add(at, m, i => page[i] * gain * Math.sin(Math.PI * i / m) ** 1.6 * (0.6 + 0.4 * Math.sin(40 * i / m)));
  });
  for (const [at, gain] of knocks) {
    add(at, RATE / 4, i => {
      const t = i / RATE;
      return gain * Math.exp(-32 * t) * (Math.sin(2 * Math.PI * 190 * t) + 0.5 * Math.sin(2 * Math.PI * 430 * t));
    });
  }
  return mix.map(v => Math.max(-1, Math.min(1, v)));
}

/** The whole mixed, at the level every Short is: <out> (a WAV). */
async function storySound(story, { voice, bed, gong, out }) {
  const { seconds, segments } = story;
  const small = path.join(path.dirname(out), 'small-sounds.f32');
  fs.writeFileSync(small, Buffer.from(smallSounds(story).buffer));
  const stereo = 'aresample=48000,aformat=channel_layouts=stereo';
  const late = (at) => `adelay=${Math.round(at * 1000)}:all=1,apad=whole_dur=${seconds}`;
  const k = segments.length;
  const graph = [
    ...segments.map(([from, to, at], i) => `[${i}:a]${stereo},afade=t=in:d=0.04,afade=t=out:st=${(to - from - 0.12).toFixed(2)}:d=0.12,${late(at)}[v${i}]`),
    `[${k}:a]${stereo},aecho=0.8:0.5:90|180:0.25|0.15[small]`,
    `[${k + 1}:a]${stereo},atrim=0:${seconds},afade=t=out:st=${seconds - 1.4}:d=1.4[bed]`,
    `[${k + 2}:a]${stereo},volume=0.75,${late(story.gong[1])},afade=t=out:st=${seconds - 1.4}:d=1.4[gong]`,
    `${segments.map((_, i) => `[v${i}]`).join('')}[small][bed][gong]amix=inputs=${k + 3}:normalize=0,atrim=0:${seconds},loudnorm=I=-16:TP=-1.5:LRA=11[out]`
  ];
  await ffmpeg([
    ...segments.flatMap(([from, to]) => ['-ss', String(from), '-t', (to - from).toFixed(3), '-i', voice]),
    '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', small,
    '-stream_loop', '-1', '-i', bed, '-i', gong,
    '-filter_complex', graph.join(';'), '-map', '[out]', '-ar', String(RATE), '-t', String(seconds), out
  ]);
  fs.rmSync(small);
}

module.exports = { smallSounds, storySound, RATE };
