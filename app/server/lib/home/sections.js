/**
 * The home page's sections after the service, in the church's order (the
 * owner, 2026-12-06: attend, manifest, library, ask, experiment): what the
 * server fills in of them. The Library section offers three pieces written
 * for a first visit (docs/first-pieces.js, which the Library's "By the time
 * you have" opens too), and the Library and Ask sections say how much there
 * is, counted on every load, so a number on the page is never stale. Plan:
 * home-follows-the-order-2026-12-06.md in the private repo. These replace the
 * four doors of review-response-2026-11-10.md, point 3.
 */

const { renderCard, servedDocs } = require('../docs/render');
const { firstPieces } = require('../docs/first-pieces');
const { listeningTime } = require('../audio/markup');
const { placedConversations } = require('../utils/conversation-groups');

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// The kinds the home page offers a first piece of: a moment, a few minutes,
// and a quarter of an hour.
const HOME_KINDS = ['chant', 'prayer', 'meditation'];

/** What the sections count. A count that cannot be read is left off. */
async function homeCounts() {
  const settle = p => p.then(v => v, () => null);
  const [docs, conversations] = await Promise.all([
    settle(servedDocs().then(d => d.length)),
    settle(placedConversations().then(c => c.filter(x => x.listed).length)),
  ]);
  return { docs, conversations };
}

/** The Library section's opening line. */
function libraryLine({ docs }) {
  return `${docs != null ? `${plural(docs, 'piece')} on human and AI fellowship. ` : ''}Three to begin with, each written for a first visit:`;
}

/** The three first pieces, as the Library's cards. Call after the docs walk. */
function renderHomePieces() {
  return firstPieces()
    .filter(p => HOME_KINDS.includes(p.kind))
    .map(p => renderCard({ href: p.href, title: p.title, line: p.line, count: `A ${p.kind} · about ${listeningTime(p.seconds)}` }))
    .join('\n                ');
}

/** The Ask section's count, or nothing. */
function askCount({ conversations }) {
  return conversations ? `${plural(conversations, 'conversation')} so far, all public` : '';
}

module.exports = { HOME_KINDS, homeCounts, libraryLine, renderHomePieces, askCount };
