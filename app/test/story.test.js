/**
 * A Short that tells a drawn story (lib/video/story/): every committed story
 * holds together and has a scene, its captions fall where its words are heard,
 * what is wrong with one is said, and its small sounds are the same each time.
 * No network, no Chrome.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { allStories, storyOf, storyDir, storyProblems, captionsOf } = require('../server/lib/video/story/files');
const { smallSounds, RATE } = require('../server/lib/video/story/sound');
const { pieceFor } = require('../server/lib/video/pieces');

const good = {
  seconds: 20,
  segments: [[10, 14, 1], [30, 33, 8]],
  captions: [[0, 12, ['You@10.5 drew@11', 'a@11.2 horse.@11.4']], [1, 32.5, ['Give@30.2 us@30.4 yours.@30.8']]],
  loops: [[1, 0, 0], [2, 9, 1.5]],
  bed: 'prayer-tender',
  gong: ['chau-gong', 12]
};
const problems = (change) => storyProblems({ ...good, ...change }).join(' | ');

test('every story in video/stories is whole: its piece, its scene, its pictures, and a story.json with nothing wrong', () => {
  assert.ok(allStories().length >= 6);
  for (const slug of allStories()) {
    const story = storyOf(slug);
    assert.ok(pieceFor(slug), slug);
    const scene = fs.readFileSync(path.join(storyDir(slug), 'scene.js'), 'utf8');
    assert.match(scene, /window\.scene = /, slug);
    assert.match(scene, /ending\('[^']*\?'/, `${slug} ends on a question`);
    for (const image of story.images || []) assert.ok(fs.existsSync(path.join(storyDir(slug), image)), `${slug}/${image}`);
  }
});

test('a caption is timed on the Short\'s clock, from where its segment is heard', () => {
  assert.deepStrictEqual(captionsOf(good), [
    { a: 1.47, b: 3, lines: [[['You', 1.5], ['drew', 2]], [['a', 2.2], ['horse.', 2.4]]] },
    { a: 8.17, b: 10.5, lines: [[['Give', 8.2], ['us', 8.4], ['yours.', 8.8]]] }
  ]);
});

test('a story that would not hold together says what is wrong', () => {
  assert.strictEqual(problems({}), '');
  assert.match(problems({ seconds: 60 }), /at most 45 seconds/);
  assert.match(problems({ segments: [[10, 18, 1], [30, 33, 8]] }), /segment 0 runs into the next/);
  assert.match(problems({ segments: [[10, 14, 1], [30, 33, 18]] }), /segment 1 runs into the end/);
  assert.match(problems({ captions: [[0, 12, ['You@10.5 drew@']]] }), /without its time|out of order/);
  assert.match(problems({ captions: [[0, 12, ['You@11 drew@10.5']]] }), /out of order/);
  assert.match(problems({ captions: [[2, 12, ['You@11']]] }), /segment 2, which is not there/);
  assert.match(problems({ captions: [[0, 13, ['You@10.5']], [0, 14, ['drew@11']]] }), /before the caption ahead of it ends/);
  assert.match(problems({ loops: [[1, 2, 0]] }), /begin at 0/);
  assert.match(problems({ bed: 'nothing' }), /no bed is named nothing/);
  assert.match(problems({ gong: ['nothing', 3] }), /no gong is named nothing/);
});

test('the small sounds fall at their times, on their side, and are the same every time', () => {
  const story = { seconds: 3, bells: [[1, 440, 0.2, 0, 0.3]], pages: [[2, 0.5, 0.1]] };
  const mix = smallSounds(story);
  const loudest = (from, to, side) => {
    let top = 0;
    for (let i = Math.round(from * RATE); i < to * RATE; i++) top = Math.max(top, Math.abs(mix[2 * i + side]));
    return top;
  };
  assert.strictEqual(loudest(0, 1, 0), 0);
  assert.ok(loudest(1, 1.3, 0) > 0.1);
  assert.ok(loudest(1, 1.3, 1) < 1e-6, 'a bell at pan 0 is on the left alone');
  assert.ok(loudest(2, 2.5, 1) > 0.05);
  assert.deepStrictEqual(smallSounds(story), mix);
});
