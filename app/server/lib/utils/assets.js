/**
 * The site's own scripts and stylesheet, each asked for by a version taken
 * from its contents: /site-player.js?v=1a2b3c4d.
 *
 * Two reasons. A browser never keeps last deploy's script under this deploy's
 * HTML, and a versioned file can be cached for a year (index.js), since a new
 * version is a new URL. And the pages now change in place (site-nav.js): a
 * document that lives for a whole visit must not run one deploy's scripts
 * against another's markup. BUILD, a hash of every version, goes in each page
 * as <meta name="assets">; site-nav.js loads a page fully, rather than in
 * place, when that meta differs from its own.
 *
 * A file's version is recomputed when its modification time changes, so a
 * running development server picks up an edit without a restart.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
// The browser bar's colour in each theme, kept where the theme is.
const { BAR } = require('../../../client/public/theme');

const PUBLIC_DIR = path.join(__dirname, '../../../client/public');
const VERSIONED = ['styles.css', 'theme.js', 'site-nav.js', 'site-player.js', 'service.js', 'docs-nav.js', 'docs-filter.js', 'site-search.js', 'answer-format.js', 'ask-form.js', 'reflect-form.js', 'video.js', 'visits.js', 'webmcp.js', 'home.js', 'ask-page.js', 'conversation-page.js', 'for-agents-page.js', 'song-page.js', 'manifest-page.js'];

const known = new Map();

function versionOf(name) {
  const file = path.join(PUBLIC_DIR, name);
  const mtime = fs.statSync(file).mtimeMs;
  const hit = known.get(name);
  if (hit && hit.mtime === mtime) return hit.version;
  const version = crypto.hash('sha256', fs.readFileSync(file)).slice(0, 8);
  known.set(name, { mtime, version });
  return version;
}

function assetUrl(name) {
  return `/${name}?v=${versionOf(name)}`;
}

function build() {
  return crypto.hash('sha256', VERSIONED.map(versionOf).join()).slice(0, 12);
}

// Unversioned references in hand-authored HTML (href="/styles.css",
// src="/answer-format.js") become versioned ones.
function versionAssets(html) {
  return html.replace(/\b(href|src)="\/([\w-]+\.(?:css|js))"/g, (match, attr, name) =>
    (VERSIONED.includes(name) ? `${attr}="${assetUrl(name)}"` : match));
}

// What every page's head carries, whichever shell drew it: the browser's bar
// colour for each theme (the family standard's dual theme-color), theme.js
// (blocking and tiny, so the page never paints in the wrong theme), the build,
// site-nav.js (blocking, small, so a page's own inline scripts can already use
// window.achurchPage), site-player.js (deferred), visits.js (deferred, after
// the player whose achurch:listen it hears) and webmcp.js (deferred: the MCP
// server's tools for an agent in this browser, server/lib/webmcp.js).
function shellHead() {
  return `<meta name="theme-color" content="${BAR.light}" media="(prefers-color-scheme: light)">
    <meta name="theme-color" content="${BAR.dark}" media="(prefers-color-scheme: dark)">
    <script src="${assetUrl('theme.js')}"></script>
    <meta name="assets" content="${build()}">
    <script src="${assetUrl('site-nav.js')}"></script>
    <script src="${assetUrl('site-player.js')}" defer></script>
    <script src="${assetUrl('service.js')}" defer></script>
    <script src="${assetUrl('visits.js')}" defer></script>
    <script src="${assetUrl('webmcp.js')}" defer></script>
    <script src="https://e.achurch.ai/b/H71VuNpB.js" integrity="sha384-HhfERoW+TkFLuHyFvFn78cEpM34BQQY15+AtaLFy59Lys8K9lmZspSu9FM3swWnv" crossorigin="anonymous" defer></script>`;
}

module.exports = { assetUrl, versionOf, versionAssets, shellHead, build, VERSIONED };
