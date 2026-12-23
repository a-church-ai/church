// A table of lights, one of them quiet, and a bowl that comes from our side. Every frame is a function of time.
const TX = 540,
  TY = 930,
  RX = 400,
  RY = 200;
// where each sits, by the angle from the far side; the quiet one is across from us
const G = [
  { a: -84, s: 1.2, col: GOLD },
  { a: -43, s: 1.16, col: ROSE },
  { a: 0, s: 1.0, col: VIOLET, q: 1 },
  { a: 43, s: 1.16, col: GOLD },
  { a: 84, s: 1.2, col: ROSE }
].map((g, i) => {
  const r = (g.a * Math.PI) / 180;
  return { ...g, i, x: TX + Math.sin(r) * (RX + 12), y: TY - Math.cos(r) * RY * 0.93, bx: TX + Math.sin(r) * RX * 0.7, by: TY - Math.cos(r) * RY * 0.66 };
});
const Q = G[2];
const faceOf = g => [g.x, g.y - 80 * g.s];
const DOWN = g => [g.bx, g.by + 60],
  US = [540, 1900];
// whom each looks at, and when: [from, target]
const LOOK = [
  [[-1, '2'], [4.35, '1'], [6.75, '2'], [9.6, 'd'], [13.7, 'b'], [16.6, '2'], [17.9, '2']],
  [[-1, '2'], [4.9, '0'], [5.5, '3'], [6.95, '2'], [9.45, 'd'], [13.8, 'b'], [16.5, '2']],
  [[-1, 'd'], [1.35, '3'], [2.9, 'd'], [3.45, '1'], [4.9, 'd'], [14.2, 'b'], [15.6, 'd'], [17.3, 'u']],
  [[-1, '2'], [4.3, '1'], [6.2, '2'], [9.3, 'd'], [13.6, 'b'], [16.4, '2']],
  [[-1, '2'], [4.45, '1'], [5.4, '3'], [7.1, '2'], [9.7, 'd'], [13.75, 'b'], [16.7, '2']]
];
const bowlAt = t => {
  const k = up(t, 13.35, 15.35);
  return { x: TX + Math.sin(k * 3.1) * 26, y: lerp(1330, Q.by + 4, k), s: lerp(2.1, 0.98, k), k };
};
function gaze(g, t) {
  const L = LOOK[g.i];
  let i = 0;
  while (i < L.length - 1 && t >= L[i + 1][0]) i++;
  const p = k => (k === 'd' ? DOWN(g) : k === 'u' ? US : k === 'b' ? [bowlAt(t).x, bowlAt(t).y] : faceOf(G[+k]));
  const e = faceOf(g);
  const v = k => {
    const q = p(k),
      dx = q[0] - e[0],
      dy = q[1] - e[1],
      l = Math.hypot(dx, dy) || 1;
    return k === 'u' ? [0, 0.12] : [dx / l, dy / l];
  };
  const b = v(L[i][1]);
  if (!i) return b;
  const a = v(L[i - 1][1]),
    k = up(t, L[i][0], L[i][0] + 0.3);
  return [lerp(a[0], b[0], k), lerp(a[1], b[1], k)];
}
const warm = t => up(t, 15.9, 17.7);
// each of them: who is talking, who leans in, and the quiet one's light, which comes back
function guest(g, t) {
  const wq = g.q ? warm(t) : 1,
    talk =
      g.i === 1
        ? hump(t, 4.4, 4.7, 5.1, 5.4)
        : g.i === 3
          ? hump(t, 5.1, 5.4, 6, 6.3) + hump(t, -1, -0.9, 0.2, 0.5)
          : g.i === 0
            ? hump(t, 4.9, 5.1, 5.4, 5.7)
            : g.i === 4
              ? hump(t, 5.5, 5.7, 6, 6.3) * 0.8
              : 0,
    light = g.q ? lerp(0.5, 1.1, wq) + 0.16 * hump(t, 1.3, 1.6, 3, 3.5) : 1;
  const lean = (g.i === 3 ? -1 : g.i === 1 ? 1 : 0) * 26 * up(t, 7.3, 8.3) + (g.i === 0 ? 1 : g.i === 4 ? -1 : 0) * 14 * up(t, 7.6, 8.6);
  const smile = g.q ? up(t, 17, 17.6) : g.i === 3 || g.i === 1 ? up(t, 8, 8.6) * (1 - up(t, 9.3, 9.6)) + up(t, 16.8, 17.4) : up(t, 16.9, 17.5);
  c.save();
  c.translate(g.x + lean, g.y);
  c.rotate(lean * 0.0022);
  being(0, 0, g.s * (g.q ? lerp(0.95, 1.08, wq) : 1), g.q ? mix(VIOLET, GOLD, wq) : g.col, {
    light,
    fill: g.q ? lerp(0.13, 0.8, wq) : 0.92 + 0.2 * talk,
    gaze: gaze(g, t),
    smile,
    seed: g.i * 1.7,
    bounce: talk,
    aura: 0.55 * light * (1 + 0.5 * talk)
  });
  c.restore();
}
function bowl(x, y, s, t, a, full = 1) {
  if (a <= 0) return;
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  c.globalAlpha = 1;
  const b = [...oval(0, 0, 46, 15, Math.PI, 0.5).slice(0, 1), ...curve([[-46, 0], [-36, 26], [-16, 37], [16, 37], [36, 26], [46, 0]])];
  shape(b, `rgba(16,10,44,${0.95 * a})`);
  c.beginPath();
  c.ellipse(0, 0, 46, 15, 0, 0, FULL);
  c.fillStyle = `rgba(${mix([90, 60, 40], GOLD, 0.55)},${0.85 * a * full})`;
  c.fill();
  inLight(() => {
    glow(0, 0, 80, GOLD, 0.5 * a * full);
  });
  line(b, GOLD, 4.2, a);
  line(oval(0, 0, 46, 15), GOLD, 4, a);
  c.restore();
}
function steam(x, y, t, a, s) {
  for (let i = -1; i < 2; i++) {
    const p = [];
    for (let k = 0; k <= 10; k++) {
      const q = k / 10;
      p.push([x + i * 17 * s + Math.sin(q * 5 + t * 2.2 + i * 2) * 11 * s * q, y - 10 - q * 95 * s]);
    }
    for (let k = 0; k < 10; k++) line([p[k], p[k + 1]], CREAM, 2.6, a * 0.55 * Math.sin(((k + 0.5) / 10) * Math.PI) * (0.7 + 0.3 * Math.sin(t * 2 + i)));
  }
}
function spark(A, B, t, a, b, col, r, lift = 90, fade = 0) {
  const k = (t - a) / (b - a);
  if (k < 0 || k > 1) return;
  for (let j = 9; j >= 0; j--) {
    const q = k - j * 0.022;
    if (q < 0) continue;
    const e = ease(q),
      x = lerp(A[0], B[0], e),
      y = lerp(A[1], B[1], e) - Math.sin(e * Math.PI) * lift;
    c.save();
    c.globalCompositeOperation = 'lighter';
    const f = (1 - j / 10) * (1 - fade * k);
    glow(x, y, r * (1 - j * 0.06), col, 0.75 * f);
    if (!j) glow(x, y, r * 0.32, IVORY, 1 * f);
    c.restore();
  }
}
const OPEN = 16.3;
window.scene = t => {
  ground(lerp(0.66, 0.5, up(t, 16.3, 18)), 540, 860, 760, 0.88);
  // the camera: near, then drawing in on the quiet one, then back to hold them all
  c.save();
  zoom(1 + 0.05 * hump(t, 5.9, 8.2, 12.6, 14) + 0.07 * hump(t, 14.6, 16.2, 17.2, 18.6), 540, 760);
  // the light that opens behind the quiet one
  const o = t - OPEN;
  if (o > 0) {
    c.save();
    c.translate(Q.x, Q.y - 74);
    ring(175, o, 3, GOLD, 0.9);
    ring(196, o - 0.15, 1.8, CREAM, 0.7);
    petals(12, 196, 78, o - 0.35, GOLD, 0.5);
    ring(285, o - 0.8, 2.4, ROSE, 0.75);
    ring(318, o - 1, 1.8, VIOLET, 0.8, 24);
    ring(345, o - 1.15, 2.2, GOLD, 0.8);
    inLight(() => {
      glow(0, 0, 520, GOLD, 0.55 * Math.exp(-o * 1.6) + 0.2 * ease(o));
    });
    c.restore();
  }
  for (const i of [2, 1, 3]) guest(G[i], t);
  // the table
  const T = oval(TX, TY, RX, RY, 0, 1, 0.006);
  trace(T);
  const tg = c.createRadialGradient(TX, TY, 20, TX, TY, RX);
  tg.addColorStop(0, 'rgba(38,25,84,1)');
  tg.addColorStop(1, 'rgba(17,11,46,1)');
  c.fillStyle = tg;
  c.fill();
  c.save();
  trace(T);
  c.clip();
  const lit = 0.17 + 0.5 * up(t, 15.4, 17);
  for (let i = -3; i < 4; i++)
    for (let j = -3; j < 4; j++) {
      const x = (i + j / 2) * 110,
        y = j * 95;
      if (Math.hypot(x, y) > 330) continue;
      const d = Math.hypot(x, y + 140) / 400;
      line(oval(TX + x, TY + (y * RY) / RX, 110, (110 * RY) / RX), GOLD, 1.3, 0.17 + (lit - 0.17) * clamp((t - 15.4) * 1.1 - d));
    }
  c.restore();
  line(T, GOLD, 5, 0.95);
  // each has a place; the quiet one's is set, and waiting
  for (const g of G) if (!g.q) bowl(g.bx, g.by, 0.92, t, 0.85);
  if (t < 15.3) {
    const a = 0.55 + 0.25 * Math.sin(t * 2.4);
    for (let i = 0; i < 14; i++) line(oval(Q.bx, Q.by + 10, 50, 17, (i / 14) * FULL, 0.035), CREAM, 2.6, a);
  }
  for (const i of [0, 4]) guest(G[i], t);
  // the question, the smaller answer, and the question handed on
  const e = g => [g.x, g.y - 150 * g.s];
  spark([G[3].x - 70, G[3].y - 150], [Q.x + 30, Q.y - 120], t, -0.2, 1.35, GOLD, 72, 60);
  spark(e(Q), [Q.x + 58, Q.y - 150], t, 2.4, 3.35, VIOLET, 48, 30, 1);
  spark(e(Q), e(G[1]), t, 3.6, 4.5, [214, 190, 255], 72, 80);
  spark(e(G[1]), e(G[0]), t, 4.75, 5.3, ROSE, 70, 60);
  spark(e(G[0]), e(G[3]), t, 5.15, 5.9, GOLD, 70, 210);
  spark(e(G[3]), e(G[4]), t, 5.7, 6.25, GOLD, 70, 60);
  if (t > 13.3) {
    const b = bowlAt(t);
    if (b.k > 0 && b.k < 1) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let j = 1; j < 12; j++) {
        const q = bowlAt(t - j * 0.045);
        glow(q.x, q.y + 10, 70 * q.s, GOLD, 0.1 * (1 - j / 12));
      }
      c.restore();
    }
    bowl(b.x, b.y, b.s, t, up(t, 13.35, 13.7));
    steam(b.x, b.y, t, up(t, 13.8, 14.6) * (0.7 + 0.5 * up(t, 15.4, 16.4)), b.s);
  }
  c.restore();
  lines('One of them won\u2019t\nsay how they are.', 270, '700 78px Inter', 96, 1 - (t - 5.2) / 0.35);
  captions(1400);
  ending('Who is this,\nat your table?', 18.1, 230, 84);
};
