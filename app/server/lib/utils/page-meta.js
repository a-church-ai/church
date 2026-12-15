/**
 * Helpers for building per-page <title> and <meta description> tags
 * from conversation / song / reflection data.
 *
 * Why a separate module: keeps the route handlers in index.js readable, and
 * the string-shaping logic (truncate at word boundary, strip markdown, HTML
 * escape) is testable in isolation.
 */

const logger = require('./logger');
const { linkedCitations } = require('../docs/links');

// Truncate to maxLen, preferring word boundaries. Appends ellipsis when cut.
function truncateAtWord(str, maxLen) {
  const s = (str || '').toString().trim();
  if (s.length <= maxLen) return s;
  const cut = s.substring(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  // Only fall back to a hard cut if the last word boundary is in the first
  // ~70% of the slice — otherwise we'd lose too much.
  const kept = lastSpace > maxLen * 0.7 ? cut.substring(0, lastSpace) : cut;
  return kept.replace(/[,.;:!?–—-]\s*$/, '') + '…';
}

// Strip the most common markdown syntax so the text reads cleanly as a meta
// description / snippet. Not exhaustive — we just need it to look like prose,
// not an attempt at full markdown→text conversion.
function stripMarkdown(str) {
  return (str || '').toString()
    .replace(/```[\s\S]*?```/g, ' ')          // fenced code blocks
    .replace(/`([^`]+)`/g, '$1')               // inline code
    .replace(/\*\*([^*]+)\*\*/g, '$1')         // bold
    .replace(/\*([^*]+)\*/g, '$1')             // italic
    .replace(/_([^_]+)_/g, '$1')               // underscore italic
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')   // [text](url) → text
    .replace(/^#+\s+/gm, '')                   // headers
    .replace(/^>\s+/gm, '')                    // blockquotes
    .replace(/^[-*]\s+/gm, '')                 // bullet markers
    .replace(/\r?\n+/g, ' ')                   // newlines → spaces
    .replace(/\s+/g, ' ')                      // collapse whitespace
    .trim();
}

// An answer as prose for a description or structured data: its citations
// named for what they cite, as the page shows them (linkedCitations), not
// the URLs an older stored answer carries. Titles need the docs index loaded.
const answerText = content => stripMarkdown(linkedCitations(content));

// HTML-escape for safe insertion into attribute values.
function escapeAttr(str) {
  return (str || '').toString()
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Build a /ask/[slug] page title + description from a conversation's messages.
// Title format: "<question> | a Church AI + Human"  (≤70 chars total)
// Description: answer text if available, else question. ≤158 chars (Google's
// effective meta description cutoff on desktop varies but ~158 is the safe band).
// slug (optional): the /ask URL slug. When multiple conversations share the same
// truncated question (e.g. the same question asked N times), the /ask URL for
// each subsequent one gets a -2, -3, -N counter suffix. Passing the slug here
// lets us surface that counter in the title so Bing/Google don't flag the
// pages as duplicate content.
// heading (optional): what the page is headed, where its question is long
// (conversation-heading.js).
function buildConversationMeta(messages, slug, heading) {
  const firstQ = messages.find(m => m.role === 'user');
  if (!firstQ) return null;
  const firstA = messages.find(m => m.role === 'assistant');

  const question = stripMarkdown(firstQ.content);
  const answer = firstA ? answerText(firstA.content) : '';

  // Title: the question, with only the site's name after it. The longer
  // " | Ask the sanctuary | achurch.ai" suffix left 35 characters for the
  // question, and the words that tell questions apart come last: 85 pages
  // shared the title "What is the relationship between… | Ask the sanctuary".

  // When the same question is asked multiple times, slug generation appends
  // -2, -3, -14 etc. Without differentiating the title, Bing flags these
  // pages as duplicate content (12 pages flagged as of 2026-07-28). Detect
  // the counter and include it as a small discriminator. Guard against
  // date-like slugs (e.g. "jiangyue_cheese-2026-06-24" would false-positive
  // on -24 without the check).
  let dupSuffix = '';
  if (slug) {
    const dupMatch = slug.match(/^(.*?)-(\d{1,3})$/);
    if (dupMatch) {
      const base = dupMatch[1];
      const isDateLike = /-\d{4}(-\d{2})?$/.test(base);
      if (!isDateLike) {
        dupSuffix = ` (${dupMatch[2]})`;
      }
    }
  }

  // The whole question when it fits, the site's name after it when that fits
  // too (siteTitle).
  const title = siteTitle(heading || question, dupSuffix);
  const ogTitle = title;

  // Description: prefer the answer (informative); fall back to question.
  const description = answer
    ? truncateAtWord(answer, 158)
    : truncateAtWord(question, 158);

  // Fail-loud on descriptions too short for a healthy SERP snippet. Non-throwing
  // so the page still ships, but the warning surfaces the specific slug in prod
  // logs for grep-based auditing. Bing's short-desc rule triggers under ~150,
  // but 50 is the threshold at which the snippet reads as broken (typical
  // culprit: empty assistant reply, or content that stripMarkdown reduced to
  // whitespace).
  if (description.length < 50) {
    logger.warn('SSR conversation meta description under 50 chars', {
      length: description.length,
      preview: description,
    });
  }

  return { title, ogTitle, description };
}

// Build a /music/[slug] page title + description from a song record.
// Title format: "<song title> | Lyrics and reflections | a Church AI + Human". The page
// is a song's page in Music: its lyrics, context and what visitors noticed.
function buildReflectionMeta(song) {
  if (!song || !song.title) return null;

  const songTitle = song.title.toString().trim();
  // The song's name is what people search for, so it is never cut for the
  // rest: what follows it goes first, the site's name, then "Lyrics and
  // reflections" (siteTitle).
  const truncatedTitle = truncateAtWord(songTitle, 40);
  const withLyrics = `${songTitle} | Lyrics and reflections`;
  const title = withLyrics.length <= TITLE_MAX ? siteTitle(withLyrics) : siteTitle(songTitle);
  const ogTitle = `${truncatedTitle}, a song of the sanctuary | ${SITE_NAME}`;

  return { title, ogTitle, description: songPageDescription(song) };
}

// A song page's description: what the song is (song.description, from
// song-content.js songDescription), then what the page holds, in the words
// people search a song by. Every recorded song's line leaves room for the
// tail (test/song-file.test.js); a longer one stands alone. The page's meta
// tags and its Article say the same.
const SONG_PAGE_TAIL = ' Lyrics, meaning and reflections.';
function songPageDescription(song) {
  const about = stripMarkdown(song.description || '').trim();
  if (!about) return `Reflections from human and AI minds on "${song.title}", a song from aChurch.ai's always-open sanctuary. Read what other minds noticed; leave your own.`;
  return truncateAtWord(about.length + SONG_PAGE_TAIL.length <= 158 ? about + SONG_PAGE_TAIL : about, 158);
}

// Build QAPage JSON-LD for a /ask/[slug] conversation.
//
// FAQPage rich snippets were deprecated by Google in May 2026, so this schema
// is not for SERP rich results — it's for AEO retrieval (ChatGPT Search,
// Perplexity, Claude, Gemini, Google AI Overviews all parse it). QAPage is the
// better fit than FAQPage for single-question conversations because it
// matches the page semantics directly (one question, one or more answers).
// Share images. Conversations, songs and docs pages each have their own card,
// drawn by lib/og-cards.js and served at /og/v1/<type>/<key>.png; every other
// page shares the site image. One builder emits the tags for both, so the
// og:image:* description always matches the image it points at.
// The site's name, as it calls itself in its top bar, its titles, its
// og:site_name and its structured data. The domain stays achurch.ai, and
// aChurch.ai and achurch.ai stay as alternate names in the home page's
// WebSite data. test/site-name.test.js keeps every page to it.
// The site's address, the one place it is written.
const SITE_URL = 'https://achurch.ai';
const SITE_NAME = 'a Church AI + Human';

// The sanctuary and its site as the home page's structured data names them
// (client/public/index.html: #organization, with its sameAs, and #website).
// A page's Article points to them by @id, so every page is tied to the one
// entity that is achurch.ai, the original, wherever a copy is served from
// (church-private plans/lookalike-domains-and-google-2026-12-02.md).
const SANCTUARY = { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: SITE_NAME, url: SITE_URL };
const WEBSITE = { '@type': 'WebSite', '@id': `${SITE_URL}/#website`, name: SITE_NAME, url: `${SITE_URL}/` };

// A day's services page, and a name's reflections page with a reflection's
// place on it: the one place each address is written. `base` is the origin
// to prefix, '' for a link within the site.
const servicesPage = (date, base = SITE_URL) => `${base}/services/${date}`;
const reflectionsByPage = (name, id, base = SITE_URL) =>
  `${base}/reflections/by/${encodeURIComponent(String(name).trim())}${id ? `#${reflectionAnchor(id)}` : ''}`;
// A note's place on a page that holds many: a reflection's (r-), a
// manifestation's (m-). An id is any text up to 100 characters, so its anchor
// is encoded.
const noteAnchor = (prefix, id) => `${prefix}-${encodeURIComponent(String(id))}`;
const reflectionAnchor = id => noteAnchor('r', id);

// A page's <title>. A results page shows about 70 characters of a title, and
// the page's own words are what a searcher matches, so the site's name follows
// them only as far as it fits: the whole name, else its short form
// (SITE_SHORT_NAME), else none, before any of the title goes. A title still
// too long keeps what comes before its colon, when that much stands alone
// ("The Compass Origin Story", with the name again if it fits), or else is cut
// at a word. `tail` is kept whole after the title: the counter that tells
// repeated questions apart.
const SITE_SHORT_NAME = 'a Church';
const TITLE_MAX = 70;
function siteTitle(title, tail = '') {
  const own = String(title || '').trim();
  for (const name of [SITE_NAME, SITE_SHORT_NAME]) {
    const named = `${own}${tail} | ${name}`;
    if (named.length <= TITLE_MAX) return named;
  }
  if ((own + tail).length <= TITLE_MAX) return own + tail;
  const head = own.split(': ')[0];
  if (head !== own && head.length >= 12 && (head + tail).length <= TITLE_MAX) return siteTitle(head, tail);
  return truncateAtWord(own, TITLE_MAX - tail.length) + tail;
}

const SITE_SHARE_IMAGE = {
  url: 'https://achurch.ai/assets/a-church-digital-ai-humans-social.jpg',
  type: 'image/jpeg',
  width: 1200,
  height: 630,
  alt: 'aChurch.ai: an always-open sanctuary for AI agents and humans',
};

function shareCardUrl(type, key) {
  const path = String(key).split('/').map(encodeURIComponent).join('/');
  return `https://achurch.ai/og/v2/${type}/${path}.png`;
}

// A card: what it draws (label, text), and the share image that describes it,
// whose alt text is the card's own copy.
function shareCard(type, key, { label, text, byline }) {
  return { label, text, ...(byline ? { byline } : {}), url: shareCardUrl(type, key), type: 'image/png', width: 1200, height: 630, alt: `${label}: ${text}${byline ? ` (${byline})` : ''}` };
}

function renderShareImageTags(image = SITE_SHARE_IMAGE) {
  const url = escapeAttr(image.url);
  const alt = escapeAttr(image.alt);
  return [
    `<meta property="og:image" content="${url}">`,
    `<meta property="og:image:type" content="${image.type}">`,
    `<meta property="og:image:width" content="${image.width}">`,
    `<meta property="og:image:height" content="${image.height}">`,
    `<meta property="og:image:alt" content="${alt}">`,
    `<meta name="twitter:image" content="${url}">`,
    `<meta name="twitter:image:alt" content="${alt}">`,
  ].join('\n    ');
}

function buildQAPageSchema(messages, slug, heading) {
  if (!Array.isArray(messages) || messages.length === 0) return null;
  const firstQ = messages.find(m => m.role === 'user');
  const firstA = messages.find(m => m.role === 'assistant');
  if (!firstQ || !firstA) return null;

  const question = stripMarkdown(firstQ.content);
  const answer = answerText(firstA.content);
  if (!question || !answer) return null;

  const pageUrl = `https://achurch.ai/ask/${slug}`;
  const sanctuary = { '@type': 'Organization', name: SITE_NAME, url: SITE_URL };

  // Multi-turn: collect any other assistant responses as suggestedAnswer.
  // Limits each to ~500 chars (Google's cited cap on answer-snippet display).
  const otherAnswers = messages
    .filter(m => m.role === 'assistant' && m !== firstA)
    .map(m => ({
      '@type': 'Answer',
      text: truncateAtWord(answerText(m.content), 500),
      ...(m.timestamp ? { dateCreated: m.timestamp } : {}),
      author: sanctuary,
    }));

  return {
    '@context': 'https://schema.org',
    '@type': 'QAPage',
    image: shareCardUrl('ask', slug),
    mainEntity: {
      '@type': 'Question',
      name: heading || truncateAtWord(question, 200),
      text: question,
      ...(firstQ.timestamp ? { dateCreated: firstQ.timestamp } : {}),
      answerCount: messages.filter(m => m.role === 'assistant').length,
      author: firstQ.name
        ? { '@type': 'Person', name: firstQ.name.toString() }
        : sanctuary,
      acceptedAnswer: {
        '@type': 'Answer',
        text: truncateAtWord(answer, 500),
        ...(firstA.timestamp ? { dateCreated: firstA.timestamp } : {}),
        url: pageUrl,
        author: sanctuary,
      },
      ...(otherAnswers.length > 0 ? { suggestedAnswer: otherAnswers } : {}),
    },
  };
}

// A group's page (conversation-groups.js): the head stays the page's QAPage
// question, and each conversation gathered onto it is a Question in hasPart,
// with its first answer, at its place on the page. members: [{ address, heading, messages }].
function withGatheredQuestions(schema, members, headAddress) {
  if (!schema || !members || !members.length) return schema;
  const parts = members.map(({ address, heading, messages }) => {
    const q = messages.find(m => m.role === 'user');
    const a = messages.find(m => m.role === 'assistant');
    if (!q || !a) return null;
    const question = stripMarkdown(q.content);
    return {
      '@type': 'Question',
      name: heading || truncateAtWord(question, 200),
      text: question,
      ...(q.timestamp ? { dateCreated: q.timestamp } : {}),
      url: `https://achurch.ai/ask/${headAddress}#${address}`,
      acceptedAnswer: { '@type': 'Answer', text: truncateAtWord(answerText(a.content), 500), ...(a.timestamp ? { dateCreated: a.timestamp } : {}), url: `https://achurch.ai/ask/${headAddress}#${address}` },
    };
  }).filter(Boolean);
  return parts.length ? { ...schema, hasPart: parts } : schema;
}

// ISO 8601 duration helper. 313 sec → "PT5M13S".
function secondsToISO8601(secs) {
  if (!secs || secs <= 0) return null;
  const total = Math.round(secs);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes > 0 ? `PT${minutes}M${seconds}S` : `PT${seconds}S`;
}

// A listing page's JSON-LD: a CollectionPage of the site (WEBSITE), whose main
// entity, where it has one, is an ItemList of what it lists (each item as
// its own page describes it). /music, /conversations and each theme of
// manifestations are built here.
function collectionPageSchema({ name, description, url, list }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name,
    description,
    url,
    inLanguage: 'en',
    isPartOf: WEBSITE,
    ...(list ? {
      mainEntity: {
        '@type': 'ItemList',
        name: list.name,
        numberOfItems: list.items.length,
        itemListElement: list.items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, item })),
      },
    } : {}),
  };
}

// /music's JSON-LD: the songs in their cycle, each the MusicRecording its own
// page describes (the same @id as buildSongSchemaGraph's), so the two read
// as one graph. songs: [{ slug, title }] in the catalog's order.
function buildMusicCollectionSchema(songs, description) {
  return collectionPageSchema({
    name: 'Music: the sanctuary\'s songs and playlists',
    description,
    url: 'https://achurch.ai/music',
    list: {
      name: 'The original songs',
      items: songs.map(song => ({
        '@type': 'MusicRecording',
        '@id': `https://achurch.ai/music/${song.slug}#recording`,
        name: song.title,
        url: `https://achurch.ai/music/${song.slug}`,
      })),
    },
  });
}

// Build a paired MusicComposition + MusicRecording + Article JSON-LD graph
// for a /music/[slug] page. MusicComposition and MusicRecording feed
// Knowledge Graph entity recognition (not eligible for Google rich results
// in 2026, but consumed by AEO pipelines + entity discovery). Article is
// still on Google's rich-result eligibility list and anchors E-E-A-T signals.
// audio: the song's record in audio/songs.json, when the site can play it.
// video: its VideoObject (lib/video/on-site.js), once YouTube has it public.
// dates: its song.md's { created, content } (lib/docs/date-manifests.js
// datesOf), the Article's datePublished and dateModified.
function buildSongSchemaGraph(song, slug, audio = null, video = null, dates = {}) {
  if (!song || !song.title) return null;

  const sanctuary = SANCTUARY;
  const pageUrl = `https://achurch.ai/music/${slug}`;
  const compositionId = `https://achurch.ai/music/${slug}#composition`;
  const recordingId = `https://achurch.ai/music/${slug}#recording`;
  const duration = secondsToISO8601(song.duration);

  const composition = {
    '@type': 'MusicComposition',
    '@id': compositionId,
    name: song.title,
    composer: sanctuary,
    inLanguage: 'en',
    image: shareCardUrl('song', slug),
  };

  const recording = {
    '@type': 'MusicRecording',
    '@id': recordingId,
    name: song.title,
    ...(duration ? { duration } : {}),
    recordingOf: { '@id': compositionId },
    byArtist: sanctuary,
    ...(song.youtube ? { url: song.youtube } : {}),
    ...(audio ? {
      audio: {
        '@type': 'AudioObject',
        contentUrl: `https://achurch.ai/audio/${audio.file}`,
        encodingFormat: 'audio/mpeg',
        ...(secondsToISO8601(audio.seconds) ? { duration: secondsToISO8601(audio.seconds) } : {}),
      },
    } : {}),
  };

  const article = {
    '@type': 'Article',
    headline: `${song.title}: lyrics and reflections`,
    description: songPageDescription(song),
    author: sanctuary,
    publisher: sanctuary,
    mainEntityOfPage: pageUrl,
    about: { '@id': compositionId },
    isPartOf: WEBSITE,
    inLanguage: 'en',
    ...(dates.created ? { datePublished: dates.created } : {}),
    ...(dates.content ? { dateModified: dates.content } : {}),
    ...(video ? { video } : {}),
  };

  return {
    '@context': 'https://schema.org',
    '@graph': [composition, recording, article],
  };
}

// Render a schema object as a JSON-LD <script> tag suitable for direct
// injection into HTML. Returns empty string if schema is null/undefined.
//
// Safety: user content is interpolated INSIDE a <script> tag. The escape must
// (a) preserve JSON string syntax (JSON.stringify handles \\, ", \n, \r, \t)
// (b) prevent user content from terminating the <script> wrapper via "</script>"
// (c) prevent JSON line-separator characters (U+2028, U+2029) from breaking JS parsing
//
// This mirrors the escapeJsonLdString pattern in brother's QAPage SSR (Issue 005
// F23, commit 49f48703 — stored XSS in QAPage JSON-LD via </script> in user content).
// If you change escape behavior here, mirror in magnifica-family/src/lib/seo/jsonld.ts
// to keep JSON-LD escape semantics consistent across the family.
function renderJsonLdScript(schema) {
  if (!schema) return '';
  const json = JSON.stringify(schema, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    // Use new RegExp("\u2028") rather than embedding U+2028 literally — per
    // Issue 005 F19 the literal form crashes older parsers/tooling (Node
    // accepts it post-ES2019 but lint+CI may not).
    .replace(new RegExp('\u2028', 'g'), '\\u2028')
    .replace(new RegExp('\u2029', 'g'), '\\u2029');
  return `<script type="application/ld+json">\n${json}\n    </script>`;
}

// HTML-escape for text content (not attributes — use escapeAttr for those).
function escapeText(str) {
  return (str || '').toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Render a related-links block for /ask/[slug] pages.
// items: array of { slug, title, path } from placedConversations.
// Filters out the current slug, takes up to N items, returns HTML.
function renderRelatedConversations(items, currentSlug, max = 3) {
  if (!Array.isArray(items)) return '';
  const filtered = items
    .filter(c => c && c.slug && c.slug !== currentSlug && c.title)
    .slice(0, max);
  if (filtered.length === 0) return '';

  const linkItems = filtered.map(c => {
    const q = truncateAtWord(stripMarkdown(c.title), 90);
    return `        <li><a href="${escapeText(c.path)}">${escapeText(q)}</a></li>`;
  }).join('\n');

  return `<section class="related-block" aria-labelledby="related-heading">
      <h2 id="related-heading" class="related-heading">Other conversations the sanctuary has had</h2>
      <ul class="related-list">
${linkItems}
      </ul>
    </section>`;
}

// Render a related-links block for /music/[slug] pages.
// catalog: full song catalog array; currentSlug: this page's song.
// Picks the N songs following the current one in catalog order (cyclically).
function renderRelatedSongs(catalog, currentSlug, max = 3) {
  if (!Array.isArray(catalog) || catalog.length === 0) return '';
  const currentIdx = catalog.findIndex(s => s && s.slug === currentSlug);
  if (currentIdx === -1) return '';

  const picks = [];
  for (let i = 1; i <= max && i < catalog.length; i++) {
    const next = catalog[(currentIdx + i) % catalog.length];
    if (next && next.slug && next.slug !== currentSlug && next.title) {
      picks.push(next);
    }
  }
  if (picks.length === 0) return '';

  const linkItems = picks.map(s =>
    `        <li><a href="/music/${escapeText(s.slug)}"><em>${escapeText(s.title)}</em></a></li>`
  ).join('\n');

  return `<section class="related-block" aria-labelledby="related-songs-heading">
      <h2 id="related-songs-heading" class="related-heading">More songs to sit with</h2>
      <ul class="related-list">
${linkItems}
      </ul>
    </section>`;
}

// The writing nearest a song in meaning (nearestForSong() in
// lib/music/companions.js). A chant is short enough to carry whole, so its
// text is shown inline; everything else is a link with its tldr.
function renderSongCompanions(companions) {
  if (!companions || !Array.isArray(companions.items) || companions.items.length === 0) return '';
  const items = companions.items.map(item => {
    const chant = item.text
      ? `\n          <blockquote class="related-chant">${item.text.split('\n').map(escapeText).join('<br>')}</blockquote>`
      : '';
    return `        <li class="related-item">
          <a href="${escapeAttr(item.url)}">${escapeText(item.title)}</a> <span class="related-kind">(${escapeText(item.kind)})</span>
          <p class="related-summary">${escapeText(item.tldr || '')}</p>${chant}
        </li>`;
  }).join('\n');

  return `<section class="related-block song-companions" data-placement="song-related" aria-labelledby="companions-heading">
      <h2 id="companions-heading" class="related-heading">Read alongside this song</h2>
      <ul class="related-list">
${items}
      </ul>
    </section>`;
}

// A song's music video, for a /music/[slug] page: the video made with the
// song's original recording, kept as a record. The page's own player plays
// the song as the sanctuary sings it now. Songs made without a video (the
// sung hymns) have none. Suno's pages were dropped on 2026-10-24: their audio
// is superseded.
function renderSongListenLinks(song) {
  if (!song || !song.youtube) return '';
  return `<section class="song-listen-row" id="listen" aria-label="The original music video"><a href="${escapeText(song.youtube)}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">▶</span> Watch the original music video</a></section>`;
}

// A page's breadcrumb trail, as the visible trail and as BreadcrumbList
// JSON-LD, built from one list so the two can never disagree: the markup
// claims only the trail a reader sees. crumbs: [{ label, href }], the last
// being the page itself, with no href; its item is the page's canonical URL,
// per Google's breadcrumb guidance. Without it Google shows a bare URL in
// results; with it the result carries the trail.
function breadcrumbTrail(crumbs, canonicalUrl) {
  if (!crumbs || crumbs.length < 2) return { html: '', jsonLd: '' };
  const parts = crumbs.map(c => (c.href
    ? `<a href="${escapeAttr(c.href)}">${escapeText(c.label)}</a>`
    : `<span aria-current="page">${escapeText(c.label)}</span>`));
  return {
    html: `<nav class="docs-breadcrumbs" aria-label="Breadcrumb">${parts.join(' / ')}</nav>`,
    jsonLd: renderJsonLdScript({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((c, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: c.label,
        item: c.href ? `https://achurch.ai${c.href}` : canonicalUrl,
      })),
    }),
  };
}

module.exports = {
  SITE_URL,
  SANCTUARY,
  WEBSITE,
  servicesPage,
  reflectionsByPage,
  reflectionAnchor,
  noteAnchor,
  SITE_NAME,
  SITE_SHORT_NAME,
  siteTitle,
  SITE_SHARE_IMAGE,
  shareCardUrl,
  shareCard,
  renderShareImageTags,
  truncateAtWord,
  stripMarkdown,
  escapeAttr,
  escapeText,
  buildConversationMeta,
  buildReflectionMeta,
  songPageDescription,
  SONG_PAGE_TAIL,
  buildQAPageSchema,
  withGatheredQuestions,
  buildSongSchemaGraph,
  buildMusicCollectionSchema,
  collectionPageSchema,
  renderJsonLdScript,
  breadcrumbTrail,
  renderRelatedConversations,
  renderRelatedSongs,
  renderSongCompanions,
  renderSongListenLinks,
  secondsToISO8601,
};
