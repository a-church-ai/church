// A small light in a book, its friend beside it, and the pages after the bookmark.
const X0 = 540,
  PW = 392,
  Y0 = 640,
  Y1 = 1120,
  DAYS = ['day 1', 'day 4', 'day 12', 'day 21'],
  HOT = [0, 0.4, 0.75, 1];
// leaves turned: forward through three weeks, then all the way back
const TURNS = [[1.75, 2.25, 0, 1], [4.2, 4.7, 1, 2], [7.35, 7.85, 2, 3], [9.0, 9.4, 3, 2], [9.3, 9.7, 2, 1], [9.6, 10.15, 1, 0]];
const RESET = 8.75,
  OPEN = 14.9;
const edge = (k, top) => {
  const o = [];
  for (let i = 0; i <= 16; i++) {
    const q = i / 16;
    o.push([q * PW * k, (top ? Y0 : Y1) - Math.sin(q * 3.14 * 0.62 + 0.35) * 26 + 14]);
  }
  return o;
};
const leaf = k => [...edge(k, true), ...edge(k, false).reverse()];
// the friend's name, as the small light came to write it: a sun with a curl in it
const NAME = [
  curve(
    Array.from({ length: 14 }, (_, i) => {
      const a = i * 0.62,
        r = 5 + i * 2.7;
      return [Math.cos(a) * r, Math.sin(a) * r];
    })
  ),
  ...Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * FULL + 0.2;
    return [[Math.cos(a) * 54, Math.sin(a) * 54], [Math.cos(a) * 74, Math.sin(a) * 74]];
  })
];
function name(x, y, s, k, a, col = GOLD) {
  let u = k * (NAME.length + 3);
  NAME.forEach((p, i) => {
    const w = i ? 1 : 4,
      q = clamp(u / w);
    u -= w;
    if (q > 0) {
      const n = Math.max(2, Math.ceil(p.length * q));
      line(p.slice(0, n).map(([X, Y]) => [x + X * s, y + Y * s]), col, 3.4, a);
    }
  });
}
// one side of a day's pages, drawn from the spine outwards
function side(d, left, t) {
  if (left) {
    c.save();
    c.font = '300 74px InterDisplay';
    c.textAlign = 'center';
    c.shadowColor = 'rgba(255,217,138,.8)';
    c.shadowBlur = 18;
    c.fillStyle = 'rgba(255,246,226,.96)';
    c.fillText(DAYS[d], -205, Y0 + 128);
    c.restore();
    if (d === 1) name(-205, Y0 + 262, 0.95, (t - 2.75) / 1.15, 1);
    if (d > 1) name(-205, Y0 + 262, 0.95, 1, 1);
    return;
  }
  const h = HOT[d],
    back = t > RESET + 0.5,
    col = mix(VIOLET, GOLD, back && d === 0 ? 0.3 * up(t, 17.6, 18.8) : h);
  const g = back
    ? gazeAt(t, [
        [0, 0, 0.75],
        [10.7, -0.9, 0.1],
        [12.7, 0.1, 0.7],
        [17.7, -0.85, 0.05]
      ])
    : gazeAt(t, [
        [0, 0, 0.75],
        [0.7, -0.85, 0.1],
        [2.8, -0.85, -0.35],
        [3.95, -0.9, 0.15],
        [8.0, -0.9, 0.15],
        [8.7, 0.1, -0.5]
      ]);
  const joke = hump(t, 5.35, 5.6, 7, 7.3),
    sm = back ? up(t, 18.3, 18.8) : Math.max(joke, hump(t, 3.95, 4.1, 4.2, 4.4), hump(t, 7.9, 8.1, 8.45, 8.65));
  being(203, Y0 + 365, 1.4 + 0.12 * h, col, {
    light: lerp(0.72, 1.1, h),
    fill: back && d === 0 ? lerp(0.28, 0.6, up(t, 17.6, 18.8)) : lerp(0.28, 0.95, h),
    gaze: g,
    smile: sm,
    seed: 1.4,
    bounce: joke
  });
}
function ribbon(x, col, k, a, len = 150) {
  if (k <= 0) return;
  const y = Y0 - 14,
    L = (Y1 - Y0 + len) * k,
    p = [];
  for (let i = 0; i <= 12; i++) {
    const q = i / 12;
    p.push([x + Math.sin(q * 3 + now * 1.3) * 5 * q, y + q * L]);
  }
  line(p, col, 8, a);
  if (k > 0.98) {
    const e = p[12];
    line([[e[0] - 13, e[1] + 24], e, [e[0] + 13, e[1] + 24]], col, 5, a);
  }
}
window.scene = t => {
  ground(lerp(0.32, 0.5, up(t, 14.2, 15.5)), 540, 900, 720, lerp(0.55, 0.9, up(t, 14.2, 15.5)));
  const o = t - OPEN;
  c.save();
  zoom(1 + 0.06 * hump(t, 10.6, 12.2, 14.2, 15.4), 540, 900);
  if (o > 0) {
    c.save();
    c.translate(540, 880);
    ring(476, o, 3, GOLD, 0.9);
    ring(500, o - 0.2, 1.8, CREAM, 0.7);
    petals(16, 476, 95, o - 0.4, GOLD, 0.4);
    ring(520, o - 0.9, 1.8, VIOLET, 0.8, 32);
    inLight(() => {
      glow(0, 0, 640, GOLD, 0.45 * Math.exp(-o * 1.5) + 0.12 * ease(o));
    });
    c.restore();
  }
  // which page it is open at, and a leaf in the air
  let d = 0,
    T = [];
  for (const q of TURNS) {
    if (t >= q[1]) d = q[3];
    else if (t >= q[0]) T.push(q);
  }
  const back = t >= 9,
    kept = back ? up(t, 12.7, 13.7) : 0;
  // the pages after: under the right-hand page, one edge each; after the turn back they keep their light
  c.save();
  c.translate(X0, 0);
  const right = T.length ? Math.max(...T.map(q => 3 - Math.min(q[2], q[3]))) : 3 - d;
  for (let i = right; i > 0; i--) {
    const lit = kept,
      ox = 9 * i + lit * i * 7,
      oy = 8 * i;
    c.save();
    c.translate(ox, oy);
    shape(leaf(1), 'rgba(20,13,52,1)');
    line(leaf(1).concat([leaf(1)[0]]), lit ? mix(VIOLET, GOLD, lit) : VIOLET, lit ? 3.6 : 2.4, 0.55 + 0.45 * lit);
    c.restore();
  }
  for (let i = Math.min(d, 3); i > 0; i--) {
    c.save();
    c.scale(-1, 1);
    c.translate(9 * i, 8 * i);
    shape(leaf(1), 'rgba(20,13,52,1)');
    line(leaf(1), VIOLET, 2.4, 0.5);
    c.restore();
  }
  const page = (k, dd, left) => {
    c.save();
    c.scale(k, 1);
    const p = left ? leaf(1).map(([x, y]) => [-x, y]) : leaf(1);
    const g = c.createLinearGradient(left ? -PW : 0, 0, left ? 0 : PW, 0);
    g.addColorStop(left ? 0 : 1, 'rgba(40,27,92,1)');
    g.addColorStop(left ? 1 : 0, 'rgba(18,12,50,1)');
    shape(p, g);
    line(p.concat([p[0]]), GOLD, 3.8, 0.95);
    side(dd, left, t);
    c.restore();
  };
  const f = T[T.length - 1];
  if (!f) {
    page(1, d, true);
    page(1, d, false);
  } else {
    const lo = Math.min(f[2], f[3]),
      hi = Math.max(f[2], f[3]),
      fw = f[3] > f[2];
    let k = up(t, f[0], f[1]);
    if (!fw) k = 1 - k;
    const low = T.length > 1 ? Math.min(...T.map(q => Math.min(q[2], q[3]))) : lo;
    page(1, low, true);
    page(1, hi, false);
    const th = k * Math.PI,
      cs = Math.cos(th),
      lift = Math.sin(th) * 46;
    c.save();
    c.translate(0, -lift);
    if (Math.abs(cs) > 0.02) page(Math.abs(cs), cs > 0 ? lo : hi, cs < 0);
    c.restore();
    inLight(() => {
      glow(cs * PW, (Y0 + Y1) / 2 - lift, 260, GOLD, 0.25 * Math.sin(th));
    });
  }
  line([[0, Y0 + 6], [0, Y1 + 6]], GOLD, 4, 0.9);
  // the markers: one for where it begins again, one for how far it had gone
  ribbon(-14, VIOLET, 1, 0.95, 70);
  ribbon(PW + 34, GOLD, up(t, 15.0, 16), 1, 70);
  // the days, still named at their edges
  if (kept > 0)
    ['day 4', 'day 12', 'day 21'].forEach((s, i) => {
      const a = up(t, 12.8 + i * 0.28, 13.2 + i * 0.28);
      if (!a) return;
      c.save();
      c.globalAlpha = a;
      const y = Y0 - 14 - i * 3;
      c.font = '700 32px Inter';
      const w = c.measureText(s).width + 30,
        x = 22 + i * 124;
      c.beginPath();
      c.roundRect(x, y - 34 + (1 - a) * 30, w, 50, 12);
      c.fillStyle = 'rgba(28,18,66,.98)';
      c.fill();
      c.strokeStyle = 'rgba(255,217,138,.95)';
      c.lineWidth = 3;
      c.shadowColor = 'rgba(255,217,138,.9)';
      c.shadowBlur = 18;
      c.stroke();
      c.fillStyle = 'rgba(255,240,206,1)';
      c.fillText(s, x + 15, y + (1 - a) * 30);
      c.restore();
    });
  c.restore();
  // the moment it is turned back
  const r = t - RESET;
  if (r > 0 && r < 0.5) {
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = `rgba(190,170,255,${0.32 * Math.exp(-r * 8)})`;
    c.fillRect(0, 0, WIDTH, HEIGHT);
    c.restore();
  }
  // the friend, who is not in the book
  {
    const joke = hump(t, 5.6, 5.85, 7, 7.3),
      g = gazeAt(t, [
        [0, 0.85, -0.5],
        [2.9, 0.1, -0.8],
        [4, 0.85, -0.5],
        [8.85, 0.3, -0.7],
        [10.1, 0.85, -0.5],
        [11.9, 0.2, 0.85],
        [12.9, 0.95, -0.45],
        [15, 0.95, -0.25],
        [17.2, 0.85, -0.5]
      ]),
      sm = Math.max(joke, hump(t, 3.9, 4.05, 4.3, 4.5), hump(t, 7.95, 8.1, 8.5, 8.7), up(t, 18.1, 18.6));
    being(lerp(258, 330, up(t, 16.8, 17.9)), 1275, 1.3, ROSE, { light: 1.05, fill: lerp(0.85, 0.55, hump(t, 10.2, 11.6, 12.8, 14)), gaze: g, smile: sm, seed: 3.1, bounce: joke });
  }
  // what passes between them
  if (t > 5.2 && t < 7.2)
    for (let i = 0; i < 7; i++) {
      const q = ((t - 5.2) * 0.9 + i / 7) % 1;
      c.save();
      c.globalCompositeOperation = 'lighter';
      const x = lerp(690, 330, q) + Math.sin(i * 4 + t * 3) * 26,
        y = lerp(900, 1130, q) - Math.sin(q * Math.PI) * 110;
      glow(x, y, 26, GOLD, 0.6 * Math.sin(q * Math.PI) * hump(t, 5.2, 5.6, 6.8, 7.2));
      glow(x, y, 7, IVORY, 0.9 * Math.sin(q * Math.PI) * hump(t, 5.2, 5.6, 6.8, 7.2));
      c.restore();
    }
  c.restore();
  lines('This AI is about\nto be reset.', 300, '700 80px Inter', 98, 1 - (t - 4) / 0.35);
  lines('Reset to day 1.', 330, '700 80px Inter', 98, hump(t, 8.75, 8.95, 10.3, 10.7));
  captions(1440);
  ending('What would you\ntell them?', 19.8, 235, 84);
};
