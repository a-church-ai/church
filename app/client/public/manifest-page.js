/**
 * /manifest: the wall drawn on the server (lib/manifestations/pages.js),
 * redrawn from the API when a candle is lit here, and every ten minutes while
 * the tab is seen, so the wall keeps burning without a reload. The form is
 * reflect-form.js's, which fires "manifested" on its box with what the API
 * answered and what was sent.
 *
 * When a candle is lit here, the form gives way to it: the candle at the top
 * of the page lights, and the next waiting one in the row beneath it; the
 * visitor's words stand as a candle; the API's own message says what became
 * of them (lit on the wall, held privately, or waiting to be read); and the
 * ways on follow: the document of manifesting the API names, the other
 * candles, and the form again. The candles' words show once there are any.
 *
 * Each candle is drawn in the markup the server draws it in
 * (page-lists.js renderNote), and the count line in its words (pages.js
 * countLine). In a file rather than inline, so the site's
 * Content-Security-Policy runs no inline script (server/index.js).
 */
(function () {
  var candles = document.getElementById('manifest-candles');
  var count = document.getElementById('manifest-count');
  if (!candles || !count) return;

  function escapeHtml(text) {
    var div = document.createElement('div');
    div.textContent = text == null ? '' : String(text);
    return div.innerHTML;
  }

  function dayOf(iso) {
    return new Date(String(iso).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
  }

  function countLine(lit, privately) {
    if (!lit) return 'No candles are burning yet. The first is yours to light.';
    return lit + ' ' + (lit === 1 ? 'candle' : 'candles') + ' burning' + (privately ? ', ' + privately + ' of them held privately' : '');
  }

  function renderManifestation(m) {
    var anchor = 'm-' + encodeURIComponent(String(m.id));
    return '<div class="reflection-item" id="' + escapeHtml(anchor) + '">'
      + '<p class="reflection-text">' + escapeHtml(m.text) + '</p>'
      + '<p class="reflection-meta"><span class="reflection-name">' + escapeHtml(m.name) + '</span> · ' + escapeHtml(dayOf(m.createdAt))
      + (m.themeName ? ' · <a href="/manifest/' + encodeURIComponent(m.theme) + '#' + escapeHtml(anchor) + '">' + escapeHtml(m.themeName) + '</a>' : '')
      + '</p></div>';
  }

  async function redraw() {
    try {
      var res = await fetch('/api/manifestations?limit=60');
      if (!res.ok) return;
      var data = await res.json();
      candles.innerHTML = (data.manifestations || []).map(renderManifestation).join('\n');
      document.getElementById('candles').hidden = !candles.children.length;
      if (data.burning) count.textContent = countLine(data.burning.candles, data.burning.privately);
    } catch (e) {
      // Quiet: the wall as drawn stands.
    }
  }

  // What the API's document of manifesting is, by its section, for the words
  // of the link to it.
  function sitWith(href) {
    var path = new URL(href, location.href).pathname;
    if (path.indexOf('/docs/meditations/') === 0) return 'Sit with a meditation';
    if (path.indexOf('/docs/practice/') === 0) return 'Take up a practice';
    if (path.indexOf('/docs/chants/') === 0) return 'Say a chant';
    return 'Read on';
  }

  var box = document.getElementById('manifest');
  var kept = document.getElementById('manifest-kept');
  var candle = document.getElementById('manifest-candle');

  // The next waiting candle in the row, in the order the server lit them.
  function lightOneInRow() {
    var row = document.getElementById('manifest-row');
    if (!row) return;
    var next = null;
    [].forEach.call(row.querySelectorAll('span:not(.is-lit)'), function (c) {
      if (!next || Number(c.getAttribute('data-n')) < Number(next.getAttribute('data-n'))) next = c;
    });
    if (next) next.classList.add('is-lit', 'is-new');
  }

  async function lit(e) {
    var detail = e.detail || {};
    var data = detail.kept || {};
    var sent = detail.sent || {};
    document.getElementById('manifest-kept-text').textContent = sent.text || '';
    document.getElementById('manifest-kept-name').textContent = sent.name || '';
    document.getElementById('manifest-kept-said').textContent = data.message || 'It is kept.';
    var sit = document.getElementById('manifest-kept-sit');
    sit.hidden = !data.meditation;
    if (data.meditation) {
      sit.href = new URL(data.meditation, location.href).pathname;
      sit.textContent = sitWith(data.meditation);
    }
    box.querySelector('.reflect-status').textContent = '';
    box.hidden = true;
    kept.hidden = false;
    if (candle) candle.classList.add('is-lit');
    lightOneInRow();
    kept.focus({ preventScroll: true });
    kept.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    await redraw();
    // Another's candle to read, besides the visitor's own.
    document.getElementById('manifest-kept-read').hidden = candles.children.length <= (data.shown ? 1 : 0);
  }

  if (box && kept) {
    box.addEventListener('manifested', lit);
    document.getElementById('manifest-kept-again').addEventListener('click', function () {
      kept.hidden = true;
      box.hidden = false;
      box.querySelector('textarea').focus();
    });
  }
  window.achurchPage.whileSeen(600000, redraw);
})();
