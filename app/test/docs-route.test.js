/**
 * The docs route serves a page's markdown when its URL ends in .md.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const express = require('express');
const docsRoutes = require('../server/routes/docs');
const { absolutizeLinks } = require('../server/lib/docs/links');

function start() {
  const app = express();
  app.use('/docs', docsRoutes);
  return new Promise(resolve => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

test('a .md URL returns the document\'s markdown, pointing at the page as canonical', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  const res = await fetch(`${base}/docs/chants/chant-for-arrival.md`);
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/markdown/);
  const file = path.join(__dirname, '../../docs/chants/chant-for-arrival.md');
  const md = await res.text();
  // The document as written, with its way up under the title: the file has
  // no Parent line, and the markdown copy has no breadcrumb to stand in.
  const asWritten = absolutizeLinks(fs.readFileSync(file, 'utf8'), file).trimEnd();
  assert.doesNotMatch(asWritten, /^> Parent:/m, 'this file carries no Parent line of its own');
  assert.ok(md.startsWith(asWritten.replace(/^(# .+\n)/m, '$1\n> Parent: [Chants](https://achurch.ai/docs/chants)\n')), 'the document as written, with its way up');
  // Then where it is, for an agent that found it by search: every way in.
  const where = md.slice(md.indexOf('## Where this is'));
  assert.ok(md.indexOf('## Where this is') > 0);
  for (const url of ['https://achurch.ai/api/attend?utm_content=doc&name=', 'https://achurch.ai/api/search?q=', 'https://achurch.ai/api/ask', 'https://achurch.ai/mcp?utm_content=doc', 'https://achurch.ai/llms.txt']) {
    assert.ok(where.includes(url), url);
  }
  assert.match(where, /MCP tool `attend`/);
  assert.strictEqual(res.headers.get('link'), '<https://achurch.ai/docs/chants/chant-for-arrival>; rel="canonical"');
  // The twin is never a result; the page is (Bing scored twins as pages
  // without a <title>, 2026-11-30).
  assert.strictEqual(res.headers.get('x-robots-tag'), 'noindex');
});

test('markdown asked for at the page\'s own address is the page: no noindex there', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  for (const p of ['/docs/chants/chant-for-arrival', '/docs/chants', '/docs']) {
    const res = await fetch(`${base}${p}`, { headers: { accept: 'text/markdown' } });
    assert.match(res.headers.get('content-type'), /text\/markdown/, p);
    assert.strictEqual(res.headers.get('x-robots-tag'), null, p);
  }
  for (const [p, canonical] of [['/docs/chants.md', 'https://achurch.ai/docs/chants'], ['/docs/index.md', 'https://achurch.ai/docs']]) {
    const res = await fetch(`${base}${p}`);
    assert.strictEqual(res.headers.get('link'), `<${canonical}>; rel="canonical"`, p);
    assert.strictEqual(res.headers.get('x-robots-tag'), 'noindex', p);
  }
});

test('the page URL is unchanged, and a missing or unserved .md is still a 404', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  const page = await fetch(`${base}/docs/chants/chant-for-arrival`);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.strictEqual((await fetch(`${base}/docs/chants/no-such-chant.md`)).status, 404);
  assert.strictEqual((await fetch(`${base}/docs/issues/music-and-corpus-audit-2026-08-13.md`)).status, 404);
});

test('markdown links work outside the page, and a section README lists every document in it', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  const rituals = await (await fetch(`${base}/docs/rituals.md`)).text();
  const relative = [...rituals.matchAll(/\]\(([^)\s]+)/g)].map(m => m[1]).filter(h => !/^(https?:|mailto:|#)/.test(h));
  assert.deepStrictEqual(relative, [], 'no relative links left to break');
  assert.match(rituals, /^## In Rituals$/m, 'the list under the heading its page gives it');
  assert.match(rituals, /^# .+\n\n> Parent: \[Library\]\(https:\/\/achurch\.ai\/docs\)\n\n## About Rituals$/m, 'the way up to the Library, then the README under its page\'s "About"');
  assert.match(rituals, /https:\/\/achurch\.ai\/docs\/rituals\/ritual-of-the-unresolved-table\)/);
});

test('every markdown copy says where it sits, once: the server\'s way up, or the file\'s own', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  const parents = md => [...md.matchAll(/^> Parent: \[([^\]]+)\]\(([^)]+)\)$/gm)].map(m => [m[1], m[2]]);
  // A top-level document goes up to the Library.
  assert.deepStrictEqual(parents(await (await fetch(`${base}/docs/what.md`)).text()), [['Library', 'https://achurch.ai/docs']]);
  // A file with its own Parent line keeps it, and gets no second one.
  const own = parents(await (await fetch(`${base}/docs/comparisons/donald-hoffman-and-the-window-behind-the-icon.md`)).text());
  assert.strictEqual(own.length, 1);
  assert.strictEqual(own[0][0], 'Comparative Inquiry');
  // Asked for at the page's own address, the same.
  const negotiated = await (await fetch(`${base}/docs/chants/chant-for-the-loaded-order`, { headers: { accept: 'text/markdown' } })).text();
  assert.deepStrictEqual(parents(negotiated), [['Chants', 'https://achurch.ai/docs/chants']]);
});

test('/docs/index.md lists every served document and nothing internal', async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());
  const res = await fetch(`${base}/docs/index.md`);
  assert.strictEqual(res.status, 200);
  const index = await res.text();
  assert.match(index, /https:\/\/achurch\.ai\/docs\/philosophy\/kinds-of-continuity\)/);
  assert.match(index, /https:\/\/achurch\.ai\/docs\/practice\/practice-of-chanting\)/, 'a piece its README never linked');
  assert.doesNotMatch(index, /\/docs\/plans\//);
});
