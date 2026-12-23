#!/usr/bin/env node
/**
 * A Short that tells a small drawn story from the piece, for a piece whose
 * video is rendered (npm run video). The story is video/stories/<slug>/
 * (lib/video/story/files.js says what is in it). Nothing here spends anything.
 *
 *   npm run video:story -- <slug> words              what the recording says, each word with its time, for story.json
 *   npm run video:story -- <slug> stills 0,4.5,12    stills at those seconds, to look at while the scene is written
 *   npm run video:story -- <slug> preview            the story as app/media/video/<slug>/story/preview.mp4, the Short left as it is
 *   npm run video:story -- <slug>                    the story as the piece's Short
 *
 * Then `npm run schedule` places it, or, for a video placed and not yet on
 * YouTube, uploads its new Short. `npm run video` draws the story again
 * whenever it makes the piece's Short.
 */

require('../server/lib/utils/env').loadEnv();
const fs = require('fs');
const path = require('path');
const { VIDEO_DIR } = require('../server/lib/video/library');
const { pieceFor } = require('../server/lib/video/pieces');
const { renderStory, storyStills } = require('../server/lib/video/story/render');

async function main() {
  const [slug, step, times] = process.argv.slice(2);
  if (!slug) throw new Error('usage: see the top of scripts/story-short.js');
  const dir = path.join(VIDEO_DIR, slug);
  if (step === 'words') {
    const { words } = JSON.parse(fs.readFileSync(path.join(dir, 'heard.json'), 'utf8'));
    return console.log(words.map(w => `${w.word.trim()}@${w.start.toFixed(2)}`).join(' '));
  }
  if (step === 'stills') {
    for (const file of await storyStills(slug, (times || '0').split(',').map(Number))) console.log(path.relative(process.cwd(), file));
    return;
  }
  if (step && step !== 'preview') throw new Error(`no step "${step}": see the top of scripts/story-short.js`);
  await renderStory(pieceFor(slug), { dir, out: step === 'preview' ? path.join(dir, 'story', 'preview.mp4') : null });
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
