/**
 * Reading an app's metadata document at an address a stranger chose
 * (server/lib/oauth/fetch-document.js): nothing inside is ever reached.
 */

const test = require('node:test');
const assert = require('node:assert');
const { fetchDocument, publicUrlAllowed, isInternalAddress } = require('../server/lib/oauth/fetch-document');

test('only a public HTTPS address on its own port is read', () => {
  assert.ok(publicUrlAllowed('https://claude.ai/oauth/claude-code-client-metadata'));
  for (const url of [
    'http://claude.ai/x', 'https://claude.ai:8443/x', 'https://u:p@claude.ai/x', 'https://localhost/x', 'https://db.internal/x',
    'https://127.0.0.1/x', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://[::ffff:10.0.0.1]/x', 'https://2130706433/x', 'file:///etc/passwd', '', null,
  ]) assert.ok(!publicUrlAllowed(url), String(url));
});

test('an internal address is known in every form it is written', () => {
  for (const a of ['10.1.2.3', '172.16.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::ffff:a00:1', 'fd00::1', 'fe80::1', '2002:a00:1::', '64:ff9b::a00:1']) assert.ok(isInternalAddress(a), a);
  for (const a of ['1.1.1.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.ok(!isInternalAddress(a), a);
});

test('a public name that answers with an internal address is refused at the connection', async t => {
  const dns = require('dns');
  const { lookup } = dns;
  t.after(() => { dns.lookup = lookup; });
  dns.lookup = (host, options, done) => done(null, [{ address: '127.0.0.1', family: 4 }]);
  await assert.rejects(fetchDocument('https://rebinding.example/x'), err => /internal address/.test(String(err.cause || err)));
});
