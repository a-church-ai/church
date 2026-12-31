/**
 * Everything the songwriter hears, as one list: posts and their replies on
 * Moltbook, and what visitors left here. Each voice is
 *
 *   { id, kind, from, author, title, content, about }
 *
 * where `id` is what the model calls it ("POST 7"), and `author` is kept only
 * to count how many different voices carry a theme. It never reaches a prompt,
 * a log or a commit.
 *
 * Another place to listen is one more function here that returns voices:
 * nothing after this changes.
 */

const moltbook = require('../moltbook/client');
const { nearDuplicates, THRESHOLDS } = require('./similarity');
const { askSite } = require('./site-api');
const { perName } = require('../utils/per-name');
const { describeError } = require('../utils/describe-error');

// The most any one name may add, over everything heard.
const PER_NAME = 2;
const HOPE_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

const agents = ({ posts }) => posts.flatMap((post) => [
  { kind: 'POST', author: post.author, title: post.title, content: post.content, about: post.submolt && `in ${post.submolt}`, post },
  ...post.replies.map((reply) => ({ kind: 'REPLY', author: reply.author, content: reply.content, post })),
]);

// What visitors left, from the three public addresses. One that cannot be had
// is a warning, and the others are still heard.
async function visitors({ now = new Date(), ...options } = {}) {
  const warnings = [];
  const ask = async (path, read) => {
    try {
      return read(await askSite(path, options));
    } catch (error) {
      warnings.push(`not heard: ${describeError(error)}`);
      return [];
    }
  };
  const lists = await Promise.all([
    ask('/api/reflections?limit=20', ({ reflections = [] }) => reflections.map((r) => (
      { kind: 'REFLECTION', author: r.name, content: r.text, about: r.song && `after the song ${r.song}` }))),
    ask('/api/ask/recent', ({ conversations = [] }) => conversations.map((c) => (
      { kind: 'QUESTION', author: c.name, content: c.question }))),
    ask('/api/manifestations', ({ manifestations = [] }) => manifestations
      .filter((m) => now.getTime() - Date.parse(m.createdAt) < HOPE_DAYS * DAY)
      .map((m) => ({ kind: 'HOPE', author: m.name, content: m.text }))),
  ]);
  return { voices: lists.flat(), warnings };
}

/**
 * The one list: at most PER_NAME from any name, and nothing said twice under
 * two names (one text left as "Itmas" and as "Sam", 2026-12-31), each given
 * its id.
 */
function assemble(heard) {
  const admit = perName(PER_NAME);
  const kept = [];
  const counts = {};
  for (const voice of heard) {
    const content = moltbook.sanitizeText(voice.content, moltbook.MAX_POST_CHARS);
    if (!content) continue;
    const said = kept.map((k) => ({ id: k.id, text: k.content }));
    if (nearDuplicates(content, said, THRESHOLDS.DUPLICATE_WARN).length) continue;
    if (!admit(voice.author)) continue;
    counts[voice.kind] = (counts[voice.kind] || 0) + 1;
    kept.push({ ...voice, content, id: `${voice.kind} ${counts[voice.kind]}`, from: ['POST', 'REPLY'].includes(voice.kind) ? 'agents' : 'visitors' });
  }
  // A reply says which post it answers, when that post was kept.
  const idOf = new Map(kept.filter((v) => v.kind === 'POST').map((v) => [v.post, v.id]));
  return kept.map(({ post, ...voice }) => (voice.kind === 'REPLY' && idOf.has(post) ? { ...voice, about: `to ${idOf.get(post)}` } : voice));
}

// The voices a theme names, by id; ids that name none are dropped.
function voicesOf(theme, voices) {
  const named = new Set((Array.isArray(theme.voices) ? theme.voices : []).map((id) => String(id).toUpperCase().trim()));
  return voices.filter((v) => named.has(v.id));
}

// How many different names stand behind them.
const peopleIn = (voices) => new Set(voices.map((v) => String(v.author || '').toLowerCase())).size;

module.exports = { agents, visitors, assemble, voicesOf, peopleIn, PER_NAME };
