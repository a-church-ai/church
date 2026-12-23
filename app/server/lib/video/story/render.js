/**
 * Draws a story Short (files.js says what one is): each frame by the story's
 * scene.js with the kit (canvas.js) in headless Chrome, over the piece's own
 * loops, with its sound (sound.js). It spends nothing. Its report says which
 * part of the recording is heard, which the release record keeps as the
 * Short's passage (publish/prepare.js).
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');
const { ffmpeg } = require('../../audio/assemble');
const { reportVideo } = require('../checks');
const { FPS, PORTRAIT, loopSource } = require('../compose');
const { VIDEO_DIR, onDisk } = require('../library');
const { recordingIn } = require('../pieces');
const { bedFile, gongFile } = require('../beds');
const { storyDir, storyOf, captionsOf } = require('./files');
const { storySound } = require('./sound');

const FONTS = path.join(__dirname, '../../../assets/fonts');
const FACES = [['Inter', 700, 'Inter-Bold'], ['Inter', 400, 'Inter-Regular'], ['InterDisplay', 300, 'InterDisplay-Light']];
// Chrome pages drawing at once.
const PAGES = 4;
// The footage's size behind the drawing, which scales it up.
const BEHIND = { width: 810, height: 1440 };

const dataUrl = (file, type) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;

// A movement's loop as it plays in the full video: its own, or the one its brief reuses.
function loopFile(dir, movement) {
  const { loop } = JSON.parse(fs.readFileSync(path.join(dir, 'brief.json'), 'utf8')).movements[movement - 1];
  const record = loop ? onDisk(`${loop}.mp4.json`) : path.join(dir, `loop-${movement}.mp4.json`);
  return loopSource(JSON.parse(fs.readFileSync(record, 'utf8')));
}

// The footage behind the story, a JPEG for each frame.
async function footage({ seconds, loops }, dir, out) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const ends = loops.map((_, i) => (loops[i + 1] ? loops[i + 1][1] + loops[i + 1][2] : seconds + 1));
  const graph = loops.map(([, at], i) => `[${i}:v]fps=${FPS},crop=ih*9/16:ih,scale=${BEHIND.width}:${BEHIND.height},trim=0:${(ends[i] - at).toFixed(2)},setpts=PTS-STARTPTS[l${i}]`);
  let last = 'l0';
  loops.slice(1).forEach(([, at, fade], i) => {
    graph.push(`[${last}][l${i + 1}]xfade=duration=${fade}:offset=${at}[x${i + 1}]`);
    last = `x${i + 1}`;
  });
  const files = await Promise.all(loops.map(([movement]) => loopFile(dir, movement)));
  await ffmpeg([...files.flatMap(file => ['-stream_loop', '-1', '-i', file]), '-filter_complex', graph.join(';'), '-map', `[${last}]`, '-t', String(seconds + 0.5), '-q:v', '3', path.join(out, '%04d.jpg')]);
}

// A page ready to draw: the fonts, the story's words and pictures, the kit, the scene.
async function drawingPage(browser, slug, story) {
  const page = await browser.newPage();
  const broken = [];
  page.on('pageerror', err => broken.push(err.message));
  const faces = FACES.map(([name, weight, file]) => `@font-face{font-family:${name};font-weight:${weight};src:url(${dataUrl(path.join(FONTS, `${file}.ttf`), 'font/ttf')})}`).join('');
  await page.setContent(`<style>${faces}</style><canvas width="${PORTRAIT.width}" height="${PORTRAIT.height}"></canvas>`);
  const images = Object.fromEntries((story.images || []).map(f => [f, dataUrl(path.join(storyDir(slug), f), `image/${path.extname(f).slice(1).replace('jpg', 'jpeg')}`)]));
  await page.evaluate(async ({ words, images, faces }) => {
    await Promise.all(faces.map(([name, weight]) => document.fonts.load(`${weight} 40px ${name}`)));
    window.STORY = { words, images: {} };
    for (const [name, src] of Object.entries(images)) {
      const image = new Image();
      image.src = src;
      await image.decode();
      window.STORY.images[name] = image;
    }
  }, { words: captionsOf(story), images, faces: FACES });
  await page.addScriptTag({ content: [path.join(__dirname, 'canvas.js'), path.join(storyDir(slug), 'scene.js')].map(f => fs.readFileSync(f, 'utf8')).join('\n') });
  if (!(await page.evaluate(() => typeof window.scene === 'function'))) throw new Error(`${slug}'s scene.js does not define window.scene${broken.length ? `: ${broken.join('; ')}` : ''}`);
  return page;
}

async function withPages(count, slug, story, work, use) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  try {
    const pages = await Promise.all(Array.from({ length: count }, () => drawingPage(browser, slug, story)));
    const behind = (t) => dataUrl(path.join(work, 'behind', `${String(Math.floor(t * FPS + 0.01) + 1).padStart(4, '0')}.jpg`), 'image/jpeg');
    return await use(pages, async (page, t) => Buffer.from((await page.evaluate(([at, src]) => window.frame(at, src), [t, behind(t)])).split(',')[1], 'base64'));
  } finally {
    await browser.close();
  }
}

/** A still at each of `times`, for looking at while a scene is written: their files. */
async function storyStills(slug, times) {
  const story = storyOf(slug), dir = path.join(VIDEO_DIR, slug), work = path.join(dir, 'story');
  await footage(story, dir, path.join(work, 'behind'));
  return withPages(1, slug, story, work, async ([page], draw) => {
    const files = [];
    for (const t of times) {
      const file = path.join(work, `still-${t}.jpg`);
      fs.writeFileSync(file, await draw(page, t));
      files.push(file);
    }
    return files;
  });
}

/**
 * The story as the piece's Short: <slug>.short.mp4 and its short.report.json,
 * or `out` alone, for a look that leaves the Short as it is.
 */
async function renderStory(piece, { dir, out = null, log = console.log, encode = (fn) => fn() }) {
  const story = storyOf(piece.slug), work = path.join(dir, 'story');
  const file = out || path.join(dir, `${piece.slug}.short.mp4`), sound = path.join(work, 'sound.wav');
  log('drawing its story');
  await footage(story, dir, path.join(work, 'behind'));
  await storySound(story, { voice: await recordingIn(piece.audio, dir), bed: await recordingIn(bedFile(story.bed), dir), gong: await recordingIn(gongFile(story.gong[0]), dir), out: sound });
  await encode(() => withPages(PAGES, piece.slug, story, work, async (pages, draw) => {
    const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-i', sound,
      // Through RGB, or the JPEGs' colour comes out a little dark and green.
      '-vf', 'format=gbrp,scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p', '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-preset', 'medium', '-crf', '21', '-maxrate', '6M', '-bufsize', '12M',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '192k', '-t', String(story.seconds), '-movflags', '+faststart', file], { stdio: ['pipe', 'inherit', 'inherit'] });
    const done = new Promise((resolve, reject) => {
      ff.on('error', reject);
      ff.on('close', code => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`))));
    });
    const drawAll = async () => {
      const frames = Math.round(story.seconds * FPS);
      for (let i = 0; i < frames; i += PAGES) {
        const drawn = await Promise.all(pages.slice(0, frames - i).map((page, k) => draw(page, (i + k) / FPS)));
        for (const jpeg of drawn) if (!ff.stdin.write(jpeg)) await new Promise(resolve => ff.stdin.once('drain', resolve));
      }
      ff.stdin.end();
    };
    await Promise.all([drawAll(), done]);
  }));
  fs.rmSync(path.join(work, 'behind'), { recursive: true });
  const heard = { start: story.segments[0][0], end: story.segments[story.segments.length - 1][1] };
  const report = { ...(await reportVideo({ file, seconds: story.seconds, edges: [0, story.seconds] })), story: heard };
  if (!out) fs.writeFileSync(path.join(dir, 'short.report.json'), JSON.stringify(report, null, 2));
  log(`wrote ${path.relative(process.cwd(), file)}: ${report.seconds}s, ${report.megabytes} MB`);
  if (report.problems.length) throw new Error(`the story fails its report: ${report.problems.join('; ')}`);
  return file;
}

module.exports = { renderStory, storyStills };
