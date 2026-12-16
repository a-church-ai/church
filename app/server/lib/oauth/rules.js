/**
 * Signing in, the pure half: addresses, metadata, tokens and redirect rules.
 *
 * The MCP address in Claude's directory (/mcp/directory, ../../mcp/) lets a
 * person sign in by picking a name, so that what they make public has an
 * account behind it, as the directory asks. This is the small OAuth 2.1
 * server behind that: PKCE (S256), client metadata documents first and
 * registration for apps without one, refresh tokens that are replaced at each
 * use. The database half is in SQL (supabase/migrations/
 * 20261216000000_accounts_and_sign_in.sql), the routes in ../../routes/oauth.js.
 * The rules are ported from ai-animal-house (src/lib/auth/oauth.ts), which
 * ported them from site-monitor; both are published in Claude's directory.
 * Plan: claude-directory-sign-in-2026-12-16.md in the private repo.
 *
 * Everything is named for /mcp/directory alone. The issuer is /oauth, not the
 * bare origin, so its metadata is at /.well-known/oauth-authorization-server/
 * oauth and the paths a client of /mcp would look at stay a 404: nothing can
 * read them as /mcp asking for a sign-in.
 */

const crypto = require('crypto');
const { SITE_URL } = require('../docs/links');

const DIRECTORY_PATH = '/mcp/directory';
const RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${DIRECTORY_PATH}`;
const SERVER_METADATA_PATH = '/.well-known/oauth-authorization-server/oauth';
const SCOPE = 'publish';

const ACCESS_SECONDS = 3600;
// A refresh token unused this long ends the connection.
const REFRESH_DAYS = 90;

// The origin clients see: production's, or the local server a request came
// to. Never an arbitrary Host header.
function originOf(req) {
  const host = String(req.get('host') || '');
  return /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host) ? `http://${host}` : SITE_URL;
}

const resourceOf = origin => `${origin}${DIRECTORY_PATH}`;
const issuerOf = origin => `${origin}/oauth`;

// ---- tokens -------------------------------------------------------------------

const newSecret = prefix => `${prefix}${crypto.randomBytes(32).toString('hex')}`;
const hashOf = secret => crypto.createHash('sha256').update(secret).digest('hex');
const s256 = verifier => crypto.createHash('sha256').update(verifier).digest('base64url');
const isVerifier = v => /^[A-Za-z0-9\-._~]{43,128}$/.test(v || '');
const isChallenge = v => /^[A-Za-z0-9_-]{43}$/.test(v || '');

/** A connection's tokens: what the app is given, and the hashes that are kept. */
function newTokens(now = Date.now()) {
  const access = newSecret('aca_');
  const refresh = newSecret('acr_');
  return {
    given: { access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: SCOPE },
    kept: {
      accessHash: hashOf(access),
      accessExpiresAt: new Date(now + ACCESS_SECONDS * 1000).toISOString(),
      refreshHash: hashOf(refresh),
      refreshExpiresAt: new Date(now + REFRESH_DAYS * 86400000).toISOString(),
    },
  };
}

// ---- metadata -----------------------------------------------------------------

/** What /mcp/directory says about itself (RFC 9728). */
function resourceMetadata(origin) {
  return {
    resource: resourceOf(origin),
    resource_name: 'aChurch.ai',
    authorization_servers: [issuerOf(origin)],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_documentation: `${origin}/docs/mcp`,
    resource_policy_uri: `${origin}/privacy`,
    resource_tos_uri: `${origin}/terms`,
  };
}

/**
 * What the sign-in says about itself (RFC 8414). Claude uses its own metadata
 * document as its client_id only when client_id_metadata_document_supported
 * and the auth method `none` are both here.
 */
function serverMetadata(origin) {
  const at = issuerOf(origin);
  return {
    issuer: at,
    authorization_endpoint: `${at}/authorize`,
    token_endpoint: `${at}/token`,
    registration_endpoint: `${at}/register`,
    revocation_endpoint: `${at}/revoke`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${origin}/docs/mcp`,
  };
}

/** The WWW-Authenticate of a 401: what makes Claude open the sign-in. */
function signInChallenge(origin, error) {
  return `Bearer ${error ? `error="${error}", ` : ''}resource_metadata="${origin}${RESOURCE_METADATA_PATH}", scope="${SCOPE}"`;
}

/** Whether a `resource` sent (RFC 8707) is this one. Not sent, it is. */
function isOurResource(raw, origin) {
  if (raw === undefined || raw === '') return true;
  if (!URL.canParse(raw)) return false;
  const u = new URL(raw);
  return !u.hash && !u.search && `${u.origin}${u.pathname.replace(/\/+$/, '')}` === resourceOf(origin);
}

// ---- where an app may be sent back to --------------------------------------------

const isLoopback = u => u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
// Schemes that are never an app's own: the web's, and those that run, read or
// send something in a browser.
const NOT_AN_APPS = new Set(['http:', 'https:', 'javascript:', 'data:', 'file:', 'blob:', 'about:', 'filesystem:', 'vbscript:', 'ftp:', 'ws:', 'wss:', 'mailto:', 'tel:', 'sms:', 'chrome:', 'view-source:']);
const isAppScheme = u => /^[a-z][a-z0-9+.-]{2,63}:$/.test(u.protocol) && !NOT_AN_APPS.has(u.protocol);

/** HTTPS with a host name, a loopback address, or an app's own scheme (RFC 8252). */
function redirectAllowed(raw) {
  if (typeof raw !== 'string' || raw.length > 2048 || !URL.canParse(raw)) return false;
  const u = new URL(raw);
  if (u.hash || u.username || u.password) return false;
  return isLoopback(u) || isAppScheme(u) || (u.protocol === 'https:' && u.hostname.includes('.') && !/^[\d.]+$/.test(u.hostname));
}

/** The address asked for against those registered: exact, but for a loopback address's port, which an app picks as it runs. */
function redirectMatches(registered, asked) {
  if (registered.includes(asked)) return true;
  if (!URL.canParse(asked)) return false;
  const a = new URL(asked);
  return isLoopback(a) && registered.some(r => {
    if (!URL.canParse(r)) return false;
    const u = new URL(r);
    return isLoopback(u) && u.hostname === a.hostname && u.pathname === a.pathname && u.search === a.search;
  });
}

/** Where the consent page says it returns to: a host, or an app on this computer. */
function returnsTo(redirect) {
  const u = new URL(redirect);
  return u.protocol === 'https:' ? u.host : 'an app on this device';
}

/** An app's name as it gives it: printable, at most 100 characters. */
const cleanClientName = s => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) : '');

module.exports = {
  DIRECTORY_PATH, RESOURCE_METADATA_PATH, SERVER_METADATA_PATH,
  originOf, issuerOf, newSecret, hashOf, s256, isVerifier, isChallenge, newTokens,
  resourceMetadata, serverMetadata, signInChallenge, isOurResource,
  redirectAllowed, redirectMatches, returnsTo, cleanClientName,
};
