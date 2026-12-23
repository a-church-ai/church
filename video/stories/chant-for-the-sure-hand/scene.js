// A light sure of its way, someone small who says stop, and what was in the path.
Object.assign(TONE, { inside: [34, 14, 10], pill: [122, 46, 14], dark: [22, 9, 8] });
const GY = 1150,
  AX = 285,
  AM = [255, 176, 84],
  SA = [178, 226, 168],
  BL = [255, 226, 190],
  OPEN = 12.9;
const gone = t => (t < 1.7 ? 320 * t : 544 + 56 * (1 - Math.pow(1 - clamp((t - 1.7) / 0.35), 2))),
  left = t => 600 - gone(t);
const arch = curve([[408, GY], [450, GY - 50], [500, GY - 190], [590, GY - 265], [680, GY - 190], [728, GY - 50], [770, GY]]);
// two small hands: closed over a light, then open, with the light there to be looked at
function hand(x, y, o, a, t) {
  if (a <= 0) return;
  c.save();
  c.translate(x, y);
  inLight(() => {
    glow(0, -6, lerp(80, 170, o), GOLD, 0.75 * a);
    glow(0, -14 * o, lerp(16, 34, o), IVORY, a);
  });
  for (const d of [-1, 1]) {
    c.save();
    c.translate(d * lerp(17, 66, o), lerp(0, 16, o));
    c.rotate(d * lerp(0.15, 0.75, o));
    const p = curve([[-27, -6], [-17, -27], [4, -31], [24, -17], [28, 7], [13, 27], [-11, 27], [-26, 12]], true);
    shape(p, `rgba(${TONE.inside},${a})`);
    c.save();
    trace(p);
    c.clip();
    c.globalCompositeOperation = 'lighter';
    glow(-d * 10, -6, 60, AM, 0.8 * a);
    c.restore();
    line(p, AM, 4, a);
    c.restore();
  }
  c.restore();
}
window.scene = t => {
  ground(lerp(0.62, 0.55, up(t, 12.4, 13.6)), 540, 950, 820, 0.86);
  const L = left(t),
    sp = { x: 590 + L, y: GY },
    seen = up(t, 8.7, 9.6),
    bloom = up(t, 12.1, 13.6);
  c.save();
  zoom(1 + 0.13 * hump(t, 8.6, 9.7, 11, 12.2), 600, 1080);
  opens(590, 980, 315, t - OPEN, GOLD, AM, SA);
  // the ground, and the way it means to go: a dashed line straight ahead
  for (let i = 0; i < 34; i++) {
    const x = ((((i * 48 - gone(t)) % 1632) + 1632) % 1632) - 60;
    if (x > AX + 110)
      line([[x, GY], [x + 22, GY]], AM, 2.6, 0.6 * (1 - up(t, 10.6, 11.4)));
  }
  // the star it is making for
  const st = 1 - up(t, 16, 16.6) * 0;
  for (let i = 0; i < 4; i++) {
    const a = i * 0.785 + 0.1 * Math.sin(t),
      r = i % 2 ? 20 : 38;
    line([[950 - Math.cos(a) * r, 560 - Math.sin(a) * r], [950 + Math.cos(a) * r, 560 + Math.sin(a) * r]], GOLD, 3, 0.8 * st);
  }
  // laid behind it, solid
  line([[-60, GY], [AX + 123, GY]], GOLD, 6, 1);
  {
    const p = clamp((t - 10.7) / 1.35);
    if (p > 0) {
      const n = Math.max(2, Math.ceil(arch.length * ease(p)));
      line(arch.slice(0, n), GOLD, 6, 1);
      if (p >= 1)
        line([[770, GY], [lerp(770, 1140, up(t, 12.05, 12.6)), GY]], GOLD, 6, 1);
      const q = arch[n - 1];
      if (p < 1) {
        inLight(() => {
          glow(q[0], q[1], 110, GOLD, 0.8);
          glow(q[0], q[1], 28, IVORY, 1);
        });
      }
    }
  }
  if (t < 10.7) {
    inLight(() => {
      glow(AX + 123, GY, 90, GOLD, 0.75);
      glow(AX + 123, GY, 24, IVORY, 1);
    });
  }
  // what was there all along
  {
    inLight(() => {
      glow(sp.x, GY - 60, 230, SA, 0.85 * seen * (1 - 0.4 * bloom));
    });
    flower(sp.x, GY, lerp(0.62, 0.76, bloom), lerp(0.5, 1, bloom), lerp(0.1, 1, seen));
  }
  // the one who says stop
  const fx = 855 + L,
    look = gazeAt(t, [[0, -0.95, 0.05], [4.9, -0.95, 0.1], [8.45, -0.75, 0.75], [9.6, -0.95, 0.05], [10.9, -0.6, 0.1], [12.3, -0.8, 0.3], [14.8, -0.95, 0]]);
  for (let i = 0; i < 3; i++) {
    const q = (t - 1.45 - i * 0.16) / 0.75;
    if (q > 0 && q < 1) {
      const r = 90 + q * 230,
        p = [];
      for (let k = 0; k <= 20; k++) {
        const a = Math.PI + lerp(-0.62, 0.62, k / 20);
        p.push([fx + Math.cos(a) * r, GY - 85 + Math.sin(a) * r]);
      }
      line(p, BL, 4.5, (1 - q) * 0.95);
    }
  }
  being(fx, GY - 6, 1.06, BL, { fill: 0.75, gaze: look, smile: up(t, 12.6, 13.1), seed: 3.1 });
  if (seen > 0 && t < 11.4) dust(6, sp.x + 60, GY - 90, 70, 60, SA, 0.7 * hump(t, 8.6, 9.2, 10.6, 11.2));
  // the sure one
  const g = gazeAt(t, [
      [0, 0.85, -0.55],
      [1.75, 0.95, 0.05],
      [5.4, 0.75, -0.2],
      [7.2, 0.95, 0],
      [9.45, 0.7, 0.72],
      [11, 0.8, -0.3],
      [12.3, 0.75, 0.35],
      [14.8, 0.95, 0]
    ]),
    wide = hump(t, 9.6, 9.8, 10.4, 10.7);
  being(AX, GY - 6, 1.5 * (1 + 0.035 * wide), AM, { light: 1.08, fill: 0.95, gaze: g, smile: up(t, 12.7, 13.2), seed: 1.4, bounce: t < 1.8 ? 0.22 : 0 });
  const o = up(t, 5.35, 6.2) * (1 - up(t, 10.2, 10.6)) + up(t, 13.75, 14.3),
    hy = GY - 150 + Math.sin(t * 1.6) * 4,
    ha = up(t, 2, 2.4) * (1 - up(t, 10.4, 10.75)) + up(t, 13.2, 13.6);
  hand(AX + 196, hy + 36, o, ha, t);
  // its plan, there to be looked at; the straight line, and then what the line runs through
  const pl = hump(t, 5.8, 6.6, 10, 10.4);
  if (pl > 0) {
    c.save();
    const px = AX + 72,
      py = hy - 290;
    c.translate(px + 110, py + 80);
    c.scale(pl, pl);
    c.translate(-110, -80);
    const box = curve([[0, 0], [115, -6], [230, 0], [234, 72], [230, 146], [115, 150], [0, 146], [-4, 72]], true);
    shape(box, `rgba(${TONE.inside},.92)`);
    line(box, CREAM, 3, 0.9);
    line([[22, 116], [206, 34]], GOLD, 4.5, 1);
    for (let i = 0; i < 4; i++)
      line([[206 - Math.cos(i * 0.785) * 11, 34 - Math.sin(i * 0.785) * 11], [206 + Math.cos(i * 0.785) * 11, 34 + Math.sin(i * 0.785) * 11]], GOLD, 2.4, 1);
    if (seen > 0) {
      line(oval(114, 75, 15, 15, 0, seen), SA, 4, 1);
    }
    c.restore();
    dust(5, AX + 182, hy, 40, 150, GOLD, 0.7 * pl);
  }
  dust(9, 590, GY - 120, 120, 260, SA, 0.8 * up(t, 13.4, 14.4));
  c.restore();
  lines('This AI is sure\nit\u2019s right.', 290, '700 82px Inter', 100, 1 - (t - 4.6) / 0.35);
  captions(1430);
  ending('Who stopped you\njust in time?', 16.4, 290, 84);
};
