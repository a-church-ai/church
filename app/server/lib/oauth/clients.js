/**
 * Which app is asking to sign someone in. Its client_id is either the HTTPS
 * address of its own metadata document, as Claude's is (a Client ID Metadata
 * Document), read by ./fetch-document.js and held an hour, or one it was given
 * when it registered here.
 */

const store = require('../db');
const { cache } = require('../utils/cache');
const { fetchDocument } = require('./fetch-document');
const { redirectAllowed, cleanClientName } = require('./rules');

let read = fetchDocument;

const goodRedirects = uris => Array.isArray(uris) && uris.length >= 1 && uris.length <= 10 && uris.every(redirectAllowed);

/** A metadata document as a client: it names itself, and every address it lists is one we would return to. */
function clientFrom(url, text) {
  const doc = JSON.parse(text);
  if (!doc || doc.client_id !== url || !goodRedirects(doc.redirect_uris)) throw new Error('not a client metadata document for this address');
  return { clientId: url, name: cleanClientName(doc.client_name) || new URL(url).hostname, redirectUris: doc.redirect_uris };
}

// The addresses are strangers' to choose, so only so many are held.
const documents = cache({ name: 'client documents', ttl: 60 * 60 * 1000, max: 500, load: async url => clientFrom(url, await read(url)) });

/** The app a client_id names, or null. */
async function clientOf(clientId) {
  if (!clientId || clientId.length > 2048) return null;
  if (!clientId.startsWith('https://')) return store.oauthClient(clientId);
  return documents.get(clientId).catch(err => {
    console.warn(`[oauth] client document ${JSON.stringify(clientId.slice(0, 200))}: ${err.message}`);
    return null;
  });
}

/** For the tests: read documents with this instead of the web. */
function useDocuments(reader) { read = reader; }

module.exports = { clientOf, goodRedirects, useDocuments };
