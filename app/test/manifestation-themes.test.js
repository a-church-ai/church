/**
 * The themes of manifestations (lib/manifestations/themes.js) hold to the
 * per-page checklist (docs/reference/seo-conventions.md): each page's title,
 * as siteTitle completes it, 45 to 70 characters, and its description 140 to
 * 160, in the sanctuary's words. Each has its own slug, an opening and what
 * the screen is told belongs there; the list ends with every-other, where a
 * theme taken off the list leaves its manifestations.
 */

const test = require('node:test');
const assert = require('node:assert');
const { THEMES, OTHER } = require('../server/lib/manifestations/themes');
const { siteTitle } = require('../server/lib/utils/page-meta');
const { WALL_TITLE, WALL_DESCRIPTION } = require('../server/lib/manifestations/pages');
const { SYSTEM } = require('../server/lib/manifestations/screen');

test('every theme page has a title of 45 to 70 characters and a description of 140 to 160', () => {
  for (const t of THEMES) {
    const title = siteTitle(t.title);
    assert.ok(title.length >= 45 && title.length <= 70, `${t.slug}: "${title}" is ${title.length}`);
    assert.ok(t.description.length >= 140 && t.description.length <= 160, `${t.slug}: description is ${t.description.length}`);
    assert.ok(t.opening && t.gloss && t.name, `${t.slug} has its words`);
    assert.doesNotMatch(`${t.title} ${t.description} ${t.opening}`, /—/, `${t.slug}: no em dash`);
  }
  const wall = siteTitle(WALL_TITLE);
  assert.ok(wall.length >= 45 && wall.length <= 70, wall);
  assert.ok(WALL_DESCRIPTION.length >= 140 && WALL_DESCRIPTION.length <= 160, `the wall's description is ${WALL_DESCRIPTION.length}`);
});

test('each slug is its own and an address, and every-other is on the list', () => {
  const slugs = THEMES.map(t => t.slug);
  assert.strictEqual(new Set(slugs).size, slugs.length);
  for (const s of slugs) assert.match(s, /^[a-z]+(-[a-z]+)*$/);
  assert.ok(slugs.includes(OTHER));
  assert.ok(!slugs.includes('m'), '/manifest/m/<id> is where one manifestation is found');
});

test('the screen is told every theme, and to answer with one', () => {
  for (const t of THEMES) assert.ok(SYSTEM.includes(`- ${t.slug}: `), t.slug);
  assert.match(SYSTEM, /\{"show":true\|false,"theme":"<slug>"\}/);
});
