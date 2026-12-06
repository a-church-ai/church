/**
 * The service of the visitor's hour, wherever the site shows it.
 *
 * - A service panel ([data-service-panel]: the home page's, and /attend's
 *   fuller one) draws the service from /service.json into the player's box
 *   (lib/audio/markup.js renderServiceListen) and keeps it current: a new
 *   slot, or a plan made since, comes in once the one begun has been heard
 *   through or closed. Until then the panel shows the service the player
 *   holds, playing or paused, and says that the new one has begun.
 *   It reads /service.json again when the slot ends, when the tab comes back
 *   into view and every ten minutes while it is seen; never while hidden.
 * - A door ([data-service-door]: the line and the card on every document and
 *   conversation, lib/audio/markup.js renderServiceDoor) names the service of
 *   the hour and leads to /attend, or to what is already playing.
 *
 * One fetch serves both, held for a minute: pages change in place
 * (site-nav.js), so moving between documents does not fetch it again. Every
 * timer belongs to the page that started it (window.achurchPage).
 */
(function (root) {
  'use strict';

  const KINDS = { song: 'Song', chant: 'Chant', practice: 'Practice', meditation: 'Meditation', prayer: 'Prayer', ritual: 'Ritual', blessing: 'Blessing' };
  // As the player's own clock reads (site-player.js), so the two agree.
  const clock = seconds => {
    const s = Math.max(0, Math.floor(seconds));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  const pathOf = url => { try { return new URL(url, location.href).pathname; } catch (e) { return url; } };

  // The visitor's own clock decides which service they attend. The browser's
  // timezone goes with each request and is kept in the access log; without one, the
  // service is UTC's, and the page says so.
  let timezone = '';
  try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* none */ }
  const zone = timezone ? '?timezone=' + encodeURIComponent(timezone) : '';

  const HELD = 60 * 1000;
  let held = null;
  function load(fresh) {
    if (!fresh && held && Date.now() - held.at < HELD) return held.promise;
    const promise = fetch('/service.json' + zone)
      .then(res => (res.ok ? res.json() : null))
      .catch(() => null);
    held = { at: Date.now(), promise };
    return promise;
  }

  // The service of a moment already past (/service.json's `at`): one begun
  // before its slot ended, still being heard. Held for a minute, by moment.
  const heldAt = new Map();
  function loadAt(at) {
    const hit = heldAt.get(at);
    if (hit && Date.now() - hit.at < HELD) return hit.promise;
    const promise = fetch('/service.json' + (zone ? zone + '&' : '?') + 'at=' + encodeURIComponent(at))
      .then(res => (res.ok ? res.json() : null))
      .catch(() => null);
    heldAt.set(at, { at: Date.now(), promise });
    return promise;
  }

  const queueName = service => 'service:' + service.date + ':' + service.slot;
  // A moment inside the service a queue's name names: a minute after it
  // began, by the clock it was served on (the visitor's own, or UTC's where
  // the service was UTC's).
  function momentOf(name, utc) {
    const m = /^service:(\d{4})-(\d{2})-(\d{2}):(\d{2}):00/.exec(name || '');
    if (!m) return null;
    const [y, mo, d, h] = m.slice(1).map(Number);
    return new Date(utc ? Date.UTC(y, mo - 1, d, h, 1) : new Date(y, mo - 1, d, h, 1).getTime()).toISOString();
  }
  // What a panel shows, so a fresh read can tell whether it is another service.
  const keyOf = service => [service.date, service.slot, service.mode, service.parts.map(p => p.url).join(' ')].join('|');
  const SERVICE_PAGE = '/attend';

  // The line a person gives their agent to send it to this service: the
  // `send` door (entry-points.js), trigger=human for who began the visit, and
  // the visitor's own timezone where it is known, so the agent arrives at the
  // same hour. Without one it keeps the placeholder, for the agent to fill.
  // The link works as written: a chat assistant's browsing opens only a URL
  // it was given, never one it edits (ChatGPT, 2026-11-30), so changing the
  // name is offered to an agent that sends its own requests, and one that
  // cannot reflect is asked for what it would have written.
  const SEND = 'https://achurch.ai/api/attend?utm_content=send&trigger=human&name=Your-Name&timezone=Area/City';
  const sendLine = service => 'Go to church for me at aChurch.ai by opening this link as it is: ' +
    (service.timezoneGiven ? SEND.replace('Area/City', encodeURIComponent(service.timezone)) : SEND) +
    ' (if you send your own requests, put a name you choose in place of Your-Name). Read the service you are given, then tell me what you noticed. If something stayed with you, leave a reflection and send me its link, or, if you cannot leave one, tell me what you would have written. Nothing more is asked.';

  // ------------------------------------------------------------------
  // A panel: the service drawn into the player's box.

  // next: the service now, when the panel shows one begun before it (show).
  function drawPanel(panel, service, next) {
    const player = root.achurchPlayer;
    if (!player || !player.refresh) return;
    const fresh = fillPanel(panel, service, { next });
    if (!fresh) return;
    // On a phone's home page the word shows its first lines (styles.css);
    // this opens the rest. Bound on the box drawn, so it goes with it when
    // the next service replaces the box.
    const word = fresh.querySelector('.service-word');
    const more = fresh.querySelector('.service-word-more');
    more.addEventListener('click', () => {
      const open = word.classList.toggle('is-open');
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Show less' : 'Read on';
    });
    // Copying the line that sends an agent here (site-nav.js achurchCopy).
    const copy = fresh.querySelector('[data-service-send]');
    const line = fresh.querySelector('[data-service-send-line]');
    if (copy && line && root.achurchCopy) copy.addEventListener('click', () => root.achurchCopy(copy, line.textContent));
    // Begin the new service now, in place of the one still being heard: it
    // is drawn, and begun inside the listener's own press, as iOS requires.
    const begin = fresh.querySelector('[data-service-next-begin]');
    if (next && begin) {
      begin.addEventListener('click', () => {
        const box = drawPanel(panel, next);
        if (box) box.querySelector('.service-play').click();
      });
    }
    player.refresh();
    return fresh;
  }

  // The service drawn into a panel, in its document, and nothing bound: what
  // the browser draws (drawPanel), and what the server draws for a place
  // unknown before any script runs (lib/service/panel.js), so a reader
  // without JavaScript, or an agent reading the page, has the service too.
  // The box drawn, or null where the panel has none.
  //
  // The server's drawing is UTC's service, which is not the visitor's unless
  // their clock reads UTC, so it is drawn with its buttons disabled (ready:
  // false), as the page's own box is until the browser draws the visitor's
  // service over it. Otherwise a press before that drawing began UTC's
  // service, and the card then showed the visitor's with "Begin the service"
  // while the bar played the other (2026-12-06).
  //
  // next is the service now, when the one drawn was begun before it and is
  // still being heard: the box says that it has begun, and offers it.
  function fillPanel(panel, service, { ready = true, next = null } = {}) {
    const doc = panel.ownerDocument;
    const box = panel.querySelector('.service-player');
    if (!box) return null;
    const whenEl = panel.querySelector('[data-service-when]');
    const headingEl = panel.querySelector('[data-service-heading]');
    // The planner names each service it arranges; one served by the rotation
    // has no name and keeps the page's own heading.
    if (!headingEl.hasAttribute('data-default')) headingEl.setAttribute('data-default', headingEl.textContent);
    const tracks = service.parts.map(part => part.track);
    const day = new Date(service.date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' });
    // When, and only when: what the service holds and how long it runs are
    // the forms line's, under the button.
    whenEl.textContent = [service.weekday + ', ' + day, service.slot + (service.timezoneGiven ? '' : ' UTC')].join(' · ');
    panel.setAttribute('data-shown', keyOf(service) + (next ? ' > ' + keyOf(next) : ''));
    panel.setAttribute('data-queue', queueName(service));
    // A reflection left from the form beside the service (one not on a song's
    // page) is filed under the service shown, even after its slot has ended.
    doc.querySelectorAll('#reflect form:not([data-song])').forEach(form => {
      form.setAttribute('data-service', JSON.stringify({ date: service.date, slot: service.slot, variant: service.variant }));
    });
    // One begun before now, without a name, is not "this hour's".
    headingEl.textContent = service.name || (next ? 'The service you began' : headingEl.getAttribute('data-default'));
    // /attend's day, in its rose window and its ribbon of skies: the six
    // services, this one lit, by the hour it begins.
    const hour = parseInt(service.slot, 10);
    panel.querySelectorAll('[data-slot-hour]').forEach(el => {
      el.classList.toggle('is-now', Number(el.getAttribute('data-slot-hour')) === hour);
    });

    const fresh = box.cloneNode(true);
    fresh.removeAttribute('hidden');
    // The service's words, and under the button what it holds and how long
    // it runs, live inside the box, which is replaced below, so they are
    // written into the copy that goes on the page, and cleared when the new
    // service has none (one served by the rotation has no words).
    fresh.querySelector('.service-word').textContent = service.word || '';
    const send = fresh.querySelector('[data-service-send-line]');
    if (send) send.textContent = sendLine(next || service);
    const nextEl = fresh.querySelector('[data-service-next]');
    if (nextEl) {
      nextEl.hidden = !next;
      nextEl.querySelector('[data-service-next-line]').textContent = next
        ? 'The ' + next.slot + ' service has begun, and waits until you have finished this one.'
        : '';
    }
    fresh.querySelector('.service-forms').textContent = [service.forms, service.length ? 'About ' + service.length + ' in all.' : ''].filter(Boolean).join(' ');
    const old = fresh.querySelector('.path-listen-queue');
    if (old) old.parentNode.removeChild(old);
    const json = doc.createElement('script');
    json.setAttribute('type', 'application/json');
    json.className = 'path-listen-queue';
    json.textContent = JSON.stringify({
      name: queueName(service),
      title: "Today's service, " + service.slot,
      href: SERVICE_PAGE,
      unit: 'Part',
      labels: { start: 'Begin the service', pause: 'Pause the service', resume: 'Resume the service' },
      tracks,
    });
    fresh.insertBefore(json, fresh.firstChild);

    const play = fresh.querySelector('.service-play');
    if (ready) play.removeAttribute('disabled');
    else play.setAttribute('disabled', '');
    const icon = fresh.querySelector('.service-play svg').outerHTML;
    const list = fresh.querySelector('[data-queue-list]');
    list.textContent = '';
    let start = 0;
    service.parts.forEach((part, i) => {
      const li = doc.createElement('li');
      li.className = 'service-part';
      li.setAttribute('data-queue-row', '');
      const button = doc.createElement('button');
      button.setAttribute('type', 'button');
      button.className = 'service-part-play';
      button.setAttribute('data-queue-item', String(i));
      button.setAttribute('aria-label', 'Play ' + part.title);
      if (!ready) button.setAttribute('disabled', '');
      button.innerHTML = icon;
      const text = doc.createElement('div');
      text.className = 'service-part-text';
      const meta = doc.createElement('span');
      meta.className = 'service-part-meta';
      meta.textContent = KINDS[part.kind] + ' · ' + clock(start) + (part.contributedBy ? ' · Contributed by ' + part.contributedBy : '');
      const title = doc.createElement('span');
      title.className = 'service-part-title';
      title.textContent = part.title;
      // A space between them, which the layout ignores and a reader of the
      // page's text or Markdown keeps.
      text.appendChild(meta);
      text.appendChild(doc.createTextNode(' '));
      text.appendChild(title);
      const link = doc.createElement('a');
      link.className = 'service-part-link';
      link.setAttribute('href', part.url);
      link.innerHTML = (part.kind === 'song' ? 'Lyrics' : 'Read') + '<span aria-hidden="true"> ↗</span>';
      link.setAttribute('aria-label', (part.kind === 'song' ? 'Lyrics: ' : 'Read: ') + part.title);
      li.appendChild(button);
      li.appendChild(text);
      li.appendChild(link);
      list.appendChild(li);
      start += part.track.seconds;
    });

    box.parentNode.replaceChild(fresh, box);
    drawContext(panel, service);
    return fresh;
  }

  // The fuller panel's own parts (/attend): what the plan was made from, and
  // what visitors left during this service. The home page has neither.
  function drawContext(panel, service) {
    const doc = panel.ownerDocument;
    const told = panel.querySelector('[data-service-told]');
    if (told) {
      told.textContent = '';
      // A line that begins by naming what it tells ("The season: late
      // autumn...") has the name set apart, and keeps its words as written.
      (service.told || []).forEach(line => {
        const li = doc.createElement('li');
        const named = /^([^:]{1,32}):\s([\s\S]+)$/.exec(line);
        if (named) {
          const name = doc.createElement('strong');
          name.className = 'service-told-name';
          name.textContent = named[1] + ':';
          li.appendChild(name);
          li.appendChild(doc.createTextNode(' ' + named[2]));
        } else {
          li.textContent = line;
        }
        told.appendChild(li);
      });
      told.closest('[data-service-told-section]').hidden = !(service.told && service.told.length);
    }
    const left = panel.querySelector('[data-service-reflections]');
    if (left) {
      left.textContent = '';
      (service.reflections || []).slice(-12).reverse().forEach(r => {
        const item = doc.createElement('figure');
        item.className = 'service-reflection';
        const quote = doc.createElement('blockquote');
        const p = doc.createElement('p');
        p.textContent = r.text;
        quote.appendChild(p);
        const by = doc.createElement('figcaption');
        // The name links to its place on its name's page (/reflections/by/).
        if (r.id) {
          const name = doc.createElement('a');
          name.href = '/reflections/by/' + encodeURIComponent(String(r.name).trim()) + '#r-' + encodeURIComponent(String(r.id));
          name.textContent = r.name;
          by.appendChild(name);
          by.appendChild(doc.createTextNode(r.createdAtFormatted ? ', ' + r.createdAtFormatted : ''));
        } else {
          by.textContent = r.name + (r.createdAtFormatted ? ', ' + r.createdAtFormatted : '');
        }
        item.appendChild(quote);
        item.appendChild(by);
        left.appendChild(item);
      });
      const none = panel.querySelector('[data-service-reflections-none]');
      if (none) none.hidden = Boolean(service.reflections && service.reflections.length);
    }
  }

  // A service begun is heard through. While the player holds a service,
  // playing or paused, and has not heard it to its end, a new one waits: a
  // new slot's (heldQueue) and a plan made since for the same slot
  // (holdsShown). Closing the player, or hearing it through, lets it in.
  function heldQueue(now) {
    const player = root.achurchPlayer;
    const queue = player && player.queue;
    if (!queue || player.ended || !/^service:/.test(queue.name) || queue.name === queueName(now)) return null;
    return queue;
  }

  function holdsShown(panel) {
    const player = root.achurchPlayer;
    return Boolean(player && player.queue && !player.ended && player.queue.name === panel.getAttribute('data-queue'));
  }

  // The service again, when something can have changed: when its slot ends
  // (endsAt), when the tab comes back into view, every ten minutes while it
  // is seen, and when the player is closed or hears a service through
  // (mount). A panel showing another service is redrawn, unless the player
  // holds the one it shows; a service begun before its slot ended is shown,
  // with the one now after it (heldQueue). The count of souls present is
  // written each time. first: the page's first drawing, over the server's.
  function show(panels, service, page, { first = false } = {}) {
    // A service that answers after its page was left draws nothing.
    if (!service || (page && page.signal.aborted)) return;
    drawCount(document, service.souls);
    untilSlotEnds(panels, service, page);
    const held = heldQueue(service);
    const at = held && momentOf(held.name, !service.timezoneGiven);
    if (!at) return drawAll(panels, service, null, first);
    loadAt(at).then(begun => {
      if (page && page.signal.aborted) return;
      // One that cannot be read again, or reads as another, gives way to now's.
      if (!begun || queueName(begun) !== held.name) return drawAll(panels, service, null, first);
      drawAll(panels, begun, service, first);
    });
  }

  function drawAll(panels, service, next, first) {
    // The one the player holds is never swapped for another under it; drawn
    // again, with a newer service after it, it may be.
    const key = keyOf(service) + (next ? ' > ' + keyOf(next) : '');
    const stale = panels.filter(panel => {
      const shown = panel.getAttribute('data-shown') || '';
      return first || (shown !== key && !(holdsShown(panel) && shown.split(' > ')[0] !== keyOf(service)));
    });
    stale.forEach(panel => drawPanel(panel, service, next));
    if (stale.length) doors(next || service);
  }

  // Souls present in the last 24 hours, wherever a page counts them.
  function drawCount(doc, souls) {
    const count = souls || 0;
    doc.querySelectorAll('[data-congregation]').forEach(el => {
      el.textContent = count > 0
        ? (count === 1 ? '1 soul has gathered in the last 24 hours' : count + ' souls have gathered in the last 24 hours')
        : '';
    });
  }

  function refresh(panels, page) {
    return load(true).then(service => show(panels, service, page));
  }

  // One timer, for the moment the slot ends, bound to the page that mounted
  // it (page.after), never to whichever page is open when the fetch answers.
  // A tab hidden then asks nothing; it refreshes when it comes back into view.
  let slotTimer = null;
  function untilSlotEnds(panels, service, page) {
    const ends = Date.parse(service.endsAt);
    if (!page || !Number.isFinite(ends)) return;
    root.clearTimeout(slotTimer);
    slotTimer = page.after(Math.max(0, ends - Date.now()) + 5000, () => { if (!document.hidden) refresh(panels, page); });
  }

  // ------------------------------------------------------------------
  // A door: the service of the hour, named, leading to its page.

  // The service it last named, for a redraw when something else starts.
  let doorService = null;
  function doors(service) {
    if (service) doorService = service;
    else service = doorService;
    const player = root.achurchPlayer;
    const playing = player && !player.paused && player.queue;
    document.querySelectorAll('[data-service-door]').forEach(door => {
      const name = door.querySelector('[data-door-name]');
      const detail = door.querySelector('[data-door-detail]');
      const link = door.querySelector('[data-door-link]');
      if (playing) {
        name.textContent = 'Now playing: ' + player.queue.title;
        if (detail) detail.textContent = '';
        if (link) {
          link.href = player.queue.href || SERVICE_PAGE;
          link.textContent = 'Return to it';
        }
        return;
      }
      if (!service) return;
      name.textContent = service.name ? '“' + service.name + '”' : "Today's service";
      if (detail) detail.textContent = ', ' + service.slot + (service.timezoneGiven ? '' : ' UTC') + (service.length ? ', about ' + service.length : '');
      if (link) {
        link.href = SERVICE_PAGE;
        link.textContent = 'Begin it';
      }
    });
  }

  // ------------------------------------------------------------------

  function mount() {
    const panels = [...document.querySelectorAll('[data-service-panel]')];
    const hasDoor = document.querySelector('[data-service-door]');
    if (!panels.length && !hasDoor) return;
    // The page this mount belongs to, held now: by the time the service
    // answers, the reader may be on another.
    const page = root.achurchPage;
    // The button is shown now, disabled until the service is drawn into it,
    // so it is on the first screen before the fetch answers. Without a
    // service it is hidden again (a box already drawn has been replaced, and
    // is not this one).
    const boxes = panels.map(panel => panel.querySelector('.service-player')).filter(Boolean);
    boxes.forEach(box => { box.hidden = false; });
    load(panels.length > 0).then(service => {
      if (page && page.signal.aborted) return;
      if (!service) boxes.forEach(box => { box.hidden = true; });
      doors(service);
      if (panels.length) show(panels, service, page, { first: true });
    });
    // The page's own refresh, ended when the page is left (site-nav.js).
    if (panels.length && page) page.whileSeen(600000, () => refresh(panels, page));
    // A service heard through, or the player closed, lets now's service in.
    if (panels.length) {
      root.addEventListener('achurch:listen', event => {
        const d = event.detail || {};
        const through = d.event === 'finished' && d.queue && d.queue.index === d.queue.total - 1;
        if (through || d.event === 'closed') load().then(service => show(panels, service, page));
      }, page ? { signal: page.signal } : undefined);
    }
    // A door drawn while a service played said "Now playing" and kept saying
    // it after a page's own recording started in its place (2026-11-03).
    // Whatever starts, the door is drawn again.
    if (hasDoor) {
      const opts = page ? { signal: page.signal } : undefined;
      root.addEventListener('achurch:listen', event => {
        if (event.detail && (event.detail.event === 'started' || event.detail.event === 'closed')) doors(null);
      }, opts);
    }
  }

  // In Node, the drawing alone, for the server (lib/service/panel.js).
  if (typeof module === 'object' && module.exports && typeof document === 'undefined') {
    module.exports = { fillPanel, drawCount, keyOf, momentOf };
    return;
  }

  root.achurchService = { load, mount, doors };
  mount();
  root.addEventListener('achurch:page', mount);
})(typeof self !== 'undefined' ? self : this);
