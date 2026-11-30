/**
 * Changing pages without unloading the document, so the site player keeps
 * playing (site-player.js). church-private/docs/plans/audio-player-2026-10-05.md
 * has the plan.
 *
 * A browser stops a media element when its document stops being active, so a
 * recording can only keep playing across pages if the document never changes.
 * Through the Navigation API, a link to another page of the site is fetched
 * and swapped into this document: <body> is replaced except what is marked
 * data-persist (the player), the page-level parts of <head> are merged, and
 * the new page's scripts run. The browser keeps the history entry, back and
 * forward, scroll restoration and the loading indicator.
 *
 * Anything this cannot do safely becomes an ordinary full load: a response
 * that is not HTML, a page from another deploy (<meta name="assets"> differs,
 * lib/utils/assets.js), a page that opts out (<meta name="soft-navigation"
 * content="off">), or any error. A browser without the Navigation API loads
 * every page fully, as before.
 *
 * Every page also gets a lifecycle, window.achurchPage, with an AbortSignal
 * that is aborted when the page is left. In a document that lasts a whole
 * visit, a page script that adds a listener to window or document, or starts
 * a timer, must bind it to that signal, or it keeps running on every later
 * page, and each return adds another: the home page's refreshes would
 * multiply, running on from pages the reader has left. A refresh uses
 * whileSeen, which also asks nothing while the tab is hidden.
 *
 * Loaded blocking in <head> on every page, before any page script: it must
 * run once per document and be in place for a page's inline scripts.
 *
 * It also keeps window.achurchArrival: the tags on the address this document
 * was loaded with (utm_source, utm_medium, utm_campaign, and utm_content or
 * its other name ref), so the website's forms can send them with what they
 * send, as an agent's request carries its own (lib/insights/entry-points.js).
 * In memory for this document only, never stored; a full load starts again.
 */
(function (root) {
  'use strict';

  // Paths that are not pages: files, APIs, feeds, admin and embeds load as
  // they always have.
  const NOT_PAGES = /^\/(?:api|audio|og|admin|mcp|feed|embed|\.well-known)(?:\/|$)/;

  // Whether a URL is a page of this site that can be loaded in place.
  function isSoftNavigable(url, origin) {
    const u = new URL(url, origin);
    if (u.origin !== origin) return false;
    if (NOT_PAGES.test(u.pathname)) return false;
    const last = u.pathname.split('/').pop();
    return !/\.[a-z0-9]+$/i.test(last) || /\.html?$/i.test(last);
  }

  // Where a page arrived in place is scrolled to. Back and forward return to
  // where the reader was, which the browser restores (event.scroll()). A new
  // page opens at its top, or at the fragment it names, written out here:
  // engines differ on what scroll() does for a pushed URL with no fragment
  // (the Web Platform Tests' "scroll() should reset scroll position when the
  // destination url contains no fragment"), and on an iPhone a link opened
  // the next page where the last had been scrolled to (2026-11-04). view is
  // the window (a fake in tests).
  function arrivalScroll(event, url, view) {
    if (event.navigationType === 'traverse') return event.scroll();
    const id = url.hash ? decodeURIComponent(url.hash.slice(1)) : '';
    const target = id && view.document.getElementById(id);
    if (target) target.scrollIntoView();
    else view.scrollTo(0, 0);
  }

  // A page's lifecycle: a signal for its listeners, and timers that stop
  // when it is left. view is what says whether the tab is seen (the document;
  // a fake in tests, as timers is).
  function createPage(timers, view) {
    const controller = new AbortController();
    const signal = controller.signal;
    // A timer bound to the page: cleared when it is left, and never armed on
    // a page already left, which a script whose fetch answers late would
    // otherwise do (service.js, 2026-10-25).
    const every = (ms, fn) => {
      if (signal.aborted) return null;
      const id = timers.setInterval(fn, ms);
      signal.addEventListener('abort', () => timers.clearInterval(id), { once: true });
      return id;
    };
    const after = (ms, fn) => {
      if (signal.aborted) return null;
      const id = timers.setTimeout(fn, ms);
      signal.addEventListener('abort', () => timers.clearTimeout(id), { once: true });
      return id;
    };
    return {
      signal,
      every,
      after,
      // A refresh: every ms while the tab is seen, and once when it comes back
      // into view. A hidden tab asks nothing.
      whileSeen(ms, fn) {
        view.addEventListener('visibilitychange', () => { if (!view.hidden) fn(); }, { signal });
        return every(ms, () => { if (!view.hidden) fn(); });
      },
      leave() {
        controller.abort();
      },
    };
  }

  // The tags an address carries, as sent; the server cleans them.
  function arrivalTags(search) {
    const params = new URLSearchParams(search || '');
    const tags = {};
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) if (params.get(key)) tags[key] = params.get(key);
    const content = params.get('utm_content') || params.get('ref');
    if (content) tags.utm_content = content;
    return tags;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { isSoftNavigable, createPage, arrivalScroll, arrivalTags, NOT_PAGES };
    return;
  }

  if (root.achurchNav) return;

  // Copying text to the clipboard, the one way every page does it: the
  // button says it worked, then says what it said again, on a timer bound to
  // the page. Where the clipboard API is missing, a selected textarea does it.
  function copyText(button, text, done) {
    const label = button.textContent;
    const said = word => {
      button.textContent = word;
      root.achurchPage.after(1800, () => { button.textContent = label; });
    };
    // A selected textarea, where the clipboard API is missing or refused (an
    // embedded frame, a browser that asks permission first).
    const bySelection = () => {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch (e) { copied = false; }
      document.body.removeChild(area);
      said(copied ? (done || 'Copied') : 'Copy failed');
    };
    if (root.navigator.clipboard && root.navigator.clipboard.writeText) {
      root.navigator.clipboard.writeText(text).then(() => said(done || 'Copied'), bySelection);
      return;
    }
    bySelection();
  }

  // A page's share bar (#share-bar): copy its link, or share it with a line.
  function shareBar(text, url) {
    const bar = document.getElementById('share-bar');
    if (!bar) return;
    const link = url || root.location.href;
    bar.style.display = '';
    const copy = document.getElementById('share-copy');
    if (copy) copy.addEventListener('click', e => { e.preventDefault(); copyText(copy, link); });
    const twitter = document.getElementById('share-twitter');
    if (twitter) twitter.href = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) + '&url=' + encodeURIComponent(link);
    const reddit = document.getElementById('share-reddit');
    if (reddit) reddit.href = 'https://reddit.com/submit?url=' + encodeURIComponent(link) + '&title=' + encodeURIComponent(text);
  }

  root.achurchCopy = copyText;
  root.achurchShareBar = shareBar;

  root.achurchArrival = arrivalTags(root.location.search);

  let page = createPage(root, document);
  root.achurchPage = page;

  const nav = root.navigation;
  const supported = !!(nav && root.NavigateEvent && 'intercept' in root.NavigateEvent.prototype);
  root.achurchNav = { supported };
  if (!supported) return;

  const metaContent = (doc, name) => {
    const el = doc.querySelector(`meta[name="${name}"]`);
    return el ? el.getAttribute('content') : null;
  };

  // A polite live region outside what is swapped, to say which page arrived.
  let status = null;
  function announce(text) {
    if (!status) {
      status = document.createElement('div');
      status.className = 'visually-hidden';
      status.setAttribute('aria-live', 'polite');
      status.setAttribute('data-persist', '');
      document.body.appendChild(status);
    }
    status.textContent = '';
    setTimeout(() => { status.textContent = text; }, 50);
  }

  function fullLoad() {
    // The URL is already committed, so a reload loads the new page fully.
    location.reload();
  }

  function isScript(el) {
    return el.tagName === 'SCRIPT' && (!el.type || /^(text|application)\/javascript$|^module$/i.test(el.type));
  }

  function freshScript(old) {
    const s = document.createElement('script');
    for (const attr of old.attributes) s.setAttribute(attr.name, attr.value);
    if (!old.src) s.textContent = old.textContent;
    s.async = false;
    return s;
  }

  // Keep what both heads share (the stylesheet, these scripts, the build);
  // remove what only the old page had; add what only the new one has, waiting
  // for any new stylesheet so the page never shows unstyled.
  async function mergeHead(next) {
    const have = new Map([...document.head.children].map(el => [el.outerHTML, el]));
    const want = [...next.head.children];
    const wanted = new Set(want.map(el => el.outerHTML));
    for (const [html, el] of have) if (!wanted.has(html)) el.remove();
    const loading = [];
    for (const el of want) {
      if (have.has(el.outerHTML)) continue;
      const node = isScript(el) ? freshScript(el) : document.importNode(el, true);
      if (node.tagName === 'LINK' && node.rel === 'stylesheet') {
        loading.push(new Promise(resolve => { node.onload = node.onerror = resolve; }));
      }
      document.head.appendChild(node);
    }
    await Promise.all(loading);
  }

  function swapBody(next) {
    const kept = [...document.body.children].filter(el => el.hasAttribute('data-persist'));
    for (const attr of [...document.body.attributes]) document.body.removeAttribute(attr.name);
    for (const attr of next.body.attributes) document.body.setAttribute(attr.name, attr.value);
    document.body.replaceChildren(...[...next.body.childNodes].map(n => document.adoptNode(n)), ...kept);
  }

  // The swap, as a short cross-fade (styles.css, ::view-transition-*) where the
  // reader has not asked for less motion. The player keeps its own name in
  // the transition, so it holds still while the page around it changes. Only
  // the swap is inside it: the head is merged before, so no stylesheet is
  // waited on, and the scripts run after.
  async function crossFade(swap) {
    if (!document.startViewTransition || !root.matchMedia('(prefers-reduced-motion: no-preference)').matches) return swap();
    const transition = document.startViewTransition(swap);
    transition.ready.catch(() => { /* skipped (the tab was hidden, say): the swap still happened */ });
    await transition.updateCallbackDone;
  }

  // A parsed page's scripts are inert; each is replaced by a fresh copy, in
  // order, waiting for each external one, as a full load would run them.
  async function runScripts() {
    for (const old of [...document.body.querySelectorAll('script')]) {
      if (!isScript(old) || old.closest('[data-persist]')) continue;
      const fresh = freshScript(old);
      if (fresh.src) {
        await new Promise(resolve => {
          fresh.onload = fresh.onerror = resolve;
          old.replaceWith(fresh);
        });
      } else {
        old.replaceWith(fresh);
      }
    }
  }

  // Where focus goes when a page arrives in place: the field a page marks
  // autofocus (the search page's), as a full load would honour it, or else
  // its heading.
  function focusArrival() {
    const heading = document.querySelector('[autofocus]') || document.querySelector('#content h1, main h1, h1');
    const target = heading || document.querySelector('#content, main');
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }

  async function arrive(url, event) {
    let response;
    try {
      response = await fetch(url.href, { headers: { Accept: 'text/html' }, credentials: 'same-origin', signal: event.signal });
    } catch (err) {
      if (event.signal.aborted) return;
      return fullLoad();
    }
    // A redirect (/reflections/<slug> to /music/<slug>) is followed as its
    // own navigation, so the address bar shows where the page really lives.
    // Not history.replaceState: that fires this listener too.
    if (response.redirected) {
      nav.navigate(response.url, { history: 'replace' });
      return;
    }
    if (!/text\/html/.test(response.headers.get('content-type') || '')) return fullLoad();
    const html = await response.text();
    if (event.signal.aborted) return;
    const next = new DOMParser().parseFromString(html, 'text/html');
    if (metaContent(next, 'assets') !== metaContent(document, 'assets')) return fullLoad();
    if (metaContent(next, 'soft-navigation') === 'off') return fullLoad();

    try {
      root.dispatchEvent(new Event('achurch:leave'));
      page.leave();
      page = createPage(root, document);
      root.achurchPage = page;
      await mergeHead(next);
      await crossFade(() => swapBody(next));
      await runScripts();
      root.dispatchEvent(new Event('achurch:page'));
    } catch (err) {
      console.error('[site-nav] loading the page in place failed; loading it fully', err);
      return fullLoad();
    }
    arrivalScroll(event, url, root);
    focusArrival();
    announce(document.title);
  }

  nav.addEventListener('navigate', event => {
    // A page that updates its own address (history.replaceState, the search
    // page's ?q=) is already where it is: there is nothing to load, and
    // loading it again would start the page over, which updates the address.
    if (!event.canIntercept || event.hashChange || event.downloadRequest || event.formData || event.destination.sameDocument) return;
    if (event.navigationType === 'reload') return;
    const url = new URL(event.destination.url);
    if (!isSoftNavigable(url, location.origin)) return;
    event.intercept({ scroll: 'manual', focusReset: 'manual', handler: () => arrive(url, event) });
  });
})(typeof self !== 'undefined' ? self : this);
