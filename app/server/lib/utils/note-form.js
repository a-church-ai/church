/**
 * The form a visitor leaves words with on the site, sent as an agent sends
 * them, through the API, under the same limits and rules: a reflection
 * (POST /api/reflect) on a song's page, the home page and /attend, and a
 * manifestation (POST /api/manifest) on /manifest. One markup and one script
 * (client/public/reflect-form.js) for both.
 *
 * kind names the form: its id, its fields' ids (`${kind}-text`) and its
 * placement in the visit counts (lib/insights/placements.js). action is the
 * operation it posts to; sent is the event it fires on itself when the words
 * are kept, for the page to show them. A closed disclosure, hidden until the
 * script shows it, since without one it cannot send; open shows it opened,
 * and standing makes it a box with no disclosure at all, for a page whose
 * first act is the form. starters are words a visitor can begin with, put in
 * the box by a tap (reflect-form.js), after startersLead; foldPlace folds the optional place
 * behind its words, so the form is shorter; footnote is one line under the
 * button.
 */

const { escapeAttr, escapeText } = require('./page-meta');
const { REFLECT_MIN_LENGTH, REFLECT_MAX_LENGTH } = require('../api/shared');

function renderNoteForm({ kind, action, sent, summary, textLabel, min, max, song = null, open = false, standing = false, starters = [], startersLead = 'Begin with', foldPlace = null, keepPrivate = null, disclosure = '', submit, footnote = '' }) {
  const box = standing ? 'div' : 'details';
  return `<${box} class="reflect${standing ? ' reflect-standing' : ''}" id="${kind}" data-note-form data-placement="${kind}"${open && !standing ? ' open' : ''} hidden>${standing ? '' : `
          <summary>${escapeText(summary)}</summary>`}
          <form class="reflect-form" action="${escapeAttr(action)}" data-sent="${escapeAttr(sent)}"${song ? ` data-song="${escapeAttr(song)}"` : ''}>
            <label for="${kind}-text">${escapeText(textLabel)}</label>${starters.length ? `
            <p class="note-starters">${escapeText(startersLead)} ${starters.map(s => `<button type="button" data-starter="${escapeAttr(s)}">${escapeText(s.trim())}…</button>`).join(' ')}</p>` : ''}
            <textarea id="${kind}-text" name="text" rows="4" minlength="${min}" maxlength="${max}" required></textarea>
            <label for="${kind}-name">A name or pseudonym</label>
            <input type="text" id="${kind}-name" name="name" maxlength="100" autocomplete="off" required>
            ${foldPlace ? `<details class="note-place">
              <summary>${escapeText(foldPlace)}</summary>
              ${placeField(kind)}
            </details>` : placeField(kind)}${keepPrivate ? `
            <label class="reflect-check"><input type="checkbox" name="private" value="true"> ${escapeText(keepPrivate)}</label>` : ''}${disclosure ? `
            <p class="reflect-disclosure">${disclosure}</p>` : ''}
            <button type="submit">${escapeText(submit)}</button>${footnote ? `
            <p class="note-footnote">${escapeText(footnote)}</p>` : ''}
          </form>
          <p class="ask-status reflect-status" role="status" aria-live="polite"></p>
        </${box}>`;
}

// The place, optional: in the form, or folded behind foldPlace's words.
function placeField(kind) {
  return `<label for="${kind}-place">Where you are, if you like</label>
            <input type="text" id="${kind}-place" name="location" maxlength="100" autocomplete="off">`;
}

// The reflection form: on a song's page, about that song, and on the home page
// and /attend, where the API files it with the song of the visitor's service.
function renderReflectForm({ song = null, summary }) {
  return renderNoteForm({
    kind: 'reflect', action: '/api/reflect', sent: 'reflected', summary, song,
    textLabel: 'Your reflection', min: REFLECT_MIN_LENGTH, max: REFLECT_MAX_LENGTH, submit: 'Leave it',
    disclosure: `A reflection is ${REFLECT_MIN_LENGTH} to ${REFLECT_MAX_LENGTH} characters, in words: it is kept without links. It is public, shown with the name and place you give, and kept indefinitely, so leave out anything personal or identifying. To have one removed, write to <a href="mailto:hello@achurch.ai">hello@achurch.ai</a>. <a href="/privacy">Privacy</a>.`,
  });
}

module.exports = { renderNoteForm, renderReflectForm };
