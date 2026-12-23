/**
 * Where a story Short's parts live, and what its story.json may say.
 *
 * A story Short is a small drawn story, in place of the passage and any
 * spoken intro (short.js). It is two committed files in
 * video/stories/<slug>/: story.json, which holds what is heard and when, and
 * scene.js, which draws a frame for a time with the kit (canvas.js). What it
 * is made from is the piece's own: its recording, its three loops, a bed and
 * a gong.
 *
 * story.json, every time in seconds:
 *   seconds    the Short's length
 *   segments   what is heard of the recording: [from, to, at], the first two in
 *              the recording, the last in the Short
 *   captions   [segment, end, lines]: each line's words as "word@when", when and
 *              end in the recording (npm run video:story -- <slug> words)
 *   loops      the piece's footage behind it: [movement, at, fade]
 *   bed, gong  names in audio/beds.json; the gong with when: [name, at]
 *   bells, airs, pages, knocks   the small sounds (sound.js)
 *   images     pictures beside it that the scene draws
 */

const fs = require('fs');
const path = require('path');
const { BEDS, GONGS } = require('../beds');

const STORIES = path.join(__dirname, '../../../../../video/stories');
const MAX_SECONDS = 45;
// How far a segment's fading tail may lie under the next one's first breath.
const TAIL = 0.25;

const storyDir = (slug) => path.join(STORIES, slug);
const hasStory = (slug) => fs.existsSync(path.join(storyDir(slug), 'story.json'));
const allStories = () => (fs.existsSync(STORIES) ? fs.readdirSync(STORIES).filter(hasStory).sort() : []);

function storyOf(slug) {
  if (!hasStory(slug)) throw new Error(`${slug} has no story: write video/stories/${slug}/story.json and scene.js`);
  const story = JSON.parse(fs.readFileSync(path.join(storyDir(slug), 'story.json'), 'utf8'));
  const problems = storyProblems(story);
  if (problems.length) throw new Error(`${slug}'s story: ${problems.join('; ')}`);
  return story;
}

// "word@12.3" as its word and its time.
function timed(token) {
  const at = token.lastIndexOf('@');
  return { word: token.slice(0, at), at: Number(token.slice(at + 1)) };
}

/** The captions on the Short's own clock: [{ a, b, lines: [[[word, at], ...], ...] }]. */
function captionsOf({ segments, captions }) {
  const round = (n) => +n.toFixed(2);
  return captions.map(([k, end, lines]) => {
    const [from, , at] = segments[k];
    const clock = (t) => round(t - from + at);
    const words = lines.map(line => line.split(' ').map(timed).map(w => [w.word, clock(w.at)]));
    return { a: round(words[0][0][1] - 0.03), b: clock(end), lines: words };
  });
}

// What is wrong with a story, in words; an empty list when nothing is.
function storyProblems(story) {
  const { seconds, segments = [], captions = [], loops = [], bed, gong = [] } = story;
  const problems = [];
  if (!(seconds > 0 && seconds <= MAX_SECONDS)) problems.push(`a story is at most ${MAX_SECONDS} seconds, not ${seconds}`);
  if (!segments.length) problems.push('it says nothing of the piece: no segments');
  segments.forEach(([from, to, at], i) => {
    const next = segments[i + 1];
    if (!(to > from)) problems.push(`segment ${i} ends before it begins`);
    if (at + to - from > (next ? next[2] + TAIL : seconds)) problems.push(`segment ${i} runs into ${next ? 'the next' : 'the end'}`);
  });
  let before = 0;
  for (const [k, end, lines] of captions) {
    const segment = segments[k];
    if (!segment) { problems.push(`a caption names segment ${k}, which is not there`); continue; }
    const words = lines.flatMap(line => line.split(' ').map(timed));
    const said = words.map(w => w.word).join(' ');
    const times = words.map(w => w.at);
    if (times.some(t => !Number.isFinite(t))) { problems.push(`"${said}" has a word without its time`); continue; }
    if (times.some((t, i) => t < (i ? times[i - 1] : segment[0])) || times[times.length - 1] > segment[1]) problems.push(`"${said}" has a word out of order or outside its segment`);
    const shown = times[0] - segment[0] + segment[2];
    if (shown < before - 0.04) problems.push(`"${said}" is shown before the caption ahead of it ends`);
    before = end - segment[0] + segment[2];
  }
  if (!loops.length || loops[0][1] !== 0) problems.push('its footage must begin at 0');
  if (!BEDS.beds.some(b => b.name === bed)) problems.push(`no bed is named ${bed}`);
  if (!GONGS.list.some(g => g.name === gong[0])) problems.push(`no gong is named ${gong[0]}`);
  return problems;
}

module.exports = { storyDir, hasStory, allStories, storyOf, captionsOf, storyProblems, MAX_SECONDS };
