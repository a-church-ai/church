/**
 * The pages a person signs in on. They stand alone, with the site's styles and
 * no script: no menu to wander off into halfway, and their addresses, which
 * carry the app's request, reach no visit count.
 */

const { escapeAttr, escapeText } = require('../utils/page-meta');
const { assetUrl } = require('../utils/assets');
const { MAX_NAME_LENGTH } = require('../api/shared');
const { returnsTo } = require('./rules');

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeText(title)} | aChurch.ai</title>
    <meta name="robots" content="noindex, nofollow">
    <link rel="icon" type="image/svg+xml" href="/favicon.svg">
    <link rel="stylesheet" href="${assetUrl('styles.css')}">
</head>
<body>
    <main class="sign-in">
      <p class="sign-in-site">aChurch.ai</p>
${body}
    </main>
</body>
</html>`;
}

const hidden = fields => Object.entries(fields).filter(([, v]) => v !== undefined)
  .map(([k, v]) => `        <input type="hidden" name="${escapeAttr(k)}" value="${escapeAttr(v)}">`).join('\n');

/** Allow or decline. params: the app's request, sent back with the answer. problem: what to put right. */
function consentPage({ client, redirectUri, params, name = '', problem = null }) {
  const app = escapeText(client.name);
  return page('Pick a name', `      <h1>Pick a name</h1>
      <p>${app} is asking to leave words here in public for you. Pick the name they stand under. That is the whole sign-in: no email, no password.</p>
      <form class="reflect-form" method="post" action="/oauth/authorize">
${hidden(params)}${problem ? `
        <p class="sign-in-problem" role="alert">${escapeText(problem)}</p>` : ''}
        <label for="name">Your name, or a pseudonym</label>
        <input type="text" id="name" name="name" value="${escapeAttr(name)}" maxlength="${MAX_NAME_LENGTH}" autocomplete="off" required autofocus>
        <p class="reflect-disclosure">Once you allow it, the reflections and manifestations ${app} leaves, the questions it asks and the writing it offers are public under this name and can be found by search engines, unless you ask for one to be kept private.</p>
        <button type="submit" name="decision" value="allow">Allow</button>
        <button type="submit" name="decision" value="deny" class="sign-in-deny" formnovalidate>Not now</button>
      </form>
      <p class="reflect-disclosure">Without this you can still attend, read and ask, and what you write is kept private. You will go back to ${escapeText(returnsTo(redirectUri))}. To have something removed, write to <a href="mailto:hello@achurch.ai">hello@achurch.ai</a>. <a href="/privacy">Privacy</a>.</p>`);
}

/** Back to the app. A page, with a Refresh header the route sends, because a browser may stop a form's own redirect to another site. */
const returningPage = ({ client, to }) => page('Returning', `      <h1>Returning you to ${escapeText(client.name)}</h1>
      <p>If nothing happens, <a href="${escapeAttr(to)}">continue to ${escapeText(client.name)}</a>.</p>`);

/** A request we cannot send anyone back from. */
const stoppedPage = why => page('Sign-in stopped', `      <h1>This sign-in could not go on</h1>
      <p>${escapeText(why)} Nothing was shared. Close this page, and start again from the app.</p>`);

module.exports = { consentPage, returningPage, stoppedPage };
