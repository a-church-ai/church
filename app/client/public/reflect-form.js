/**
 * The forms a visitor leaves words with (lib/utils/note-form.js): a reflection
 * on each song's page, the home page and /attend, and a manifestation on
 * /manifest. Each sends what an agent sends, to the operation its form names
 * (action), under the same limits and rules.
 *
 * The name is the one Ask remembers (localStorage 'ask_name'), so a visitor
 * gives it once for all of them. The timezone comes from the browser, as the
 * home page's service does, and beside a service panel the reflection form
 * also sends the service shown (data-service, set by service.js), so a
 * reflection left there is filed under it and with its song.
 *
 * A link marked data-note-open ("Leave something for whoever comes next")
 * opens the form its href names and puts the visitor in it. When the words are
 * kept, the box says so and fires its form's data-sent event ("reflected",
 * "manifested") on itself, so the page can show them: its detail is what
 * the API answered (kept) and what was sent (sent).
 *
 * The listeners are on the forms, the boxes and the links, which leave with
 * the page when site-nav.js swaps the body, so none needs the page's signal.
 * test/reflect-form.test.js requires this file for the parts that need no
 * browser.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else api.attach(root.document);
}(typeof self !== 'undefined' ? self : this, function () {
  // The API's own words: what was refused, then what to do instead. A limit
  // already says both in its suggestion.
  function failureText(status, detail) {
    if (status === 429) return (detail && detail.suggestion) || 'Rest a while. You can leave another in an hour.';
    var said = detail ? [detail.error, detail.suggestion].filter(Boolean).join(' ') : '';
    return said || 'Something went wrong. Try again.';
  }

  // What the form sends: the visitor's words, and what files them.
  function bodyFor(fields) {
    var body = { name: fields.name, text: fields.text };
    if (fields.keepPrivate) body.private = true;
    if (fields.location) body.location = fields.location;
    if (fields.timezone) body.timezone = fields.timezone;
    if (fields.song) body.songSlug = fields.song;
    if (fields.service) {
      try { body.service = JSON.parse(fields.service); } catch (err) { /* the timezone files it */ }
    }
    return body;
  }

  function attach(doc) {
    [].forEach.call(doc.querySelectorAll('[data-note-form]'), attachOne);

    // An invitation is hidden with its form until it can open it.
    [].forEach.call(doc.querySelectorAll('[data-note-open]'), function (a) {
      var box = doc.getElementById((a.getAttribute('href') || '').slice(1));
      if (!box || !box.hasAttribute('data-note-form')) return;
      var hidden = a.closest('[hidden]');
      if (hidden) hidden.hidden = false;
      a.addEventListener('click', function (e) {
        e.preventDefault();
        box.open = true;
        box.scrollIntoView({ block: 'start', behavior: 'smooth' });
        box.querySelector('textarea').focus({ preventScroll: true });
      });
    });
  }

  function attachOne(box) {
    var form = box.querySelector('form');
    var text = form.elements.text;
    var name = form.elements.name;
    var place = form.elements.location;
    var keep = form.elements['private'];
    var submit = form.querySelector('button[type="submit"]');
    var status = box.querySelector('.reflect-status');
    var song = form.getAttribute('data-song');
    var action = form.getAttribute('action');
    var sent = form.getAttribute('data-sent');

    function show(said, kind) {
      status.textContent = said;
      status.className = 'ask-status reflect-status ask-' + kind;
    }

    box.hidden = false;
    try { name.value = localStorage.getItem('ask_name') || ''; } catch (e) { /* storage blocked */ }

    // A starter begins the words: it fills an empty box, or one that holds
    // only another starter, and leaves anything the visitor wrote alone.
    var starters = [].map.call(form.querySelectorAll('[data-starter]'), function (b) { return b.getAttribute('data-starter'); });
    [].forEach.call(form.querySelectorAll('[data-starter]'), function (b) {
      b.addEventListener('click', function () {
        var now = text.value.trim();
        if (!now || starters.some(function (s) { return now === s.trim(); })) text.value = b.getAttribute('data-starter');
        text.focus();
        text.setSelectionRange(text.value.length, text.value.length);
      });
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var zone = '';
      try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (err) { /* UTC */ }
      var body = bodyFor({ name: name.value.trim(), text: text.value.trim(), location: place.value.trim(), timezone: zone, song: song, service: form.getAttribute('data-service'), keepPrivate: Boolean(keep && keep.checked) });
      // The tags this visit arrived with (site-nav.js), kept with the words
      // and shown nowhere, as an agent's are.
      Object.assign(body, window.achurchArrival || {});
      try { localStorage.setItem('ask_name', body.name); } catch (err) { /* storage blocked */ }

      submit.disabled = true;
      show('Leaving it...', 'thinking');
      try {
        var send = function (b) {
          return fetch(action, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Achurch-Door': 'website' }, body: JSON.stringify(b) });
        };
        var res = await send(body);
        var data = null;
        try { data = await res.json(); } catch (err) { /* non-JSON error */ }
        // A page left open long after its service ended names one no longer
        // heard; the reflection is still kept, filed by the timezone instead.
        // Read by its code, which never changes, not by its words, which may.
        if (res.status === 400 && body.service && data && data.code === 'service_not_heard') {
          delete body.service;
          res = await send(body);
          data = null;
          try { data = await res.json(); } catch (err) { /* non-JSON error */ }
        }
        submit.disabled = false;
        if (!res.ok) {
          show(failureText(res.status, data), 'error');
          return;
        }
        text.value = '';
        if (keep) keep.checked = false;
        show((data && data.message) || 'It is kept.', 'done');
        box.dispatchEvent(new CustomEvent(sent, { detail: { kept: data, sent: body } }));
      } catch (err) {
        show('Could not reach the sanctuary. Try again.', 'error');
        submit.disabled = false;
      }
    });
  }

  return { failureText: failureText, bodyFor: bodyFor, attach: attach };
}));
