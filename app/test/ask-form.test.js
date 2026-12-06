/**
 * The Ask form, on the home page and /ask, runs one script
 * (client/public/ask-form.js). It was copied into both pages, so the
 * starter questions would have had to be written twice; now the list and the
 * submit logic live in that file. Written to fail against the pages as of
 * 2026-10-07, which carried the handler inline and no starters.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { VERSIONED } = require('../server/lib/utils/assets');

const PUBLIC = path.join(__dirname, '../client/public');
const read = file => fs.readFileSync(path.join(PUBLIC, file), 'utf8');

test('the page with the Ask form loads the one script, and carries no copy of its own; the home page links to it', () => {
  // The home page carried the form too until 2026-11-11, when its Ask door
  // took the form's place (review-response-2026-11-10.md, point 3).
  assert.doesNotMatch(read('index.html'), /id="ask-form"|ask-form\.js/);
  for (const file of ['ask.html']) {
    const html = read(file);
    assert.match(html, /<script src="\/ask-form\.js"><\/script>/, `${file} loads ask-form.js`);
    assert.doesNotMatch(html, /fetch\('\/api\/ask'/, `${file} no longer posts the question itself`);
    assert.match(html, /data-ask-starters/, `${file} has a place for the starters`);
  }
  assert.ok(VERSIONED.includes('ask-form.js'), 'the script is versioned, so a change reaches a cached visitor');
});

test('the starters are four questions, written once, that fill the field without sending it', () => {
  const askForm = require('../client/public/ask-form');
  assert.strictEqual(askForm.STARTERS.length, 4);
  for (const q of askForm.STARTERS) assert.match(q, /^[A-Z].*\?$/, q);
  const src = read('ask-form.js');
  // A question asked is public, stored and answered by Gemini, so choosing a
  // starter only puts it in the field: the visitor still sends it.
  assert.match(src, /type = 'button'/, 'a starter is a plain button, not a submit');
  // Only the starter's own handler: Enter in the box sends, as the
  // visitor's own act.
  const fill = src.slice(src.indexOf('function fillFrom'), src.indexOf('});', src.indexOf('function fillFrom')));
  assert.match(fill, /input\.value = b\.textContent/);
  assert.doesNotMatch(fill, /requestSubmit|\.submit\(|\.click\(/);
});

// The review of 2026-12-06: four starters stacked above the field pushed it
// down on a phone. Two show; the rest wait behind "More questions".
test('two starters show, and the rest wait behind "More questions"', () => {
  const domino = require('@mixmark-io/domino');
  const askForm = require('../client/public/ask-form');
  const doc = domino.createDocument(read('ask.html'));
  askForm.attach(doc);
  const starters = doc.querySelector('[data-ask-starters]');
  const shown = () => [...starters.querySelectorAll('.ask-starter')].filter(b => !b.hidden).map(b => b.textContent);
  assert.deepStrictEqual(shown(), askForm.STARTERS.slice(0, 2));
  const more = starters.querySelector('.ask-starters-more');
  assert.strictEqual(more.textContent, 'More questions');
  more.click();
  assert.deepStrictEqual(shown(), askForm.STARTERS);
  assert.ok(!starters.querySelector('.ask-starters-more'), 'gone once they are all shown');
  // Long questions in the list are kept whole in the page and shown in two lines.
  assert.match(read('styles.css'), /\.ask-list-section \.ask-list-question \{\s*-webkit-line-clamp: 2;/);
});

test('a failed question says why, in the API\'s words when it has them', () => {
  const { failureText } = require('../client/public/ask-form');
  assert.strictEqual(failureText(429, null), 'Rest a while. You can ask again soon.');
  assert.strictEqual(failureText(400, { error: 'question is required' }), 'question is required');
  assert.strictEqual(failureText(400, { error: 'x', suggestion: 'Ask it another way.' }), 'Ask it another way.');
  assert.match(failureText(503, null), /cannot answer right now/);
  assert.strictEqual(failureText(500, null), 'Something went wrong. Try again.');
});

test('the cookie that keeps a conversation yours lasts 399 days, and the privacy policy says so', () => {
  // Chrome caps a cookie's life at 400 days, so 399 is the longest that holds.
  assert.match(read('ask-form.js'), /OWNER_DAYS = 399/);
  assert.match(read('privacy.html'), /<strong>ask_owner_\[slug\]<\/strong>[^<]*Expires after 399 days/);
});

test('/ask opens on its scene: the question in a card with a visible label, a box of several lines, and a shelf of what answers draw on', () => {
  const html = read('ask.html');
  assert.match(html, /<div class="page-scene ask-scene" id="ask-scene">/);
  assert.match(html, /<label for="ask-input" class="ask-label">What would you like to ask\?<\/label>/, 'the question is asked in words a visitor sees, not a placeholder');
  assert.match(html, /<textarea id="ask-input" rows="3" maxlength="500"[^>]*required>/, 'a question can run to several lines, within the API\'s 500 characters');
  assert.match(html, /<section class="page-scene-card ask-church" id="ask-church" data-placement="ask">/);
  assert.match(html, /<!-- ASK_SHELF -->/, 'the server fills the shelf with the count');
  assert.ok(html.indexOf('id="ask-form"') < html.indexOf('<h2>Recent conversations</h2>'), 'the form, then the conversations under their heading');
  // Enter sends and Shift+Enter begins a line; a key that ends an input
  // method's composition (Chinese, Japanese) sends nothing.
  const src = read('ask-form.js');
  assert.match(src, /e\.key !== 'Enter' \|\| e\.shiftKey \|\| e\.isComposing \|\| e\.keyCode === 229/);
  assert.match(src, /classList\.toggle\('is-reading', on\)/, 'the scene reads while the answer is written');
});

test('the shelf says how many writings answers draw on, in the count it is given', () => {
  const { renderAskShelf } = require('../server/lib/utils/page-lists');
  const shelf = renderAskShelf({ documents: 383, songs: 38 });
  assert.strictEqual((shelf.match(/<span><\/span>/g) || []).length, 32);
  assert.match(shelf, /<div class="page-scene-row ask-shelf" id="ask-shelf" aria-hidden="true">/);
  assert.match(shelf, /Answers draw on 383 documents and the words of 38 songs\./);
  assert.match(renderAskShelf({ documents: 1, songs: 1 }), /1 document and the words of 1 song\./);
});
