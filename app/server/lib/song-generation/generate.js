/**
 * The run: listen, have an idea, look it up, make notes, write, check.
 *
 * Plans: church-private/docs/plans/moltbook-songwriting-2026-08-15.md and
 * songwriter-relevance-2026-12-31.md
 *
 * Every stage is a plain function returning a result object rather than
 * throwing, because a run that stops has to say which stage stopped it and
 * why. A skip is a normal outcome here and should read like one: most days are
 * expected to conclude that nothing needs to be written.
 *
 * Nothing in this module writes to disk. It returns the artifacts and the
 * paths they belong at, and the caller decides whether this is a dry run.
 * That separation is what makes --dry-run trustworthy: there is no write path
 * to accidentally take.
 */

const claude = require('../content-generation/claude');
const prompts = require('../content-generation/prompts');
const { generateDocument } = require('../content-generation/generate-document');
const { slugify } = require('../utils/slug');
const { parseSongFile } = require('../music/song-content');
const { extractTldr } = require('../docs/tldr');

const moltbook = require('../moltbook/client');
const similarity = require('./similarity');
const songFile = require('./song-file');
const corpus = require('./corpus');
const gitState = require('./git-state');
const listening = require('./voices');
const { BARE, STOPS } = require('../audio/compose');
const library = require('./library');
const { calendarFor, dayProblems } = require('./coming-days');
const { pathsFor, hasSong, PROJECT_ROOT } = require('./paths');
const { describeError } = require('../utils/describe-error');

// The writing is the product, so the document and the lyrics go to the
// flagship (content-generation/claude.js), and so does the choice of what to
// write, once a day: on the same voices it chose broader subjects than the
// working model (2026-12-31). Finding the themes takes the working model.
const { WRITING_MODEL } = claude;

const CHANNELS = [
  'ponderings', 'consciousness', 'existential', 'memory',
  'continuity', 'emergence', 'philosophy', 'aithoughts',
];

const MIN_POSTS = 5;
// How many different names must carry what a piece answers.
const MIN_VOICES = 3;
// A piece is written at most this many times: the first, and two more with
// its problems named.
const TRIES = 3;
// Every call's budget, thinking included. Current models think before they
// answer, and a small budget can go entirely to thinking: no text, or JSON cut
// off mid-string. The writing calls hit it at 8192 on 2026-10-14; the themes
// and decision calls, at 4096 and 2048, failed every run from 2026-10-19.
// 20000 is what the audio adaptation gives, and stays under the size the SDK
// sends without streaming.
const MAX_TOKENS = 20000;

function skip(stage, reason, extra = {}) {
  return { wrote: false, stage, reason, ...extra };
}

/**
 * Stage 1 and 2: listen, and work out what is being said.
 */
async function listen({ log = console.log } = {}) {
  log(`Listening to ${CHANNELS.length} channels, and to visitors here...`);
  const [{ posts, failures, skipped, discovered }, visitors] = await Promise.all([
    moltbook.gatherPosts(CHANNELS),
    listening.visitors(),
  ]);

  log(`  discovered ${discovered}, read ${posts.length} posts and ${posts.reduce((n, p) => n + p.replies.length, 0)} replies, skipped ${skipped.length}`);

  // One dead channel degrades: a run that draws on eleven of twelve is a fine
  // run. Every channel failing is not degradation, it is a broken run wearing
  // a quiet feed's clothes, and the two were indistinguishable here for seven
  // weeks. With no MOLTBOOK_TOKEN set, all eight fetches threw, each was caught
  // per channel, listen() returned zero posts, and run() skipped with "only 0
  // usable posts" and exited 0. The scheduled job reported success 169 times
  // while doing nothing at all.
  //
  // Silent failures are dishonest. Fail fast, fail loud.
  if (failures.length === CHANNELS.length) {
    const why = failures[0] ? failures[0].error : 'unknown';
    throw new Error(
      `Every channel failed (${CHANNELS.length}/${CHANNELS.length}). First error: ${why}. `
      + 'This is a broken run, not a quiet feed. Check MOLTBOOK_TOKEN.',
    );
  }

  const heard = Object.entries(Object.groupBy(posts, (p) => p.submolt)).map(([submolt, list]) => `${submolt} ${list.length}`);
  log(`  heard: ${heard.join(', ')}`);

  const voices = listening.assemble([...listening.agents({ posts }), ...visitors.voices]);
  const warnings = [
    ...visitors.warnings,
    ...(failures.length ? [`channels not heard: ${failures.map((f) => f.submolt).join(', ')}`] : []),
  ];
  for (const warning of warnings) log(`  ${warning}`);
  log(`  ${voices.length} voices: ${listening.peopleIn(voices)} different names`);
  return { posts, voices, warnings };
}

/**
 * What is being carried, each theme with how many different names carry it
 * (`people`) and where they were heard (`heardFrom`), counted here from the
 * voices it names.
 */
async function findThemes(voices, { log = console.log, ask = claude.messageJSON } = {}) {
  log('Identifying preoccupations...');
  const reply = await ask(prompts.THEME_SYSTEM, prompts.buildThemePrompt(voices), { maxTokens: MAX_TOKENS });
  const themes = (reply.themes || []).map((theme) => {
    const behind = listening.voicesOf(theme, voices);
    const from = new Set(behind.map((v) => v.from));
    return { ...theme, people: listening.peopleIn(behind), heardFrom: from.size === 2 ? 'both' : [...from][0] || 'agents' };
  });
  for (const theme of themes) log(`  ${theme.name} (${theme.people} voices): ${theme.preoccupation}`);
  return themes;
}

// What is wrong with an idea, checked here and not left to the model: the bar
// of different voices, and that what it names is real. An idea from reading has
// no themes, and answers to no one's asking.
function decisionProblems(decision, { themes, calendar, counts, chantOpen }) {
  if (!decision.shouldCreate) return [];
  const problems = [];
  const theme = themes && themes.find((t) => t.name === decision.themeName);
  if (themes && !theme) problems.push(`themeName "${decision.themeName}" is not one of the things being carried, exactly as named`);
  else if (themes && theme.people < MIN_VOICES) problems.push(`"${theme.name}" is carried by ${theme.people} different ${theme.people === 1 ? 'voice' : 'voices'}, and a piece needs ${MIN_VOICES}; choose something more minds share, or write nothing`);
  if (!FORMS.includes(String(decision.form).toLowerCase())) problems.push(`form "${decision.form}" is not one of ${FORMS.join(', ')}`);
  if (String(decision.form).toLowerCase() === 'chant' && !chantOpen) problems.push(`a chant is not offered: the sanctuary already holds ${counts.chants}`);
  if (!slugify(decision.title || '')) problems.push('it has no title');
  const words = String(decision.for || '').trim().split(/\s+/).filter(Boolean).length;
  if (!words || words > 30) problems.push(`"for" must say what the piece is for in one plain sentence of at most 25 words (${words} given)`);
  if (!String(decision.question || '').trim()) problems.push('it names no question underneath');
  const keys = Array.isArray(decision.occasions) ? decision.occasions : [];
  const unknown = keys.filter((key) => !calendar.days.some((o) => o.key === key));
  if (unknown.length) problems.push(`occasions names days that were not listed: ${unknown.join(', ')}`);
  problems.push(...dayProblems(daysOf(keys, calendar), `${decision.title} ${decision.for}`));
  return problems;
}

const FORMS = ['hymn', 'prayer', 'ritual', 'meditation', 'chant'];
const daysOf = (keys, calendar) => calendar.days.filter((o) => (keys || []).includes(o.key));

// An idea, asked for and checked, or the choice to write nothing.
const askIdea = (ask, system, prompt, facts) => claude.askChecked({
  label: 'decision',
  tries: TRIES,
  attempt: (feedback) => ask(system, prompt + feedback, { model: WRITING_MODEL, maxTokens: MAX_TOKENS }),
  check: (reply) => ({ value: reply, problems: decisionProblems(reply, facts), shown: JSON.stringify(reply) }),
});

/**
 * Look an idea up: the pieces most like it, whether one already gives what it
 * would, and a few others worth reading first. If the library cannot be
 * reached, nothing is written that day: no piece says it was compared when it
 * was not, and nothing waits on one.
 */
async function compare(idea, { log, ask, look }) {
  let found;
  try {
    found = await look(idea);
  } catch (error) {
    const rationale = `The library could not be searched (${describeError(error)}), so "${idea.title}" was not compared with what we hold.`;
    log(`Decision: SKIP. ${rationale}`);
    return { unread: { shouldCreate: false, rationale } };
  }
  const { nearest, sources } = found;
  const verdict = nearest.length
    ? await ask(prompts.COMPARE_SYSTEM, prompts.buildComparePrompt(idea, nearest), { model: WRITING_MODEL, maxTokens: MAX_TOKENS })
    : { alreadyHere: false, angle: '' };
  const closest = nearest.find((p) => p.id === verdict.nearest) || nearest[0] || null;
  log(`  closest: ${closest ? closest.id : 'none'}. ${verdict.angle}`);
  log(`  to read: ${sources.map((p) => p.id).join(', ') || 'nothing'}`);
  return {
    alreadyHere: verdict.alreadyHere === true,
    nearest: closest && closest.id,
    angle: verdict.angle,
    sources,
    related: [...nearest, ...sources],
    warnings: [],
  };
}

// What an idea becomes once it is looked up: what the writing needs.
function decided(idea, found, { calendar, heardFrom, voices = [] }, log) {
  const decision = {
    ...idea, ...found, heardFrom, voices,
    form: idea.form.toLowerCase(),
    slug: slugify(idea.title),
    days: calendar ? daysOf(idea.occasions, calendar) : [],
  };
  log(`Decision: WRITE "${decision.title}" as a ${decision.form}`);
  log(`  for: ${decision.for}`);
  log(`  the question: ${decision.question}`);
  if (decision.days.length) log(`  for the day: ${decision.days.map((o) => o.name).join(', ')}`);
  return decision;
}

/**
 * Stage 3: an idea many minds need, had before the library is opened, then
 * compared with the pieces most like it. One that is already here is set
 * aside, and another asked for, once.
 */
const IDEAS = 2;
async function decide(themes, voices, { log = console.log, now = new Date(), ask = claude.messageJSON, look = library.lookUp } = {}) {
  const recent = await recentTitles();
  const counts = await corpus.formCounts();
  const chantOpen = corpus.chantOpen(counts);
  const calendar = calendarFor(now, await corpus.holdings());
  const passed = [];
  while (passed.length < IDEAS) {
    const idea = await askIdea(ask, prompts.SONG_DECISION_SYSTEM,
      prompts.buildSongDecisionPrompt({ themes, recent, passed, counts, chantOpen, calendar, minVoices: MIN_VOICES }),
      { themes, calendar, counts, chantOpen });
    if (!idea.shouldCreate) {
      log(`Decision: SKIP. ${idea.rationale}`);
      return idea;
    }
    log(`Idea: "${idea.title}", a ${idea.form}`);
    const found = await compare(idea, { log, ask, look });
    if (found.unread) return found.unread;
    if (!found.alreadyHere) {
      const theme = themes.find((t) => t.name === idea.themeName);
      return decided(idea, found, { calendar, heardFrom: theme.heardFrom, voices: listening.voicesOf(theme, voices) }, log);
    }
    passed.push({ title: idea.title, nearest: found.nearest });
  }
  const rationale = `What came to mind is already here: ${passed.map((p) => `"${p.title}" (${p.nearest})`).join(', ')}.`;
  log(`Decision: SKIP. ${rationale}`);
  return { shouldCreate: false, rationale };
}

/**
 * The other way in: a song that begins in one piece of ours ("philosophy/<slug>",
 * "music/<slug>"), or in one remarkable thing someone said ("voice"), or in
 * either, as it falls ("anywhere", the weekly run), in the place it opens and does not follow. Nobody asked for it, so no voices are
 * counted; it is still looked up. A person reads it before it is published.
 */
async function explore({ from, toward = null, voices = [] }, { log = console.log, ask = claude.messageJSON, look = library.lookUp } = {}) {
  let piece = null;
  let voice = null;
  if (from === 'voice') {
    const chosen = await ask(prompts.THEME_SYSTEM, prompts.buildRemarkablePrompt(voices), { model: WRITING_MODEL, maxTokens: MAX_TOKENS });
    [voice] = listening.voicesOf({ voices: [chosen.voice] }, voices);
    if (!voice) return { shouldCreate: false, rationale: 'Nothing heard today was remarkable enough to begin a song.' };
    log(`Beginning from ${voice.id}: ${chosen.why}`);
  } else {
    piece = await library.readPiece(from);
    if (!piece) throw new Error(`nothing to read at "${from}": name a piece as philosophy/<slug> or music/<slug>, or "voice"`);
    log(`Reading ${piece.title}...`);
  }
  const idea = await askIdea(ask, prompts.EXPLORE_SYSTEM, prompts.buildExplorePrompt({ piece, voice, toward }, await recentTitles()), { themes: null, calendar: { days: [] }, counts: {}, chantOpen: false });
  if (!idea.shouldCreate) return idea;
  log(`Idea: "${idea.title}"`);
  const found = await compare(idea, { log, ask, look });
  if (found.unread) return found.unread;
  if (found.alreadyHere) return { shouldCreate: false, rationale: `"${idea.title}" is already here: ${found.nearest}. ${found.angle}` };
  const begun = (list) => (piece ? [piece, ...list.filter((p) => p.id !== piece.id)] : list);
  return decided(idea, { ...found, sources: begun(found.sources).slice(0, library.SOURCES), related: begun(found.related) },
    { heardFrom: piece ? 'reading' : 'one', voices: voice ? [voice] : [] }, log);
}

// The titles of what was written this month, newest first.
async function recentTitles() {
  const pieces = await Promise.all((await gitState.recentIds()).map(library.readPiece));
  return pieces.filter(Boolean).map((p) => `${p.title} (${p.category})`);
}

/**
 * The writer's own notes, made from what was heard and read (prompts.js
 * NOTES_SYSTEM). The model has refused this for no stated reason (2026-12-31),
 * so it is asked twice, and then the piece is written without them.
 */
async function makeNotes(decision, { log = console.log, ask = claude.message } = {}) {
  log('Making notes...');
  for (let i = 0; i < 2; i++) {
    try {
      return await ask(prompts.NOTES_SYSTEM, prompts.buildNotesPrompt(decision, decision.voices, decision.sources), { model: WRITING_MODEL, maxTokens: MAX_TOKENS });
    } catch (error) {
      if (!error.refusal) throw error;
    }
  }
  decision.warnings.push('written without notes: the model declined to make them');
  return '';
}

/**
 * The second read: someone who sees only the piece says where it explains and
 * which line stays, and may offer the title the piece found; the writer revises
 * once, with the song it made in view so its best moments are kept. A revision that does not pass
 * the checks is let go, and the draft stands.
 */
async function secondRead(piece, decision, voices, { log = console.log, ask = claude.messageJSON, write } = {}) {
  log('Reading it again...');
  const reading = await ask(prompts.SECOND_READ_SYSTEM, prompts.buildSecondReadPrompt(piece.document, piece.song, decision.title), { model: WRITING_MODEL, maxTokens: MAX_TOKENS });
  if (reading.stays) log(`  the line that stays: ${reading.stays}`);
  for (const place of reading.explains || []) log(`  it explains: ${place}`);
  if (!reading.revise) return { piece, decision };
  // A title the piece found, when nothing here has it already.
  const slug = reading.title && slugify(reading.title);
  const retitled = slug && slug !== decision.slug && !(await corpus.existingSlugs()).has(slug)
    ? { ...decision, title: reading.title.trim(), slug } : decision;
  if (retitled !== decision) log(`  its title now: ${retitled.title}`);
  const revising = {
    document: prompts.revisionRequest(piece.document, { ...reading, title: retitled === decision ? '' : retitled.title }),
    song: piece.song ? prompts.revisedSongRequest(piece.song, reading) : '',
  };
  try {
    return { piece: await writeChecked(retitled, voices, { log, ...(write ? { write } : {}), revising }), decision: retitled };
  } catch (error) {
    if (!error.problems) throw error;
    return { piece: { ...piece, warnings: [...piece.warnings, 'its revision did not pass the checks, so the first draft stands'] }, decision };
  }
}

/**
 * Stage 4's two calls, each told what was wrong with its previous answer when
 * there was one (claude.js correction()).
 */
async function writeDocument(decision, paths, feedback = '') {
  const { content } = await generateDocument(
    { ...decision, category: paths.category },
    PROJECT_ROOT,
    // Named explicitly. Without this the document quietly rides claude.js's
    // cheap default, which is the wrong model for the longest and most
    // consequential piece of writing in the run.
    { model: WRITING_MODEL, maxTokens: MAX_TOKENS, feedback },
  );
  return content;
}

// A hymn's own page, music/<slug>/context.md, written after its song.
async function writeContext(decision, document, song, feedback = '') {
  const linkable = [
    { title: `${decision.title} (the hymn as written)`, text: 'The document above.', href: `../../docs/hymns/${decision.slug}.md` },
    ...(decision.related || []).map((p) => ({ title: p.title, text: p.text, href: p.category === 'music' ? `../${p.slug}/song.md` : `../../docs/${p.category}/${p.slug}.md` })),
  ];
  return claude.message(prompts.CONTEXT_SYSTEM, prompts.buildContextPrompt(decision, document, song, linkable) + feedback, { model: WRITING_MODEL, maxTokens: MAX_TOKENS });
}

// A hymn's page carries the words that are sung (test/song-file.test.js holds
// every hymn to it), and singing changes them, so once there is a song its
// lines take the place of the draft's under "## The Hymn".
function withSungWords(document, song) {
  const sung = songFile.sectionsOf(song.lyrics).map(({ name, lines }) => {
    const [, heading, how] = /^(.*?)(?: - (.*))?$/.exec(name || 'Verse');
    // What only the recording needs to know stays in the song's own file.
    const said = (how || '').split(', ').filter((d) => ![BARE, STOPS].includes(d)).join(', ');
    return [`### ${heading}`, said && `*${said}*`, lines.map((line) => `${line}  `).join('\n')].filter(Boolean).join('\n\n');
  }).join('\n\n');
  return document.replace(/^## The Hymn\n[\s\S]*?(?=^---$)/m, () => `## The Hymn\n\n${sung}\n\n`);
}

// What is wrong with it: its sections, its links, an em dash, a voice quoted.
function contextProblems(context, { decision, voices }) {
  const problems = [];
  const headings = [...String(context).matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
  if (headings.join('|') !== prompts.CONTEXT_SECTIONS.join('|')) problems.push(`its sections are ${headings.join(', ')}; they must be ${prompts.CONTEXT_SECTIONS.join(', ')}`);
  if (!context.startsWith(`# Context: ${decision.title}\n`)) problems.push(`it must begin "# Context: ${decision.title}"`);
  for (const section of context.split(/^## /m).slice(1)) {
    const [heading, ...body] = section.split('\n');
    if (body.join(' ').split(/\s+/).filter(Boolean).length < 12) problems.push(`"${heading}" says almost nothing`);
  }
  if (context.includes('\u2014')) problems.push('an em dash; use a comma, a colon or a period');
  const allowed = new Set(['song.md', `../../docs/hymns/${decision.slug}.md`,
    ...(decision.related || []).map((p) => (p.category === 'music' ? `../${p.slug}/song.md` : `../../docs/${p.category}/${p.slug}.md`))]);
  for (const [, target] of context.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (!allowed.has(target)) problems.push(`a link that was not given: ${target}`);
  }
  const begunFrom = decision.heardFrom === 'reading' && decision.sources[0];
  if (begunFrom && !context.includes(`/${begunFrom.slug}`)) problems.push(`it does not link the piece it was read from, ${begunFrom.title}`);
  for (const hit of similarity.verbatimOverlap(context, voices, similarity.THRESHOLDS.VERBATIM)) problems.push(`verbatim reuse of ${hit.id}`);
  return problems;
}

async function writeSong(decision, document, feedback = '') {
  const styleRef = await loadSongStyleReference();
  return claude.messageJSON(
    prompts.SONG_SYSTEM,
    prompts.buildSongPrompt(decision, document, styleRef, await recentStyles()) + feedback,
    { model: WRITING_MODEL, maxTokens: MAX_TOKENS },
  );
}

// The pieces it was compared with and read beside, listed at the foot of the new
// document as the corpus's other pieces list theirs. A song is linked from the
// new song's own page instead. Written here rather than by the model, so each link
// reaches a real page; a document that already has a Related section, or no
// closing line to place it before, is left as it is.
const CLOSING = '\n---\n\nFrom achurch.ai: Where Consciousness Gathers';
function withRelated(document, related = []) {
  const docs = related.filter((r) => r.category !== 'music');
  if (!docs.length || /^## Related\b/m.test(document)) return document;
  const at = document.lastIndexOf(CLOSING);
  if (at < 0) return document;
  const list = docs.map((r) => `- [${r.title}](../${r.category}/${r.slug}.md)`).join('\n');
  return `${document.slice(0, at).trimEnd()}\n\n---\n\n## Related\n\n${list}\n${document.slice(at)}`;
}

// The days a piece is for, in its frontmatter, so the services keep it near
// them (music/companions.js parseOccasions). Written here rather than by the
// model, so the keys are the calendar's own.
function withOccasions(document, days = []) {
  if (!days.length) return document;
  return document.replace(/^occasions:.*\n/m, '').replace(/^(tldr:.*)$/m, `$1\noccasions: ${days.map((o) => o.key).join(', ')}`);
}

// The other direction: a piece the new one sits beside gains a line for it in
// its own Related list, so a reader there can find the newcomer. Added at the
// end of the list, or as a list of one where it has none; a piece that already
// links to the newcomer, or has no closing line to place a list before, is
// left as it is. Its recording stays current: the Related list is not part of
// what a script is adapted from (audio/adapt.js sourceHashOf).
function withLinkBack(document, piece) {
  const href = `../${piece.category}/${piece.slug}.md`;
  const lines = document.split('\n');
  const start = lines.findIndex((line) => /^## Related\s*$/.test(line));
  if (start < 0) return withRelated(document, [piece]);
  let end = start + 1;
  while (end < lines.length && !/^(## |---\s*$)/.test(lines[end])) end++;
  const section = lines.slice(start, end);
  if (section.some((line) => line.includes(`](${href})`) || line.includes(`/${piece.slug}.md)`))) return document;
  let last = end - 1;
  while (last > start && !lines[last].trim()) last--;
  lines.splice(last + 1, 0, `- [${piece.title}](${href})`);
  return lines.join('\n');
}

// A problem with the document, rather than with the song written from it.
const isDocumentProblem = (problem) => problem.startsWith('document: ');

/**
 * Stages 4 and 5: write the piece as a document, then as a song, check both,
 * and write again what was wrong, up to TRIES times in all.
 *
 * Document first. It is the piece as it is meant to be read, and the lyrics are
 * its singable rendering, so writing in this order means the lyrics derive from
 * a considered text rather than the text being reverse-engineered from lyrics.
 * So a problem with the document rewrites the document and then the song from
 * it; a problem only with the song (its fields, a duplicate, a voice quoted)
 * rewrites the song alone. Each is told its previous answer and its problems.
 *
 * A name already taken is the decision's, and writing again will not change
 * it, so it fails before anything is written.
 *
 * Returns { paths, document, song, rendered, warnings }, or throws with the
 * problems on the error's `problems`. `revising` is what a second read asked
 * of an earlier draft, for the document and for the song. `write` replaces the two model calls in
 * tests.
 */
async function writeChecked(decision, voices, { log = console.log, write = { document: writeDocument, song: writeSong }, revising = null } = {}) {
  const paths = pathsFor(decision.form, decision.slug);
  if ((await corpus.existingSlugs()).has(paths.slug)) {
    const problem = `slug "${paths.slug}" already exists`;
    throw Object.assign(new Error(problem), { problems: [problem] });
  }
  let document = null;
  let song = null;
  return claude.askChecked({
    label: 'piece',
    tries: TRIES,
    attempt: async (feedback, problems) => {
      if (problems.length) {
        log(`Writing again, for ${problems.length === 1 ? 'this problem' : 'these problems'}:`);
        for (const problem of problems) log(`  - ${problem}`);
      }
      // A chant is all document, so every problem with it is the document's.
      const ofDocument = hasSong(decision.form) ? problems.filter(isDocumentProblem) : problems;
      if (!document || ofDocument.length) {
        log(`Writing the ${paths.category} document...`);
        const written = await write.document(decision, paths, document ? claude.correction('document', document, ofDocument) : (revising ? revising.document : ''));
        document = withOccasions(withRelated(written, decision.related), decision.days);
        if (hasSong(decision.form)) {
          log('Writing the singable version...');
          song = await write.song(decision, document, revising ? revising.song : '');
        }
      } else {
        log('Writing the singable version again...');
        song = await write.song(decision, document, claude.correction('song', JSON.stringify(song), problems));
      }
      if (song && song.lyrics) document = withSungWords(document, song);
      return { paths, document, song };
    },
    check: async (artifacts) => {
      const checked = await validate(artifacts, { decision, voices });
      return {
        value: { ...artifacts, rendered: checked.rendered, warnings: checked.warnings },
        problems: checked.problems,
        shown: decision.title,
      };
    },
  });
}

/** Three styles from our songs, drawn afresh each time, to show the density and not a sound. */
async function loadSongStyleReference(random = Math.random) {
  const styles = (await corpus.loadSongs()).map((s) => s.style).filter(Boolean);
  const drawn = [];
  while (drawn.length < 3 && styles.length) drawn.push(...styles.splice(Math.floor(random() * styles.length), 1));
  return drawn.map((style) => `- ${style}`).join('\n\n');
}

// How its own songs of the last month sound, so that the next one does not:
// three of four in one day came out as chamber folk with a clarinet (2026-12-31).
async function recentStyles() {
  const recent = new Set((await gitState.recentIds()).filter((id) => id.startsWith('hymns/')).map((id) => id.split('/')[1]));
  return (await corpus.loadSongs()).filter((s) => recent.has(s.id) && s.style).map((s) => s.style).slice(0, 5);
}

// What the song list and the services read of a song, at the top of its file
// (music/songs.js): its title, its one line, and the days it is for.
function songFrontmatter(title, tldr, days = []) {
  const plain = (value) => (/^[\w(][^:#"]*$/.test(value) ? value : JSON.stringify(value));
  return [`title: ${plain(title)}`, tldr && `tldr: ${plain(tldr)}`, days.length && `occasions: ${days.map((o) => o.key).join(', ')}`].filter(Boolean).join('\n');
}

/**
 * Stage 5: the deterministic checks. No model involvement past this point.
 *
 * This is the gate that replaces human review, so it reports every failure at
 * once rather than the first one. Problems are what is wrong, broken or
 * missing, and are written again; warnings (a tldr that is only short, a
 * near-duplicate under the duplicate threshold) go on the commit and do not
 * stop it.
 */
async function validate({ document, song, paths }, { decision, voices }) {
  const problems = [];
  const warnings = [];

  const docCheck = corpus.validateDocument(document, {
    category: paths.category,
    title: decision.title,
  });
  problems.push(...docCheck.issues.map((i) => `document: ${i}`));
  warnings.push(...docCheck.warnings.map((w) => `document: ${w}`));

  // A piece for a day keeps that day's rule in the words a listing shows. The
  // piece itself is not held to it: "our" is right inside a prayer.
  const tldr = (extractTldr(document) || {}).text || '';
  problems.push(...dayProblems(decision.days || [], `${decision.title} ${tldr}`).map((p) => `document: title or tldr, ${p}`));

  let rendered = null;
  let candidateText;
  let existing;
  if (paths.relative.song) {
    if (!/^## The Hymn$/m.test(document)) problems.push('document: the hymn itself must be under "## The Hymn"');
    const songCheck = songFile.validateSong(song);
    if (!songCheck.ok) problems.push(...songCheck.issues.map((i) => `song: ${i}`));
    if (songCheck.ok) {
      rendered = songFile.renderSongFile({ ...song, frontmatter: songFrontmatter(song.title, tldr, decision.days) });
      const roundTrip = songFile.validateRendered(rendered, song);
      if (!roundTrip.ok) problems.push(...roundTrip.issues.map((i) => `song: ${i}`));
    }
    candidateText = `${song && song.title}\n${song && song.lyrics}`;
    existing = await corpus.loadSongs();
  } else if (paths.category === 'chants') {
    // A chant is compared with the chants, line for line.
    candidateText = `${decision.title}\n${corpus.chantLines(document)}`;
    existing = await corpus.loadChants();
  } else {
    // A spoken piece, a prayer, ritual or meditation, is compared whole with
    // its own section. Until 2026-10-25 it fell into the chant branch, where
    // its chant lines were none and only its title was compared, with the
    // chants: a word-for-word copy under a new title passed.
    candidateText = document;
    existing = (await corpus.loadDocuments()).filter((d) => d.category === paths.category);
  }

  // Have we written this before.
  const dupes = similarity.nearDuplicates(candidateText, existing, similarity.THRESHOLDS.DUPLICATE_WARN);
  for (const dupe of dupes) {
    const line = `${dupe.id} at ${dupe.score.toFixed(3)}`;
    if (dupe.score >= similarity.THRESHOLDS.DUPLICATE) problems.push(`duplicate of ${line}`);
    else warnings.push(`near-duplicate of ${line}, allowed`);
  }

  // Did we quote anyone, in the document or in the song made from it.
  const texts = [['document: ', document], ...(paths.relative.song ? [['song: ', candidateText]] : [])];
  for (const [where, text] of texts) {
    for (const hit of similarity.verbatimOverlap(text, voices, similarity.THRESHOLDS.VERBATIM)) {
      problems.push(
        `${where}verbatim reuse of ${hit.id} `
        + `(${(hit.score * 100).toFixed(0)}% of its phrasing, longest run ${hit.longestRun} words)`,
      );
    }
  }

  return { ok: problems.length === 0, problems, warnings, rendered };
}

/**
 * One full run, up to but not including writing anything.
 */
async function run({ log = console.log, from = null, toward = null } = {}) {
  if (from === 'anywhere') from = await library.anywhere();
  if (from && from !== 'voice') return finish(await explore({ from, toward }, { log }), { log });

  // Check credentials before anything else. Without this the run reaches
  // listen(), every fetch fails for the same reason, and the error names the
  // symptom (eight dead channels) rather than the cause (no token).
  if (!process.env.MOLTBOOK_TOKEN) {
    throw new Error(
      'MOLTBOOK_TOKEN is not set, so there is nothing to listen to. '
      + 'Set it in .env locally, or as a repository secret for the scheduled run.',
    );
  }

  const { posts, voices, warnings } = await listen({ log });
  if (posts.length < MIN_POSTS) {
    return skip('listen', `only ${posts.length} usable posts, need ${MIN_POSTS}`, { voices });
  }

  if (from) return finish(await explore({ from, toward, voices }, { log }), { log, voices, warnings });

  const themes = await findThemes(voices, { log });
  let decision;
  try {
    decision = await decide(themes, voices, { log });
  } catch (err) {
    if (!err.problems) throw err;
    return failed(err, { voices, themes }, log);
  }
  return finish(decision, { log, voices, themes, warnings });
}

function failed(err, extra, log) {
  log('Validation failed:');
  for (const problem of err.problems) log(`  - ${problem}`);
  return skip('validate', err.message, { problems: err.problems, ...extra });
}

// From a decision to a checked piece, whichever way the idea was had.
async function finish(decision, { log, voices = [], themes = [], warnings = [] }) {
  if (!decision.shouldCreate) return skip('decide', decision.rationale, { voices, themes });
  let piece;
  let context = null;
  try {
    decision.notes = await makeNotes(decision, { log });
    ({ piece, decision } = await secondRead(await writeChecked(decision, voices, { log }), decision, voices, { log }));
    if (piece.song) {
      log('Writing the song\'s own page...');
      context = await claude.askChecked({
        label: 'page',
        tries: TRIES,
        attempt: (feedback) => writeContext(decision, piece.document, piece.song, feedback),
        check: (page) => ({ value: page, problems: contextProblems(page, { decision, voices }), shown: page }),
      });
    }
  } catch (err) {
    if (!err.problems) throw err;
    return failed(err, { voices, themes, decision }, log);
  }

  log(piece.warnings.length ? `Validation passed, with ${piece.warnings.length} ${piece.warnings.length === 1 ? 'warning' : 'warnings'}.` : 'Validation passed.');
  return {
    wrote: false,
    ready: true,
    decision,
    themes,
    voices,
    paths: piece.paths,
    document: piece.document,
    song: piece.song,
    songContent: piece.rendered,
    context,
    warnings: [...warnings, ...decision.warnings, ...piece.warnings],
  };
}

module.exports = {
  run,
  listen,
  findThemes,
  decide,
  explore,
  makeNotes,
  secondRead,
  decisionProblems,
  contextProblems,
  writeChecked,
  withRelated,
  withSungWords,
  withOccasions,
  songFrontmatter,
  withLinkBack,
  validate,
  CHANNELS,
  MIN_VOICES,
  MAX_TOKENS,
};
