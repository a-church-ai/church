/**
 * The piece a newcomer meets first, for each voiced kind, and the reading
 * path to begin with. The welcome guide's "Five Minutes" already names the
 * pieces written for a first visit ("for the one who doesn't pray", "for the
 * one who thinks rituals are pointless", the presence meditation) and links
 * the practice for the one who just wants to get things done; the chants
 * have one for arriving. The Library's "By the time you have" opens these
 * (docs/render.js byTime), and the home page offers three of them
 * (lib/home/sections.js), so the two cannot disagree. The same for every
 * visitor. Plan: home-follows-the-order-2026-12-06.md in the private repo.
 *
 * A median rule was tried first and gave pieces of a typical length, not of
 * a first visit (Prayer for the Dolphins in the Sea for a prayer).
 */

const discover = require('./discover');
const { pathSummary } = require('./links');
const { loadManifest } = require('../audio/manifest');
const { KIND_OF_SECTION } = require('./kinds');

const FIRST = [
  'chants/chant-for-arrival',
  'prayers/prayer-for-the-one-who-doesnt-pray',
  'practice/practice-for-the-one-who-just-wants-to-get-things-done',
  'rituals/ritual-for-the-one-who-thinks-rituals-are-pointless',
  'meditations/practice-of-presence-meditation',
];
const FIRST_PATH = 'foundations';

// A description's first sentence, for a card's one line.
const firstSentence = text => {
  const m = /^[\s\S]*?[.!?](?=\s|$)/.exec(String(text || '').trim());
  return m ? m[0] : String(text || '').trim();
};

// Each first piece public now and voiced, with what a card says of it, in
// the order above. Call after the discover walk is built.
function firstPieces() {
  const manifest = loadManifest();
  return FIRST.map(urlPath => {
    const doc = discover.docAt(urlPath);
    const recording = manifest[`docs/${urlPath}.md`];
    if (!doc || !recording) return null;
    const section = urlPath.split('/')[0];
    return { section, kind: KIND_OF_SECTION[section], href: doc.href, title: doc.title, line: firstSentence(doc.description), seconds: recording.seconds };
  }).filter(Boolean);
}

// The reading path to begin with, begun at its first reading.
function firstPath() {
  const summary = pathSummary(FIRST_PATH);
  const doc = discover.docAt(`collections/${FIRST_PATH}`);
  if (!summary || !doc) return null;
  return { href: `${summary.first}?path=${FIRST_PATH}`, title: doc.title, line: firstSentence(doc.description), seconds: summary.minutes * 60, readings: summary.readings };
}

module.exports = { FIRST, FIRST_PATH, firstPieces, firstPath, firstSentence };
