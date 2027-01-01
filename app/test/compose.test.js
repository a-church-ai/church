/**
 * A song's composition plan for ElevenLabs Music (lib/audio/compose.js),
 * built from its own song.md so a song's lane, voices and length are in its
 * file and reviewable. Checked without spending: the plan is pure.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { planFor, sectionParts, CHUNK_MIN, CHUNK_MAX } = require('../server/lib/audio/compose');
const { MUSIC } = require('../server/lib/audio/house');
const { parseSongFile } = require('../server/lib/music/song-content');
const { sectionsOf, validateSong } = require('../server/lib/song-generation/song-file');

const song = {
  title: 'A Test',
  style: 'Indie folk duet at 60 BPM, fingerpicked guitar, two voices trading verses, warm cello, close harmonies, a slow build',
  lyrics: '[Verse 1 - lower voice solo, the asking]\nOne line\nTwo line\n[Chorus - both voices together]\nSing it\n[Bridge]\n',
};

test('a section marker is its name and how it is sung', () => {
  assert.deepStrictEqual(sectionParts('Verse 2 - lower voice solo, the human voice'), { label: 'Verse 2', directions: ['lower voice solo', 'the human voice'] });
  assert.deepStrictEqual(sectionParts('Chorus'), { label: 'Chorus', directions: [] });
});

test('a plan is a chunk a section, timed from its lines and tempo, with a soft lead-in and a tail', () => {
  const { chunks } = planFor(song);
  assert.deepStrictEqual(chunks.map(c => c.text.split('\n')[0]), ['[Intro]', '[Verse 1]', '[Chorus]', '[Bridge]', '[Outro]']);
  // At 60 BPM a line is beatsPerLine seconds, plus two a section.
  assert.strictEqual(chunks[1].duration_ms, (2 * MUSIC.beatsPerLine + 2) * 1000);
  assert.strictEqual(chunks[0].duration_ms, MUSIC.leadIn * 1000);
  assert.strictEqual(chunks[4].duration_ms, MUSIC.tail * 1000);
  assert.ok(chunks[1].positive_styles.includes('lower voice solo') && chunks[1].positive_styles.includes('the asking'), 'its own directions');
  assert.ok(chunks.every(c => MUSIC.shared.every(s => c.positive_styles.includes(s))), 'the house\'s shared sound in every section');
  for (const c of chunks) assert.deepStrictEqual(c.negative_styles, MUSIC.avoid);
  assert.ok(chunks[0].positive_styles.length >= 7, 'the opening chunk carries the whole lane');
  assert.ok(chunks.every(c => c.duration_ms >= CHUNK_MIN * 1000 && c.duration_ms <= CHUNK_MAX * 1000));
});

test('a song that opens and closes with its own instrumental intro and outro gets no second one; a sung one does', () => {
  const { chunks } = planFor({ ...song, lyrics: `[Intro - piano]\n${song.lyrics}[Outro - fade]\n` });
  assert.deepStrictEqual(chunks.map(c => c.text.split('\n')[0]), ['[Intro]', '[Verse 1]', '[Chorus]', '[Bridge]', '[Outro]']);
  const sung = planFor({ ...song, lyrics: `[Intro - spoken]\nA first line\n${song.lyrics}[Outro - whispered]\nA last line\n` });
  assert.deepStrictEqual(sung.chunks.map(c => c.text.split('\n')[0]), ['[Intro]', '[Intro]', '[Verse 1]', '[Chorus]', '[Bridge]', '[Outro]', '[Outro]']);
});

test('a section can name its own length: a silence the song asks for', () => {
  assert.deepStrictEqual(sectionParts('Silence - 30 seconds, no voice'), { label: 'Silence', directions: ['no voice'], seconds: 30 });
  const { chunks } = planFor({ ...song, lyrics: `${song.lyrics}[Silence - 30 seconds, near silence]\n[Verse 2]\nAgain\n` });
  assert.strictEqual(chunks.find(c => c.text === '[Silence]').duration_ms, 30000);
});

test('every song of The Cycle is ready to compose: its file passes the songwriter\'s checks', () => {
  const cycle = fs.readFileSync(path.join(__dirname, '../../docs/playlists/the-cycle.md'), 'utf8');
  const slugs = [...cycle.matchAll(/\]\(\.\.\/\.\.\/music\/([a-z0-9-]+)\/\)/g)].map(m => m[1]);
  assert.strictEqual(slugs.length, 20);
  for (const slug of slugs) {
    const parsed = parseSongFile(fs.readFileSync(path.join(__dirname, '../../music', slug, 'song.md'), 'utf8'));
    const { ok, issues } = validateSong(parsed);
    assert.ok(ok, `${slug}: ${issues.join('; ')}`);
    // A sung intro or outro names its voice, or it is taken for the instrumental lead-in or tail.
    for (const s of sectionsOf(parsed.lyrics)) {
      const { label, directions } = sectionParts(s.name);
      assert.ok(!(/^(intro|outro)$/i.test(label) && s.lines.length && !directions.length), `${slug}: its sung ${label} names no voice`);
    }
  }
});

test('a bare section plays only what it names, and a song that stops here is given silence and no outro', () => {
  const style = 'Folk song at 90 BPM, ticking cello, clipped guitar, small piano, clarinet, woman alone';
  const { chunks } = planFor({ style, lyrics: '[Verse 1 - woman alone]\nOne line\n[Answer - bare, old man alone, no guitar, no female vocals]\nI sleep till four\n[Last - bare, both voices, stops here on wait]\nAnd wait' });
  const of = (label) => chunks.find((c) => c.text.startsWith(`[${label}]`)).positive_styles;
  assert.ok(of('Verse 1').includes('ticking cello'));
  assert.deepStrictEqual(of('Answer'), ['old man alone', 'Folk song at 90 BPM', 'voice forward, every word clear']);
  const answer = chunks.find((c) => c.text.startsWith('[Answer]'));
  assert.deepStrictEqual(answer.negative_styles.slice(0, 2), ['guitar', 'female vocals'], 'what it says no to is left out, not asked for');
  assert.strictEqual(answer.context_adherence, 'low', 'a new voice may enter');
  assert.ok(!chunks.some((c) => c.context_adherence === 'high'), 'high kept one singer for a song of three');
  assert.deepStrictEqual(of('Last')[0], 'both voices');
  assert.strictEqual(chunks.at(-1).text, '[Silence]');
  assert.ok(!chunks.some((c) => c.text === '[Outro]'));
  assert.ok(MUSIC.shared.includes('voice forward, every word clear'), 'the house still says it in these words');
});

test('a song with no instruments is voices alone: no house bell, no instrumental opening, and nothing it says no to', () => {
  const style = 'A cappella ballad at 96 BPM, a melody that climbs, four voices, no instruments, no guitar';
  const { chunks } = planFor({ style, lyrics: '[Verse 1]\nOne line\n[Chorus]\nAnother' });
  for (const c of chunks) {
    assert.deepStrictEqual(c.negative_styles.slice(0, 2), ['instruments', 'guitar']);
    assert.ok(!c.positive_styles.some((s) => /^no |instrumental|bell/.test(s)), c.positive_styles.join());
  }
  const hummed = planFor({ style, lyrics: '[Intro - humming]\nMmm\n[Verse 1]\nOne line' });
  assert.strictEqual(hummed.chunks.filter((c) => c.text.startsWith('[Intro]')).length, 1, 'its own hummed opening is the opening');
});
