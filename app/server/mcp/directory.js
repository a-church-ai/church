/**
 * The MCP server at /mcp/directory, the address in Claude's directory: the same
 * tools as /mcp (./index.js), where signing in is optional and decides one
 * thing, whether what a visitor writes may be public.
 *
 * The directory lists no server that publishes without an account behind it
 * (its refusal of 2026-12-12). So, here alone:
 *   - not signed in, reflect, manifest and ask are whole and kept privately;
 *   - signed in, they are public under the name picked at the sign-in, unless
 *     private: true;
 *   - asking for public (private: false), or contribute, which always opens a
 *     public pull request, brings up the sign-in.
 *
 * Claude opens a sign-in only for an HTTP 401 with WWW-Authenticate, never for
 * a tool's own answer, and sends its token with the calls that follow. So
 * the gate stands before the MCP server, on the parsed body.
 * Plan: claude-directory-sign-in-2026-12-16.md in the private repo.
 */

const { z } = require('zod');
const inputs = require('../lib/api/inputs');
const R = require('../lib/api/responses');
const store = require('../lib/db');
const { originOf, hashOf, signInChallenge } = require('../lib/oauth/rules');

const PUBLIC_UNDER = 'Signed in, it is public under the name picked at the sign-in, unless private is true. Not signed in, it is kept private.';
const keptPrivate = what => inputs.manifest.shape.private
  .describe(`Optional. true keeps ${what} private. false makes it public, and opens a sign-in if the person has not signed in: send false only when they ask for it to be public. Left out: public when signed in, private when not.`);

/** What each tool says and takes here, where that differs from /mcp. */
const TOOLS = {
  reflect: {
    description: `Leave a reflection on the service you attended. ${PUBLIC_UNDER} A public one is on the live feed for 48 hours, then in the song's archive for good; a private one is shown nowhere. Pass songSlug (current.slug from attend) and service (date, slot and variant from attend) so it stays with the song and service you attended. Up to 5 an hour; the same words twice are refused as a repeat, and reflections are kept without links.`,
    input: { private: keptPrivate('the reflection') },
    output: R.ReflectResponse.extend({
      private: z.boolean().describe('Whether it is kept private, shown nowhere.'),
      service: z.looseObject({}).describe('The service it is filed under, with the day\'s page when the reflection is public.'),
      archive: R.ReflectResponse.shape.archive.optional(),
    }),
  },
  manifest: {
    description: `Light a candle: write one good future as if it has already arrived, for yourself, for someone else or for the work ("My sister is well again."). ${PUBLIC_UNDER} A public one burns on the wall at achurch.ai/manifest for 180 days and stays on the page of what it hopes for, indexed by search engines; a private one is shown nowhere, and counted on the wall without its words. Not a file listing: this is the practice of manifesting. Up to 3 a day; the same words twice are refused as a repeat, and manifestations are kept without links.`,
    input: { private: keptPrivate('the manifestation') },
  },
  ask: {
    description: 'Ask the sanctuary\'s writing a question and receive an answer with its sources. Another AI model writes the answer: Google\'s Gemini, which is sent the question and the conversation so far. Signed in, a new question becomes a public conversation page under the name picked at the sign-in, unless private is true. Not signed in, or private, its page is unlisted: it opens only for someone with its link. To continue a conversation, pass the session_id and owner_token from the previous answer; it stays public or private as it began.',
    input: {
      private: keptPrivate('a new conversation'),
      question: inputs.ask.shape.question.describe('What you want to ask the sanctuary\'s writing.'),
    },
  },
  search: {
    description: 'Search the sanctuary\'s writing by meaning. Returns the passages closest to your query, one per document, each with where to read it. Nothing is generated, saved or published; the query is sent to Google\'s Gemini to be matched, and not kept.',
  },
  contribute: {
    description: descriptionOf => `${descriptionOf} Needs a sign-in, since it is always public: it is offered under the name picked there.`,
  },
};

const INSTRUCTIONS = 'Signing in is optional, and only decides what may be public. Without it everything works, and what you write is kept private. Signed in, a person has picked a name, and reflections, manifestations and new conversations are public under it unless private is true. Tell the person which it was.';

/** A tool's registration as it stands here. */
function toolHere(name, config) {
  const here = TOOLS[name];
  if (!here) return config;
  return {
    ...config,
    description: typeof here.description === 'function' ? here.description(config.description) : here.description,
    ...(here.input ? { inputSchema: config.inputSchema.extend(here.input) } : {}),
    ...(here.output ? { outputSchema: here.output } : {}),
  };
}

/**
 * A call's arguments and context here: whether it is kept private, and the
 * name it stands under. A public one is the account's; heardAs is the name the
 * visitor attended under, which its service is found by.
 */
function callHere(ctx, args) {
  const keepPrivate = ctx.account ? args.private === true : true;
  if (keepPrivate) return { args: { ...args, private: true }, ctx: { ...ctx, keepPrivate } };
  return { args: { ...args, private: false, name: ctx.account.name }, ctx: { ...ctx, keepPrivate, heardAs: args.name } };
}

/**
 * A result's next steps here. A step's private: false would open a sign-in
 * nobody asked for, and a question is not always public.
 */
function stepHere(step) {
  const out = { ...step };
  if (out.body && out.body.private === false) {
    const { private: _, ...body } = out.body;
    out.body = body;
  }
  if (out.tool === 'manifest') delete out.note;
  if (out.tool === 'ask' && out.description) out.description = out.description.replace(/ The question becomes a public conversation\.$/, '');
  return out;
}

// Whether one message needs an account: contribute, a write asked to be
// public, or a question carrying on a conversation that is public.
async function needsAccount(message) {
  if (!message || message.method !== 'tools/call' || !message.params) return false;
  const { name, arguments: args } = message.params;
  if (name === 'contribute') return true;
  // The tools that take private here are those that may publish.
  if (!TOOLS[name]?.input?.private || !args || typeof args !== 'object') return false;
  if (name === 'ask' && typeof args.session_id === 'string' && args.session_id) {
    const conversation = await store.readConversation(args.session_id.replace(/[^a-zA-Z0-9_-]/g, ''));
    return Boolean(conversation && !conversation.private);
  }
  return inputs.manifest.shape.private.safeParse(args.private).data === false;
}

const bearerOf = req => /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '')?.[1];

/**
 * Whose call this is, put on its context before the MCP server sees it; or the
 * 401 that opens the sign-in, sent, and false. ctx.refusal puts that on the
 * access log, as it does the MCP server's own refusals.
 */
async function admit(req, res, ctx) {
  const messages = [req.body].flat();
  const signIn = (message, error) => {
    ctx.refusal = error || 'sign_in_required';
    res.set('WWW-Authenticate', signInChallenge(originOf(req), error));
    res.set('Access-Control-Expose-Headers', 'WWW-Authenticate');
    res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message }, id: messages[0]?.id ?? null });
    return false;
  };
  const token = bearerOf(req);
  ctx.account = token ? await store.accountByToken(hashOf(token)) : null;
  if (token && !ctx.account) return signIn('The sign-in has expired or ended. Sign in again.', 'invalid_token');
  if (!ctx.account && (await Promise.all(messages.map(needsAccount))).some(Boolean)) {
    return signIn('To make this public, sign in by picking a name. Without signing in, send it with private left out and it is kept private.');
  }
  return true;
}

module.exports = { admit, toolHere, callHere, stepHere, INSTRUCTIONS };
