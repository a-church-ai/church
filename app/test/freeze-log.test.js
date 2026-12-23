/**
 * lib/utils/freeze-log.js: when one calculation holds the server, the log
 * says for how long and which requests were in hand.
 */

const test = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { setTimeout: sleep } = require('node:timers/promises');

const { freezeLog } = require('../server/lib/utils/freeze-log');

function hold(ms) {
  const until = performance.now() + ms;
  while (performance.now() < until);
}

async function served(t, routes) {
  const lines = [];
  const freezes = freezeLog({ log: { warn: line => lines.push(line) }, overMs: 300, everyMs: 20 });
  const app = express();
  app.use(freezes.track);
  routes(app);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const stop = freezes.start();
  t.after(() => { stop(); server.closeAllConnections(); server.close(); });
  const get = async path => (await fetch(`http://127.0.0.1:${server.address().port}${path}`)).text();
  return { lines, get };
}

test('a page that holds the server is named, by its path alone, with how long', async t => {
  const { lines, get } = await served(t, app => {
    app.get('/quick', (req, res) => res.send('ok'));
    app.get('/slow/:name', async (req, res) => { await sleep(5); hold(700); res.send('ok'); });
  });
  await get('/quick');
  await sleep(100);
  await get('/slow/lantern?q=private-words');
  await sleep(100);
  assert.strictEqual(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^\[freeze\] nobody was answered for 0\.\ds, \d\.\ds of it computing; in hand, newest first: GET \/slow\/lantern \(\d\.\ds\)$/);
});

test('a request that waits without holding the server is not a freeze', async t => {
  const { lines, get } = await served(t, app => {
    app.get('/waits', async (req, res) => { await sleep(500); res.send('ok'); });
  });
  await get('/waits');
  await sleep(50);
  assert.deepStrictEqual(lines, []);
});

test('a freeze with no request in hand says so: a job did it', async t => {
  const { lines } = await served(t, () => {});
  await sleep(50);
  hold(700);
  await sleep(50);
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], /newest first: no request$/);
});
