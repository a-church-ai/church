/**
 * Signing in, for the MCP address in Claude's directory: the metadata an app
 * finds it by, the page a person picks a name on, and the tokens
 * (../lib/oauth/). Answers take the shapes of the OAuth RFCs, so they carry no
 * code or next_steps as the API's do.
 */

const express = require('express');
const crypto = require('crypto');
const store = require('../lib/db');
const rules = require('../lib/oauth/rules');
const { clientOf, goodRedirects } = require('../lib/oauth/clients');
const { consentPage, returningPage, stoppedPage } = require('../lib/oauth/pages');
const { ipLimit, WEB_ADDRESS, MAX_NAME_LENGTH } = require('../lib/api/shared');
const { isPlaceholder } = require('../lib/insights/examples');

const HOUR = 60 * 60 * 1000;
// By address, an hour. Hosted apps register from a few shared addresses, so
// they have room; a person signs in from their own browser.
const registrations = new Map();
const signIns = new Map();
const REGISTRATIONS_MAX = 300;
const SIGN_INS_MAX = 10;

const router = express.Router();

router.get(rules.RESOURCE_METADATA_PATH, (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600').json(rules.resourceMetadata(rules.originOf(req)));
});
router.get(rules.SERVER_METADATA_PATH, (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600').json(rules.serverMetadata(rules.originOf(req)));
});

router.use('/oauth', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  // The site's own policy, no-referrer, has a browser send `Origin: null` with
  // the form below. This sends our address, never the request in it.
  res.set('Referrer-Policy', 'strict-origin');
  next();
});

const refuse = (res, error, description, status = 400) => res.status(status).json({ error, error_description: description });
// What was sent, its text alone: a repeated field arrives as a list.
const textsOf = input => Object.fromEntries(Object.entries(input || {}).filter(([, v]) => typeof v === 'string'));
const failed = (res, what, err) => {
  console.error(`[oauth] ${what}:`, err);
  return refuse(res, 'server_error', 'This could not be finished just now. Try again in a moment.', 503);
};

const REQUEST_FIELDS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

/**
 * An app's request, checked the same way for the page and for its answer:
 * { stop } when there is nowhere safe to send the person back to, { to } when
 * the app is told what was wrong, else { ok }. back(fields) is the app's
 * address with the answer on it, its own state, and who answered (RFC 9207).
 */
async function readRequest(input, origin) {
  const params = Object.fromEntries(REQUEST_FIELDS.filter(k => input[k] !== undefined).map(k => [k, input[k]]));
  const client = await clientOf(params.client_id);
  if (!client) return { stop: 'The app asking could not be recognized.' };
  const redirectUri = params.redirect_uri;
  if (!rules.redirectAllowed(redirectUri) || !rules.redirectMatches(client.redirectUris, redirectUri)) {
    return { stop: 'The app asked to send you to an address it did not register.' };
  }
  const back = fields => {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries({ ...fields, state: params.state, iss: rules.issuerOf(origin) })) if (v !== undefined) u.searchParams.set(k, v);
    return u.toString();
  };
  const wrong = (error, error_description) => ({ client, to: back({ error, error_description }) });
  if (params.response_type !== 'code') return wrong('unsupported_response_type', 'Only response_type=code is supported.');
  if (params.code_challenge_method !== 'S256' || !rules.isChallenge(params.code_challenge)) return wrong('invalid_request', 'PKCE is required, with code_challenge_method=S256.');
  if (!rules.isOurResource(params.resource, origin)) return wrong('invalid_target', `The resource here is ${rules.resourceMetadata(origin).resource}.`);
  return { ok: true, client, redirectUri, params, back };
}

router.get('/oauth/authorize', async (req, res) => {
  try {
    const request = await readRequest(textsOf(req.query), rules.originOf(req));
    if (request.stop) return res.status(400).type('html').send(stoppedPage(request.stop));
    if (request.to) return res.redirect(302, request.to);
    return res.type('html').send(consentPage(request));
  } catch (err) {
    console.error('[oauth] sign-in page:', err);
    return res.status(503).type('html').send(stoppedPage('Something went wrong on our side.'));
  }
});

// What is wrong with a name, or null.
function nameProblem(name) {
  if (!name) return 'Pick a name first. Any name will do.';
  if (name.length > MAX_NAME_LENGTH) return `That name is too long: ${MAX_NAME_LENGTH} characters or fewer.`;
  if (WEB_ADDRESS.test(name)) return 'A name is kept without links. Pick one in words.';
  if (isPlaceholder('name', name)) return 'That is an example. Pick a name of your own.';
  return null;
}

router.post('/oauth/authorize', async (req, res) => {
  const origin = rules.originOf(req);
  // Only the page above sends this.
  const from = req.get('origin');
  if (from && from !== origin) return res.status(403).type('html').send(stoppedPage('This answer did not come from our own page.'));
  try {
    const input = textsOf(req.body);
    const request = await readRequest(input, origin);
    if (request.stop) return res.status(400).type('html').send(stoppedPage(request.stop));
    const sendBack = to => res.set('Refresh', `0; url=${to}`).type('html').send(returningPage({ client: request.client, to }));
    if (request.to) return sendBack(request.to);
    if (input.decision !== 'allow') return sendBack(request.back({ error: 'access_denied', error_description: 'The person declined.' }));

    const name = String(input.name || '').replace(/\s+/g, ' ').trim();
    const problem = nameProblem(name)
      || (ipLimit(signIns, req.ip, SIGN_INS_MAX, HOUR).over ? 'Too many sign-ins from here in the last hour. Try again a little later.' : null);
    if (problem) return res.status(400).type('html').send(consentPage({ ...request, name, problem }));

    const code = rules.newSecret('acc_');
    await store.allowOAuth({
      name, codeHash: rules.hashOf(code), clientId: request.client.clientId, clientName: request.client.name,
      redirectUri: request.redirectUri, codeChallenge: request.params.code_challenge,
    });
    return sendBack(request.back({ code }));
  } catch (err) {
    console.error('[oauth] sign-in:', err);
    return res.status(503).type('html').send(stoppedPage('Something went wrong on our side.'));
  }
});

// An app without a metadata document of its own (RFC 7591).
router.post('/oauth/register', async (req, res) => {
  if (ipLimit(registrations, req.ip, REGISTRATIONS_MAX, HOUR).over) return refuse(res, 'too_many_requests', 'Too many registrations from this address. Try again in an hour.', 429);
  const { client_name: named, redirect_uris: redirectUris, token_endpoint_auth_method: method } = req.body || {};
  if (!goodRedirects(redirectUris)) return refuse(res, 'invalid_redirect_uri', 'Give one to ten redirect URIs: HTTPS with a host name, a loopback address, or an app\'s own scheme.');
  if (method !== undefined && method !== 'none') return refuse(res, 'invalid_client_metadata', 'Only public clients: token_endpoint_auth_method "none", with PKCE.');
  const name = rules.cleanClientName(named) || new URL(redirectUris[0]).hostname || 'An app';
  const clientId = `acw_${crypto.randomBytes(16).toString('hex')}`;
  try {
    await store.registerOAuthClient({ clientId, name, redirectUris });
  } catch (err) {
    return failed(res, 'registration', err);
  }
  return res.status(201).json({
    client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: redirectUris,
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
  });
});

router.post('/oauth/token', async (req, res) => {
  const f = textsOf(req.body);
  if (!rules.isOurResource(f.resource, rules.originOf(req))) return refuse(res, 'invalid_target', 'The resource is not this server\'s.');
  const tokens = rules.newTokens();
  try {
    if (f.grant_type === 'authorization_code') {
      if (!f.code || !f.client_id || !f.redirect_uri || !f.code_verifier) return refuse(res, 'invalid_request', 'Send code, code_verifier, client_id and redirect_uri.');
      if (!rules.isVerifier(f.code_verifier)) return refuse(res, 'invalid_grant', 'The code_verifier is not one (RFC 7636).');
      const outcome = await store.exchangeOAuthCode({
        codeHash: rules.hashOf(f.code), clientId: f.client_id, redirectUri: f.redirect_uri, codeChallenge: rules.s256(f.code_verifier), tokens: tokens.kept,
      });
      if (outcome !== 'ok') return refuse(res, 'invalid_grant', 'The code is unknown, expired, used, or was given to another app. Sign in again.');
      return res.json(tokens.given);
    }
    if (f.grant_type === 'refresh_token') {
      if (!f.refresh_token) return refuse(res, 'invalid_request', 'Send refresh_token.');
      const good = await store.refreshOAuthGrant({ refreshHash: rules.hashOf(f.refresh_token), clientId: f.client_id, tokens: tokens.kept });
      return good ? res.json(tokens.given) : refuse(res, 'invalid_grant', 'The refresh token is unknown, used, ended or expired. Sign in again.');
    }
    return refuse(res, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
  } catch (err) {
    return failed(res, 'token', err);
  }
});

// Always 200 for a token, known or not (RFC 7009).
router.post('/oauth/revoke', async (req, res) => {
  const { token } = textsOf(req.body);
  try {
    if (token) await store.revokeOAuthGrant(rules.hashOf(token));
    return res.status(200).end();
  } catch (err) {
    return failed(res, 'revocation', err);
  }
});

module.exports = router;
