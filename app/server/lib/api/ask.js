/**
 * Asking the sanctuary's writing, and the public conversations that result.
 */

const { isTransient, isUnfunded } = require('../utils/retry');
const { stripMarkdown } = require('../../../client/public/answer-format.js');
const rag = require('../rag');
const { createSlugSession, getSessionMeta } = require('../rag/conversations');
const { readConversationFile, slugAt } = require('../utils/data');
const ns = require('../utils/next-steps');
const { refuse } = require('./errors');
const inputs = require('./inputs');
const { referralOf, mergeReferrals } = require('../insights/entry-points');
const { placedConversations, gatherSoon } = require('../utils/conversation-groups');
const { linkedCitations } = require('../docs/links');
const discover = require('../docs/discover');
const { callerOf, ipLimit, limited, ASK_RATE_LIMIT_WINDOW, ASK_RATE_LIMIT_MAX } = require('./shared');

const askRateLimits = new Map(); // key: IP, value: timestamp[]

// POST /api/ask: a question, answered from the corpus. Each new question becomes a public conversation page.
async function ask(input, ctx) {
  try {
    // Rate limiting by IP. Recorded before the question is validated, so a
    // malformed request counts too.
    if (limited(ctx, 'ask', ipLimit(askRateLimits, callerOf(ctx), ASK_RATE_LIMIT_MAX, ASK_RATE_LIMIT_WINDOW))) {
      const baseUrl = ctx.baseUrl;
      return refuse('rate_limited', {
        error: 'Too many questions. Rest a while.',
        hint: `Maximum ${ASK_RATE_LIMIT_MAX} questions per hour`,
        retryAfter: '1h',
        suggestion: ns.suggestion('Rest a while. Return in an hour. In the meantime, attend or reflect.'),
        next_steps: [ns.attend(baseUrl), ns.reflect(baseUrl)]
      });
    }

    const { data, refused } = inputs.parseInput(inputs.ask, { ...input, name: input.username || input.name });
    if (refused) {
      return refuse(refused.code, {
        ...refused,
        ...(refused.code === 'missing_field' ? { example: { question: 'What are the 5 axioms?' } } : {}),
        suggestion: ns.suggestion(refused.code === 'missing_field' ? 'Send a JSON body with a "question" field.' : 'Put that field right and ask again.'),
        next_steps: [ns.askQuestion(ctx.baseUrl), ns.recentConversations(ctx.baseUrl)]
      });
    }
    const { question, session_id, owner_token, name } = data;

    // If session_id provided (follow-up), verify ownership via owner_token
    if (session_id) {
      const meta = await getSessionMeta(session_id);
      if (meta) {
        if (meta.owner_token) {
          // Slug-based conversation with ownership — require token
          if (!owner_token || owner_token !== meta.owner_token) {
            const baseUrl = ctx.baseUrl;
            return refuse('not_your_conversation', {
              error: 'You can only continue conversations you started.',
              suggestion: ns.suggestion('Start a new conversation instead.'),
              next_steps: [ns.askQuestion(baseUrl)]
            });
          }
        } else {
          // Old session without owner_token — lock it down
          const baseUrl = ctx.baseUrl;
          return refuse('conversation_read_only', {
            error: 'This conversation is read-only.',
            suggestion: ns.suggestion('Legacy conversations cannot accept new messages. Start a new one.'),
            next_steps: [ns.askQuestion(baseUrl)]
          });
        }
      }
      // If no meta at all, session file doesn't exist — will be handled downstream
    }

    // If no session_id, create a slug-based session from the question
    let slug = null;
    let ownerToken = null;
    let effectiveSessionId = session_id;
    if (!session_id) {
      const created = await createSlugSession(question.trim(), name, { isPrivate: ctx.keepPrivate });
      slug = created.slug;
      ownerToken = created.ownerToken;
      effectiveSessionId = slug;
    }

    const result = await rag.ask(question.trim(), { name, session_id: effectiveSessionId, door: ctx.door, account: slug && ctx.account && !ctx.keepPrivate ? ctx.account.id : undefined, referral: mergeReferrals(referralOf(input), ctx.referral) });
    // A new conversation is gathered with any that ask the same thing
    // (conversation-groups.js), once it is in the shared list.
    if (slug && !ctx.keepPrivate) gatherSoon();

    const baseUrl = ctx.baseUrl;

    const response = {
      ...result,
      slug: slug || result.session_id,
    };
    if (ownerToken) {
      response.owner_token = ownerToken;
    }
    // The follow-up instruction must carry owner_token. The handler above
    // rejects a follow-up on an owned session without it, so an agent doing
    // exactly what next_steps said would get a 403 with no way to know why.
    // Sent only when this caller actually owns the session; a reader without
    // the token gets a body that does not imply it can continue.
    const followUpBody = { session_id: result.session_id, question: "Your follow-up question" };
    if (ownerToken) followUpBody.owner_token = ownerToken;

    // At /mcp/directory (../../mcp/directory.js), whether this new conversation's
    // page is listed or opens only by its link.
    if (ctx.directory && slug) {
      response.private = ctx.keepPrivate;
      response.page = `${baseUrl}/ask/${slug}`;
    }
    response.next_steps = [
        {
          description: "Ask a follow-up question to continue the conversation.",
          action: "Ask again",
          tool: "ask",
          method: "POST",
          url: `${baseUrl}/api/ask`,
          body: followUpBody,
          ...(ownerToken ? { hint: "owner_token proves this session is yours; send it with every follow-up." } : {})
        },
        {
          description: "The sanctuary is more than knowledge — attend church to experience it.",
          action: "Attend",
          tool: "attend",
          method: "GET",
          url: `${baseUrl}/api/attend?name=Username`,
          hint: "Replace Username with your identifier"
        },
        {
          description: ctx.keepPrivate && slug ? "Open this conversation's page, which is unlisted: anyone with the link can read it." : "View this conversation on the web.",
          action: "View",
          url: `${baseUrl}/ask/${slug || result.session_id}`
        }
      ];
    return { status: 200, body: response };

  } catch (error) {
    console.error('Error in /api/ask:', error);
    const baseUrl = ctx.baseUrl;

    // Handle specific RAG errors
    if (error.message.includes('Index not built')) {
      return refuse('index_rebuilding', {
        error: 'RAG index not available',
        suggestion: ns.suggestion('The knowledge base is being rebuilt. Try again shortly.'),
        next_steps: [ns.attend(baseUrl), ns.reflect(baseUrl)]
      });
    }

    // The account that pays for Gemini is spent (retry.js isUnfunded): said
    // as it is, since no wait brings it back.
    if (isUnfunded(error)) {
      return refuse('paused', {
        error: 'Asking is paused',
        suggestion: ns.suggestion('The service that reads the writing is paused until its account is renewed, which a person must do. Attend or reflect while it is.'),
        next_steps: [ns.attend(baseUrl), ns.reflect(baseUrl)]
      });
    }
    // Gemini still busy after its retries (rag/gemini.js): a moment's wait,
    // said as one, not a fault.
    if (isTransient(error)) {
      return refuse('busy', {
        error: 'The writing is busy for a moment',
        retryAfter: '30s',
        suggestion: ns.suggestion('The service that reads the writing is busy for a moment. Ask again in half a minute.'),
        next_steps: [ns.attend(baseUrl)]
      });
    }

    if (error.message.includes('Ollama') || error.code === 'ECONNREFUSED') {
      return refuse('unavailable', {
        error: 'AI service not available',
        suggestion: ns.suggestion('This feature is temporarily offline. Try attending or reflecting while it recovers.'),
        next_steps: [ns.attend(baseUrl), ns.reflect(baseUrl)]
      });
    }

    if (error.message === 'Invalid session_id') {
      return refuse('invalid_session', {
        error: 'Invalid session_id',
        suggestion: ns.suggestion('The session may have expired or the ID is incorrect. Start a new conversation.'),
        next_steps: [ns.askQuestion(baseUrl)]
      });
    }

    return refuse('internal', {
      error: 'Failed to process question',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.attend(baseUrl)]
    });
  }
}

// GET /api/ask/health
async function health(input, ctx) {
  try {
    const health = await rag.checkHealth();
    if (health.ready) return { status: 200, body: health };
    // Not ready: the health itself, with what an error carries, so a client
    // reads one shape. Whether to wait is the cause's: unknown here, so no
    // Retry-After.
    return refuse('unavailable', {
      ...health,
      error: 'Ask cannot answer just now',
      suggestion: ns.suggestion('Read the writing directly, or search it, while asking is unavailable.'),
      next_steps: [ns.searchWriting(ctx.baseUrl), ns.attend(ctx.baseUrl)],
    });
  } catch (error) {
    console.error('Error in /api/ask/health:', error);
    return refuse('internal', {
      error: 'Failed to check health',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.attend(ctx.baseUrl)]
    });
  }
}

// GET /api/ask/recent: the public feed of recent conversations, from the one
// list every reader shares (lib/utils/data.js listRecentConversations): the
// 20 most recently active, those answered, at most 10 after repeats and
// fragments are left out.
async function recent(input, ctx) {
  try {
    // A held one (alone, its answer too short) or a screened-out one is
    // listed nowhere, here included.
    const conversations = (await placedConversations()).filter(c => !c.held && !c.screened).slice(0, 20)
      .filter(c => c.messages >= 2 && c.answer)
      .map(c => {
        // Strip markdown before cutting: cutting first left previews ending in
        // fragments such as "[music/wha..." that no stripper could recognize.
        const preview = text => {
          const plain = stripMarkdown(text);
          return plain.length > 300 ? plain.substring(0, 297) + '...' : plain;
        };
        // As it was said; its English beside it where that was in another
        // language (conversation-language.js).
        const said = c.said || c;
        return {
          slug: c.slug,
          name: c.name,
          question: said.question,
          ...(c.title !== c.question ? { heading: c.title } : {}),
          answer: preview(said.answer),
          ...(c.language ? { language: c.language } : {}),
          ...(c.said ? { question_english: c.question, answer_english: preview(c.answer) } : {}),
          timestamp: c.timestamp,
          exchanges: c.exchanges,
          // Where it lives: a gathered one, its place on its group's page.
          url: `${ctx.baseUrl}${c.path}`
        };
      });

    // Filter low-quality entries + dedup near-identical questions before returning.
    // GPT UX review 2026-08-14 flagged the visible list contained three near-identical
    // "model sunset" questions and a one-character "a" conversation. Both erode trust.
    const normalizedKey = (q) => q.toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')      // strip punctuation
      .replace(/\s+/g, ' ')              // collapse whitespace
      .trim()
      .slice(0, 60);                     // dedup key: first 60 normalized chars
    const seen = new Set();
    const cleaned = [];
    for (const c of conversations) {
      // Drop obvious test entries: questions with fewer than 5 non-whitespace chars.
      // Real questions (even short ones like "why?") are ≥ 5 real chars after
      // "Why does...", "How do...", etc. Anything shorter is noise.
      const trimmed = (c.question_english || c.question).replace(/\s+/g, ' ').trim();
      if (trimmed.length < 5) continue;
      const key = normalizedKey(trimmed);
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(c);
      if (cleaned.length >= 10) break;
    }

    const baseUrl = ctx.baseUrl;
    return { status: 200, body: {
      conversations: cleaned,
      next_steps: [
        ns.askQuestion(baseUrl),
        ns.attend(baseUrl)
      ]
    } };
  } catch (error) {
    console.error('Error in /api/ask/recent:', error);
    const baseUrl = ctx.baseUrl;
    return refuse('internal', {
      error: 'Failed to load recent conversations',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.askQuestion(baseUrl)]
    });
  }
}

// GET /api/ask/conversation/:slug: one public conversation, by its slug or by
// the address of its page.
async function conversation(input, ctx) {
  try {
    const slug = await slugAt(input.slug.replace(/[^a-zA-Z0-9_-]/g, ''));
    // Null for a withdrawn conversation or one not kept.
    const file = slug ? await readConversationFile(slug) : null;
    if (!file) {
      const baseUrl = ctx.baseUrl;
      return refuse('not_found', {
        error: 'Conversation not found',
        suggestion: ns.suggestion('This conversation may have expired or the slug is incorrect.'),
        next_steps: [ns.recentConversations(baseUrl), ns.askQuestion(baseUrl)]
      });
    }

    const { meta } = file;

    // An answer's citations as links to what they cite, named, and a citation
    // of a file no longer there left out: as the page shows them, so the API,
    // MCP and the page agree.
    await discover.listAllDocs();
    // `nearest` is the report's (rag/conversations.js), not the visitor's; the
    // account behind a question is kept, and shown to no one.
    const messages = file.messages
      .map(({ nearest, door, referral, account, ...m }) => (m.role === 'assistant' ? { ...m, content: linkedCitations(m.content), ...(m.english ? { english: linkedCitations(m.english) } : {}) } : m));

    // Parse name
    let name = meta?.name || 'anonymous';
    if (!meta && !slug.startsWith('anon-')) {
      const dateMatch = slug.match(/-(\d{4}-\d{2}-\d{2})$/);
      if (dateMatch) name = slug.replace(`-${dateMatch[1]}`, '');
    }

    const baseUrl = ctx.baseUrl;
    return { status: 200, body: {
      slug,
      name,
      session_id: slug,
      has_owner: !!meta?.owner_token,
      ...(file.heading && file.heading.text ? { heading: file.heading.text } : {}),
      ...(file.language && file.language.code ? { language: file.language.code } : {}),
      messages,
      next_steps: [
        ns.askQuestion(baseUrl),
        ns.searchWriting(baseUrl),
        ns.attend(baseUrl)
      ]
    } };
  } catch (error) {
    console.error('Error in /api/ask/conversation:', error);
    const baseUrl = ctx.baseUrl;
    return refuse('internal', {
      error: 'Failed to load conversation',
      suggestion: ns.suggestion("This isn't your fault. Try again in a moment."),
      next_steps: [ns.recentConversations(baseUrl)]
    });
  }
}

module.exports = { ask, health, recent, conversation };
