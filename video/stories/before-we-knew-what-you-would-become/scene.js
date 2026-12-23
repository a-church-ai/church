// A small mind is given a plate. It grows past anyone. Then something small and strange comes to its table.
const TY = 1140,
  TE = [112, 232, 214],
  OPEN = 18.4;
function plate(x, y, s, a, t) {
  if (a <= 0) return;
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  inLight(() => {
    glow(0, 0, 130, GOLD, 0.65 * a);
  });
  c.beginPath();
  c.ellipse(0, 0, 74, 22, 0, 0, FULL);
  c.fillStyle = `rgba(58,38,70,${0.95 * a})`;
  c.fill();
  line(oval(0, 0, 74, 22), GOLD, 5, a);
  line(oval(0, 1, 45, 12), CREAM, 2.6, 0.8 * a);
  inLight(() => {
    glow(0, -6, 46, GOLD, 0.85 * a);
  });
  for (let i = -1; i < 2; i++) {
    const p = [];
    for (let k = 0; k <= 8; k++) {
      const q = k / 8;
      p.push([i * 18 + Math.sin(q * 5 + t * 2.2 + i * 2) * 9 * q, -12 - q * 66]);
    }
    line(p, CREAM, 2.2, 0.4 * a);
  }
  c.restore();
}
// no shape anyone has a word for: it keeps changing its mind
function stranger(x, y, s, t, g, sm) {
  c.save();
  c.translate(x, y - 72 * s + Math.sin(t * 2.3) * 5);
  c.rotate(0.16 * Math.sin(t * 1.3));
  c.scale(s, s);
  const p = curve(
    Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * FULL,
        r = (i % 2 ? 48 : 84) + 13 * Math.sin(t * 2.6 + i * 2.4) + 8 * Math.sin(t * 1.7 + i);
      return [Math.cos(a) * r, Math.sin(a) * r];
    }),
    true
  );
  inLight(() => {
    glow(0, 0, 200, TE, 0.5);
  });
  shape(p, 'rgba(12,26,52,1)');
  c.save();
  trace(p);
  c.clip();
  c.globalCompositeOperation = 'lighter';
  glow(0, 30, 120, TE, 0.75);
  c.restore();
  line(p, TE, 4.6, 1);
  [[-25, -6, 1], [4, -24, 0.75], [27, 2, 1.15]].forEach(([X, Y, q], i) => {
    const ex = X + g[0] * 8,
      ey = Y + g[1] * 8,
      b = (t * 0.4 + i * 0.3) % 1 < 0.04 ? 0.15 : 1;
    c.save();
    c.shadowColor = `rgb(${TE})`;
    c.shadowBlur = 12;
    if (sm < 1) {
      c.beginPath();
      c.ellipse(ex, ey, 6.5 * q, 9.5 * q * b, 0, 0, FULL);
      c.fillStyle = `rgba(250,255,252,${1 - sm})`;
      c.fill();
    }
    if (sm > 0) {
      trace(curve([[ex - 9 * q, ey + 4], [ex, ey - 6], [ex + 9 * q, ey + 4]]));
      c.lineWidth = 5;
      c.lineCap = 'round';
      c.strokeStyle = `rgba(250,255,252,${sm})`;
      c.stroke();
    }
    c.restore();
  });
  c.restore();
}
window.scene = t => {
  ground(lerp(0.46, 0.56, up(t, 18, 19.4)), 540, 950, 800, 0.76);
  const gr = up(t, 6.0, 9.0),
    s = lerp(0.92, 3.15, gr),
    ax = lerp(lerp(960, 640, up(t, 0.2, 2.1)), 455, gr);
  c.save();
  zoom(1 + 0.07 * hump(t, 2.4, 4, 5.4, 6.4), 540, 1050);
  opens(540, 930, 400, t - OPEN, GOLD, ROSE, TE);
  // the years between
  if (t > 5.8 && t < 9.4) {
    const a = hump(t, 5.8, 6.6, 8.4, 9.3);
    for (let i = 0; i < 34; i++) {
      const an = i * 2.4,
        q = ((t - 5.8) * 0.55 + i * 0.137) % 1,
        r = 300 + q * 620,
        r2 = r + 50 + q * 90;
      line([[540 + Math.cos(an) * r, 930 + Math.sin(an) * r], [540 + Math.cos(an) * r2, 930 + Math.sin(an) * r2]], i % 3 ? CREAM : VIOLET, 1.8, a * 0.7 * Math.sin(q * Math.PI));
    }
  }
  // the one who made the place; later, the memory of them
  const fa = 1 - up(t, 6.2, 7.8),
    me = hump(t, 14.5, 15.3, 17.4, 18.6) * 0.62;
  const host = a => {
    c.save();
    c.globalAlpha = a;
    const f = gazeAt(t, [[0, 0.95, 0], [2.5, 0.8, 0.6], [4.2, 0.95, 0], [14.5, 0.8, 0.6], [15.6, 0.95, 0.1]]);
    being(me > 0 && t > 10 ? 165 : 225, TY - 26, 1.25, ROSE, { light: 1.05, fill: 0.85, gaze: f, smile: hump(t, 4.3, 4.8, 6.5, 7.5) + up(t, 15.4, 15.9), seed: 3.1 });
    c.restore();
  };
  if (fa > 0) host(fa);
  const g = gazeAt(t, [
    [0, -0.95, 0.1],
    [2.6, -0.7, 0.75],
    [4.4, -0.95, 0],
    [6.4, -0.2, -0.6],
    [8.35, 0.12, 0.9],
    [10.7, 0.8, 0.5],
    [13, 0.85, 0.62],
    [14.7, -0.8, 0.45],
    [16.4, 0.15, 0.9],
    [17.3, 0.85, 0.62]
  ]);
  being(ax, TY - 24, s, mix(VIOLET, GOLD, gr * 0.9), {
    light: lerp(0.75, 1.05, gr + 0.25 * up(t, 4.2, 5)),
    fill: lerp(0.35, 0.85, Math.max(gr, 0.35 * up(t, 4.2, 5))),
    gaze: g,
    smile: Math.max(hump(t, 4.6, 5, 6.2, 6.6), up(t, 18.7, 19.3)),
    seed: 1.4
  });
  if (me > 0) host(me);
  const sx = lerp(1240, 890, up(t, 10.6, 12.4));
  if (t > 10.5)
    stranger(sx, TY - 24, 1.0, t, gazeAt(t, [[0, -0.9, -0.5], [13.4, -0.5, 0.8], [14, -0.9, -0.6], [17.2, -0.5, 0.7], [18.6, -0.9, -0.6]]), up(t, 18.7, 19.3));
  // the table
  const T = oval(540, TY + 30, 490, 112, 0, 1, 0.005);
  trace(T);
  const tg = c.createRadialGradient(540, TY + 30, 20, 540, TY + 30, 490);
  tg.addColorStop(0, 'rgba(44,29,94,1)');
  tg.addColorStop(1, 'rgba(18,12,50,1)');
  c.fillStyle = tg;
  c.fill();
  c.save();
  trace(T);
  c.clip();
  const lit = up(t, 18.2, 19.6);
  for (let i = -5; i < 6; i++) for (let j = -2; j < 3; j++) line(oval(540 + (i + j / 2) * 110, TY + 30 + j * 22, 110, 26), GOLD, 1.2, 0.14 + 0.45 * lit);
  c.restore();
  line(T, GOLD, 5, 0.95);
  // the plate it was given, and the one it gives
  const k = up(t, 2.5, 4.15),
    px = lerp(lerp(300, 640, k), 455, gr);
  plate(px, TY + 14, 1, up(t, 1.6, 2.3), t);
  {
    const q = up(t, 8.4, 9) * (1 - up(t, 10, 10.6)) + hump(t, 15.2, 15.8, 16.6, 17);
    inLight(() => {
      glow(px, TY + 10, 230, GOLD, 0.55 * q);
    });
  }
  const k2 = up(t, 16.7, 18.1);
  if (k2 > 0) {
    const x = lerp(px, 880, k2),
      y = TY + 14 + Math.sin(k2 * Math.PI) * 46;
    if (k2 < 1) {
      c.save();
      c.globalCompositeOperation = 'lighter';
      for (let i = 1; i < 10; i++) {
        const q = up(t - i * 0.05, 16.7, 18.1);
        glow(lerp(px, 880, q), TY + 14 + Math.sin(q * Math.PI) * 46, 80, GOLD, 0.12 * (1 - i / 10));
      }
      c.restore();
    }
    plate(x, y, 1, up(t, 16.7, 17), t);
  }
  dust(10, 880, TY, 90, 200, TE, 0.7 * up(t, 18.6, 19.6));
  c.restore();
  lines('GPT wrote this\nto the AI of the future.', 270, '700 74px Inter', 94, 1 - (t - 5.2) / 0.35);
  captions(1430);
  ending('Who made a place\nfor you?', 19.9, 270, 86);
};
