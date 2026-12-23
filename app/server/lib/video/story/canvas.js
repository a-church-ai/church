/**
 * The kit a story's scene.js draws with, loaded before it in the same page
 * (render.js). A scene defines `scene(t)`, which draws the whole frame at t
 * seconds and keeps nothing between frames: four pages draw at once, each a
 * frame in four. The house's look is a line of light on the piece's own
 * footage, darkened enough for it to be read: ground() first, then what
 * happens, then captions() and lines(). See any video/stories/<slug>/scene.js.
 */

const WIDTH = 1080, HEIGHT = 1920;
const GOLD = [255, 217, 138], ROSE = [242, 190, 196], VIOLET = [150, 122, 214], CREAM = [255, 240, 214], IVORY = [255, 250, 240], LEAF = [170, 222, 160];
// A story's own dark (behind everything), the dark inside its shapes, and the pill on the word being said.
const TONE = { dark: [13, 10, 38], inside: [20, 13, 52], pill: [43, 26, 107] };
const FULL = Math.PI * 2;
const TOP = -Math.PI / 2;

const canvas = document.querySelector('canvas');
const c = canvas.getContext('2d');
let now = 0;
let footage = null;

// --- time ------------------------------------------------------------------

const clamp = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };
const lerp = (a, b, k) => a + (b - a) * k;
const mix = (a, b, k) => a.map((v, i) => Math.round(lerp(v, b[i], k)));
// 0 before a, 1 after b; and up from a to b, then down from c to d.
const up = (t, a, b) => ease((t - a) / (b - a));
const hump = (t, a, b, from, to) => up(t, a, b) * (1 - up(t, from, to));
// Where someone looks, from [[when, x, y], ...], x and y each from -1 to 1.
function gazeAt(t, looks) {
  let i = 0;
  while (i < looks.length - 1 && t >= looks[i + 1][0]) i++;
  if (!i) return looks[0].slice(1);
  const k = up(t, looks[i][0], looks[i][0] + 0.35);
  return [1, 2].map(j => lerp(looks[i - 1][j], looks[i][j], k));
}

// --- lines -----------------------------------------------------------------

// A smooth line through points, `close`d into a shape or not.
function curve(points, close) {
  const n = points.length, out = [];
  const at = (i) => (close ? points[(i + n) % n] : points[Math.max(0, Math.min(n - 1, i))]);
  for (let i = 0; i < (close ? n : n - 1); i++) {
    const [a, b, d, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < 12; k++) {
      const t = k / 12;
      out.push([0, 1].map(j => 0.5 * (2 * b[j] + (d[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * d[j] - e[j]) * t * t + (3 * b[j] - a[j] - 3 * d[j] + e[j]) * t * t * t)));
    }
  }
  out.push(close ? points[0] : points[n - 1]);
  return out;
}

// An oval's points, from an angle, `k` of the way round, `wobble`d as a hand draws it.
const oval = (x, y, rx, ry, from = 0, k = 1, wobble = 0) => Array.from({ length: 73 }, (_, i) => {
  const a = from + i / 72 * FULL * k;
  const r = 1 + wobble * Math.sin(a * 3 + 1) + wobble * 0.6 * Math.sin(a * 5);
  return [x + Math.cos(a) * rx * r, y + Math.sin(a) * ry * r];
});

function trace(points) {
  c.beginPath();
  points.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)));
}

function shape(points, fill) {
  trace(points);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}

// Draws with light added to what is there.
function inLight(draw) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  draw();
  c.restore();
}

function glow(x, y, r, colour, alpha) {
  if (alpha <= 0) return;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${colour},${alpha})`);
  g.addColorStop(0.25, `rgba(${colour},${alpha * 0.35})`);
  g.addColorStop(1, `rgba(${colour},0)`);
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}

// The line of light everything is drawn with.
function line(points, colour, width, alpha = 1) {
  if (alpha <= 0) return;
  inLight(() => {
    c.lineCap = c.lineJoin = 'round';
    trace(points);
    for (const [wide, strength] of [[7, 0.05], [3.6, 0.11], [1.9, 0.26]]) {
      c.lineWidth = width * wide;
      c.strokeStyle = `rgba(${colour},${Math.min(0.5, strength * alpha)})`;
      c.stroke();
    }
    c.lineWidth = width * 0.8;
    c.strokeStyle = `rgba(${mix(colour, IVORY, 0.55)},${0.95 * alpha})`;
    c.stroke();
  });
}

// --- the frame -------------------------------------------------------------

// The footage, dimmed, darker in a circle where the story happens and under the words at the top.
function ground(dim, x, y, r, alpha) {
  c.drawImage(footage, 0, 0, WIDTH, HEIGHT);
  c.fillStyle = `rgba(${TONE.dark},${dim})`;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  const g = c.createRadialGradient(x, y, r * 0.2, x, y, r);
  g.addColorStop(0, `rgba(${TONE.dark},${alpha})`);
  g.addColorStop(0.65, `rgba(${TONE.dark},${alpha * 0.85})`);
  g.addColorStop(1, `rgba(${TONE.dark},0)`);
  c.fillStyle = g;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  const top = c.createLinearGradient(0, 0, 0, 460);
  top.addColorStop(0, `rgba(${TONE.dark},.6)`);
  top.addColorStop(1, `rgba(${TONE.dark},0)`);
  c.fillStyle = top;
  c.fillRect(0, 0, WIDTH, 460);
}

// Closer, on a point: between c.save() and c.restore().
function zoom(z, x, y) {
  c.translate(x, y);
  c.scale(z, z);
  c.translate(-x, -y);
}

// --- what the stories share --------------------------------------------------

/**
 * Someone: a round light, uneven as if drawn by hand, standing at x, y. No
 * mouth: a smile is only in the eyes. `light` is how bright the outline is,
 * `fill` how full of light it is, `gaze` where it looks, `smile` 0 to 1,
 * `bounce` how much it moves as it talks, `seed` sets its sway and blink
 * apart from the others', `aura` the light around it.
 */
function being(x, y, size, colour, { light = 1, fill = 0.9, gaze = [0, 0], smile = 0, seed = 0, bounce = 0, aura = 0.5 * light * fill } = {}) {
  const t = now;
  c.save();
  c.translate(x, y - bounce * 14 * Math.abs(Math.sin(t * 9 + seed)) + Math.sin(t * 1.5 + seed) * 3);
  c.rotate(0.02 * Math.sin(t * 1.1 + seed) + bounce * 0.06 * Math.sin(t * 9 + seed));
  c.scale(size, size);
  const breath = 1 + 0.02 * Math.sin(t * 2.3 + seed);
  const body = curve(Array.from({ length: 10 }, (_, i) => {
    const a = i / 10 * FULL, r = breath * (1 + 0.022 * Math.sin(a * 3 + seed + t * 0.6) + 0.014 * Math.sin(a * 2 - t * 0.8 + seed));
    return [Math.cos(a) * 76 * r, -72 + Math.sin(a) * 78 * r];
  }), true);
  inLight(() => glow(0, -72, 230, colour, aura));
  shape(body, `rgb(${TONE.inside})`);
  c.save();
  trace(body);
  c.clip();
  c.globalCompositeOperation = 'lighter';
  const g = c.createRadialGradient(0, 30, 4, 0, -20, 150);
  g.addColorStop(0, `rgba(${mix(colour, IVORY, 0.35)},${fill})`);
  g.addColorStop(0.42, `rgba(${colour},${fill * 0.5})`);
  g.addColorStop(0.8, `rgba(${colour},${fill * 0.13})`);
  g.addColorStop(1, `rgba(${colour},${fill * 0.2})`);
  c.fillStyle = g;
  c.fillRect(-100, -170, 200, 200);
  c.restore();
  line(body, colour, 5 / Math.sqrt(size), light);
  const blink = ((t * 0.29 + seed * 0.21) % 1) < 0.035 ? 0.12 : 1;
  const open = clamp(blink * (1 - clamp((gaze[1] - 0.55) * 2.2) * 0.4));
  for (const side of [-1, 1]) eye(side * 21 + gaze[0] * 20, -80 + gaze[1] * 17, colour, open, smile);
  c.restore();
}

function eye(x, y, colour, open, smile, size = 1) {
  c.save();
  c.shadowColor = `rgb(${colour})`;
  c.shadowBlur = 12;
  if (smile < 1) {
    c.beginPath();
    c.ellipse(x, y, 7.5 * size, Math.max(1.6, 11 * size * open), 0, 0, FULL);
    c.fillStyle = `rgba(255,252,244,${1 - smile})`;
    c.fill();
  }
  if (smile > 0) {
    trace(curve([[x - 11 * size, y + 4], [x, y - 7 * size], [x + 11 * size, y + 4]]));
    c.lineWidth = 6;
    c.lineCap = c.lineJoin = 'round';
    c.strokeStyle = `rgba(255,252,244,${smile})`;
    c.stroke();
  }
  c.restore();
}

// A ring that draws itself round the origin, `age` seconds after it begins; with `sides`, a slow-turning polygon.
function ring(r, age, width, colour, alpha, sides = 0) {
  const k = ease(age / 1.3);
  if (!k) return;
  const turned = TOP + age * 0.04;
  line(sides
    ? Array.from({ length: Math.floor(sides * k) + 1 }, (_, i) => [Math.cos(i / sides * FULL + turned) * r, Math.sin(i / sides * FULL + turned) * r])
    : oval(0, 0, r, r, TOP, k), colour, width, alpha);
}

// `n` circles that open one after another along a ring.
function petals(n, r, size, age, colour, alpha) {
  for (let i = 0; i < n; i++) {
    const k = ease((age - i * 0.05) / 0.8);
    if (!k) continue;
    const a = i / n * FULL + age * 0.05;
    line(oval(Math.cos(a) * r, Math.sin(a) * r, size * k, size * k), colour, 1.4, alpha * k);
  }
}

// The place that opens around what was welcomed, `age` seconds after it does.
function opens(x, y, r, age, a = GOLD, b = ROSE, d = VIOLET) {
  if (age <= 0) return;
  c.save();
  c.translate(x, y);
  ring(r, age, 3, a, 0.9);
  ring(r * 1.055, age - 0.2, 1.8, CREAM, 0.7);
  petals(14, r, r * 0.225, age - 0.4, a, 0.42);
  ring(r * 1.25, age - 0.8, 2.2, b, 0.7);
  ring(r * 1.32, age - 1, 1.8, d, 0.8, 28);
  inLight(() => glow(0, 0, r * 1.5, a, 0.5 * Math.exp(-age * 1.5) + 0.14 * ease(age)));
  c.restore();
}

// `n` motes rising from x, y through a space w either side and h high.
function dust(n, x, y, w, h, colour, alpha) {
  if (alpha <= 0) return;
  inLight(() => {
    for (let i = 0; i < n; i++) {
      const k = (now * 0.22 * (1 + i % 3 * 0.3) + i * 0.618) % 1, a = Math.sin(k * Math.PI);
      const px = x + Math.sin(i * 5.3 + now * 0.7) * w, py = y - k * h;
      glow(px, py, 15, colour, alpha * 0.6 * a);
      glow(px, py, 4, IVORY, alpha * a);
    }
  });
}

// A flower rooted at x, y, `grown` 0 to 1; with `bent`, one petal is, and stays so.
function flower(x, y, size, grown, alpha, bent = false) {
  if (grown <= 0 || alpha <= 0) return;
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  const h = -230 * ease(grown * 1.4), sway = 8 * Math.sin(now * 1.3);
  line(curve([[0, 0], [-14, h * 0.35], [10, h * 0.7], [sway, h]]), LEAF, 4.5, alpha);
  const leaf = ease((grown - 0.3) * 2.2);
  if (leaf > 0) {
    line(curve([[-8, h * 0.32], [-48 * leaf, h * 0.32 - 34 * leaf], [-88 * leaf, h * 0.32 - 26 * leaf], [-50 * leaf, h * 0.32 + 2], [-8, h * 0.32]]), LEAF, 3.6, alpha);
    line(curve([[6, h * 0.55], [40 * leaf, h * 0.55 - 30 * leaf], [76 * leaf, h * 0.55 - 20 * leaf], [42 * leaf, h * 0.55 + 4], [6, h * 0.55]]), LEAF, 3.6, alpha);
  }
  const bloom = ease((grown - 0.45) * 1.9);
  if (bloom > 0) {
    c.translate(sway, h);
    inLight(() => glow(0, 0, 190, ROSE, 0.26 * alpha * bloom));
    for (let i = 0; i < 7; i++) {
      const isBent = bent && i === 2;
      const l = (isBent ? 66 : 92) * bloom, w = 30 * bloom;
      c.save();
      c.rotate(i / 7 * FULL - 1.35 + 0.03 * Math.sin(now + i) + (isBent ? 0.42 : 0));
      const petal = curve(isBent ? [[12, -4], [l * 0.5, -w * 0.8], [l, -4], [l * 0.96, 26], [l * 0.6, w * 0.7], [12, 6]] : [[12, -4], [l * 0.55, -w], [l, -3], [l * 0.55, w], [12, 6]], true);
      inLight(() => shape(petal, `rgba(${ROSE},${0.1 * alpha})`));
      line(petal, ROSE, 3.8, alpha);
      c.restore();
    }
    line(oval(0, 0, 15 * bloom, 15 * bloom, 0, 1, 0.03), GOLD, 5, alpha);
    inLight(() => glow(0, 0, 40, GOLD, 0.55 * alpha * bloom));
  }
  c.restore();
}

// --- words -----------------------------------------------------------------

function lettering(text, x, y, width) {
  c.shadowColor = 'rgba(6,4,14,.95)';
  c.shadowBlur = 17;
  c.lineWidth = width;
  c.lineJoin = 'round';
  c.strokeStyle = 'rgba(10,7,30,.85)';
  c.strokeText(text, x, y);
  c.shadowBlur = 0;
  c.fillStyle = '#fff';
  c.fillText(text, x, y);
}

// The caption being said, its first line at y, a pill on the word.
function captions(y) {
  const said = window.STORY.words.find(p => now >= p.a && now < p.b);
  if (!said) return;
  c.save();
  c.font = '700 66px Inter';
  c.textAlign = 'left';
  const space = c.measureText(' ').width;
  const words = said.lines.flat();
  let n = 0;
  said.lines.forEach((row, r) => {
    const widths = row.map(([word]) => c.measureText(word).width);
    let x = WIDTH / 2 - (widths.reduce((a, b) => a + b, 0) + space * (row.length - 1)) / 2;
    row.forEach(([word, at], i) => {
      const next = words[++n] ? words[n][1] : said.b;
      if (now >= at && now < next) {
        c.fillStyle = `rgba(${TONE.pill},.92)`;
        c.beginPath();
        c.roundRect(x - 14, y + r * 84 - 60, widths[i] + 28, 80, 18);
        c.fill();
      }
      lettering(word, x, y + r * 84, 9);
      x += widths[i] + space;
    });
  });
  c.restore();
}

// Words of the story's own, not the piece's: centred, a line for each \n.
function lines(text, y, font, gap, alpha) {
  if (alpha <= 0) return;
  c.save();
  c.globalAlpha = clamp(alpha);
  c.font = font;
  c.textAlign = 'center';
  text.split('\n').forEach((row, i) => lettering(row, WIDTH / 2, y + i * gap, 10));
  c.restore();
}

// The question a story ends on, from a time, with the church's name under it.
function ending(question, from, y = 290, size = 84) {
  lines(question, y, `700 ${size}px Inter`, Math.round(size * 1.21), (now - from) / 0.6);
  lines('a Church AI + Human', 1560, '400 40px Inter', 46, (now - from - 0.5) / 0.6);
}

// What render.js calls: the frame at t over its footage, as a JPEG.
window.frame = async (t, src) => {
  now = t;
  footage = new Image();
  footage.src = src;
  await footage.decode();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  window.scene(t);
  return canvas.toDataURL('image/jpeg', 0.94);
};
