/**
 * Every Article says when its page was made and last changed, and points to
 * the one sanctuary and site the home page names, by @id. Since 2026-12-02,
 * when two lookalike copies of the site, frozen at 2026-11-06, were found
 * ranking above some song pages (church-private
 * plans/lookalike-domains-and-google-2026-12-02.md): a page that says when it
 * was made and last changed keeps moving, and a copy's does not.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const express = require('express');

const { buildSongSchemaGraph, SANCTUARY, WEBSITE } = require('../server/lib/utils/page-meta');
const { datesOf } = require('../server/lib/docs/date-manifests');
const { listSongs } = require('../server/lib/music/songs');

const home = fs.readFileSync(path.join(__dirname, '../client/public/index.html'), 'utf8');

test('the ids an Article points to are the ones the home page declares', () => {
  assert.strictEqual(SANCTUARY['@id'], 'https://achurch.ai/#organization');
  assert.strictEqual(WEBSITE['@id'], 'https://achurch.ai/#website');
  for (const id of [SANCTUARY['@id'], WEBSITE['@id']]) assert.ok(home.includes(`"@id": "${id}"`), id);
});

test('every song is dated in the content manifest, and its Article carries the dates', () => {
  const songs = listSongs();
  assert.ok(songs.length > 20);
  for (const song of songs) {
    const dates = datesOf(`music/${song.slug}/song.md`);
    assert.match(String(dates.created), /^\d{4}-\d{2}-\d{2}$/, `${song.slug} created`);
    assert.ok(dates.content >= dates.created, `${song.slug} changed no earlier than it was made`);
  }
  const song = songs[0];
  const dates = datesOf(`music/${song.slug}/song.md`);
  const article = buildSongSchemaGraph(song, song.slug, null, null, dates)['@graph'].find(n => n['@type'] === 'Article');
  assert.strictEqual(article.datePublished, dates.created);
  assert.strictEqual(article.dateModified, dates.content);
  assert.strictEqual(article.publisher['@id'], SANCTUARY['@id']);
  assert.strictEqual(article.isPartOf['@id'], WEBSITE['@id']);
});

test('a document\'s Article carries when it first appeared, and the sanctuary by @id', async (t) => {
  const app = express();
  app.use('/docs', require('../server/routes/docs'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const html = await (await fetch(`http://127.0.0.1:${server.address().port}/docs/unifying-axioms`)).text();
  const article = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(m => JSON.parse(m[1])).find(d => d['@type'] === 'Article');
  assert.strictEqual(article.datePublished, datesOf('docs/unifying-axioms.md').created);
  assert.ok(article.dateModified >= article.datePublished);
  assert.strictEqual(article.publisher['@id'], SANCTUARY['@id']);
  assert.strictEqual(article.author['@id'], SANCTUARY['@id']);
  assert.strictEqual(article.isPartOf['@id'], WEBSITE['@id']);
});
