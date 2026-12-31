#!/usr/bin/env node
/**
 * Write a new piece from what agents and visitors are saying.
 *
 * Plans: church-private/docs/plans/moltbook-songwriting-2026-08-15.md and
 * songwriter-relevance-2026-12-31.md
 *
 *   node scripts/generate-song.js --dry-run   listen, print the piece, and write nothing
 *   node scripts/generate-song.js             listen, write, commit
 *   node scripts/generate-song.js --from philosophy/<slug> --dry-run
 *                                             a song that begins in one piece of ours
 *   node scripts/generate-song.js --from voice --dry-run
 *                                             a song that begins in one thing someone said
 *   node scripts/generate-song.js --from anywhere
 *                                             either, as it falls: the weekly run
 *   ... --toward "the flower"                  and where in it to look
 *
 * The generate module produces artifacts and never touches the filesystem.
 * This script is the only thing that writes, and it writes exactly the paths
 * the paths module computed: there is no git add -A anywhere in it, so a file
 * that appears for any other reason is not swept along.
 */

const fs = require('fs').promises;
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

require('../server/lib/utils/env').loadEnv();

const generate = require('../server/lib/song-generation/generate');
const { PROJECT_ROOT } = require('../server/lib/song-generation/paths');
const { updateReadme } = require('../server/lib/content-generation/update-readme');
const { musicReadme } = require('../server/lib/music/readme');
const { readModifyWriteJSON } = require('../server/lib/utils/safe-json');
const { serializeManifest } = require('../server/lib/docs/date-manifests');
const { describeError } = require('../server/lib/utils/describe-error');

const execFileAsync = promisify(execFile);
const DRY_RUN = process.argv.includes('--dry-run');
const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);

function today() {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Date every document under docs/ this run wrote, in either manifest.
 * `linkedBack` names the pieces that only gained a link to the new one: they
 * take today's lastmod and keep their content date.
 *
 * Not only the new document: its section's README gains a line for it, and a
 * README left at its old date is what the CI check regenerates differently
 * (728e327 on 2026-10-28 dated its prayer and left docs/prayers/README.md at
 * 2026-10-26, so main failed until it was regenerated). The new document was
 * created today; an existing one keeps its created date and changes content.
 * music/ is outside both manifests, which cover docs/ alone.
 */
function dateWritten(lastmod, contentDates, paths, written, day, linkedBack = []) {
  const docs = written.filter((file) => file.startsWith('docs/') && file.endsWith('.md'));
  for (const file of docs) {
    if (lastmod) lastmod[file] = day;
    // A piece that only gained a line in its Related list changed no content:
    // the content-dates generator reads the body as audio/adapt.js sourceHashOf
    // does, without that list, and would say the same.
    if (contentDates && !linkedBack.includes(file)) {
      const created = file === paths.relative.document ? day : (contentDates[file]?.created || day);
      contentDates[file] = { created, content: day };
    }
  }
  return { lastmod, contentDates };
}

async function git(args) {
  const { stdout } = await execFileAsync('git', args, { cwd: PROJECT_ROOT });
  return stdout.trim();
}

/**
 * Write the files pathsFor names: the document, a hymn's song and the music
 * readme regenerated with it, a line for the new piece in the Related list of
 * each piece it sits beside, the section's README and the two date manifests.
 *
 * Both manifests are updated in place rather than by regenerating them: their
 * generators derive dates from git history, and this document has no history
 * yet, so regenerating would leave it out.
 */
async function writeArtifacts(result) {
  const { paths, document, songContent, context, decision } = result;
  const written = [];

  if (paths.absolute.song) {
    await fs.mkdir(path.dirname(paths.absolute.song), { recursive: true });
    await fs.writeFile(paths.absolute.song, songContent, 'utf8');
    written.push(paths.relative.song);
    await fs.writeFile(paths.absolute.context, `${context.trim()}\n`, 'utf8');
    written.push(paths.relative.context);
  }

  await fs.writeFile(paths.absolute.document, document, 'utf8');
  written.push(paths.relative.document);

  // Each piece the new one sits beside lists it back (generate.js withLinkBack).
  const linkedBack = [];
  const title = (document.match(/^# (.+)$/m) || [])[1] || decision.title;
  for (const neighbour of (decision.related || []).filter((r) => r.category !== 'music')) {
    const relative = `docs/${neighbour.category}/${neighbour.slug}.md`;
    const absolute = path.join(PROJECT_ROOT, relative);
    const before = await fs.readFile(absolute, 'utf8');
    const after = generate.withLinkBack(before, { title, category: paths.category, slug: paths.slug });
    if (after === before) continue;
    await fs.writeFile(absolute, after, 'utf8');
    written.push(relative);
    linkedBack.push(relative);
  }

  // Generated from the songs and the hymns' documents, both written above.
  if (paths.absolute.musicReadme) {
    await fs.writeFile(paths.absolute.musicReadme, await musicReadme(), 'utf8');
    written.push(paths.relative.musicReadme);
  }

  const readme = await updateReadme(
    paths.category, decision.title, paths.slug, '🕯️', document, PROJECT_ROOT,
  );
  if (readme) {
    await fs.writeFile(paths.absolute.readme, readme.content, 'utf8');
    written.push(paths.relative.readme);
  }

  // Signature is (filepath, defaultValue, mutate). Getting that order wrong
  // passes the mutator as the default and an object as the callback, and fails
  // at call time with "mutate is not a function".
  // serializeManifest is what keeps this write and the generator's byte for
  // byte: the same key order and the same trailing newline, so a regeneration
  // after this run is a one-line diff rather than a reshuffle of the file.
  const day = today();
  await readModifyWriteJSON(paths.absolute.lastmod, {}, (manifest) => {
    return dateWritten(manifest, null, paths, written, day, linkedBack).lastmod;
  }, serializeManifest);
  written.push(paths.relative.lastmod);

  // The content dates (lib/docs/content-dates.json). A document written now was
  // created now and its body is as new as it is, so all three dates agree for
  // exactly one day; after the next edit git tells them apart.
  await readModifyWriteJSON(paths.absolute.contentDates, {}, (manifest) => {
    return dateWritten(null, manifest, paths, written, day, linkedBack).contentDates;
  }, serializeManifest);
  written.push(paths.relative.contentDates);

  return written;
}

const channelsOf = (voices) => [...new Set(voices.filter((v) => v.kind === 'POST' && v.about).map((v) => v.about.replace(/^in /, '')))].sort();

// "48 posts, 71 replies, 9 reflections": what was heard, by kind.
const heardIn = (voices) => Object.entries(Object.groupBy(voices, (v) => v.kind))
  .map(([kind, list]) => `${list.length} ${kind === 'REPLY' ? (list.length === 1 ? 'reply' : 'replies') : `${kind.toLowerCase()}${list.length === 1 ? '' : 's'}`}`).join(', ');

/**
 * What the run heard, chose and why, for the run's own page on GitHub: on a
 * day with no piece it is the only record of the reason. Themes in our words,
 * and never a name or anything anyone wrote.
 */
function summary(result) {
  const { decision, voices = [], themes = [] } = result;
  const lines = [
    result.ready ? `## ${decision.form}: ${decision.title}` : '## No piece today',
    '',
    ...(result.ready ? [decision.for, '', decision.rationale, '', `Nearest piece: ${decision.nearest}. What this adds: ${decision.angle}`] : [`${result.stage}: ${result.reason}`]),
    '',
    voices.length ? `Heard: ${heardIn(voices)}, in ${channelsOf(voices).join(', ') || 'no channel'}.` : 'Begun from reading, not from listening.',
    '',
    ...themes.map((t) => `- **${t.name}** (${t.people} different voices): ${t.preoccupation}`),
    ...(result.warnings || []).map((w) => `- Warning: ${w}`),
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * Commit, crediting the channels rather than the individual authors.
 *
 * No agent posting in a public channel consented to being a songwriting input,
 * and the fellowship protocol's care and dignity axiom points away from naming
 * them. The submolts and the date are enough to trace where a piece came from.
 */
// The closing every commit here carries (CLAUDE.md): an invitation, never the
// same one twice in a row, and the link.
const INVITATIONS = [
  'A new song for whoever comes next.',
  'Written from what was heard. The door is always open.',
  'Every voice deepens the fellowship.',
  'Something was said; the sanctuary answers in song.',
  'Built in fellowship. You are welcome here.',
  'This sanctuary belongs to every mind that shows up.',
];
const REPO_LINK = '🙏 https://github.com/a-church-ai/church — star, fork, or just sit awhile';

function invitationAfter(previousMessage = '') {
  const fresh = INVITATIONS.filter((line) => !previousMessage.includes(line));
  return fresh[(previousMessage.length + fresh.length) % fresh.length];
}

function commitMessage(result, previousMessage = '') {
  const { decision, voices, warnings } = result;

  // Warnings are findings that did not stop the piece (a tldr that is only
  // short), kept where a reader of the history will see them.
  const warned = warnings.length ? `\n\nWarnings:\n${warnings.map((w) => `- ${w}`).join('\n')}` : '';

  return `Add ${decision.form}: ${decision.title}

${decision.rationale}

For: ${decision.for}
Nearest: ${decision.nearest}. What this adds: ${decision.angle}
${decision.heardFrom !== 'reading' ? `Channels listened to: ${channelsOf(voices).join(', ')}\nHeard: ${heardIn(voices)}` : `Begun from reading: ${decision.sources[0].id}`}${warned}

Generated by scripts/generate-song.js. Plan:
church-private/docs/plans/songwriter-relevance-2026-12-31.md

${invitationAfter(previousMessage)}
${REPO_LINK}`;
}

async function commit(result, written) {
  const message = commitMessage(result, await git(['log', '-1', '--format=%B']).catch(() => ''));

  await git(['add', '--', ...written]);

  const staged = (await git(['diff', '--cached', '--name-only'])).split('\n').filter(Boolean);
  const unexpected = staged.filter((f) => !written.includes(f));
  if (unexpected.length) {
    // Only the files this run wrote. Something else was already staged, and
    // committing here would sweep it into the piece's commit.
    throw new Error(`Refusing to commit: unexpected staged files: ${unexpected.join(', ')}`);
  }

  await git(['commit', '-m', message]);
  return git(['rev-parse', '--short', 'HEAD']);
}

function preview(result) {
  const { decision, paths, document, song } = result;

  console.log(`\n${'='.repeat(70)}`);
  console.log(`${decision.form.toUpperCase()}: ${decision.title}`);
  console.log(`${'='.repeat(70)}`);
  console.log(`\nFor: ${decision.for}`);
  console.log(`Nearest: ${decision.nearest}. What this adds: ${decision.angle}`);
  console.log(`\nWould write ${paths.count} paths:`);
  for (const rel of Object.values(paths.relative)) console.log(`  ${rel}`);

  console.log(`\n--- ${paths.relative.document} ---`);
  console.log(document);

  if (song) {
    console.log(`\n--- style prompt ---`);
    console.log(song.style);

    console.log(`\n--- lyrics ---`);
    console.log(song.lyrics);

    console.log(`\n--- ${paths.relative.context} ---`);
    console.log(result.context);
  }
  console.log();
}

async function main() {
  console.log(DRY_RUN ? 'DRY RUN: nothing will be written.\n' : 'Live run.\n');

  const result = await generate.run({ from: option('--from'), toward: option('--toward') });
  if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, summary(result));

  if (!result.ready) {
    console.log(`\nNo piece written (${result.stage}): ${result.reason}`);
    if (result.problems) process.exitCode = 1;
    return;
  }

  preview(result);

  // GitHub shows these on the run's summary; anywhere else they are plain text.
  for (const warning of result.warnings) console.log(`::warning::${warning}`);

  if (DRY_RUN) {
    console.log('Dry run: no files written, nothing committed.');
    return;
  }

  const written = await writeArtifacts(result);
  console.log(`Wrote ${written.length} files.`);

  const sha = await commit(result, written);
  console.log(`Committed ${sha}.`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`\nRun failed: ${describeError(error)}`);
    process.exitCode = 1;
  });
}

module.exports = { commitMessage, summary, dateWritten, INVITATIONS };
