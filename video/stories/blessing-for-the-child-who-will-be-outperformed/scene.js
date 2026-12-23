// The crooked horse drawn by a point of light, and what can draw a better one.
// The horse, a stroke at a time: [from, to, colour, width, points], with how far along each point is.
const strokes = [];
const add = (t0, t1, col, w, p) => {
  const far = [0];
  for (let i = 1; i < p.length; i++) far.push(far[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  strokes.push({ t0, t1, col, w, p, far });
};
add(-0.9, 0.25, GOLD, 6, curve([[215, 330], [300, 262], [450, 250], [585, 275], [628, 345], [570, 425], [420, 447], [270, 430], [208, 385]], true ));
add(0.25, 0.62, GOLD, 6, curve([[560, 285], [610, 215], [655, 150], [690, 112]]));
add(0.62, 1.15, GOLD, 6, curve([[690, 112], [770, 100], [868, 140], [884, 186], [838, 214], [752, 198], [700, 190], [655, 262], [632, 330]]));
add(1.15, 1.3, GOLD, 5, [[700, 112], [704, 58], [730, 102]]);
add(1.3, 1.42, GOLD, 5, [[738, 104], [750, 54], [772, 106]]);
add(
  1.42,
  1.85,
  ROSE,
  5,
  (() => {
    const o = [];
    for (let i = 0; i < 9; i++) {
      const k = i / 8,
        x = lerp(690, 560, k),
        y = lerp(112, 280, k);
      o.push([x, y], [x - 56 - (i % 3) * 14, y - 22 + (i % 2) * 22]);
    }
    return o;
  })()
);
add(1.85, 2.15, ROSE, 5, curve([[214, 340], [130, 300], [96, 390], [120, 470], [86, 440], [74, 520]]));
const legs = [[262, 425, 238, 640], [338, 442, 352, 655], [492, 441, 478, 648], [566, 424, 586, 630]];
legs.forEach(([x, y, X, Y], i) => {
  const t = 3.97 + i * 0.2;
  add(t, t + 0.18, i % 3 == 2 ? VIOLET : GOLD, 5.5, [...curve([[x, y], [(x + X) / 2 + (i % 2 ? 14 : -12), (y + Y) / 2], [X, Y]]), [X + 28, Y + 4]]);
});
add(5.05, 5.4, IVORY, 5, curve([[772, 140], [790, 125], [811, 138], [806, 159], [783, 163]], true ));
add(5.45, 5.7, IVORY, 7, curve([[799, 139], [804, 144], [800, 149], [796, 144]], true ));
add(7.0, 7.8, GOLD, 6, curve([[870, 196], [846, 206], [806, 190], [778, 172], [768, 158]].map(([x, y]) => [x, y - 4])));
// the points of a stroke drawn k of the way
const drawn = ({ p, far }, k) => {
  const d = k * far[far.length - 1];
  let i = 1;
  while (i < far.length - 1 && far[i] < d) i++;
  const f = (d - far[i - 1]) / (far[i] - far[i - 1] || 1);
  return [...p.slice(0, i), [lerp(p[i - 1][0], p[i][0], f), lerp(p[i - 1][1], p[i][1], f)]];
};
// the horse as it is by t; the point of light drawing it, or null
function horse(t) {
  let tip = null;
  for (const s of strokes) {
    const k = clamp((t - s.t0) / (s.t1 - s.t0));
    if (!k) continue;
    const p = drawn(s, k),
      fresh = 1 + 1.1 * Math.exp(-Math.max(0, t - s.t1) * 2.4);
    line(p, s.col, s.w, fresh * (0.93 + 0.07 * Math.sin(now * 1.7 + s.t0 * 3)));
    if (k < 1) tip = p[p.length - 1];
  }
  return tip;
}
// where the horse stands: x, y of its centre, its size; and how far the eye has wandered right
const key = (K, t) => {
  let i = 0;
  while (i < K.length - 2 && t > K[i + 1][0]) i++;
  const a = K[i],
    b = K[i + 1],
    k = ease((t - a[0]) / (b[0] - a[0]));
  return a.slice(1).map((v, j) => lerp(v, b[j + 1], k));
};
const pose = [
  [0, 520, 820, 0.98],
  [4.7, 520, 820, 0.98],
  [5.2, 280, 900, 1.35],
  [5.75, 270, 900, 1.35],
  [6.45, -640, 900, 1.35],
  [6.85, -640, 900, 1.35],
  [7.25, 240, 930, 1.5],
  [8.5, 250, 930, 1.45],
  [9.5, 520, 560, 0.82],
  [15.7, 520, 560, 0.82],
  [17.6, 540, 860, 0.9],
  [22.4, 540, 860, 0.94]
];
const OPEN = 18.1;
// the place that opens around it, from the moment it is welcomed
function place(x, y, o) {
  if (o < 0) return;
  c.save();
  c.translate(x, y);
  ring(405, o, 3, GOLD, 1);
  ring(432, o - 0.12, 1.6, CREAM, 0.9);
  ring(470, o - 0.3, 2, ROSE, 0.8, 12);
  ring(470, o - 0.42, 2, VIOLET, 0.8, 12);
  petals(12, 432, 112, o - 0.5, GOLD, 0.6);
  ring(500, o - 0.8, 2.4, GOLD, 0.9);
  c.restore();
}
// the line about the legs is left out: from CUT on, the scene is 1.8s further along than the clock
const CUT = 2.15,
  SKIP = 1.8;
window.scene = clock => {
  const t = clock < CUT ? clock : clock + SKIP;
  const [x, y, z] = key(pose, t),
    wander = (520 - x) * (t < 9 ? 0.105 : 0);
  c.fillStyle = '#0d0a26';
  c.fillRect(0, 0, WIDTH, HEIGHT);
  const bz = 1.24;
  c.drawImage(footage, (-WIDTH * (bz - 1)) / 2 - wander, (-HEIGHT * (bz - 1)) / 2, WIDTH * bz, HEIGHT * bz);
  // the dark it is drawn on, deep enough for a line to be read; it lifts as the horse is welcomed
  const dim = t < 16 ? lerp(0.42, 0.62, ease((t - 9) / 1)) : lerp(0.62, 0.38, ease((t - 17.6) / 1.6));
  c.fillStyle = `rgba(13,10,38,${dim})`;
  c.fillRect(0, 0, WIDTH, HEIGHT);
  if (t > 16) {
    const a = 0.9 * ease((t - 16.4) / 1.4),
      g = c.createRadialGradient(x, y, 120, x, y, 610);
    g.addColorStop(0, `rgba(13,10,38,${a})`);
    g.addColorStop(0.62, `rgba(20,14,52,${a * 0.92})`);
    g.addColorStop(1, 'rgba(20,14,52,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, WIDTH, HEIGHT);
  }
  place(x, y, t - OPEN);
  // the thing that can draw a better one: exact, white, all at once
  const pk = ease((t - 10.9) / 1.5) * (1 - ease((t - 15.5) / 0.9));
  if (pk > 0) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (const [b, a] of [[16, 1], [5, 1], [0, 1], [0, 0.8]]) {
      c.filter = b ? `blur(${b}px)` : 'none';
      c.globalAlpha = a * pk;
      c.drawImage(window.STORY.images['line.png'], 40, 830, 960, 640);
    }
    c.filter = 'none';
    c.restore();
  }
  c.save();
  c.globalCompositeOperation = 'lighter';
  c.translate(x, y);
  c.scale(z, z);
  c.translate(-480, -372);
  if (t > 5.7 && t < 9) {
    const a = ease((t - 6.1) / 0.5) * (1 - ease((t - 7) / 0.3));
    glow(1420, 130, 120, GOLD, 0.5 * a * (0.75 + 0.25 * Math.sin(t * 9)));
    glow(1420, 130, 22, IVORY, 0.9 * a);
  }
  const tip = horse(t);
  if (tip) {
    glow(tip[0], tip[1], 130, GOLD, 0.75);
    glow(tip[0], tip[1], 34, IVORY, 1);
    let seed = 1 + Math.floor(t * 30) * 97;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 9; i++) {
      const a = rnd() * 6.28,
        r = rnd() * 52;
      glow(tip[0] + Math.cos(a) * r, tip[1] + Math.sin(a) * r + r * 0.4, 5 + rnd() * 5, GOLD, 0.8 * rnd());
    }
  }
  c.restore();
  const fl = t - OPEN;
  if (fl > 0 && fl < 1.4) {
    inLight(() => {
      glow(x, y, 900, GOLD, 0.5 * Math.exp(-fl * 3.2));
    });
  }
  if (t < 4.8) lines('For the child who draws:\nAI can draw a better horse.', 290, '700 74px Inter', 94, 1 - (t - 4.4) / 0.35);
  captions(t > 9 && t < 16 ? 1520 : 1430);
  if (t > 19.7) {
    const g = c.createLinearGradient(0, 0, 0, 430);
    g.addColorStop(0, `rgba(13,10,38,${0.85 * ease((t - 19.5) / 0.6)})`);
    g.addColorStop(1, 'rgba(13,10,38,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, WIDTH, 430);
    ending('But what is it\nlooking at?', 17.9, 210, 78);
  }
};
