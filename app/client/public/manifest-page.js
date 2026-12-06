/**
 * /manifest: the wall drawn on the server (lib/manifestations/pages.js),
 * redrawn from the API when a candle is lit here, and every ten minutes while
 * the tab is seen, so the wall keeps burning without a reload. The form is
 * reflect-form.js's, which fires "manifested" on its box.
 *
 * Each candle is drawn in the markup the server draws it in
 * (page-lists.js renderNote), and the count line in its words (pages.js
 * countLine), a link to the candles, or to the form while none burns
 * (pages.js FIRST_CANDLE). In a file rather than inline, so the site's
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
      var items = data.manifestations || [];
      candles.innerHTML = items.length ? items.map(renderManifestation).join('\n') : '<p>The first candle is yours to light.</p>';
      if (data.burning) {
        count.textContent = countLine(data.burning.candles, data.burning.privately);
        count.setAttribute('href', data.burning.candles ? '#candles' : '#manifest');
      }
    } catch (e) {
      // Quiet: the wall as drawn stands.
    }
  }

  var box = document.getElementById('manifest');
  if (box) box.addEventListener('manifested', redraw);
  window.achurchPage.whileSeen(600000, redraw);
})();
