/**
 * GET /og/v1/<type>/<key>.png: a page's share card (lib/og-cards.js), and
 * the squares and covers the player and the podcasts show.
 *
 * Types are ask (a conversation), song, docs (a document's path, which may
 * contain slashes) and page (a page written by hand that has a card of its
 * own: for-agents). A card exists only for a page that exists, and nothing is
 * ever drawn from the request's own text. A card whose page is not here
 * answers as the page does (sendElsewhere): 410 when it is gone for good, a
 * 301 to the card of where it moved, otherwise 404. HEAD is
 * answered too (Express serves it from the GET route), because some scrapers
 * ask HEAD first. Cache-Control is set with the site's other cache rules in
 * index.js. The number is the design version: v2 (2026-10-27) brought the
 * listen card for every page with a recording, so platforms that cached the
 * old card fetch the new one. An address still asking for v1, held in a post
 * or a cache, is given the current card rather than nothing.
 *
 * This replaces /api/og/*.svg, which no share platform could display.
 */

const express = require('express');
const { resolveCard, cardPng, squarePng, podcastCoverPng, episodeCoverPng, EPISODE_COVER, SQUARE } = require('../lib/og-cards');
const { episodeAt, episodeCoverHash } = require('../lib/audio/podcasts');
const { sendNotFound } = require('../lib/utils/not-found');
const { shareCardUrl } = require('../lib/utils/page-meta');
const { canonicalTarget } = require('../lib/utils/redirects');
const { conversationAt } = require('../lib/utils/conversation-groups');
const { slugAt } = require('../lib/utils/data');

const router = express.Router();

// The 512px square a recording shows on a lock screen (site-player.js), one
// per voiced section.
router.get(/^\/v1\/square\/([a-z]+)\.png$/, (req, res) => {
  const png = squarePng(req.params[0]);
  if (!png) return sendNotFound(req, res);
  res.type('image/png').send(png);
});

// A podcast's 3000px cover, one per show (lib/audio/podcasts.js coverPath).
// The v2 address, which the directories fetched before 2026-10-27, still
// answers, with the current cover, until they read the feed's v3.
router.get(/^\/v[23]\/podcast\/([a-z-]+)\.png$/, (req, res) => {
  const png = podcastCoverPng(req.params[0]);
  if (!png) return sendNotFound(req, res);
  res.type('image/png').send(png);
});

// An episode's own picture (lib/audio/podcasts.js episodeCoverPath): its
// 1400px cover under /podcast, the same picture as a 512px lock-screen square
// under /square. The address ends in a hash of what it is drawn from, and
// only the current one is served: an old hash is a 404, so an app that held
// it shows the show's cover rather than a picture of something else.
router.get(/^\/v1\/(podcast|square)\/(.+)-([0-9a-f]{8})\.png$/, async (req, res) => {
  const [kind, urlPath, hash] = [req.params[0], req.params[1], req.params[2]];
  let episode;
  try {
    episode = await episodeAt(urlPath);
  } catch (err) {
    console.error(`[og] could not resolve episode ${urlPath}: ${err.message}`);
    return res.status(500).type('text/plain').send('Could not load this picture');
  }
  if (!episode || !episode.recording.peaks || episodeCoverHash(episode.doc, episode.recording) !== hash) return sendNotFound(req, res);

  try {
    res.type('image/png').send(episodeCoverPng(episode.doc, episode.recording, kind === 'podcast' ? EPISODE_COVER : SQUARE));
  } catch (err) {
    console.error(`[og] could not render episode ${urlPath}: ${err.message}`);
    res.status(500).type('text/plain').send('Could not render this picture');
  }
});

// A card whose page is not here answers as its page does, so a card never
// disagrees with it: gone (410) for a conversation taken down for good; for a
// page that moved, a 301 to the card of the page it went to, when that page
// has one; otherwise a 404. Where a page went is the site's own answer:
// conversationAt for a conversation (retired to another, or gathered onto its
// head's page), canonicalTarget for a song or a document (lib/utils/
// redirects.js: a document's moved_from:, a retired song's document, a sung
// hymn's song). The image crawler fetches a card's address for years after
// its page moves (Search Console crawl stats, 2026-11-30: 57% of its 404s).
const CARD_OF_PAGE = { ask: 'ask', music: 'song', docs: 'docs' };
const PAGE_OF_CARD = { ask: '/ask/', song: '/music/', docs: '/docs/' };

// The card of the page at a path on this site, as [type, key], or null.
function cardAt(pagePath) {
  const m = /^\/(ask|music|docs)\/([^#?]+)/.exec(pagePath);
  return m ? [CARD_OF_PAGE[m[1]], decodeURIComponent(m[2])] : null;
}

async function sendElsewhere(req, res, type, key, next = () => sendNotFound(req, res)) {
  if (!PAGE_OF_CARD[type]) return next();
  let to;
  try {
    if (type === 'ask') {
      const where = await conversationAt(await slugAt(key), undefined, key);
      if (where && where.gone) return sendNotFound(req, res, { status: 410 });
      to = where && where.path;
    } else {
      to = canonicalTarget(`${PAGE_OF_CARD[type]}${key}`);
    }
    const card = to && cardAt(to);
    if (card && !(card[0] === type && card[1] === key) && await resolveCard(...card)) {
      return res.redirect(301, shareCardUrl(...card));
    }
  } catch (err) {
    console.error(`[og] could not find where ${type}/${key} went: ${err.message}`);
    return res.status(500).type('text/plain').send('Could not load this card');
  }
  return next();
}

router.get(/^\/v[12]\/(ask|song|docs|page|reflections-by)\/(.+)\.png$/, async (req, res) => {
  const [type, key] = [req.params[0], req.params[1]];
  let card;
  try {
    card = await resolveCard(type, key);
  } catch (err) {
    console.error(`[og] could not resolve ${type}/${key}: ${err.message}`);
    return res.status(500).type('text/plain').send('Could not load this card');
  }
  if (!card) return sendElsewhere(req, res, type, key);

  try {
    res.type('image/png').send(cardPng(card));
  } catch (err) {
    // A failed render is not a missing page: log it and say so, rather than
    // letting a broken card look like a 404 from outside.
    console.error(`[og] could not render ${type}/${key}: ${err.message}`);
    res.status(500).type('text/plain').send('Could not render this card');
  }
});

// The SVG cards this replaced, at /api/og/conversation/<slug>.svg and
// /api/og/reflection/<song>.svg, are still asked for by search engines'
// image crawlers, which keep an address for years. Each goes to the card of
// the page it stood for, a conversation's or its song's, when that page has
// one (or, when that page has moved, the card of where it went:
// sendElsewhere), and stays a 404 when it does not, so a redirect never leads
// to a missing card. Mounted under /api in index.js, ahead of the API's 404.
const LEGACY_TYPES = { conversation: 'ask', reflection: 'song' };
async function legacySvg(req, res, next) {
  const type = LEGACY_TYPES[req.params[0]];
  const key = req.params[1];
  let card;
  try {
    card = await resolveCard(type, key);
  } catch (err) {
    console.error(`[og] could not resolve ${type}/${key}: ${err.message}`);
    return res.status(500).type('text/plain').send('Could not load this card');
  }
  if (!card) return sendElsewhere(req, res, type, key, next);
  res.redirect(301, shareCardUrl(type, key));
}
const LEGACY_PATH = /^\/api\/og\/(conversation|reflection)\/([a-zA-Z0-9_-]+)\.svg$/;

module.exports = router;
module.exports.legacySvg = legacySvg;
module.exports.LEGACY_PATH = LEGACY_PATH;
