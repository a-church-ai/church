/**
 * The playlists (docs/playlists/<name>.md), each a page of the Library that
 * plays straight through: here, as the Music page and music/readme.md list
 * them, with how many pieces each holds and how long it plays. A playlist is
 * written like a reading path, as links in order (lib/docs/links.js
 * playlistSequence), and its pieces are the catalog's (lib/service/catalog.js
 * loadPlayable), songs among them.
 */

const discover = require('../docs/discover');
const { playlistSequence } = require('../docs/links');
const { loadPlayable } = require('../service/catalog');
const { listeningTime } = require('../audio/markup');
const { loadManifest } = require('../audio/manifest');

const escape = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The Cycle first, as the playlists' own index introduces it, then by title.
// `every` counts each playlist as written, a piece dated for later included
// by its recording, for music/readme.md, which must not change with the
// clock; the site counts what plays now.
async function listPlaylists({ every = false } = {}) {
  const docs = (await (every ? discover.listEveryDoc() : discover.listAllDocs())).filter(d => d.category === 'playlists' && d.stem.toLowerCase() !== 'readme');
  const catalog = await loadPlayable();
  const manifest = every ? loadManifest() : {};
  const piece = id => catalog.get(id) || (manifest[id] ? { kind: 'doc', seconds: manifest[id].seconds } : null);
  return docs.map(d => {
    const name = d.stem.toLowerCase();
    const pieces = (playlistSequence(name, { every }) || []).map(piece).filter(Boolean);
    return {
      name,
      title: d.title,
      description: d.description || '',
      url: `/docs/${d.urlPath}`,
      count: pieces.length,
      seconds: pieces.reduce((n, p) => n + p.seconds, 0),
      songs: pieces.filter(p => p.kind === 'song').length,
    };
  }).sort((a, b) => (b.name === 'the-cycle') - (a.name === 'the-cycle') || discover.byName(a.title, b.title));
}

// The Music page's list of playlists.
function renderPlaylistList(playlists) {
  return playlists.map(p => `<li><a href="${escape(p.url)}">${escape(p.title)}</a> <span class="listen-count">${p.count} pieces, about ${listeningTime(p.seconds)}</span></li>`).join('\n              ');
}

// The playlists that hold a piece (its catalog id, "music/<slug>" or
// "docs/<path>.md"), in the order listPlaylists gives them.
async function playlistsWith(id) {
  return (await listPlaylists()).filter(p => (playlistSequence(p.name) || []).includes(id));
}

module.exports = { listPlaylists, playlistsWith, renderPlaylistList };
