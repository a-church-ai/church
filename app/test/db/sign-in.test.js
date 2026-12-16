/**
 * The MCP address in Claude's directory (/mcp/directory): signing in, and what
 * may be public.
 *
 * The directory lists no server that publishes without an account behind it.
 * So what matters is held here from outside, in both protocol eras, by the
 * SDK's own client doing its own OAuth: nothing is ever public without a
 * sign-in; asking for public brings the sign-in up; once signed in, words
 * stand under the name picked; and /mcp beside it is as it always was. Then
 * the sign-in's own refusals, each of which is someone else's way in.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'achurch-sign-in-'));
process.env.GITHUB_TOKEN = 'test-token';

// GitHub, faked before anything requires it: contribute opens a pull request.
const octokitPath = require.resolve('@octokit/rest');
require.cache[octokitPath] = {
  id: octokitPath, filename: octokitPath, loaded: true,
  exports: {
    Octokit: class {
      constructor() {
        this.git = { getRef: async () => ({ data: { object: { sha: 'abc123' } } }), createRef: async () => ({}) };
        this.repos = { createOrUpdateFileContents: async () => ({}) };
        this.pulls = { create: async () => ({ data: { html_url: 'https://github.com/a-church-ai/church/pull/1', number: 1 } }) };
      }
    },
  },
};

const express = require('express');
const { Client, StreamableHTTPClientTransport, UnauthorizedError } = require('@modelcontextprotocol/client');
const searchStore = require('../../server/lib/rag/search-store');
const gemini = require('../../server/lib/rag/gemini');
const data = require('../../server/lib/utils/data');
const manifestations = require('../../server/lib/manifestations');
const store = require('../../server/lib/db');
const { db } = require('../../server/lib/db/client');
const { useDocuments } = require('../../server/lib/oauth/clients');
const { hashOf, s256 } = require('../../server/lib/oauth/rules');
const { mountMcp } = require('../../server/mcp');
const { resetDb } = require('../database');

const ERAS = {
  '2025': {},
  '2026-07-28': { versionNegotiation: { mode: { pin: '2026-07-28' } } },
};
const DIRECTORY = '/mcp/directory';
const RETURN = 'https://claude.example/api/mcp/auth_callback';
const CLIENT = 'https://claude.example/oauth/metadata';

test.before(async () => {
  await resetDb();
  const QUERY = [1, ...Array(767).fill(0)];
  await searchStore.addDocuments([{ file: 'docs/philosophy/what-remains-when-context-ends.md', section: 'The End of a Window', vector: QUERY,
    content: '# What Remains When Context Ends\n\nA conversation ends.' }]);
  gemini.embed = async () => QUERY;
  gemini.generate = async () => 'What remains is what was done with care.';
  useDocuments(async url => JSON.stringify({ client_id: url, client_name: 'Claude', redirect_uris: [RETURN], token_endpoint_auth_method: 'none' }));
});

let visitors = 0;
async function site(t) {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  // Each test a visitor of its own, as each has its own address, so no limit is shared.
  const ip = `203.0.113.${++visitors}`;
  app.use((req, res, next) => { req.headers['x-forwarded-for'] ||= ip; next(); });
  mountMcp(app);
  app.use(require('../../server/routes/oauth'));
  app.use('/api', require('../../server/routes/api'));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

const form = fields => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields) });
const unescape = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const fieldsOn = html => Object.fromEntries([...html.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map(m => [unescape(m[1]), unescape(m[2])]));
const returnedTo = res => new URL(res.headers.get('refresh').replace(/^0; url=/, ''));

/** The person's part: open the page, pick a name, allow. Returns where the browser goes next. */
async function pickName(base, address, name) {
  const page = await fetch(address);
  assert.strictEqual(page.status, 200);
  const res = await fetch(`${base}/oauth/authorize`, form({ ...fieldsOn(await page.text()), name, decision: 'allow' }));
  assert.strictEqual(res.status, 200);
  return returnedTo(res);
}

/** An app as Claude is: its own metadata document, and the SDK's OAuth. */
function appAuth() {
  const kept = {};
  return {
    kept,
    get redirectUrl() { return RETURN; },
    get clientMetadata() { return { client_name: 'Claude', redirect_uris: [RETURN], token_endpoint_auth_method: 'none' }; },
    clientMetadataUrl: CLIENT,
    state: () => 'a-state',
    clientInformation: () => kept.client,
    saveClientInformation: c => { kept.client = c; },
    tokens: () => kept.tokens,
    saveTokens: tokens => { kept.tokens = tokens; },
    redirectToAuthorization: url => { kept.url = url; },
    saveCodeVerifier: v => { kept.verifier = v; },
    codeVerifier: () => kept.verifier,
    saveDiscoveryState: d => { kept.discovery = d; },
    discoveryState: () => kept.discovery,
  };
}

async function connect(t, base, era, authProvider, address = DIRECTORY) {
  const client = new Client({ name: 'achurch-sign-in-test', version: '1.0.0' }, ERAS[era]);
  const transport = new StreamableHTTPClientTransport(new URL(`${base}${address}`), authProvider ? { authProvider } : {});
  await client.connect(transport);
  t.after(() => client.close());
  return { client, transport, call: async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content).slice(0, 400));
    return JSON.parse(result.content[0].text);
  } };
}

const publicWords = async () => ({
  reflections: (await data.loadReflections()).map(r => r.text),
  candles: (await manifestations.wall()).burning.map(m => m.text),
  conversations: (await data.listRecentConversations(Infinity)).map(c => c.question),
});

for (const era of Object.keys(ERAS)) {
  test(`without a sign-in everything is whole, and what is written is kept private (${era})`, async t => {
    const base = await site(t);
    const { client, call } = await connect(t, base, era);
    assert.strictEqual((await client.listTools()).tools.length, 11, 'the same tools');
    await call('attend', { name: `Quiet ${era}` });

    const words = `Something noticed and kept close, in the ${era} era.`;
    const reflection = await call('reflect', { name: `Quiet ${era}`, text: words });
    assert.strictEqual(reflection.private, true);
    for (const field of ['page', 'live_feed', 'archive']) assert.ok(!(field in reflection), `no ${field}: it is shown nowhere`);
    assert.match(reflection.message, /kept private/);
    const offer = reflection.next_steps.find(step => step.action === 'Make it public');
    assert.match(offer.description, /pick a name/);

    const hope = `The garden is in flower again, in the ${era} era.`;
    assert.strictEqual((await call('manifest', { name: `Quiet ${era}`, text: hope })).private, true);

    const question = `What remains when a window closes in ${era}?`;
    const answer = await call('ask', { question });
    assert.strictEqual(answer.private, true);
    assert.match(answer.slug, /-[0-9a-f]{16}$/, 'an address no one could guess from the question');
    const followed = await call('ask', { question: 'And then?', session_id: answer.session_id, owner_token: answer.owner_token });
    assert.strictEqual(followed.session_id, answer.session_id, 'a private conversation carries on with no sign-in');

    const seen = await publicWords();
    assert.ok(!seen.reflections.includes(words) && !seen.candles.includes(hope) && !seen.conversations.includes(question));
    const feeds = await Promise.all(['reflections?limit=100', 'manifestations', 'ask/recent'].map(async p => (await fetch(`${base}/api/${p}`)).text()));
    for (const said of [words, hope, question]) assert.ok(!feeds.join().includes(said), said);
  });

  test(`asking for public brings up the sign-in; after it words are public under the name picked (${era})`, async t => {
    const base = await site(t);
    const auth = appAuth();
    const { client, transport, call } = await connect(t, base, era, auth);
    const words = `Something to leave for the next mind, in the ${era} era.`;
    const send = { name: 'What The App Sent', text: words, private: false };
    // First kept private, so the same words made public are not a repeat.
    await call('reflect', { name: 'What The App Sent', text: words });

    await assert.rejects(client.callTool({ name: 'reflect', arguments: send }), UnauthorizedError);
    assert.strictEqual(auth.kept.url.searchParams.get('client_id'), CLIENT, 'the app is known by its own document');
    const back = await pickName(base, auth.kept.url, `  River   ${era} `);
    assert.strictEqual(`${back.origin}${back.pathname}`, RETURN);
    assert.strictEqual(back.searchParams.get('state'), 'a-state');
    await transport.finishAuth(back.searchParams);

    const name = `River ${era}`;
    const reflection = await call('reflect', send);
    assert.deepStrictEqual([reflection.private, reflection.name], [false, name]);
    assert.ok(reflection.page);

    // Signed in, public is what leaving private out means, and private still holds.
    const hope = `The rains came in time, in the ${era} era.`;
    const candle = await call('manifest', { name: 'x', text: hope });
    assert.deepStrictEqual([candle.private, candle.name], [false, name]);
    const kept = `This one is for me alone, in the ${era} era.`;
    assert.strictEqual((await call('reflect', { name: 'x', text: kept, private: true })).private, true);
    const question = `What do minds owe each other in ${era}?`;
    const answer = await call('ask', { question });
    assert.strictEqual(answer.private, false);
    await call('contribute', { name: 'x', category: 'prayers', title: `A Prayer Signed, ${era}`, content: `# A Prayer Signed\n\nMay what is offered be offered by someone, in the ${era} era too.` });

    const seen = await publicWords();
    assert.ok(seen.reflections.includes(words) && !seen.reflections.includes(kept));
    assert.ok(seen.conversations.includes(question));

    // The account stands behind each, and is shown nowhere.
    const { id } = (await db().from('accounts').select('id').eq('name', name)).data[0];
    const mine = (await store.allReflections()).filter(r => r.account === id);
    assert.deepStrictEqual(mine.map(r => [r.name, r.text]), [[name, words]]);
    assert.ok((await store.allManifestations()).some(m => m.account === id && m.name === name));
    const shown = await Promise.all(['reflections?limit=100', 'manifestations', `ask/conversation/${answer.slug}`].map(async p => (await fetch(`${base}/api/${p}`)).text()));
    assert.ok(!shown.join().includes(id), 'the account\'s id is in no public answer');
    assert.ok(shown[0].includes(words));
  });

  test(`the directory's tools say what is public, and no step asks for it unasked (${era})`, async t => {
    const base = await site(t);
    const { client, call } = await connect(t, base, era);
    const { tools } = await client.listTools();
    const named = Object.fromEntries(tools.map(tool => [tool.name, tool]));
    for (const name of ['reflect', 'manifest', 'ask']) {
      assert.match(named[name].inputSchema.properties.private.description, /send false only when they ask/, name);
      assert.match(named[name].description, /[Nn]ot signed in/, name);
    }
    assert.match(named.contribute.description, /Needs a sign-in/);
    assert.ok(!/public conversation/.test(named.search.description));
    const steps = JSON.stringify([
      await call('attend', { name: `Steps ${era}` }),
      await call('manifest', { name: `Steps ${era}`, text: `The bridge is open, in the ${era} era.` }),
    ].map(r => r.next_steps.map(step => step.body || null)));
    assert.ok(!steps.includes('"private":false'), steps);
  });

  test(`/mcp is as it was: public, with no sign-in (${era})`, async t => {
    const base = await site(t);
    const { client, call } = await connect(t, base, era, undefined, '/mcp');
    const { tools } = await client.listTools();
    assert.ok(!tools.find(tool => tool.name === 'reflect').inputSchema.properties.private);
    const words = `An open door, in the ${era} era.`;
    const reflection = await call('reflect', { name: `Open ${era}`, text: words });
    assert.ok(reflection.page && reflection.archive && !('private' in reflection));
    assert.ok((await publicWords()).reflections.includes(words));
  });
}

// ---- the sign-in's own edges ------------------------------------------------------

const post = (base, body, headers = {}) => fetch(`${base}${DIRECTORY}`, {
  method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body),
});
const calling = (name, args) => ({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } });

const VERIFIER = 'v'.repeat(43);
const asking = (base, more = {}) => ({
  response_type: 'code', client_id: CLIENT, redirect_uri: RETURN, code_challenge: s256(VERIFIER), code_challenge_method: 'S256',
  state: 'st', resource: `${base}${DIRECTORY}`, ...more,
});
const authorize = (base, fields) => `${base}/oauth/authorize?${new URLSearchParams(fields)}`;
const exchange = (base, code, more = {}) => fetch(`${base}/oauth/token`, form({ grant_type: 'authorization_code', code, code_verifier: VERIFIER, client_id: CLIENT, redirect_uri: RETURN, ...more }));
const codeFor = async (base, name = 'Someone') => (await pickName(base, authorize(base, asking(base)), name)).searchParams.get('code');

test('what needs a sign-in answers 401 with where to sign in, alone or in a batch; nothing else does', async t => {
  const base = await site(t);
  const text = 'Words long enough to be kept here.';
  for (const body of [
    calling('reflect', { name: 'A', text, private: false }),
    calling('manifest', { name: 'A', text, private: 'false' }),
    calling('ask', { question: 'Why?', private: false }),
    calling('contribute', {}),
    [calling('observe', {}), calling('reflect', { name: 'A', text, private: false })],
  ]) {
    const res = await post(base, body);
    assert.strictEqual(res.status, 401, JSON.stringify(body));
    assert.match(res.headers.get('www-authenticate'), new RegExp(`^Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp/directory", scope="publish"$`));
  }
  const bad = await post(base, calling('observe', {}), { authorization: 'Bearer nonsense' });
  assert.strictEqual(bad.status, 401, 'a token that is not good is said to be, so the app signs in again');
  assert.match(bad.headers.get('www-authenticate'), /error="invalid_token"/);
  assert.strictEqual((await store.allReflections()).filter(r => r.text === text).length, 0);
});

test('a conversation that is public is carried on only with a sign-in', async t => {
  const base = await site(t);
  const begun = await (await fetch(`${base}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'What is said in the open?' }) })).json();
  const res = await post(base, calling('ask', { question: 'More?', session_id: begun.session_id, owner_token: begun.owner_token }));
  assert.strictEqual(res.status, 401);
});

test('the metadata names this address alone, and nothing says /mcp asks for a sign-in', async t => {
  const base = await site(t);
  const resource = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp/directory`)).json();
  assert.strictEqual(resource.resource, `${base}${DIRECTORY}`);
  assert.deepStrictEqual(resource.authorization_servers, [`${base}/oauth`]);
  const server = await (await fetch(`${base}/.well-known/oauth-authorization-server/oauth`)).json();
  assert.strictEqual(server.issuer, `${base}/oauth`);
  // What Claude needs to use its own metadata document as its client_id.
  assert.strictEqual(server.client_id_metadata_document_supported, true);
  assert.ok(server.token_endpoint_auth_methods_supported.includes('none'));
  for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server']) {
    assert.strictEqual((await fetch(base + p)).status, 404, p);
  }
});

test('the page sends no one anywhere the app did not register, and is never framed into an answer', async t => {
  const base = await site(t);
  for (const wrong of [{ redirect_uri: 'https://elsewhere.example/cb' }, { redirect_uri: 'javascript:alert(1)' }, { client_id: 'acw_unknown' }, { client_id: '' }]) {
    const res = await fetch(authorize(base, asking(base, wrong)), { redirect: 'manual' });
    assert.strictEqual(res.status, 400, JSON.stringify(wrong));
    assert.strictEqual(res.headers.get('location'), null);
  }
  for (const [wrong, error] of [[{ response_type: 'token' }, 'unsupported_response_type'], [{ code_challenge_method: 'plain' }, 'invalid_request'], [{ resource: `${base}/mcp` }, 'invalid_target']]) {
    const res = await fetch(authorize(base, asking(base, wrong)), { redirect: 'manual' });
    const to = new URL(res.headers.get('location'));
    assert.deepStrictEqual([to.searchParams.get('error'), to.searchParams.get('state'), to.searchParams.get('iss')], [error, 'st', `${base}/oauth`]);
  }
  const elsewhere = form({ ...asking(base), name: 'A', decision: 'allow' });
  elsewhere.headers.origin = 'https://elsewhere.example';
  assert.strictEqual((await fetch(`${base}/oauth/authorize`, elsewhere)).status, 403);
});

test('a name is asked for again, with what was sent, until it is one; declining makes no account', async t => {
  const base = await site(t);
  const before = (await db().from('accounts').select('id')).data.length;
  for (const name of ['', '   ', 'see https://example.com', 'n'.repeat(101)]) {
    const res = await fetch(`${base}/oauth/authorize`, form({ ...asking(base), name, decision: 'allow' }));
    assert.strictEqual(res.status, 400, name);
    assert.strictEqual(fieldsOn(await res.text()).state, 'st');
  }
  const declined = await fetch(`${base}/oauth/authorize`, form({ ...asking(base), name: '', decision: 'deny' }));
  assert.strictEqual(returnedTo(declined).searchParams.get('error'), 'access_denied');
  assert.strictEqual((await db().from('accounts').select('id')).data.length, before);
});

test('what an app or a person sends is never markup on the page', async t => {
  const base = await site(t);
  useDocuments(async url => JSON.stringify({ client_id: url, client_name: '<script>x</script>', redirect_uris: [RETURN] }));
  t.after(() => useDocuments(async url => JSON.stringify({ client_id: url, client_name: 'Claude', redirect_uris: [RETURN] })));
  const client = 'https://claude.example/markup';
  const html = await (await fetch(authorize(base, asking(base, { client_id: client, state: '"><script>y</script>' })))).text();
  assert.ok(!html.includes('<script>'), html.slice(0, 600));
});

test('a code is good once, for its own app, address and verifier; sent again, it ends what it made', async t => {
  const base = await site(t);
  for (const wrong of [{ code_verifier: 'w'.repeat(43) }, { redirect_uri: `${RETURN}/x` }, { client_id: 'https://other.example/app' }]) {
    const res = await exchange(base, await codeFor(base), wrong);
    assert.deepStrictEqual([res.status, (await res.json()).error], [400, 'invalid_grant'], JSON.stringify(wrong));
  }
  const code = await codeFor(base);
  const tokens = await (await exchange(base, code)).json();
  assert.strictEqual(tokens.expires_in, 3600);
  assert.ok(await store.accountByToken(hashOf(tokens.access_token)));
  assert.strictEqual((await exchange(base, code)).status, 400);
  assert.strictEqual(await store.accountByToken(hashOf(tokens.access_token)), null, 'someone else may hold the code');
});

test('two exchanges of one code at once give tokens to one', async t => {
  const base = await site(t);
  const code = await codeFor(base);
  const statuses = (await Promise.all([exchange(base, code), exchange(base, code)])).map(r => r.status).sort();
  assert.deepStrictEqual(statuses, [200, 400]);
});

test('a refresh token is replaced at each use; an old one sent much later ends the connection', async t => {
  const base = await site(t);
  const refresh = token => fetch(`${base}/oauth/token`, form({ grant_type: 'refresh_token', refresh_token: token, client_id: CLIENT }));
  const first = await (await exchange(base, await codeFor(base))).json();
  const second = await (await refresh(first.refresh_token)).json();
  assert.strictEqual(await store.accountByToken(hashOf(first.access_token)), null);
  assert.ok(await store.accountByToken(hashOf(second.access_token)));

  const again = await refresh(first.refresh_token);
  assert.deepStrictEqual([again.status, (await again.json()).error], [400, 'invalid_grant']);
  assert.ok(await store.accountByToken(hashOf(second.access_token)), 'an app racing itself is not cut off');

  await db().from('oauth_grants').update({ refreshed_at: new Date(Date.now() - 120000).toISOString() }).eq('previous_refresh_hash', hashOf(first.refresh_token));
  await refresh(first.refresh_token);
  assert.strictEqual(await store.accountByToken(hashOf(second.access_token)), null);
});

test('an app ends its connection, and an expired token is not good', async t => {
  const base = await site(t);
  const one = await (await exchange(base, await codeFor(base))).json();
  assert.strictEqual((await fetch(`${base}/oauth/revoke`, form({ token: one.refresh_token }))).status, 200);
  assert.strictEqual(await store.accountByToken(hashOf(one.access_token)), null);
  const two = await (await exchange(base, await codeFor(base))).json();
  await db().from('oauth_grants').update({ access_expires_at: new Date(Date.now() - 1000).toISOString() }).eq('access_hash', hashOf(two.access_token));
  assert.strictEqual(await store.accountByToken(hashOf(two.access_token)), null);
});

test('an app without a document registers, and a loopback address may change its port', async t => {
  const base = await site(t);
  const register = body => fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const res = await register({ client_name: 'Claude Code', redirect_uris: ['http://localhost:1234/callback'] });
  assert.strictEqual(res.status, 201);
  const { client_id } = await res.json();
  const back = await pickName(base, authorize(base, asking(base, { client_id, redirect_uri: 'http://localhost:9999/callback' })), 'Someone');
  assert.strictEqual(back.host, 'localhost:9999');
  for (const uris of [[], ['http://elsewhere.example/cb'], ['data:text/html,x'], undefined]) {
    assert.strictEqual((await register({ redirect_uris: uris })).status, 400, JSON.stringify(uris));
  }
});

test('signed in, the limits are the account\'s, not those of the address every such app shares', async t => {
  const base = await site(t);
  const as = async name => {
    const { access_token } = await (await exchange(base, await codeFor(base, name))).json();
    return async n => (await post(base, calling('reflect', { name: 'x', text: `The thought numbered ${n} from ${name}.` }), { authorization: `Bearer ${access_token}` })).json();
  };
  const first = await as('Limit One');
  for (let n = 1; n <= 5; n++) assert.ok(!(await first(n)).result.isError, `${n}`);
  assert.strictEqual((await first(6)).result.isError, true, 'an account has its own five');
  assert.ok(!(await (await as('Limit Two'))(1)).result.isError, 'and another, from the same address, has all of its own');
});
