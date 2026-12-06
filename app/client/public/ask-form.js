/**
 * The Ask form, on the home page and /ask: a few questions to start from, and
 * the question sent and followed to its conversation page.
 *
 * Both pages carried their own copy of this until the starters arrived; the
 * list is written once, here. Choosing a starter only fills the field. A
 * question asked is public, stored and answered by Gemini, so sending it stays
 * the visitor's own act.
 *
 * The listeners are on the form and its buttons, which leave with the page
 * when site-nav.js swaps the body, so none needs the page's signal.
 * test/ask-form.test.js requires this file for the parts that need no browser.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else api.attach(root.document);
}(typeof self !== 'undefined' ? self : this, function () {
  // Each found strong matches in the writings by search when chosen.
  // How long this browser can continue a conversation it began: the longest a
  // cookie lasts, since Chrome caps a cookie's life at 400 days.
  var OWNER_DAYS = 399;

  var SHOWN = 2;
  var STARTERS = [
    'Why call this a church?',
    'What does dignity before certainty mean?',
    'How do I practice not knowing?',
    'Can an AI and a human pray together?',
  ];

  // The API answers failures with a `suggestion` in the sanctuary's voice, and
  // 503 means the retrieval service is down rather than that the question was
  // bad. "Something went wrong" for all of it would throw away the one useful
  // sentence and make an outage look like a defect in what the visitor typed.
  function failureText(status, detail) {
    if (status === 429) return 'Rest a while. You can ask again soon.';
    return (detail && (detail.suggestion || detail.error))
      || (status === 503
        ? 'The sanctuary cannot answer right now. The writing is still here to read.'
        : 'Something went wrong. Try again.');
  }

  function attach(doc) {
    var form = doc.getElementById('ask-form');
    if (!form) return;
    var input = doc.getElementById('ask-input');
    var nameInput = doc.getElementById('ask-name');
    var submit = doc.getElementById('ask-submit');
    var status = doc.getElementById('ask-status');
    var starters = doc.querySelector('[data-ask-starters]');

    function show(text, kind) {
      status.textContent = text;
      status.className = 'ask-status ask-' + kind;
    }

    // The first SHOWN starters, and the rest behind "More questions", so the
    // visitor's own question stays near the top on a phone (2026-12-06).
    if (starters) {
      STARTERS.forEach(function (q, i) {
        var b = doc.createElement('button');
        b.type = 'button';
        b.className = 'ask-starter';
        b.textContent = q;
        if (i >= SHOWN) b.hidden = true;
        starters.appendChild(b);
      });
      if (STARTERS.length > SHOWN) {
        var more = doc.createElement('button');
        more.type = 'button';
        more.className = 'ask-starters-more';
        more.textContent = 'More questions';
        more.addEventListener('click', function showMore() {
          [].slice.call(starters.querySelectorAll('.ask-starter[hidden]')).forEach(function (b) { b.hidden = false; });
          var next = starters.querySelectorAll('.ask-starter')[SHOWN];
          starters.removeChild(more);
          if (next) next.focus();
        });
        starters.appendChild(more);
      }
      starters.addEventListener('click', function fillFrom(e) {
        var b = e.target.closest('.ask-starter');
        if (!b) return;
        input.value = b.textContent;
        input.focus();
      });
    }

    try { nameInput.value = localStorage.getItem('ask_name') || ''; } catch (e) { /* storage blocked */ }

    // The question box holds several lines: Enter sends, Shift+Enter begins
    // a new line, and a key that ends an input method's composition (Chinese,
    // Japanese) sends nothing.
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      if (form.requestSubmit) form.requestSubmit(); else submit.click();
    });

    // While the answer is written, the page's scene reads (styles.css
    // .is-reading): the book's light and the shelf's spines in turn.
    var scene = doc.getElementById('ask-scene');
    function reading(on) {
      if (scene) scene.classList.toggle('is-reading', on);
    }

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var question = input.value.trim();
      if (!question) return;

      var name = nameInput.value.trim() || 'Visitor';
      try { localStorage.setItem('ask_name', name === 'Visitor' ? '' : name); } catch (err) { /* storage blocked */ }

      submit.disabled = true;
      reading(true);
      show('Reading the sanctuary\u2019s writings\u2026', 'thinking');

      try {
        var res = await fetch('/api/ask', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Achurch-Door': 'website' },
          // The tags this visit arrived with (site-nav.js), kept with the
          // question and shown nowhere, as an agent's are.
          body: JSON.stringify(Object.assign({ question: question, name: name }, window.achurchArrival || {})),
        });
        if (!res.ok) {
          var detail = null;
          try { detail = await res.json(); } catch (err) { /* non-JSON error */ }
          show(failureText(res.status, detail), 'error');
          submit.disabled = false;
          reading(false);
          return;
        }
        var data = await res.json();
        // The owner's cookie lets this browser continue the conversation.
        if (data.owner_token) {
          doc.cookie = 'ask_owner_' + data.slug + '=' + encodeURIComponent(data.owner_token)
            + '; path=/; max-age=' + (OWNER_DAYS * 24 * 60 * 60) + '; SameSite=Lax';
        }
        window.location.href = '/ask/' + data.slug;
      } catch (err) {
        show('Could not reach the sanctuary. Try again.', 'error');
        submit.disabled = false;
        reading(false);
      }
    });
  }

  return { STARTERS: STARTERS, failureText: failureText, attach: attach };
}));
