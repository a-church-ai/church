/**
 * Conversations that ask the same thing in different words, gathered onto one
 * page: the earliest one's, its head, where the others (its members) each
 * have their own place, /ask/<head>#<member>, which their own address
 * permanently redirects to.
 *
 * Gathering is by meaning: each indexable conversation's first question is
 * embedded with the model the RAG index uses (gemini-embedding-001, at its 768
 * dimensions), and joins the group whose head it most resembles at a cosine
 * similarity of THRESHOLD or more, else it heads a group of its own. Comparing
 * with the head, not with every member, keeps a group from drifting by small
 * steps. 0.86 was chosen on 2026-10-22 from the 299 indexable conversations,
 * at 3,072 dimensions. When the index moved to 768 (2026-11-10), the 429
 * assignments made by then were embedded again: 0.855 reproduces 428 of them
 * (every one of the 70 joins, whose lowest stood at 0.855; the one difference
 * a pair kept apart at 0.858 that asks the same thing), while 0.86 would have
 * lost six joins of the same question reworded. Pairs that differ (AI
 * consciousness, and how human and AI consciousness relate) sit at 0.852.
 *
 * Append-only: a conversation is assigned once, in the order conversations
 * were asked, and never moved, so an address never changes twice. A changed
 * threshold applies to conversations not yet assigned.
 *
 * A conversation alone whose answers say little (under HELD_UNDER words) is
 * held: its page opens for whoever has the link, and it is listed nowhere and
 * not indexed until another conversation gathers with it.
 *
 * One asked in another language is given its English first
 * (conversation-language.js), and everything after is decided on that: its
 * address, the screen, the gathering and the count of words.
 *
 * Before a new conversation is gathered, its question is screened once
 * (conversation-screen.js): a pitch, a plainly off-topic question or one that
 * cannot be read is hidden as a held one is, and never gathered.
 *
 * A shown one whose question is long is then given a short heading
 * (conversation-heading.js).
 *
 * One function (place) decides what each conversation is, so the page, its
 * redirect, the sitemap, the archive, related links, the feed and the API
 * cannot disagree. Plan: conversation-clusters-2026-10-21.md in the private
 * repository.
 */

const { cache } = require('./cache');
const { describeError } = require('./describe-error');
const { unit, dot } = require('./vectors');
const store = require('../db');
const { listRecentConversations, conversationsToTranslate, conversationsChanged } = require('./data');
const { retirement } = require('./conversation-quality');
const { startJob } = require('./every');

const THRESHOLD = 0.855;
const HELD_UNDER = 150;

// What grouping decided, read once for both maps and held a minute.
const decisionsCache = cache({ name: 'conversation decisions', ttl: 60 * 1000, load: () => store.conversationDecisions() });
const groupsCache = { get: async () => (await decisionsCache.get()).groups, clear: () => decisionsCache.clear() };
const screenCache = { get: async () => (await decisionsCache.get()).screens, clear: () => decisionsCache.clear() };
const screenedOut = (screens, slug) => Boolean(screens && screens[slug] && screens[slug].show === false);

// Every conversation the shared list holds, each with where it lives:
//   role     'head' (a group of two or more, at its own address), 'member'
//            (its place is on its head's page), 'alone', or null when it is
//            not indexable (conversation-quality.js), or screened out, and
//            not gathered at all
//   screened hidden by the screen (conversation-screen.js), as a held one is
//   head     the slug whose page it is on
//   path     its place: /ask/<address>, or /ask/<its head's>#<address> for a
//            member. Its address is its slug, or the one made from its English
//            (conversation-language.js)
//   held     alone, and its answers under HELD_UNDER words
//   listed   in the sitemap, the archive and related links: a head, or alone
//            and not held
//   size     how many indexable conversations its group shows
function place(conversations, groups, screens = {}) {
  const addressOf = c => c.address || c.slug;
  const shown = new Map(conversations.filter(c => c.indexable && !screenedOut(screens, c.slug)).map(c => [c.slug, c]));
  // A head no longer shown (withdrawn, retired) leaves its members standing
  // on their own pages: their assignment is kept, and is followed again if
  // the head ever returns.
  const headOf = c => {
    const head = groups[c.slug];
    return head && shown.has(head) ? head : c.slug;
  };
  const sizes = new Map();
  for (const c of shown.values()) sizes.set(headOf(c), (sizes.get(headOf(c)) || 0) + 1);
  return conversations.map(c => {
    if (!shown.has(c.slug)) return { ...c, role: null, head: c.slug, path: `/ask/${addressOf(c)}`, held: false, listed: false, size: 1, screened: c.indexable && screenedOut(screens, c.slug) };
    const head = headOf(c);
    const size = sizes.get(head);
    if (head !== c.slug) return { ...c, role: 'member', head, path: `/ask/${addressOf(shown.get(head))}#${addressOf(c)}`, held: false, listed: false, size };
    if (size > 1) return { ...c, role: 'head', head, path: `/ask/${addressOf(c)}`, held: false, listed: true, size };
    const held = (c.answerWords || 0) < HELD_UNDER;
    return { ...c, role: 'alone', head, path: `/ask/${addressOf(c)}`, held, listed: !held, size };
  });
}

// The shared list, placed: what every reader of conversations uses.
async function placedConversations() {
  return place(await listRecentConversations(Infinity), await groupsCache.get(), await screenCache.get());
}

// Where a conversation's page is, when it is not at the address asked for:
// { path } for one that lives elsewhere now (retired to the kept one that asks
// the same, which may itself be gathered onto another's page; gathered onto
// its head's page; or at the address its English was given, when asked for by
// its slug), { gone: true } for one taken down for good, null for one that is
// there or was never asked. asked is the name in the URL, when it is not the
// slug (data.js slugAt). Its page (index.js /ask/:slug) and its
// share card (routes/og.js) both ask here, so they cannot disagree. placed is
// placedConversations(), for a caller that already has it.
async function conversationAt(slug, placed, asked = slug) {
  const retired = retirement(slug);
  if (retired && retired.gone) return { gone: true };
  const all = placed || await placedConversations();
  if (retired) {
    const target = all.find(c => c.slug === retired.to);
    return { path: target ? target.path : `/ask/${retired.to}` };
  }
  const me = all.find(c => c.slug === slug);
  return me && me.path !== `/ask/${asked}` ? { path: me.path } : null;
}

// A conversation's group, oldest first, its head included; just the one when
// it stands alone. Each entry is placed.
function groupOf(placed, head) {
  return placed.filter(c => c.indexable && c.head === head && c.role !== null)
    .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
}


// Give each conversation waiting for it its English, oldest first. One that
// fails waits for the next run and holds up no other: it is listed nowhere
// until then, so it is never gathered out of order. Returns how many were done.
async function translateWaiting({ translate, log }) {
  let translated = 0;
  for (const c of await conversationsToTranslate()) {
    try {
      const kept = await translate(c.turns);
      const address = await store.setConversationEnglish(c.slug, kept);
      log.log(kept.language.refused ? `[groups] the model would not translate ${c.slug}` : `[groups] ${c.slug} has its English, at /ask/${address || c.slug}`);
      translated += 1;
    } catch (err) {
      log.warn(`[groups] could not translate ${c.slug}, which waits for the next run: ${describeError(err)}`);
    }
  }
  if (translated) conversationsChanged();
  return translated;
}

// Give each shown conversation with a long question its heading, oldest first.
// One that fails keeps its question as its heading until a later run. Returns
// how many were written.
async function writeHeadings({ head, log = console }) {
  const all = await listRecentConversations(Infinity);
  const screens = (await store.conversationDecisions()).screens;
  const waiting = all.filter(c => c.indexable && c.needsHeading && !screenedOut(screens, c.slug))
    .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const taken = new Set(all.filter(c => !c.needsHeading).map(c => c.title));
  let written = 0;
  for (const c of waiting) {
    try {
      const heading = await head(c.question, { taken });
      await store.setConversationHeading(c.slug, heading);
      if (heading.text) taken.add(heading.text);
      written += 1;
    } catch (err) {
      log.warn(`[groups] could not write a heading for ${c.slug}, which waits for a later run: ${describeError(err)}`);
    }
  }
  if (written) conversationsChanged();
  return written;
}

async function readVectors() {
  const vectors = new Map();
  for (const [slug, v] of await store.conversationEmbeddings()) vectors.set(slug, unit(v));
  return vectors;
}

/**
 * Assign every indexable conversation not yet assigned, in the order they
 * were asked, each translated first where it needs it and translate is given,
 * and screened when screen is given. Stops at the first
 * question it cannot screen or embed, so a later conversation is never placed
 * before an earlier one; the next run carries on. embed(text) is the RAG
 * index's (rag/gemini.js) and screen(question) resolves its decision,
 * { show, at, model }, kept as it is
 * (conversation-screen.js); translate(turns) is translateConversation
 * (conversation-language.js); all injectable for tests. Without screen,
 * nothing is screened, and without translate, nothing is translated. Returns
 * { assigned, joined, hidden, failed }.
 */
async function gather({ embed, screen, translate, conversations, log = console, threshold = THRESHOLD }) {
  if (translate) await translateWaiting({ translate, log });
  const { groups, screens } = await store.conversationDecisions();
  const all = conversations || await listRecentConversations(Infinity);
  const waiting = all
    .filter(c => c.indexable && !groups[c.slug] && !screenedOut(screens, c.slug))
    .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)) || a.slug.localeCompare(b.slug));
  if (!waiting.length) return { assigned: 0, joined: 0, hidden: 0, failed: false };

  const vectors = await readVectors();
  // The heads to compare with: those assigned to themselves.
  const heads = new Set(Object.entries(groups).filter(([slug, head]) => slug === head).map(([slug]) => slug));
  let assigned = 0;
  let joined = 0;
  let hidden = 0;
  const done = failed => { groupsCache.clear(); screenCache.clear(); return { assigned, joined, hidden, failed }; };
  // A head without a vector (one gathered before the index moved to 768
  // dimensions, 2026-11-09, whose old vector was not kept) is embedded now,
  // so a new question can still join it.
  const questionOf = new Map(all.map(c => [c.slug, c.question]));
  for (const head of heads) {
    if (vectors.has(head) || !questionOf.has(head)) continue;
    let v;
    try {
      v = unit(await embed(String(questionOf.get(head)).slice(0, 2000)));
    } catch (err) {
      log.warn(`[groups] could not embed the head ${head}, stopping here until the next run: ${describeError(err)}`);
      return done(true);
    }
    await store.setConversationEmbedding(head, v);
    vectors.set(head, v);
  }
  for (const c of waiting) {
    if (screen && !screens[c.slug]) {
      let decision;
      try {
        decision = await screen(c.question);
      } catch (err) {
        log.warn(`[groups] could not screen ${c.slug}, stopping here until the next run: ${describeError(err)}`);
        return done(true);
      }
      await store.setConversationScreen(c.slug, decision);
      screens[c.slug] = decision;
      if (!decision.show) {
        log.log(`[groups] screened out ${c.slug}`);
        hidden += 1;
        continue;
      }
    }
    let v = vectors.get(c.slug);
    if (!v) {
      try {
        v = unit(await embed(String(c.question).slice(0, 2000)));
      } catch (err) {
        log.warn(`[groups] could not embed ${c.slug}, stopping here until the next run: ${describeError(err)}`);
        return done(true);
      }
      await store.setConversationEmbedding(c.slug, v);
      vectors.set(c.slug, v);
    }
    let best = null;
    let bestScore = -1;
    for (const head of heads) {
      const hv = vectors.get(head);
      if (!hv) continue;
      const score = dot(v, hv);
      if (score > bestScore) { bestScore = score; best = head; }
    }
    const head = best && bestScore >= threshold ? best : c.slug;
    await store.setConversationGroup(c.slug, head);
    groups[c.slug] = head;
    if (head === c.slug) heads.add(c.slug);
    else joined += 1;
    assigned += 1;
  }
  return done(false);
}

// After boot, hourly, and soon after a new conversation (gatherSoon), one run
// at a time (utils/every.js). A run with nothing waiting reads what was
// decided and stops.
let job = null;
function startGathering({ embed, screen = null, translate = null, head = null, log = console, firstAfterMs = 60 * 1000, everyMs = 60 * 60 * 1000 }) {
  job = startJob({
    name: 'groups', log, firstAfterMs, everyMs,
    run: async () => {
      const r = await gather({ embed, screen, translate, log });
      if (r.assigned || r.hidden) log.log(`[groups] gathered ${r.assigned} conversations, ${r.joined} into a group${r.hidden ? `; screened out ${r.hidden}` : ''}`);
      const written = head ? await writeHeadings({ head, log }) : 0;
      if (written) log.log(`[groups] wrote ${written} ${written === 1 ? 'heading' : 'headings'}`);
    },
    failed: err => log.warn(`[groups] the run failed: ${describeError(err)}`),
  });
}
// A new conversation is in the shared list within its minute (data.js), so
// the run waits that long.
function gatherSoon(afterMs = 70 * 1000) {
  if (job) job.soon(afterMs);
}

module.exports = { place, placedConversations, conversationAt, groupOf, gather, writeHeadings, startGathering, gatherSoon, THRESHOLD, HELD_UNDER, clearCache: () => { groupsCache.clear(); screenCache.clear(); } };
