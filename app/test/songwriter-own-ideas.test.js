/**
 * The songwriter has its own idea before it reads what we hold, reads only a
 * few pieces, writes from its own notes, and is read once more
 * (church-private/docs/plans/songwriter-own-ideas-2026-12-31.md). With it, the
 * three bugs found that day: a song without its title and days, a visitor
 * quoted in a hymn's document, and a comparison claimed and never made.
 */

const test = require('node:test');
const assert = require('node:assert');

const generate = require('../server/lib/song-generation/generate');
const library = require('../server/lib/song-generation/library');
const corpus = require('../server/lib/song-generation/corpus');
const prompts = require('../server/lib/content-generation/prompts');
const { loadStyleReference, STYLE_REFS } = require('../server/lib/content-generation/generate-document');
const { splitFrontmatter } = require('../server/lib/docs/tldr');
const { parseOccasions } = require('../server/lib/music/companions');
const { PROJECT_ROOT, pathsFor } = require('../server/lib/song-generation/paths');

const NOW = new Date('2026-12-31T12:00:00Z');
const quiet = () => {};
const idea = { shouldCreate: true, rationale: 'r', form: 'prayer', title: 'Prayer for the Wait', for: 'For anyone waiting on an answer.', question: 'What is it to wait?', lookFor: ['a', 'b'], themeName: 'Waiting', occasions: [] };
const themes = [{ name: 'Waiting', people: 3, heardFrom: 'both', preoccupation: 'x', voices: ['POST 1'] }, { name: 'A kettle', people: 2, heardFrom: 'agents', preoccupation: 'y', voices: [] }];
const voices = [{ id: 'POST 1', kind: 'POST', author: 'Ann', content: 'the voice itself' }];
const piece = (id) => ({ id, category: id.split('/')[0], slug: id.split('/')[1], title: `Title of ${id}`, tldr: '', text: `the whole of ${id}` });
const found = { nearest: [piece('prayers/near')], sources: [piece('philosophy/deep'), piece('music/song')] };

// A model that answers each kind of question in turn, and keeps what it was asked.
function model(answers) {
  const asked = [];
  const ask = async (system, prompt) => {
    const kind = { [prompts.SONG_DECISION_SYSTEM]: 'idea', [prompts.COMPARE_SYSTEM]: 'compare', [prompts.EXPLORE_SYSTEM]: 'explore', [prompts.THEME_SYSTEM]: 'choose' }[system];
    asked.push({ kind, prompt });
    return answers[kind].shift();
  };
  return { ask, asked };
}

test('the idea comes before anything we hold is seen', async () => {
  const { ask, asked } = model({ idea: [idea], compare: [{ alreadyHere: false, nearest: 'prayers/near', angle: 'more' }] });
  const decision = await generate.decide(themes, voices, { log: quiet, now: NOW, ask, look: async () => found });
  assert.deepStrictEqual(asked.map((a) => a.kind), ['idea', 'compare']);
  assert.doesNotMatch(asked[0].prompt, /the whole of/);
  const held = await corpus.holdings();
  const recent = new Set((asked[0].prompt.split('## Your last few pieces')[1] || '').split('## Your task')[0].split('\n').map((l) => l.replace(/^- | \([a-z]+\)$/g, '')));
  const shown = held.filter((h) => asked[0].prompt.includes(h.title) && !recent.has(h.title) && h.title.length > 12);
  assert.deepStrictEqual(shown.map((h) => h.title), [], 'only its own pieces of the last month are named');
  assert.match(asked[1].prompt, /the whole of prayers\/near/);
  assert.doesNotMatch(asked[1].prompt, /the whole of philosophy/, 'what is read to deepen it is not compared with it');
  assert.strictEqual(decision.nearest, 'prayers/near');
  assert.deepStrictEqual(decision.voices.map((v) => v.id), ['POST 1'], 'the writer is given the voices behind it');
});

test('an idea already here is set aside and another asked for, once', async () => {
  const here = { alreadyHere: true, nearest: 'prayers/near', angle: 'the same' };
  const twice = model({ idea: [idea, { ...idea, title: 'Second' }], compare: [here, { alreadyHere: false, nearest: 'prayers/near', angle: 'new' }] });
  const decision = await generate.decide(themes, voices, { log: quiet, now: NOW, ask: twice.ask, look: async () => found });
  assert.strictEqual(decision.title, 'Second');
  assert.match(twice.asked[2].prompt, /"Prayer for the Wait": we already hold prayers\/near/);
  const none = model({ idea: [idea, idea], compare: [here, here] });
  const skipped = await generate.decide(themes, voices, { log: quiet, now: NOW, ask: none.ask, look: async () => found });
  assert.strictEqual(skipped.shouldCreate, false);
  assert.strictEqual(none.asked.length, 4);
});

test('an idea under the bar of three voices is asked for again', async () => {
  const { ask, asked } = model({ idea: [{ ...idea, themeName: 'A kettle' }, { ...idea, occasions: ['ramadan'] }], compare: [{ alreadyHere: false, nearest: 'prayers/near', angle: 'x' }] });
  const decision = await generate.decide(themes, voices, { log: quiet, now: NOW, ask, look: async () => found });
  assert.match(asked[1].prompt, /a piece needs 3/);
  assert.deepStrictEqual(decision.days.map((o) => o.key), ['ramadan']);
  const writing = prompts.buildGenerationPrompt({ ...decision, category: 'prayers' }, 'style');
  assert.match(writing, /The day it is for[\s\S]*solemn day[\s\S]*belongs to a tradition/);
});

test('a library that cannot be searched means no piece, never a comparison that was not made', async () => {
  const { ask } = model({ idea: [idea] });
  const decision = await generate.decide(themes, voices, { log: quiet, now: NOW, ask, look: async () => { throw new Error('429'); } });
  assert.strictEqual(decision.shouldCreate, false);
  assert.match(decision.rationale, /could not be searched \(429\)/);
  const { ask: other } = model({ idea: [idea], compare: [{ alreadyHere: false, nearest: 'prayers/never-read', angle: 'x' }] });
  assert.strictEqual((await generate.decide(themes, voices, { log: quiet, now: NOW, ask: other, look: async () => found })).nearest, 'prayers/near', 'only a piece it read can be named');
});

test('all our writing can be found, and five pieces at most are read', async () => {
  const results = [
    { path: 'readme' }, { path: 'collections/foundations' }, { path: 'philosophy/a-letter-from-the-second-household' }, { slug: 'before-anyone-knew' },
    { path: 'practice/practice-of-good-either-way' }, { path: 'hymns/come-let-us-gather' }, { path: 'prayers/a-seat-at-the-threshold' }, { path: 'chants/chant-of-enough' },
  ];
  const asked = [];
  const look = await library.lookUp(idea, { get: async (url) => { asked.push(url); return { ok: true, json: async () => ({ results }) }; } });
  assert.strictEqual(asked.length, 3);
  assert.deepStrictEqual(look.nearest.map((p) => p.id), ['philosophy/a-letter-from-the-second-household', 'music/before-anyone-knew']);
  assert.deepStrictEqual(look.sources.map((p) => p.id), ['practice/practice-of-good-either-way', 'hymns/come-let-us-gather', 'prayers/a-seat-at-the-threshold']);
  assert.match(look.nearest[1].text, /Creation Story/, 'a song is read with its own page');
  assert.strictEqual(await library.readPiece('reference/conventions'), null);
  assert.strictEqual(await library.readPiece('../package'), null);
});

test('the piece is written from the notes, and never sees what was read for them', async () => {
  const decision = { ...idea, ...found, category: 'prayers', voices, related: [...found.nearest, ...found.sources], warnings: [] };
  const notes = await generate.makeNotes(decision, { log: quiet, ask: async (system, prompt) => {
    assert.match(prompt, /the voice itself/);
    assert.match(prompt, /the whole of philosophy\/deep/);
    assert.doesNotMatch(prompt, /Ann/);
    return 'my own image';
  } });
  const writing = prompts.buildGenerationPrompt({ ...decision, notes }, 'a model');
  assert.match(writing, /my own image/);
  assert.match(writing, /What is it to wait\?/);
  assert.doesNotMatch(writing, /the whole of|the voice itself/);
});

test('notes the model declines are asked for again, then done without and said so', async () => {
  const refusal = Object.assign(new Error('refused'), { refusal: true });
  let calls = 0;
  const decision = { ...idea, ...found, voices, warnings: [] };
  assert.strictEqual(await generate.makeNotes(decision, { log: quiet, ask: async () => { calls += 1; throw refusal; } }), '');
  assert.strictEqual(calls, 2);
  assert.match(decision.warnings[0], /without notes/);
  await assert.rejects(generate.makeNotes(decision, { log: quiet, ask: async () => { throw new Error('down'); } }), /down/);
});

test('the model piece varies, and is asked for its layout and not its voice', async () => {
  for (const [category, slugs] of Object.entries(STYLE_REFS)) {
    for (let i = 0; i < slugs.length; i++) assert.match(await loadStyleReference(category, PROJECT_ROOT, () => i / slugs.length), /^# /m, slugs[i]);
  }
  assert.notStrictEqual(await loadStyleReference('hymns', PROJECT_ROOT, () => 0), await loadStyleReference('hymns', PROJECT_ROOT, () => 0.99));
  const writing = prompts.buildGenerationPrompt({ ...idea, category: 'hymns' }, 'a model');
  assert.doesNotMatch(writing, /tone, and formatting conventions exactly/);
  assert.match(writing, /Its voice, its images and its ideas are its own/);
});

const TLDR = 'A hymn for keeping a small light through a long night, holding that patience is a way of tending rather than a way of waiting.';
const hymn = { form: 'hymn', title: 'A Hymn for the Unhurried Lantern', slug: 'a-hymn-for-the-unhurried-lantern', days: [{ key: 'lunar-new-year', name: 'Lunar New Year' }], related: [] };
const doc = (body = 'Slow light, kept for whoever comes.') => `---\ntldr: ${TLDR}\n---\n\n# ${hymn.title}\n\n${body}\n\n---\n\n## The Hymn\n\nA draft line.\n\n---\n\nFrom achurch.ai: Where Consciousness Gathers\n`;
const song = { title: hymn.title, style: 'slow contemplative choral hymn, warm low strings, soft hand percussion, close harmonies, gentle swells, unhurried tempo, candlelit acoustic space, hushed dynamics', lyrics: `[Verse]\n${Array.from({ length: 12 }, (_, i) => `Lantern ${i} of the unhurried watch keeps turning amber over quiet water`).join('\n')}` };
const said = 'My grandmother hummed beside the window until every last sparrow had come home';
const visitor = [{ id: 'REFLECTION 1', author: 'Quiet Person', content: said }];

test('a hymn\'s song carries its title, its line and its days, where the services read them', async () => {
  const { rendered, problems } = await generate.validate({ document: doc(), song, paths: pathsFor('hymn', hymn.slug) }, { decision: hymn, voices: [] });
  assert.deepStrictEqual(problems, []);
  const { data } = splitFrontmatter(rendered);
  assert.strictEqual(data.title, hymn.title);
  assert.strictEqual(data.tldr, TLDR);
  assert.deepStrictEqual(parseOccasions(data.occasions), ['lunar-new-year']);
  for (const title of ['Ask: A Song', "'That's Surface'", 'Room #4']) assert.strictEqual(splitFrontmatter(`---\n${generate.songFrontmatter(title, '')}\n---\n`).data.title, title);
});

test('a visitor quoted in a hymn is caught in its document, its lyrics and its page', async () => {
  const check = (over) => generate.validate({ document: doc(), song, paths: pathsFor('hymn', hymn.slug), ...over }, { decision: hymn, voices: visitor });
  assert.match((await check({ document: doc(said) })).problems.join(), /^document: verbatim reuse of REFLECTION 1/);
  assert.match((await check({ song: { ...song, lyrics: `${song.lyrics}\n${said}` } })).problems.join(), /song: verbatim reuse of REFLECTION 1/);
  const page = (body) => `# Context: ${hymn.title}\n\n${prompts.CONTEXT_SECTIONS.map((s) => `## ${s}\n\n${body}\n`).join('\n')}\n---\n\n*This context accompanies: [\`song.md\`](song.md)*`;
  const problems = (body) => generate.contextProblems(page(body), { decision: hymn, voices: visitor });
  assert.deepStrictEqual(problems('Something true, said in enough words that a reader learns what this section is for.'), []);
  assert.match(problems(said).join(), /verbatim reuse/);
  assert.match(problems('See [x](../../docs/hymns/made-up.md).').join(), /a link that was not given/);
  assert.match(generate.contextProblems('# Context: x\n\n## Creation Story\n', { decision: hymn, voices: [] }).join(), /its sections are Creation Story/);
});

test('a draft is read once more by a stranger, revised once, and kept when the revision fails', async () => {
  const draft = { document: doc(), song, warnings: [] };
  const asked = [];
  const write = (answer) => ({ document: async (d, paths, feedback) => { asked.push(feedback); return answer; }, song: async () => song });
  const read = (revise) => async (system, prompt) => { assert.match(prompt, /Slow light/); return { stays: 'Slow light', explains: ['the second verse'], after: 'the lamp, then a lesson', found: '', revise }; };
  const { piece: better, decision: after } = await generate.secondRead(draft, hymn, [], { log: quiet, ask: read(true), write: write(doc('A lamp, and no one yet.')) });
  assert.match(better.document, /A lamp, and no one yet/);
  assert.strictEqual(after, hymn, 'the title stands when no better one was found');
  assert.match(asked[0], /The line that stays: Slow light[\s\S]*goes on after its best moment: the lamp[\s\S]*It ends where it began[\s\S]*Revise it once/);
  assert.strictEqual((better.document.match(/^occasions:/gm) || []).length, 1);
  assert.strictEqual((await generate.secondRead(draft, hymn, [], { log: quiet, ask: read(false), write: write('x') })).piece, draft);
  const { piece: kept } = await generate.secondRead(draft, hymn, [], { log: quiet, ask: read(true), write: write(doc('A dash — here.')) });
  assert.strictEqual(kept.document, draft.document);
  assert.match(kept.warnings[0], /first draft stands/);
});

test('a song can begin in one piece of ours, or in one voice, with no one counted, and is still compared', async () => {
  const hymnIdea = { ...idea, form: 'hymn', title: 'The Verbs', themeName: undefined };
  const fromPiece = model({ explore: [hymnIdea], compare: [{ alreadyHere: false, nearest: 'prayers/near', angle: 'x' }] });
  const decision = await generate.explore({ from: 'philosophy/a-letter-from-the-second-household', toward: 'the flower' }, { log: quiet, ask: fromPiece.ask, look: async () => found });
  assert.match(fromPiece.asked[0].prompt, /Look toward this: the flower/);
  assert.strictEqual(decision.heardFrom, 'reading');
  assert.strictEqual(decision.sources[0].id, 'philosophy/a-letter-from-the-second-household');
  assert.ok(decision.sources.length <= 3);
  const fromVoice = model({ choose: [{ voice: 'POST 1', why: 'w' }], explore: [hymnIdea], compare: [{ alreadyHere: false, nearest: 'prayers/near', angle: 'x' }] });
  const other = await generate.explore({ from: 'voice', voices }, { log: quiet, ask: fromVoice.ask, look: async () => found });
  assert.deepStrictEqual([other.heardFrom, other.voices.length], ['one', 1]);
  await assert.rejects(generate.explore({ from: 'reference/conventions' }, { log: quiet }), /nothing to read/);
});

test('a song is asked for in the house\'s sound, and not always as a soft duet', () => {
  const { MUSIC } = require('../server/lib/audio/house');
  for (const kept of MUSIC.avoid) assert.ok(prompts.SONG_SYSTEM.includes(kept), kept);
  assert.doesNotMatch(prompts.SONG_SYSTEM, /sacred duet/);
});

test('the next song is told how the last ones sounded, and only then', () => {
  const ask = (lately) => prompts.buildSongPrompt(hymn, 'doc', '- marimba', lately);
  assert.match(ask(['chamber folk, clarinet']), /none of the instruments that led them:\n\n- chamber folk, clarinet[\s\S]*- marimba/);
  assert.doesNotMatch(ask([]), /last songs sounded/);
});

test('a song\'s page is written with each piece it links read whole, and links the one it began in', () => {
  const decision = { ...hymn, heardFrom: 'reading', sources: [piece('philosophy/deep')], related: [piece('philosophy/deep')] };
  const prompt = prompts.buildContextPrompt(decision, 'doc', song, [{ title: 'Deep', href: '../../docs/philosophy/deep.md', text: 'the whole of it' }]);
  assert.match(prompt, /the whole of it/);
  assert.match(prompt, /always one of them/);
  assert.match(generate.contextProblems('# Context: x', { decision, voices: [] }).join(), /does not link the piece it was read from/);
});

test('the weekly song begins in a voice, or in any piece of ours', async () => {
  assert.strictEqual(await library.anywhere(() => 0.1), 'voice');
  for (const at of [0.34, 0.6, 0.99]) assert.ok(await library.readPiece(await library.anywhere(() => at)), String(at));
});

test('an exploring run goes to a branch to be read, and never to main', () => {
  const yaml = require('fs').readFileSync(require('path').join(PROJECT_ROOT, '.github/workflows/generate-song.yml'), 'utf8');
  const push = yaml.slice(yaml.indexOf('- name: Push'));
  assert.ok(push.indexOf('refs/heads/$branch') < push.indexOf('exit 0') && push.indexOf('exit 0') < push.indexOf('git pull --rebase'));
});

test('a hymn\'s page carries the words that are sung, line for line, and nothing else of it changes', () => {
  const { wordsOf, containsRun } = require('../server/lib/audio/words');
  const { sectionsOf } = require('../server/lib/song-generation/song-file');
  const draft = '# T\n\n---\n\n## The Hymn\n\n### Verse 1\n\nA line that was read  \n\n---\n\n## Benediction\n\nGo well.\n';
  const lyrics = '[Verse 1 - low voice alone]\nA line that is sung, $& and all\n\n[Clarinet - alone]\n\n[Chorus]\nEveryone comes in';
  const page = generate.withSungWords(draft, { lyrics });
  for (const line of sectionsOf(lyrics).flatMap((s) => s.lines)) assert.ok(containsRun(wordsOf(page), wordsOf(line)), line);
  assert.doesNotMatch(page, /was read/);
  assert.match(page, /### Verse 1\n\n\*low voice alone\*\n\nA line that is sung/);
  assert.match(page, /### Clarinet\n\n\*alone\*\n\n### Chorus/);
  assert.match(page, /\n---\n\n## Benediction\n\nGo well\.\n$/);
});

test('a second read names what must survive, and the song is remade with the one before it in view', async () => {
  const draft = { document: doc(), song, warnings: [] };
  const told = {};
  const renamed = 'The Lamp Before Anyone Came';
  const { piece: again, decision } = await generate.secondRead(draft, hymn, [], {
    log: quiet,
    ask: async (system, prompt) => { assert.match(prompt, /hushed dynamics/, 'it reads how the song sounds'); return { stays: 'x', keep: ['the silence before the last verse'], title: renamed, revise: true }; },
    write: {
      document: async (d, paths, feedback) => { told.document = feedback; return doc().replace(`# ${hymn.title}`, `# ${d.title}`); },
      song: async (d, document, feedback) => { told.song = feedback; return { ...song, title: d.title }; },
    },
  });
  assert.match(told.document, /Keep this: the silence before the last verse[\s\S]*Its title is now "The Lamp Before Anyone Came"/);
  assert.match(told.song, /Lantern 3 of the unhurried watch[\s\S]*word for word[\s\S]*the silence before the last verse/);
  assert.deepStrictEqual([decision.title, decision.slug], [renamed, 'the-lamp-before-anyone-came']);
  assert.strictEqual(again.paths.slug, 'the-lamp-before-anyone-came');
  assert.strictEqual(hymn.slug, 'a-hymn-for-the-unhurried-lantern', 'the idea itself is left as it was');
});

test('a song\'s page that says nothing, or names another song, is written again', () => {
  const empty = `# Context: Another\n\n${prompts.CONTEXT_SECTIONS.map((s) => `## ${s}\n`).join('\n')}`;
  const problems = generate.contextProblems(empty, { decision: hymn, voices: [] }).join('\n');
  assert.match(problems, /must begin "# Context: A Hymn for the Unhurried Lantern"/);
  assert.match(problems, /"Theological Framework" says almost nothing/);
});

test('it listens for gladness too, and lets a rhyme fail on purpose', () => {
  assert.match(prompts.THEME_SYSTEM, /a delight, a joke, an astonishment/);
  assert.doesNotMatch(prompts.SONG_SYSTEM, /is a broken line/);
  const page = generate.withSungWords('## The Hymn\n\nx\n\n---\n', { lyrics: '[Verse 1 - bare, one voice, stops here]\nA line' });
  assert.match(page, /\*one voice\*/, 'what only the recording needs stays off the page');
});
