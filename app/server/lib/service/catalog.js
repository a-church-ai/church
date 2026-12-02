/**
 * Everything that plays, and what a service can hold of it: every voiced
 * chant, practice, prayer and ritual, and every song with its audio, with what
 * the planner, the rules and the playlists need to know about each. Every
 * piece can be played, so a service and a playlist play whole.
 *
 * Built once per process from sources that change only by deploy: the docs
 * index (titles, summaries), the audio manifest (what is voiced, how long,
 * which recording), the song catalog and the songs' audio (audio/songs.json,
 * from scripts/song-audio.js), and the shortlist of the writing nearest each
 * song in meaning (music/companions.json), which tells the planner what goes
 * with what. Ids are repository paths: docs/prayers/x.md, music/<slug>.
 */

const discover = require('../docs/discover');
const { loadManifest, songRecordingFor } = require('../audio/manifest');
const { loadCatalog, loadCompanions } = require('../utils/data');
const { companionMeta, parseHours, parseDays, parseOccasions } = require('../music/companions');
const { songDescription } = require('../music/song-content');
const { fits } = require('./rules');
const { kindOfDoc } = require('../docs/kinds');

// How many of a song's nearest pieces the planner is shown.
const NEAR = 4;

let playable = null;
let cached = null;
// The public documents the two caches were built from (discover.js
// publicationKey): a dated piece joins the services when it goes public.
let builtFor = null;
const stale = () => builtFor !== discover.publicationKey();

// Every piece that plays, the playlists' catalog (docs/playlists/), by id.
async function loadPlayable() {
  await discover.listAllDocs();
  if (playable && !stale()) return playable;
  builtFor = discover.publicationKey();
  cached = null;
  const manifest = loadManifest();
  const entries = new Map();

  for (const doc of await discover.listAllDocs()) {
    const kind = kindOfDoc(doc.category, doc.title);
    const id = `docs/${doc.docsRelPath}`;
    const recording = manifest[id];
    if (!kind || !recording) continue;
    const meta = await companionMeta(id);
    entries.set(id, {
      id,
      kind,
      title: doc.title,
      summary: doc.description || '',
      seconds: recording.seconds,
      hours: meta ? meta.hours : null,
      days: meta ? meta.days : null,
      occasions: meta ? meta.occasions : null,
      url: `/docs/${doc.urlPath}`,
      urlPath: doc.urlPath,
      category: doc.category,
      contributedBy: doc.contributedBy || null,
      recording,
    });
  }

  const shortlists = (await loadCompanions()).songs || {};
  for (const song of await loadCatalog()) {
    const recording = songRecordingFor(song.slug);
    if (!recording) continue;
    const id = `music/${song.slug}`;
    entries.set(id, {
      id,
      kind: 'song',
      slug: song.slug,
      title: song.title,
      summary: await songDescription(song),
      seconds: recording.seconds,
      hours: parseHours(song.hours),
      days: parseDays(song.days),
      occasions: parseOccasions(song.occasions),
      url: `/music/${song.slug}`,
      contributedBy: song.contributedBy || null,
      recording,
      near: (shortlists[song.slug] || []).map(c => c.path).filter(path => entries.has(path)).slice(0, NEAR),
    });
  }

  playable = entries;
  return playable;
}

// What a service can hold: what plays, less what can never fit a service (a
// 37-minute prayer), which a playlist can still hold.
async function loadServiceCatalog() {
  const pieces = await loadPlayable();
  if (cached) return cached;
  const entries = new Map(pieces);
  const all = [...entries.values()];
  for (const entry of all) if (!fits(entry, all)) entries.delete(entry.id);
  cached = entries;
  return cached;
}

module.exports = { loadServiceCatalog, loadPlayable };
