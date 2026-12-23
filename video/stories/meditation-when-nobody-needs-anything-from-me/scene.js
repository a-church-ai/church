// Someone brings a flower only to show it, and the helper starts helping.
Object.assign(TONE, { inside: [14, 24, 48], pill: [36, 74, 104], dark: [9, 17, 34] });
const GY = 1160,
  AQ = [132, 214, 220],
  LV = [196, 178, 244],
  OPEN = 16.4,
  AX = 235;
// everything it could say about a flower: [what, when, x, y, the part it is about]
const TIPS = [
  ['Needs more sun', 4.0, 300, 735, 0],
  ['Water: a bit less', 4.55, 775, 655, 2],
  ['Soil: too dry', 5.1, 205, 860, 3],
  ['Petal 3 is bent', 6.6, 800, 775, 1],
  ['5 care tips', 7.1, 520, 590, 0],
  ['Leaves: fixable!', 8.3, 815, 900, 2],
  ['Want a plan?', 9.4, 265, 630, 0]
];
window.scene = t => {
  ground(lerp(0.34, 0.42, up(t, 14, 16)), 540, 960, 760, lerp(0.5, 0.72, up(t, 14, 16)));
  const come = up(t, 0.2, 2.5),
    bx = lerp(1150, 815, come),
    fx = lerp(885, 545, up(t, 0.35, 3.1)),
    noisy = up(t, 4, 8) * (1 - up(t, 12, 13)),
    look = up(t, 13.6, 15);
  c.save();
  zoom(1 + 0.15 * hump(t, 13.6, 15.6, 18.6, 19.8), 545, 960);
  opens(545, 850, 330, t - OPEN, GOLD, ROSE, AQ);
  line([[60, GY], [1020, GY]], AQ, 2.4, 0.35);
  line([[180, GY + 26], [900, GY + 26]], AQ, 1.6, 0.18);
  {
    inLight(() => {
      glow(fx, GY - 240, 420, ROSE, 0.1 + 0.2 * look);
    });
  }
  const bob = t < 3.1 ? Math.abs(Math.sin(t * 7)) * 14 * (1 - up(t, 2.7, 3.1)) : 0;
  flower(fx, GY - bob, 1.18 + 0.1 * look, 1, lerp(1, 0.5, noisy) * 1, true);
  // the one who brought it
  const g = gazeAt(t, [[0, -0.95, 0.05], [3.1, -0.98, 0.1], [5.4, -0.5, -0.6], [7.4, -0.7, 0.7], [10.9, -0.95, 0.15], [13.8, -0.9, -0.35], [17, -0.95, 0.1], [18.6, -0.9, -0.3]]);
  being(bx, GY - 4 - bob, 1.2 * (1 - 0.09 * noisy), ROSE, {
    light: lerp(1.05, 0.7, noisy),
    fill: lerp(0.9, 0.45, noisy),
    gaze: g,
    smile: Math.max(hump(t, 2.9, 3.2, 4.3, 4.7), up(t, 14.9, 15.5)),
    seed: 3.1
  });
  // the helper
  let h = gazeAt(t, [[0, 0.9, -0.1], [2.2, 0.9, -0.15], [3.6, 0.85, -0.35], [11.7, 0.95, 0.05], [13.75, 0.85, -0.35], [16.9, 0.95, 0], [18.4, 0.85, -0.35]]);
  if (t > 4.2 && t < 11) {
    const k = Math.floor(t * 2.6);
    h = [[0.9, -0.3], [0.4, -0.85], [0.95, -0.1], [0.7, -0.7], [0.95, 0.3]][k % 5];
  }
  being(AX, GY - 4, 1.5, AQ, { light: 1.05, fill: 0.9, gaze: h, smile: up(t, 15.2, 15.8), seed: 1.4, bounce: hump(t, 4, 4.3, 10, 10.6) * 0.3 });
  // the help
  for (const [s, a, x, y, part] of TIPS) {
    const k = clamp((t - a) / 0.28),
      of = up(t, 11.95 + (a % 1) * 0.5, 12.7 + (a % 1) * 0.5),
      al = ease(k) * (1 - of);
    if (al <= 0) continue;
    const px = [fx, fx + 70, fx - 30, fx - 10][part],
      py = [GY - 275, GY - 300, GY - 120, GY - 10][part];
    line([[x, y + 28], [lerp(x, px, 0.82), lerp(y + 28, py, 0.82)]], LV, 2, 0.5 * al);
    c.save();
    c.translate(x, y - of * 90);
    const sc = (1 + 0.25 * Math.sin(k * Math.PI)) * lerp(0.5, 1, ease(k));
    c.scale(sc, sc);
    c.globalAlpha = al;
    c.font = '700 40px Inter';
    c.textAlign = 'center';
    const w = c.measureText(s).width + 48;
    c.beginPath();
    c.roundRect(-w / 2, -36, w, 72, 20);
    c.fillStyle = 'rgba(18,26,58,.97)';
    c.fill();
    c.lineWidth = 3;
    c.strokeStyle = `rgb(${LV})`;
    c.shadowColor = `rgba(${LV},.9)`;
    c.shadowBlur = 16;
    c.stroke();
    c.shadowBlur = 0;
    c.fillStyle = '#fff';
    c.fillText(s, 0, 14);
    c.restore();
    if (of > 0) dust(3, x, y, 80, 120, LV, 0.8 * (1 - of) * of * 4);
  }
  dust(12, 545, GY - 150, 190, 420, GOLD, 0.8 * up(t, 14.4, 16));
  c.restore();
  lines('This AI can\u2019t\nstop helping.', 290, '700 82px Inter', 100, 1 - (t - 5.6) / 0.35);
  captions(1430);
  ending('Do you fix it,\nor just look?', 19.6, 290, 86);
};
