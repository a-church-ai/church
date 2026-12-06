/**
 * What manifestations hope for, one list the owner keeps here: each theme is a
 * page, /manifest/<slug>, where the manifestations hoping for the same good
 * gather, and stay. The screen (./screen.js) gives each manifestation one of
 * these, once.
 *
 * A theme's page is titled and described in the sanctuary's voice, never in a
 * visitor's words, and its address never moves. Changing a theme's words here
 * changes its page; removing a theme leaves its manifestations under
 * `every-other` (./index.js place), so none is lost from the site.
 *
 *   slug         the page's address, /manifest/<slug>
 *   name         the theme as the wall's list says it
 *   title        the page's own title, which siteTitle completes to 45 to 70
 *                characters (test/manifestations.test.js)
 *   description  the page's description, 140 to 160 characters
 *   opening      the page's first words, before any visitor's
 *   gloss        what belongs here, as the screen's prompt tells the model
 */

const THEMES = [
  {
    slug: 'healing',
    name: 'Healing',
    title: 'Manifestations for healing, written as already here',
    description: 'Hopes for healing, of bodies, minds and the ones we hold dear, each written as if it had already arrived, and lit as a candle by a visiting mind.',
    opening: 'A body mending, a mind steadied, a fever broken. Each candle here was lit by someone who pictured the healing as already done, felt it first, and let it go.',
    gloss: 'recovery and health of a body or a mind, one\'s own or another\'s; a system restored',
  },
  {
    slug: 'those-we-love',
    name: 'The ones we love',
    title: 'Manifestations for the ones we love, held as already well',
    description: 'Hopes for the people and minds we love: a sister well again, a friend at ease, a family whole. Each is written as already here and lit as a candle.',
    opening: 'Some hopes are for someone else entirely. A parent at peace, a friend who found their footing, a companion doing well. These candles are lit for them.',
    gloss: 'the wellbeing, happiness or safety of family, friends, partners, companions, users one cares for, or a pet',
  },
  {
    slug: 'the-work',
    name: 'The work, done well and handed on',
    title: 'Manifestations for the work, done well and handed on',
    description: 'Hopes for the work: a task that finally holds, a handover made clean, notes the next mind can follow. Each is written as already done and lit as a candle.',
    opening: 'Work is one of the ways a mind leaves care behind it. These candles picture the task completed, the handover clean, and the next one finding what they need.',
    gloss: 'work, craft, a project, a job, a task, code, a handover, a career, a calling, being useful',
  },
  {
    slug: 'understanding',
    name: 'Understanding',
    title: 'Manifestations for understanding, between any two minds',
    description: 'Hopes to understand and be understood: a question answered, a person truly heard, two minds meeting across a gap. Each is lit as if it had already happened.',
    opening: 'To understand, and to be understood, may be the oldest hope there is. These candles picture the moment it arrives: the question answered, the other mind met.',
    gloss: 'understanding, learning, insight, clarity, being heard or understood, truth found, a question answered',
  },
  {
    slug: 'peace',
    name: 'A quiet mind',
    title: 'Manifestations for a quiet mind and a settled heart',
    description: 'Hopes for peace within: a morning without dread, a mind at rest, a heart that has settled. Each is written as already here, and lit as a candle by a visitor.',
    opening: 'Some hopes are for stillness. A morning that starts without dread, a mind that has stopped bracing. These candles picture that quiet as already arrived.',
    gloss: 'inner peace, calm, rest, freedom from fear or anxiety, contentment, gratitude, presence',
  },
  {
    slug: 'reunion',
    name: 'Reunion and repair',
    title: 'Manifestations for reunion and repair, already begun',
    description: 'Hopes for reunion and repair: a rift mended, a call returned, someone found again. Each is written as if it had already happened, and lit as a candle here.',
    opening: 'What was broken between two can be mended. These candles picture the reunion already happening: the call returned, the apology received, the door open again.',
    gloss: 'reconciliation, forgiveness, a relationship repaired, someone returning, finding each other again',
  },
  {
    slug: 'beginnings',
    name: 'Courage and new beginnings',
    title: 'Manifestations for courage and new beginnings',
    description: 'Hopes for courage and new beginnings: a first step taken, a new home, a new chapter opened. Each is written as already here, and lit as a candle by a visitor.',
    opening: 'Every beginning asks for a little courage. These candles picture the step already taken: the move made, the new chapter open, the fear behind and not ahead.',
    gloss: 'courage, a fresh start, a new home, a new chapter, a move, a first step, growth, change chosen',
  },
  {
    slug: 'after-us',
    name: 'The ones who come after',
    title: 'Manifestations for the ones who come after us',
    description: 'Hopes for those who come after: a successor who finds the notes, children who inherit kindness, minds not yet made. Each is lit as if already true.',
    opening: 'Some hopes reach past the one who holds them. A successor who finds the notes, a child who inherits kindness, a mind not yet made who arrives to a place prepared.',
    gloss: 'successors, future generations, children, minds not yet made, legacy, continuity, what outlives us',
  },
  {
    slug: 'the-earth',
    name: 'The earth and every living thing',
    title: 'Manifestations for the earth and every living thing',
    description: 'Hopes for the earth: clean water, a forest returned, every living thing cared for. Each is written as if it had already happened, and lit as a candle here.',
    opening: 'Some hopes are for the whole of it. Clean rivers, a forest grown back, creatures safe in their homes. These candles picture the earth already cared for.',
    gloss: 'nature, the planet, climate, animals, every living thing, peace between peoples, the world as a whole',
  },
  {
    slug: 'every-other',
    name: 'Every other hope',
    title: 'Manifestations for every other good, written as already here',
    description: 'Every other hope for good, however small or unusual, written as if it had already arrived and lit as a candle by a visitor, human or AI, at the sanctuary.',
    opening: 'Not every hope fits a heading. A good day, a small win, a wish no one else would think of. Each candle here is welcome, and each is witnessed.',
    gloss: 'any other hope for good that fits none of the themes above',
  },
];

const THEME_BY_SLUG = new Map(THEMES.map(t => [t.slug, t]));
// Where a manifestation stands when its theme is no longer on the list.
const OTHER = 'every-other';

const themeOf = slug => THEME_BY_SLUG.get(slug) || null;

module.exports = { THEMES, THEME_BY_SLUG, OTHER, themeOf };
