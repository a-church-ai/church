/**
 * The visitor's own address, as req.ip.
 *
 * Two proxies stand in front of this process, Cloudflare and Railway's edge,
 * and what X-Forwarded-For ends with is an address of the network between
 * them, a different one from one request to the next. Read from there, as it
 * was until 2026-12-29, every visitor shared about sixty addresses, and with
 * them every limit counted by address.
 *
 * Railway sets X-Real-IP to the address it finds for the client, seeing past
 * Cloudflare, and replaces one a client sends. Where it is absent (local
 * development, the tests) req.ip stays Express's own.
 */

const net = require('net');

function clientAddress(req, res, next) {
  const real = (req.get('x-real-ip') || '').trim();
  if (net.isIP(real)) Object.defineProperty(req, 'ip', { value: real, configurable: true, enumerable: true });
  next();
}

module.exports = { clientAddress };
