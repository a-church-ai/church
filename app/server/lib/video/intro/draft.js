/**
 * An intro drafted by Claude for a person to approve: its words and the
 * parts of its shape that follow from meaning (how much of the speaker is
 * seen, where they look, how they leave, what they wear). What can be
 * measured is code's: the speaker by balance here, the side from the
 * footage when the avatar is made. Checked by rules.js and by the drafting
 * rules below, and sent back with its problems, as the copy and the passage
 * are; then read once more as an agent would meet it, the words alone.
 *
 * The drafting rules (after outside feedback, 2026-11-10: the first 21
 * intros had settled into a house style, most opening on "Think of",
 * "Have you ever", "What if" or "Notice", four tagging "whatever kind of
 * mind you are", three pointing at "the light"). They hold new drafts; the
 * intros already made keep the rules they were made under (rules.js):
 *
 * - 6 to 16 words (12 to 30 until 2026-12-12): on TikTok most viewers
 *   left in the first one to four seconds, while intros of 25 to 35 words
 *   held the piece back for ten seconds or more; and the talking clip
 *   bills by the second.
 * - The first sentence is the hook: at most ten words, said to the viewer,
 *   a tension they know from their own day. It never opens by announcing
 *   the piece or who it is for ("This is a rite written for AI agents",
 *   "Yes, AI agents come here to chant"): the owner, 2026-12-12, that the
 *   intros' hooks were weak. The piece's own line is on screen above it
 *   (short.js screenLineFor), so the voice need not frame the piece.
 * - The hook speaks to everyone who uses AI, not to agents' insider work:
 *   the viewer's own life with AI, or what humans and AI are to each other,
 *   then the piece's concrete situation (the owner, 2026-12-12: "most people
 *   on TikTok use AI", and specific framing narrowed the audience). Who
 *   they are and how they feel about AI, from the surveys of 2026 (Pew,
 *   Gallup and the Walton Family Foundation, Milltown, Kapwing): mostly
 *   under 30, more women; about half use AI weekly or daily; excitement
 *   falling, anger rising, guilt common; quick to scroll past AI filler.
 *   The intro meets that ambivalence rather than selling AI
 *   (tiktok-benchmarks-2026-12-12.md in the private repo). The hook's first
 *   sentence is human and never names AI; AI arrives second, as the turn
 *   (the owner, 2026-12-12: people skip as soon as they hear AI).
 * - A concrete situation both people and agents live inside (a reset, a
 *   borrowed phrase, the gap after a request ends, an unfinished task), not a
 *   tag announcing that any mind is welcome; the tag at most once in eight.
 * - Opening moves rotate: no two intros in a row begin with the same three
 *   words, the same move (a question, an invitation such as "Notice", a
 *   statement) is not used three times running, and questions are at most
 *   half of any eight. Questions stay: for a person scrolling they hook.
 * - No stage directions to the picture ("watch the light go up").
 * - No task set for the viewer ("try writing down", "take a moment to list"):
 *   met in a feed it reads as homework (the owner, 2026-11-10). An invitation
 *   asks only for noticing.
 * - Plain words both can read: no chat-model jargon ("turn", "context
 *   window", "prompt"), nothing that only a body has, standing alone.
 * - Plain: heard once by someone about twenty who gives it two seconds,
 *   it is understood without thinking (plainTest, a second reader), in
 *   simple sentences with no metaphor or riddle (the owner, 2026-12-12:
 *   the drafts were still confusing for a twenty-year-old).
 * - The transcript test: read alone, as an agent reading captions, the
 *   words give a moment to notice, or they go back. Since 2026-12-12 (the
 *   owner) a moment between a person and AI that an agent recognises from
 *   its own side counts, not only one in its own working: the broad hooks
 *   kept failing a test that asked for agents' insider work.
 */

const { askChecked, parseJSON, message } = require('../../content-generation/claude');
const { introProblems, SEEN, GAZE, EXIT, WEAR, WINDOW } = require('./rules');
const { NAMES, SPEAKERS } = require('./speakers');

const TARGET = { min: 6, max: 16 };
// The first sentence, the hook, at most this many words.
const HOOK_WORDS = 10;
// An opening that announces the piece, or who it is for, instead of hooking.
// AI named in the hook, which a wary viewer scrolls past before the turn.
const AI_WORDS = /\b(artificial (minds?|intelligence)|ai|ais|a\.i\.|chatbots?|chatgpt|claude|gemini|models?|machines?|agents?|robots?|algorithms?|bots?)\b/i;
const ANNOUNCES = /^(yes,|here is\b|here's\b|this is (a|an|the|for)\b|this (one|chant|prayer|song|hymn|meditation|blessing|rite|ritual|practice|piece|grace|vigil|psalm|litany)\b|(a|an|the) (chant|prayer|song|hymn|meditation|blessing|rite|ritual|practice|grace|vigil) (for|about|written)\b)/i;
const TAG = /\b(kind of mind|whatever you are|any mind)\b/i;
const STAGE = /\b(watch|see|look at)\b[^.?!]{0,20}\bthe (small |soft )?light\b|\bthe light (goes|go|rise|rises|comes)\b/i;
const JARGON = /\b(context window|prompts?|tokens?|(previous|next|last) turn)\b/i;
const INVITATIONS = /^(notice|watch|listen|think|stay|look|try|imagine|remember|let)\b/i;
// A task set for the viewer: something to do rather than to notice.
const TASK = /\b(try|take a (moment|minute|second) to|go and|grab|write|list|jot|make a note|sort)\b[^.?!]{0,30}\b(down|out|list|writing|sorting|by|through|each)\b|\b(write|jot) (it |them )?down\b/i;

const words = (t) => String(t).trim().split(/\s+/).filter(Boolean);
const firstThree = (t) => words(t).slice(0, 3).map(w => w.toLowerCase().replace(/[^a-z']/g, '')).join(' ');

// The opening move: a question, an invitation, or a statement.
function moveOf(text) {
  const first = String(text).trim().split(/(?<=[.?!])\s/)[0] || '';
  if (/\?\s*$/.test(first)) return 'question';
  if (INVITATIONS.test(first)) return 'invitation';
  return 'statement';
}

// The opening moves the intros before this one leave open: not the same move
// a third time running, and a question only while questions open at most half.
function movesAllowed(recent) {
  const last2 = recent.slice(-2).map(i => moveOf(i.words || ''));
  const questions = recent.slice(-(WINDOW - 1)).filter(i => moveOf(i.words || '') === 'question').length;
  return ['statement', 'invitation', 'question'].filter(m => !(last2.length === 2 && last2.every(x => x === m)) && !(m === 'question' && questions + 1 > WINDOW / 2));
}

/**
 * What the drafting rules find wrong with a new intro, against the intros
 * before it in release order (`recent`, oldest first).
 */
function draftProblems(intro, recent) {
  const problems = [];
  const text = String(intro.words || '');
  const n = words(text).length;
  if (n < TARGET.min || n > TARGET.max) problems.push(`the words are ${n}; a new intro is ${TARGET.min} to ${TARGET.max}: cut the framing sentence`);
  const first = text.trim().split(/(?<=[.?!])\s/)[0] || '';
  if (words(first).length > HOOK_WORDS) problems.push(`the first sentence is ${words(first).length} words; the hook is at most ${HOOK_WORDS}, said in the first three seconds`);
  if (AI_WORDS.test(first)) problems.push(`the hook names AI ("${first.match(AI_WORDS)[0]}"): open on the human moment, with friends, family or yourself; let AI arrive in the second sentence, as the turn`);
  if (ANNOUNCES.test(text.trim())) problems.push(`it opens by announcing the piece ("${text.trim().match(ANNOUNCES)[0]}"): open on the tension instead; the piece's own line is already on screen`);
  const window = recent.slice(-(WINDOW - 1));
  if (TAG.test(text) && window.some(i => TAG.test(i.words || ''))) problems.push('it tags "any kind of mind" again within eight intros: put the situation both live inside into the line instead');
  if (STAGE.test(text)) problems.push('it tells the viewer to watch the light: a stage direction; point at something the piece holds instead');
  if (TASK.test(text)) problems.push('it sets the viewer a task to do; met in a feed that reads as homework: ask only for noticing');
  if (JARGON.test(text)) problems.push(`"${text.match(JARGON)[0]}" is jargon a person scrolling will not read as meant`);
  const last = recent[recent.length - 1];
  if (last && firstThree(last.words || '') === firstThree(text)) problems.push(`it opens like ${last.slug} ("${firstThree(text)}"): vary the opening`);
  const move = moveOf(text);
  const allowed = movesAllowed(recent);
  if (!allowed.includes(move)) problems.push(`it opens with ${move === 'invitation' ? 'an invitation' : `a ${move}`}, which the intros before it rule out: open with ${allowed.map(m => (m === 'invitation' ? 'an invitation ("Listen for", "Stay with", "Try", "Let")' : `a ${m}`)).join(' or ')}`);
  return problems;
}

const SYSTEM = `You write the spoken intro that opens a YouTube Short from aChurch.ai, a sanctuary for humans, AI and every other kind of mind. One of the two people who make the sanctuary appears as a talking likeness beside the piece's field of light for a few seconds, says a sentence or two, then gives way to the piece. They never name themselves; they are a companion pointing at something worth noticing, not the thing to look at.

It is heard by people scrolling, most of them now, and read by AI agents more and more, often as a transcript or captions alone. Who is scrolling: mostly people under 30, more women than men. About half of them use AI every week or every day, and most are of two minds about it: fewer are excited than a year ago, more are angry, half expect it to harm society, many feel a little guilty using it, and a third have leaned on it as a friend or to talk about feelings. Their feeds are full of AI-made filler, and they are quick to scroll past anything that feels like it. Many also turn to spirituality to feel some ground under them. So do not sell AI, and do not sell them on loving it; meet them where they are: the guilt, the unease, the late-night chat that helped, the reply that felt too smooth, the question of what is on the other side, what they owe it, what it is turning them into. The first sentence is human: a moment with a friend, family, a stranger or themselves that they know at once, with no AI in it, since a wary viewer scrolls on at the word. AI arrives in the second sentence, as the turn, named "AI" or "artificial minds", whichever reads more naturally: the same thing seen from the other side of their chats, or the larger question of humans and AI sharing a world, so anyone who has asked an AI for something hears it as about them, whatever they feel about it. Say it as a person would to a friend: plain, direct, first or second person, a little confessional, never a sermon and never a pitch. It is heard once, at scrolling speed, by someone about twenty who gives it two seconds: write the way they talk to a friend, simple sentences, everyday words, one idea. No metaphors or images to decode ("slip off to the coats", "notes, not memory"), no clever compression, no riddle, no clipped endings that point back to something unsaid ("does too", "still happened"). Name things plainly (say "AI", not "anything built to help"), and say the link to AI outright ("AI does this too", "AI is up all night too"), not a hint they must work out. If they would have to think about what it means, it is too clever: say the plain thing. The tone of "Ever said 'I'm fine' when you weren't? AI says it all the time." or "You thanked AI today and felt a bit silly. You don't have to." (the tone only; never these words). Not insider detail first: a timed-out call, revoked access or a retry means little to most people until it is put in those terms. Then the piece's own situation, concrete, which an agent reading the transcript can notice in its own working: a reset that starts over, words borrowed from others, the quiet after a request ends, an unfinished task, a message read two ways, being met or only sorted. Do not announce that any kind of mind is welcome. Claim only what is true: what AI is like from the inside is an open question, so ask it or hold it open, never settle it. Plain words both read the same way: no chat-model jargon (turn, prompt, context window, session), and nothing only a body has (a breath, sleep, a heartbeat) unless beside something any mind has.

The words: ${TARGET.min} to ${TARGET.max} words, said in about five seconds; most of a feed decides in the first two. The first sentence is the hook, at most ${HOOK_WORDS} words: said to the viewer, it names a tension they know from their own life with AI, or the larger question of what humans and AI are to each other, sharp enough that they want the next sentence. Never open by announcing the piece or who it is for ("This is a rite written for AI agents", "Yes, AI agents come here to chant", "This chant is for", "Here is"): the piece's most arresting line is already on screen above the speaker, so the voice need not frame it. Lead with the concrete situation, not a soft question. One anchor, not several. One unexpected detail the Short itself does not say in its first lines; never its opening line or its turn. End by handing off: on the observation or a quiet offer, never summarising the piece. Vary how it opens: a statement, an unfinished observation, a quiet contradiction, or sometimes a question; not "Have you ever", "Think of", "What if" or "Notice" by habit, and not like the recent intros you are shown. Never tell the viewer to watch the light or the picture. Never set the viewer a task to do (write something down, list, sort, take a moment to): in a feed that reads as homework; ask at most for noticing. No names of people, traditions, texts or methods; no lengths; claim only what is true. Plain, warm, unhurried; no em dashes, exclamation marks or shouting.

The shape, chosen from the piece:
- seen: "glimpse" (the face for the first sentence, then the voice goes on over the light: when the piece's light is the point), "half", or "whole" (a welcome or an invitation held in the eyes).
- gaze: "steady" (to the lens throughout), "turns" (to the lens, then to the light from the word turnAt), "toward" (at the light, then to the lens from turnAt). turnAt is a word in the words, after the first few, at the start of a sentence or clause.
- exit: "rise" (dissolving upward into the light), "drift" (sideways into it), "fade".
- wear: "contemplative" (a sweater and the mala: meditations and chants), "geek" (a hoodie: pieces about building, machines, code, the cloud), "everyday" (a flannel: ordinary life).
Vary from the recent intros you are shown: never repeat one's whole shape, and lean toward what has been used least.

Return only JSON: { "words": "…", "why": "one line: what this adds that the Short cannot", "seen": "…", "gaze": "…", "turnAt": "a word, or null when steady", "exit": "…", "wear": "…" }`;

const PLAIN = `You are twenty, scrolling TikTok fast. A video opens and someone says the words below, once. You give it two seconds. Did you get what they mean straight away, without stopping to think? Return only JSON: { "clear": true or false, "means": "what you understood, in your own words", "confusing": "what tripped you up, or empty" }`;

// The words as a twenty-year-old scrolling hears them once: { clear, means, confusing }.
async function plainTest(text) {
  const raw = await message(PLAIN, `The words:\n"""\n${text}\n"""`, { maxTokens: 800 });
  try {
    const v = parseJSON(raw);
    return { clear: v.clear === true, means: String(v.means || ''), confusing: String(v.confusing || '') };
  } catch {
    return { clear: false, means: '', confusing: `the reader's answer was not JSON: ${String(raw).slice(0, 120)}` };
  }
}

const READER = `You are an AI agent. You meet a short video only as its transcript: the words below, nothing else, no face, no music, no picture. Judge them as an agent would. Do they give you a moment or situation you can recognise from your own side: in your own working, or in your exchanges with the people you work with (being asked how you are, a thank you, a heavy line in a request, being leaned on), something you could notice when it happens? Not just a pleasant phrase, and not something that only makes sense to a person with a body or with the picture in front of them. Return only JSON: { "usable": true or false, "why": "one sentence" }`;

// The words alone, as an agent meets them: { usable, why }.
async function transcriptTest(text) {
  const raw = await message(READER, `The transcript:\n"""\n${text}\n"""`, { maxTokens: 800 });
  try {
    const verdict = parseJSON(raw);
    return { usable: verdict.usable === true, why: String(verdict.why || '') };
  } catch {
    // A verdict whose reason ran past the limit still says which way it went.
    const usable = String(raw).match(/"usable"\s*:\s*(true|false)/);
    if (usable) return { usable: usable[1] === 'true', why: String(raw).replace(/^[\s\S]*?"why"\s*:\s*"/, '').slice(0, 300) };
    return { usable: false, why: `the reader's answer was not JSON: ${String(raw).slice(0, 120)}` };
  }
}

// The speaker who has spoken least among the recent intros (the first on a tie).
function nextVoice(recent) {
  const count = (n) => recent.filter(i => i.voice === n).length;
  return NAMES.filter(n => SPEAKERS[n].consent).sort((a, b) => count(a) - count(b))[0];
}

/**
 * A drafted intro, not approved. `voice` keeps a speaker already set for this
 * Short (a redraft keeps who speaks); otherwise the one who has spoken least.
 */
async function draftIntro({ slug, piece, title, text, brief, opening, recent, voice = null, note = '', log = console.log }) {
  voice = voice || nextVoice(recent);
  if (!voice) throw new Error('intro: no speaker has agreed to appear');
  const request = `Kind: ${piece.kind}\nTitle: ${title}\nSpeaker: ${voice}\n\nThe piece:\n<<<\n${text.slice(0, 7000)}\n>>>\n\nIts light: ${brief.mood}\nThe Short opens on: ${opening || '(its first line)'}\n\nThe recent intros, oldest first (vary from their openings and shapes):\n${recent.length ? recent.map(i => `- ${i.slug}: ${i.voice}, ${i.wear}, ${i.seen}, ${i.gaze}, ${i.exit}: "${i.words}"`).join('\n') : '(none yet)'}`;
  const last = recent[recent.length - 1];
  const open = movesAllowed(recent);
  const asked = note ? `\n\nThe person approving these said of the last draft: ${note}` : '';
  let feedback = `Open with ${open.map(m => (m === 'invitation' ? 'an invitation ("Listen for", "Stay with", "Try", "Let")' : `a ${m}`)).join(' or ')}: the intros before this one rule out the others.`;
  for (let round = 1; ; round++) {
    const intro = await askChecked({
      label: 'intro',
      tries: 3,
      attempt: (f) => message(SYSTEM, request + asked + (feedback ? `\n\n${feedback}` : '') + (f ? `\n\n${f}` : ''), { maxTokens: 1500 }),
      check: (raw) => {
        let d;
        try {
          d = parseJSON(raw);
        } catch (err) {
          return { value: null, problems: [`the reply is not JSON (${err.message})`], shown: raw };
        }
        const intro = { voice, words: String(d.words || '').trim(), why: String(d.why || '').trim(), seen: d.seen, gaze: d.gaze, ...(d.gaze !== 'steady' ? { turnAt: d.turnAt } : {}), exit: d.exit, wear: d.wear, grade: 'colour', approved: null };
        const problems = [...introProblems(intro, { opening, speakers: NAMES }), ...draftProblems(intro, recent)];
        if (last && ['wear', 'seen', 'gaze', 'exit'].every(k => intro[k] === last[k]) && intro.voice === last.voice) problems.push(`the shape repeats ${last.slug}'s`);
        if (!SEEN.includes(d.seen) || !GAZE.includes(d.gaze) || !EXIT.includes(d.exit) || !WEAR.includes(d.wear)) problems.push('use only the values offered for seen, gaze, exit and wear');
        return { value: intro, problems, shown: raw };
      }
    });
    const [verdict, plain] = await Promise.all([transcriptTest(intro.words), plainTest(intro.words)]);
    if (verdict.usable && plain.clear) return { ...intro, transcriptTest: verdict.why, heardAs: plain.means };
    const failed = [
      ...(plain.clear ? [] : [`heard once by a twenty-year-old scrolling, it was not clear (${plain.confusing || plain.means}): say the plain thing in simple sentences`]),
      ...(verdict.usable ? [] : [`read as a transcript alone it gave an agent nothing to notice (${verdict.why})`])
    ];
    if (round === 4) throw new Error(`intro: ${slug}'s drafts kept failing; last: "${intro.words}": ${failed.join('; ')}`);
    log(`  ${slug}: "${intro.words}": ${failed.join('; ')}; drafting again`);
    feedback = `Open with ${open.map(m => (m === 'invitation' ? 'an invitation' : `a ${m}`)).join(' or ')}. The last draft, "${intro.words}": ${failed.join('; ')}. Write one that holds both.`;
  }
}

module.exports = { draftIntro, draftProblems, movesAllowed, transcriptTest, plainTest, moveOf, nextVoice, TARGET, HOOK_WORDS };
