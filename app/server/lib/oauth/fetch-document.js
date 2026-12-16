/**
 * Reading an app's metadata document, at the address its client_id names
 * (./clients.js). Every other fetch here goes to a host we picked
 * (../utils/fetch-public.js among them); this one goes where a stranger says, so it assumes the worst of it: HTTPS on its own
 * port, no redirects, at most MAX_BYTES and TIMEOUT_MS, and the address it
 * connects to is checked after the name is looked up, so a name that answers
 * with a private address reaches nothing. Throws for anything refused or failed.
 * Ported from ai-animal-house (src/lib/net/fetch-public-url.ts).
 */

const dns = require('dns');
const net = require('net');
const { Agent, fetch: undiciFetch } = require('undici');

const MAX_BYTES = 8192;
const TIMEOUT_MS = 5000;

const INTERNAL = new net.BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) INTERNAL.addSubnet(address, bits, 'ipv4');
// 6to4, Teredo and NAT64 addresses carry an IPv4 one inside.
for (const [address, bits] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32],
  ['64:ff9b::', 96], ['2002::', 16], ['2001::', 32],
]) INTERNAL.addSubnet(address, bits, 'ipv6');

function isInternalAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return INTERNAL.check(address, 'ipv4');
  if (family !== 6) return true;
  // Any IPv4-mapped form (::ffff:10.0.0.1 or ::ffff:a00:1) is checked as IPv4 by the list itself.
  return INTERNAL.check(address, 'ipv6');
}

// Look the name up, refuse it if any answer is internal, and connect to an
// answer that was checked.
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!addresses.length || addresses.some(a => isInternalAddress(a.address))) return callback(new Error(`${hostname} is at an internal address`));
    if (options.all) return callback(null, [addresses[0]]);
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

const dispatcher = new Agent({ connect: { lookup: publicLookup } });

function publicUrlAllowed(raw) {
  if (typeof raw !== 'string' || raw.length > 2048 || !URL.canParse(raw)) return false;
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.port !== '' || u.username || u.password) return false;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  // An address written out is never looked up, so it is checked here.
  if (net.isIP(host)) return !isInternalAddress(host);
  return host.includes('.') && !/\.(localhost|internal|local)$/.test(host);
}

async function fetchDocument(url) {
  if (!publicUrlAllowed(url)) throw new Error('not a public HTTPS address');
  const res = await undiciFetch(url, {
    redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS), dispatcher,
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new Error(`HTTP ${res.status}`);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error('too long');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

module.exports = { fetchDocument, publicUrlAllowed, isInternalAddress };
