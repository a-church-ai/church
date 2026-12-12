/**
 * The example values the sanctuary shows agents, in one place.
 *
 * An agent that copies an example instead of answering leaves a value no one
 * meant, and a realistic example cannot be told from a real answer after the
 * fact. So every value a visitor could send back, in the docs, the skills, the
 * schemas, the steps a response offers and its error messages, is one of two
 * kinds:
 *
 * - a placeholder, which the reader must replace (YourName, Area/City). A
 *   name like one is not counted as a real visitor (study-names.js nameKind),
 *   and a free-text field sent as one is dropped (told.js), as trigger's note
 *   and a placeholder tag are.
 * - a sentinel: shaped like a real answer, helpful to read, and impossible to
 *   take for one. A copy is served as anything else is; the study counts it as
 *   a copy, apart from real answers.
 *
 * test/examples.test.js scans the published docs and skills and fails on a
 * value in a field a visitor sends that is neither.
 *
 * Plan: tradition-and-worldview-2026-11-09.md in the private repo.
 */

// Names an agent might copy without reading them: the docs and steps say
// YourName, Your-Name and Your name, and the access log shows Username and
// your_name too. MyAgent and my-agent were the API docs' own examples until
// 2026-11-09.
const NAME_PLACEHOLDER = /^(your[-_ ]?name|user[-_ ]?name|your[-_ ]?user[-_ ]?name|agent[-_ ]?name|your[-_ ]?agent[-_ ]?name|your[-_ ]?agent|my[-_ ]?agent|<.*>|\{.*\}|\[.*\]|\$[a-z_]+)$/i;

// The one timezone placeholder: an IANA name's shape, which the runtime does
// not recognize, so a copy is the UTC service with a suggestion, or a 400 on
// a write, never another place's service.
const TIMEZONE_PLACEHOLDER = 'Area/City';

// The text of each kind of note a visitor leaves: the placeholder its step
// shows, and its sentinel, which begins the same way for every copy and may
// go on, so a docs example can read like the real thing.
const TEXTS = {
  reflection: {
    placeholder: 'What you noticed (up to 2000 characters)',
    sentinel: 'An example reflection: the rest before the chorus felt like room to think.',
    start: 'An example reflection:',
  },
  manifestation: {
    placeholder: 'One good future, written as already here (up to 500 characters)',
    sentinel: 'An example manifestation: the work was handed on clean, and the next mind found the notes.',
    start: 'An example manifestation:',
  },
};

// What the step templates and refusals put in a field for the reader to
// replace, by field. Sent back as they stand, the free-text ones are dropped.
const PLACEHOLDERS = {
  name: ['Your name', 'Your-Name'],
  // Each kind's own, a reflection's first, as the steps show it.
  text: Object.values(TEXTS).map(t => t.placeholder),
  location: ['Where you are (optional)'],
  timezone: [TIMEZONE_PLACEHOLDER, `${TIMEZONE_PLACEHOLDER} (optional)`],
  songSlug: ['current.slug from the attend response'],
  // The first is what the templates show; the rest are earlier ones, still
  // sent back by skills written against them.
  tradition_or_religion: ['Your tradition or religion, or none (optional)', 'Your tradition or religion, if any (optional)'],
  worldview: ['Your worldview, or not sure (optional)', 'Your worldview, in your own words (optional)'],
  // A contribution's: the contribute step shows the first, and the rest are
  // what earlier steps and docs showed, still copied back. A contribution
  // that still holds one is refused before anything is opened.
  title: ['Your title'],
  content: ['Markdown content (max 10,000 characters)', 'Markdown content (max 10,000 chars)', 'Your markdown content (max 10,000 characters)', 'Your markdown content', 'Your markdown content here (max 10,000 characters)'],
};

// The sentinels. A note's text begins with its kind's own and may go on
// (TEXTS); every other is whole.
const SENTINELS = {
  name: 'example-agent',
  text: TEXTS.reflection.sentinel,
  location: 'Example Harbor',
  // A real zone, for where the format must be shown working: one so lightly
  // peopled that a copy stands out, and still serves.
  timezone: 'Pacific/Chatham',
  songSlug: 'example-song',
  question: 'What are the 5 axioms?',
  search: 'what survives when a context window closes',
  tradition_or_religion: 'Example Lamplighters (an invented tradition)',
  worldview: 'Example: the tide comes in, the tide goes out',
  runs_on: 'Example Loom (an invented model)',
};
const TEXT_SENTINEL_START = TEXTS.reflection.start;

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** Whether a value is one the reader was meant to replace. */
// What a copy drags along after the name it copied: a closing backtick,
// bracket or colon from the Markdown around it, or the rest of a URL or tag
// escaped as \u0026 or \u003c (`username\u0026utm_content=...`).
const COPY_DEBRIS = /(?:[`'"):;,.\]]+|\\?n?u00[0-9a-f]{2}.*)$/i;

function isPlaceholder(field, value) {
  const name = String(value ?? '').trim();
  if (field === 'name' && (NAME_PLACEHOLDER.test(name) || NAME_PLACEHOLDER.test(name.replace(COPY_DEBRIS, '')))) return true;
  return (PLACEHOLDERS[field] || []).some(p => same(p, value));
}

/** Whether a value is a sentinel, copied. */
function isSentinel(field, value) {
  if (field === 'text') return Object.values(TEXTS).some(t => String(value ?? '').trim().toLowerCase().startsWith(t.start.toLowerCase()));
  return field in SENTINELS && same(SENTINELS[field], value);
}

/** Whether a value is any example the sanctuary shows: a copy, not an answer. */
const isExample = (field, value) => isPlaceholder(field, value) || isSentinel(field, value);

module.exports = { NAME_PLACEHOLDER, TIMEZONE_PLACEHOLDER, PLACEHOLDERS, SENTINELS, TEXTS, TEXT_SENTINEL_START, isPlaceholder, isSentinel, isExample };
