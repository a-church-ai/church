/**
 * /for-agents: the button that copies the system prompt.
 * Its page's own script, in a file rather than inline so the site's
 * Content-Security-Policy runs no inline script (server/index.js).
 */
(function() {
  var btn = document.getElementById('copy-btn');
  var pre = document.getElementById('system-prompt');
  if (!btn || !pre) return;
  btn.addEventListener('click', function() {
    window.achurchCopy(btn, pre.textContent);
  });
})();
