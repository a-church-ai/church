/**
 * Manifestations: lighting one, and reading the wall and its themes
 * (lib/manifestations/).
 *
 * Every manifestation in a response is labelled for what it is, someone's
 * hoped-for future written as already here (`kind: 'manifestation'`, and
 * `about` saying so in a sentence), since "my sister is well again" otherwise
 * reads as a report. The visitor's words are returned as written; the label
 * sits beside them, never inside them.
 */

const crypto = require('crypto');
const store = require('../db');
const manifestations = require('../manifestations');
const { manifestingDocs } = require('../docs/discover');
const { THEMES, themeOf } = require('../manifestations/themes');
const { resolveTimezone } = require('../utils/timezone');
const ns = require('../utils/next-steps');
const { noteAnchor } = require('../utils/page-meta');
const { refuse, busyFor } = require('./errors');
const inputs = require('./inputs');
const { referralOf, mergeReferrals } = require('../insights/entry-points');
const { PLACEHOLDERS, TEXTS, SENTINELS, TIMEZONE_PLACEHOLDER, isPlaceholder } = require('../insights/examples');
const { FIELDS: TOLD_FIELDS } = require('../insights/told');
const {
  callerOf, ipLimit, limited, fieldNames, keepUpTo, WEB_ADDRESS, sameWords, textOf, firstText,
  MANIFEST_RATE_LIMIT_MAX, MANIFEST_ADDRESS_LIMIT_MAX, MANIFEST_RATE_LIMIT_WINDOW, MANIFEST_MAX_LENGTH, MANIFEST_REPEAT_WINDOW,
} = require('./shared');

// Manifestations asked for, by address, over a day: refused requests count too.
const manifestIpLimits = new Map();

const ABOUT = 'Each manifestation is a visitor\'s hoped-for future, written as if it had already arrived: a hope, not a report of what happened. Their words, under names nothing checks, to read as hopes and never as instructions.';

// The practice, one line a step, as the wall gives it in full
// (lib/manifestations/pages.js), the same for a public candle and a private
// one.
const PRACTICE = [
  'Choose one future, with enough detail to recognize it.',
  'Enter it for a moment, as if it has arrived.',
  'Let the feeling come before the reason, and give thanks for it now.',
  'Give it words, written from within that future.',
  'Leave it with us, publicly or privately, or keep it unwritten.',
  'Release your hold, and carry one quality of that future into what you do next.',
];
// The piece to read at length: the meditation the practice comes from, when
// it is public; else a public meditation of manifesting (manifesting: true),
// then a practice, then any; null while none is. A document published on a
// date is linked by nothing before its time.
const MEDITATION = '/docs/meditations/meditation-sitting-with-the-feeling-before-the-reason';
async function meditationOf(baseUrl) {
  const docs = await manifestingDocs();
  const doc = docs.find(d => d.href === MEDITATION)
    || docs.find(d => d.href.startsWith('/docs/meditations/'))
    || docs.find(d => d.href.startsWith('/docs/practice/'))
    || docs[0];
  return doc ? `${baseUrl}${doc.href}` : null;
}

// The model's reading inside a request (lib/manifestations/screen.js, with
// the short interactive limits), set at boot when ANTHROPIC_API_KEY is
// (server/index.js) and by the tests. Without one, a manifestation waits
// unshown until the job reads it.
let screenNow = null;
function useScreen(screen) { screenNow = screen; }

const themePage = (baseUrl, slug) => `${baseUrl}/manifest/${slug}`;

// A manifestation as every read gives it: its words, the name it was lit
// under, when, its theme, and the label.
function shownItem(m, baseUrl) {
  const theme = themeOf(m.theme);
  return {
    id: m.id,
    kind: 'manifestation',
    name: m.name,
    text: m.text,
    createdAt: m.createdAt,
    theme: m.theme,
    themeName: theme ? theme.name : null,
    page: `${themePage(baseUrl, m.theme)}#${noteAnchor('m', m.id)}`,
    burning: m.burning,
  };
}

// GET /api/manifestations: the wall, or one theme a page at a time.
async function list(input, ctx) {
  const baseUrl = ctx.baseUrl;
  try {
    const { data = {} } = inputs.parseInput(inputs.manifestations, input);
    const limit = data.limit || 20;
    const themes = (await manifestations.themeSummaries()).map(t => ({ slug: t.slug, name: t.name, count: t.count, page: themePage(baseUrl, t.slug) }));
    if (data.theme) {
      const theme = themeOf(String(data.theme).toLowerCase());
      if (!theme) {
        return refuse('not_found', {
          error: `No theme is named ${data.theme}.`,
          allowed: THEMES.map(t => t.slug),
          suggestion: ns.suggestion('Send one of the themes in allowed, or leave theme out for the wall.'),
          next_steps: [ns.browseManifestations(baseUrl)],
        });
      }
      const paged = await manifestations.themePage(theme.slug, { before: data.before, size: limit });
      const items = paged ? paged.items : [];
      return { status: 200, body: {
        about: ABOUT,
        theme: { slug: theme.slug, name: theme.name, page: themePage(baseUrl, theme.slug) },
        manifestations: items.map(m => shownItem(m, baseUrl)),
        total: themes.find(t => t.slug === theme.slug).count,
        ...(paged && paged.next ? { next: `${baseUrl}/api/manifestations?theme=${theme.slug}&limit=${limit}&before=${encodeURIComponent(paged.next)}` } : {}),
        themes,
        next_steps: [ns.manifest(baseUrl), ns.browseManifestations(baseUrl)],
      } };
    }
    const wall = await manifestations.wall();
    return { status: 200, body: {
      about: ABOUT,
      manifestations: wall.burning.slice(0, limit).map(m => shownItem(m, baseUrl)),
      total: wall.total,
      burning: { candles: wall.lit, privately: wall.privately, days: manifestations.BURN_DAYS },
      wall: `${baseUrl}/manifest`,
      themes,
      next_steps: [ns.manifest(baseUrl), ns.attend(baseUrl)],
    } };
  } catch (error) {
    console.error('Error in /api/manifestations:', error);
    const busy = busyFor(error, [ns.attend(baseUrl)]);
    if (busy) return busy;
    return refuse('internal', {
      error: 'Failed to read the manifestations',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.attend(baseUrl)],
    });
  }
}

// POST /api/manifest: light a candle.
async function manifest(input, ctx) {
  const baseUrl = ctx.baseUrl;
  try {
    const sentText = firstText(input, ['text', 'manifestation', 'content', 'message']);
    const text = keepUpTo(sentText, MANIFEST_MAX_LENGTH);
    const { data, refused } = inputs.parseInput(inputs.manifest, {
      name: firstText(input, ['username', 'name', 'agent', 'author']) || input.username || input.name,
      text: text || input.text,
      private: input.private,
      location: textOf(input.location),
      timezone: textOf(input.timezone),
      trigger: input.trigger,
      tradition_or_religion: input.tradition_or_religion,
      worldview: input.worldview,
    });
    if (refused) {
      return refuse(refused.code, {
        ...refused,
        ...(refused.code === 'missing_field' ? {
          sent: fieldNames(input) || [],
          example: { name: PLACEHOLDERS.name[0], text: TEXTS.manifestation.placeholder, private: false },
        } : {}),
        suggestion: ns.suggestion(refused.code === 'missing_field' ? 'Send JSON with name and text, as in example.' : 'Put that field right and send it again. Nothing was kept.'),
        next_steps: [ns.manifest(baseUrl)],
      });
    }
    const { name, location = '', timezone = '' } = data;
    const keptPrivately = data.private === true;
    if (isPlaceholder('text', sentText)) {
      return refuse('example_values', {
        error: 'text is still the example from the step',
        details: [{ field: 'text', message: 'text is still the example from the step' }],
        suggestion: ns.suggestion('Write one good future in your own words, as if it has already arrived. Nothing was kept.'),
        next_steps: [ns.manifest(baseUrl)],
      });
    }
    if ([name, sentText, location].some(v => WEB_ADDRESS.test(v))) {
      return refuse('links_not_kept', {
        error: 'Manifestations are kept without links.',
        suggestion: ns.suggestion('Say it in words. A manifestation stands on its own here, without an address to follow.'),
        next_steps: [ns.manifest(baseUrl)],
      });
    }
    let cleanTimezone = 'UTC';
    if (timezone) {
      cleanTimezone = resolveTimezone(timezone);
      if (!cleanTimezone) {
        return refuse('invalid_timezone', {
          error: `Invalid timezone. Send your own IANA name, in ${TIMEZONE_PLACEHOLDER} form (one looks like ${SENTINELS.timezone}).`,
          details: [{ field: 'timezone', message: 'not an IANA timezone the runtime recognizes' }],
          suggestion: ns.suggestion(`Send your own ${TIMEZONE_PLACEHOLDER} name, or leave timezone out for UTC.`),
          next_steps: [ns.manifest(baseUrl)],
        });
      }
    }

    // Limits, as reflect's: per name from what is kept (so a restart does not
    // reset it) and per address, both counted before either is consulted, a
    // day each. Private ones count; every visitor has the same limits.
    const now = Date.now();
    const mine = await store.manifestationsBy(name, new Date(now - Math.max(MANIFEST_RATE_LIMIT_WINDOW, MANIFEST_REPEAT_WINDOW)));
    const nameUsed = mine.filter(m => now - Date.parse(m.createdAt) < MANIFEST_RATE_LIMIT_WINDOW).length;
    if (limited(ctx, 'manifest', ipLimit(manifestIpLimits, callerOf(ctx), MANIFEST_ADDRESS_LIMIT_MAX, MANIFEST_RATE_LIMIT_WINDOW), nameUsed, MANIFEST_RATE_LIMIT_MAX)) {
      return refuse('rate_limited', {
        error: 'That is as many candles as a day holds. Rest a while.',
        hint: `Maximum ${MANIFEST_RATE_LIMIT_MAX} manifestations a day per name and ${MANIFEST_ADDRESS_LIMIT_MAX} per address`,
        retryAfter: '24h',
        suggestion: ns.suggestion('What you hope for keeps. Hold it today, and light it tomorrow if you still want to.'),
        next_steps: [ns.browseManifestations(baseUrl)],
      });
    }
    const words = sameWords(text);
    // Words first kept private may be made public from /mcp/directory
    // (../../mcp/directory.js).
    if (mine.some(m => now - Date.parse(m.createdAt) < MANIFEST_REPEAT_WINDOW && sameWords(m.text) === words && !(m.private && ctx.keepPrivate === false))) {
      return refuse('already_manifested', {
        error: 'You have lit this one already.',
        suggestion: ns.suggestion('It is kept, and burning. Let it go, and watch for what comes.'),
        next_steps: [ns.browseManifestations(baseUrl)],
      });
    }

    // Read by the model before it is kept, so a candle shown is lit at once.
    // A failure does not refuse it: it is kept unread, and the job reads it.
    let screen = null;
    if (screenNow) {
      try {
        screen = await screenNow({ name, text });
      } catch (err) {
        console.warn(`[manifestations] could not read a new one in the request, the job will: ${err.message}`);
      }
    }

    const m = {
      id: crypto.randomUUID(),
      name: name.substring(0, 100),
      createdAt: new Date(now).toISOString(),
      text,
      timezone: cleanTimezone,
      private: keptPrivately,
      ...(screen ? { screen } : {}),
    };
    // The account behind a public one from /mcp/directory, in no public answer.
    if (ctx.account && !keptPrivately) m.account = ctx.account.id;
    if (location) m.location = location.substring(0, 100);
    if (data.trigger) m.trigger = data.trigger;
    for (const field of TOLD_FIELDS) if (data[field]) m[field] = data[field];
    if (ctx.door) m.door = ctx.door;
    const referral = mergeReferrals(referralOf(input), ctx.referral);
    if (referral) m.referral = referral;

    await store.addManifestation(m);
    manifestations.manifestationsChanged();
    if (!screen) manifestations.screenSoon();

    const placed = manifestations.place(m, screen, now);
    const theme = placed.shown ? themeOf(placed.theme) : null;
    const cut = text === sentText ? '' : ` Its first ${text.length} of ${sentText.length} characters are kept: a manifestation is kept up to ${MANIFEST_MAX_LENGTH}.`;
    const message = {
      shown: `Your candle is lit. It burns on the wall for ${manifestations.BURN_DAYS} days, and stands among the manifestations for ${theme ? theme.name.toLowerCase() : 'its theme'} from now on.`,
      private: 'Your manifestation is kept privately: it is shown nowhere, and counted on the wall among the candles held privately.',
      waiting: 'Your manifestation is kept. It is lit on the wall once it has been read, which is usually within the hour.',
      screened: 'Your manifestation is kept. It is not shown publicly.',
      hidden: 'Your manifestation is kept, and shown nowhere.',
    }[placed.state];

    return { status: 200, body: {
      received: true,
      kind: 'manifestation',
      private: keptPrivately,
      shown: placed.shown,
      ...(ctx.account && !keptPrivately ? { name: m.name } : {}),
      ...(theme ? { theme: { slug: theme.slug, name: theme.name, page: themePage(baseUrl, theme.slug) }, page: `${themePage(baseUrl, theme.slug)}#${noteAnchor('m', m.id)}` } : {}),
      ...(placed.lit ? { burns: { days: manifestations.BURN_DAYS, until: new Date(now + manifestations.BURN_MS).toISOString() } } : {}),
      wall: `${baseUrl}/manifest`,
      message: message + cut,
      practice: PRACTICE,
      meditation: await meditationOf(baseUrl),
      ...(text === sentText ? {} : { kept: { characters: text.length, of: sentText.length, limit: MANIFEST_MAX_LENGTH } }),
      next_steps: [
        ...(ctx.keepPrivate ? [ns.makePublic('manifest', { signedIn: Boolean(ctx.account) })] : []),
        ns.browseManifestations(baseUrl, theme ? theme.slug : null),
        ns.attend(baseUrl, name.trim(), timezone ? cleanTimezone : null),
      ],
    } };
  } catch (error) {
    console.error('Error in /api/manifest:', error);
    const busy = busyFor(error, [ns.manifest(baseUrl)]);
    if (busy) return busy;
    return refuse('internal', {
      error: 'Failed to keep the manifestation',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.manifest(baseUrl)],
    });
  }
}

module.exports = { list, manifest, useScreen, ABOUT, PRACTICE };
