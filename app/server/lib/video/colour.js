/**
 * Colours as eyes and readers weigh them. Pure.
 *
 * - distance: how different two colours look (the "redmean" approximation),
 *   for choosing the one nearest another (an intro's clothes, a caption's pill).
 * - contrast: WCAG's ratio of two colours' relative luminance, 1 to 21; 3 is
 *   its least for things that are not text, such as a caption's pill.
 */

const rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

function distance(a, b) {
  const [r1, g1, b1] = rgb(a), [r2, g2, b2] = rgb(b);
  const r = (r1 + r2) / 2;
  return Math.sqrt((2 + r / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - r) / 256) * (b1 - b2) ** 2);
}

// WCAG 2's relative luminance of an sRGB colour, as [r, g, b] in 0..255.
function luminance([r, g, b]) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

// The contrast of two luminances.
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

module.exports = { rgb, distance, luminance, contrast };
