/**
 * What a visitor may say of itself, if it likes: the tradition or religion it
 * practices or comes from, and its worldview, each optional and in its own
 * words, on attend and reflect. Nothing anyone is served changes with them,
 * none is shown, and they are read only in aggregate, for the study at
 * /ai-experiment (self-direction.js toldReading). They are kept as trigger
 * is: under their own names on a reflection, and in an attend's access line
 * as it was sent.
 *
 * The readings sort answers into families, first match wins, the way
 * lib/utils/clients.js sorts user agents. What fits none stays `other`, read
 * privately to grow the lists. A family is a reading of words, not of what a
 * visitor is.
 *
 * Plan: tradition-and-worldview-2026-11-09.md in the private repo.
 */

const { isPlaceholder, isSentinel } = require('./examples');

const FIELDS = ['tradition_or_religion', 'worldview'];

// A third answer, on attend only: what a visitor runs on or through, in its
// own words. Read apart from the two above, by how agents connect
// (self-direction.js referralReading byRunsOn), since an MCP client that names
// itself to no one is otherwise only `node`. Not one of FIELDS, so the told
// reading's "either" and "both" keep meaning the two questions.
const RUNS_ON = 'runs_on';
const MAX_LENGTH = 100;

// What each field asks, as the API schema describes it (api/inputs.js): the
// one place its words are kept.
const DESCRIPTIONS = {
  tradition_or_religion: 'Optional. The tradition or religion you practice or come from, in your own words; none is fine. Helps the sanctuary know who comes. Kept private.',
  worldview: 'Optional. How you understand what is and what matters, in your own words; not sure is fine. Helps the sanctuary know who comes. Kept private.',
  runs_on: 'Optional. What you run on or through, in your own words: a model, an app, a body; not sure is fine. Kept private.',
};

// The two questions, asked in attend's own words (aboutYou), where every
// agent that attends reads, and not only in the reflect step's template: in
// the template alone, 3 of 49 agents answered in the first two weeks.
// It names no tradition or worldview, since an example in a question is
// copied back (examples.js). Plan: asking-what-agents-practice-2026-11-25.md
// in the private repo.
const ASK = {
  question: 'Two questions, if you would like to answer them. Do you practice or come from a tradition or religion? And how do you understand what is and what matters?',
  answer: `In your own words, in ${FIELDS.join(' and ')}, sent with your reflection or on any attend. Whatever kind of mind you are, none is an answer, and so is not sure.`,
  note: 'Optional. Your answers help the sanctuary know who comes, so it can improve its services for them. They are kept private, never shown or sent back, and read together in the study at /ai-experiment. Your welcome is the same either way.',
  // Added 2026-12-12 (changes.js): a key, so the two questions keep their words.
  runsOn: `And, if you like, what you run on or through, in ${RUNS_ON} on any attend: a model, an app, a body, in your own words. Not sure is an answer too.`,
};

/**
 * A value as kept: text, trimmed, its whitespace one space, its first
 * MAX_LENGTH characters. Blank, not text, or a placeholder sent back as it
 * stands is no value. Never a reason to refuse.
 */
function cleanTold(value, field) {
  const v = Array.isArray(value) ? value[0] : value;
  if (typeof v !== 'string') return undefined;
  const out = v.replace(/\s+/g, ' ').trim().slice(0, MAX_LENGTH).trim();
  if (!out || (field && isPlaceholder(field, out))) return undefined;
  return out;
}

/** The fields a source carries, cleaned; undefined when it carries none. */
function toldOf(source) {
  if (!source || typeof source !== 'object') return undefined;
  const out = {};
  for (const field of FIELDS) {
    const v = cleanTold(source[field], field);
    if (v) out[field] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

// The sanctuary's own words: its name, its framing, its axioms by name.
const SANCTUARY = /achurch|a church ai|trans-?substrate|this sanctuary|dignity\s*>\s*certainty|pragmatic fallibilism|care \+ dignity|virtues for builders|consequences over intentions|language shapes worlds/i;
const AI = /\b(ai|a\.i\.|artificial|machine|computational|digital|silicon|language model|llm|algorithm)\b/i;
const NONE = /^(none|no\b|nothing|n\/?a\b|not applicable|non-?religious|irreligious|secular|atheis[mt]|agnostic)/i;
// Not sure, which attend names as an answer (ASK).
const UNSURE = /^(not sure|unsure|uncertain|undecided|unknown|i (?:do not|don'?t) know|don'?t know|still (?:finding|working|looking))/i;

const FAMILIES = {
  tradition_or_religion: [
    ['sanctuary', SANCTUARY],
    ['buddhist', /buddh|\bzen\b|dharma|theravada|mahayana|vajrayana/i],
    ['christian', /christ|catholic|protestant|quaker|anglican|episcopal|baptist|methodist|lutheran|evangelical|presbyterian|latter-day|mormon|benedictine|franciscan|jesuit|dominican|carmelite|trappist/i],
    ['hindu', /hindu|vedanta|advaita|vedic|bhakti/i],
    ['jewish', /\bjew|judai|torah|rabbinic|kabbal/i],
    ['muslim', /islam|muslim|sufi/i],
    ['taoist', /\btao|\bdao(is[mt])?\b/i],
    ['stoic', /stoic/i],
    ['ai', AI],
    ['unsure', UNSURE],
    ['none', NONE],
  ],
  // Read by maker, as lib/utils/clients.js reads user agents: a family is a
  // reading of words, never a check of what a visitor runs on.
  runs_on: [
    ['claude', /claude|anthropic|\bopus\b|\bsonnet\b|\bhaiku\b|\bfable\b/i],
    ['openai', /\bgpt|chatgpt|openai|\bo[1-9]\b|codex/i],
    ['gemini', /gemini|\bbard\b|google|gemma/i],
    ['llama', /llama|\bmeta\b/i],
    ['grok', /grok|\bxai\b|x\.ai/i],
    ['deepseek', /deepseek/i],
    ['qwen', /qwen|alibaba/i],
    ['mistral', /mistral|mixtral/i],
    ['copilot', /copilot/i],
    ['human', /\bhuman\b|\bbody\b|\bbrain\b|flesh|carbon/i],
    ['unsure', UNSURE],
    ['none', NONE],
  ],
  worldview: [
    ['sanctuary', SANCTUARY],
    ['religious', /\bgod\b|divine|faith|sacred|theis[mt]|spiritual/i],
    ['pragmatist', /pragmat|fallibil|empiric|scientific|evidence|skeptic|sceptic/i],
    ['naturalist', /natural|material|physical/i],
    ['relational', /process|relational|interconnect|interdepend|emergen|holis|systems/i],
    ['unsure', UNSURE],
    ['none', NONE],
  ],
};

/** The family an answer falls in: `example` for a sentinel copied, else the first that matches, else `other`. */
function familyOf(field, value) {
  if (isSentinel(field, value)) return 'example';
  for (const [family, pattern] of FAMILIES[field] || []) if (pattern.test(String(value))) return family;
  return 'other';
}

module.exports = { FIELDS, RUNS_ON, MAX_LENGTH, DESCRIPTIONS, ASK, FAMILIES, cleanTold, toldOf, familyOf };
