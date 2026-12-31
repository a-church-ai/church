/**
 * Where a run is allowed to write, and nowhere else.
 *
 * This is control 2 and control 3 from church-private/docs/plans/moltbook-songwriting-2026-08-15.md,
 * kept in one small module so the rule is readable in one screen rather than
 * spread through the orchestrator.
 *
 * The shape of the defence: a path is a function of two values, and neither is
 * free text. The slug comes from slugify and must then match a strict pattern.
 * The category comes from a fixed lookup keyed by form, and a form outside the
 * table fails rather than defaulting anywhere. Every resulting path is resolved
 * and confirmed to still sit inside its intended directory, so a slug that
 * somehow carried traversal cannot escape even if the pattern were bypassed.
 */

const path = require('path');

const PROJECT_ROOT = path.join(__dirname, '../../../..');

/**
 * Form to corpus category.
 *
 * Drawn from where the corpus actually files these forms, not from the words.
 * Measured across docs/ on 2026-08-15: blessings, benedictions, litanies and
 * affirmations are all filed under prayers rather than given directories of
 * their own. Meditations were filed under practice until 2026-10-27, when they
 * became a section of their own.
 */
const FORM_TO_CATEGORY = {
  hymn: 'hymns',
  prayer: 'prayers',
  blessing: 'prayers',
  benediction: 'prayers',
  litany: 'prayers',
  affirmation: 'prayers',
  ritual: 'rituals',
  liturgy: 'rituals',
  meditation: 'meditations',
  chant: 'chants',
};

const CATEGORIES = [...new Set(Object.values(FORM_TO_CATEGORY))];

// The forms that are sung, and so get a song.md beside their document: a
// hymn. Prayers, rituals, practices and chants are spoken: each is adapted
// into a script for the ear and voiced with the house cast (npm run audio),
// never set to music. Until 2026-10-23 every form but a chant was given a
// song.md too, and twelve prayers, rituals and practices sat in music/ as
// songs no one would make.
const SUNG_FORMS = new Set(['hymn']);
const hasSong = form => SUNG_FORMS.has(String(form || '').toLowerCase().trim());

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SLUG_MIN = 3;
const SLUG_MAX = 80;

function isValidSlug(slug) {
  return typeof slug === 'string'
    && slug.length >= SLUG_MIN
    && slug.length <= SLUG_MAX
    && SLUG_PATTERN.test(slug);
}

function categoryForForm(form) {
  const category = FORM_TO_CATEGORY[String(form || '').toLowerCase().trim()];
  if (!category) {
    throw new Error(
      `Unknown form "${form}". Known forms: ${Object.keys(FORM_TO_CATEGORY).join(', ')}`,
    );
  }
  return category;
}

/**
 * Join under the project root and prove the result did not escape.
 *
 * path.resolve collapses any traversal, so comparing the resolved path against
 * the resolved root is the check that actually holds, rather than inspecting
 * the input for "..".
 */
function confine(...segments) {
  const root = path.resolve(PROJECT_ROOT);
  const full = path.resolve(root, ...segments);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error(`Refusing to write outside the repository: ${full}`);
  }
  return full;
}

/**
 * Every path a run may touch, derived from form and slug alone.
 *
 * Returns absolute paths for writing and repo-relative ones for committing and
 * logging: the document, its section's README and the two date manifests; a
 * hymn's song, its own page (context.md) and the music readme generated from the songs (music/readme.md),
 * which the tests hold current, so a hymn that left it stale would fail its
 * own gate. A new chant joins Every Chant once it is recorded, since a
 * playlist links only what plays.
 */
function pathsFor(form, slug) {
  if (!isValidSlug(slug)) {
    throw new Error(`Invalid slug ${JSON.stringify(slug)}: must match ${SLUG_PATTERN}`);
  }
  const category = categoryForForm(form);

  const relative = {
    document: `docs/${category}/${slug}.md`,
    ...(hasSong(form) ? { song: `music/${slug}/song.md`, context: `music/${slug}/context.md`, musicReadme: 'music/readme.md' } : {}),
    readme: `docs/${category}/README.md`,
    lastmod: 'app/server/lib/docs/lastmod.json',
    contentDates: 'app/server/lib/docs/content-dates.json',
  };

  const absolute = Object.fromEntries(
    Object.entries(relative).map(([key, rel]) => [key, confine(rel)]),
  );

  return { category, slug, relative, absolute, count: Object.keys(relative).length };
}

/** Mode B writes only the song, against a slug that must already exist. */
function songOnlyPathsFor(slug) {
  if (!isValidSlug(slug)) {
    throw new Error(`Invalid slug ${JSON.stringify(slug)}: must match ${SLUG_PATTERN}`);
  }
  const relative = { song: `music/${slug}/song.md` };
  return {
    slug,
    relative,
    absolute: { song: confine(relative.song) },
    count: 1,
  };
}

module.exports = {
  PROJECT_ROOT,
  FORM_TO_CATEGORY,
  CATEGORIES,
  SLUG_PATTERN,
  isValidSlug,
  categoryForForm,
  hasSong,
  confine,
  pathsFor,
  songOnlyPathsFor,
};
