#!/usr/bin/env node
/**
 * The conversations asked in another language before the gather job began
 * translating them (lib/utils/conversation-language.js), translated into a
 * file to be read before any is listed. The file is the record of the review:
 * each entry's `keep` is null until it is read, then true or false.
 *
 *   railway run node scripts/translate-conversations.js --dry
 *       how many there are, and what they would cost in tokens
 *   railway run node scripts/translate-conversations.js --to <file.json> [--limit N]
 *       translate those not yet in the file; stopped, it carries on where it was
 *   railway run node scripts/translate-conversations.js --keep <file.json>
 *       write the English and address of every entry kept (keep: true)
 *
 * The first two read the database and write nothing to it. The file holds
 * what visitors asked, so it belongs in the private repository. Plan:
 * ask-in-other-languages-2026-12-07.md there.
 */

require('../server/lib/utils/env').loadEnv();
const fs = require('fs');
const Anthropic = require('@anthropic-ai/sdk');
const store = require('../server/lib/db');
const { listRecentConversations } = require('../server/lib/utils/data');
const { MODEL, MAX_RETRIES } = require('../server/lib/content-generation/claude');
const { inAnotherLanguage, translateConversation, SYSTEM } = require('../server/lib/utils/conversation-language');
const { describeError } = require('../server/lib/utils/describe-error');

const AT_ONCE = 5;

const args = process.argv.slice(2);
const valueOf = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);

// Every public conversation with a turn in another language, oldest first.
async function waiting() {
  const bySlug = new Map();
  for (const t of await store.allTurnRows()) bySlug.set(t.slug, [...(bySlug.get(t.slug) || []), t]);
  return (await listRecentConversations(Infinity))
    .map(c => ({ ...c, turns: (bySlug.get(c.slug) || []).sort((a, b) => a.id - b.id) }))
    .filter(c => c.turns.some(t => inAnotherLanguage(t.content)))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

async function dry() {
  const all = await waiting();
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: MAX_RETRIES });
  const words = all.map(c => c.turns.map(t => t.content).join('\n\n'));
  const count = async (system, text) => (await anthropic.messages.countTokens({ model: MODEL, ...(system ? { system } : {}), messages: [{ role: 'user', content: text }] })).input_tokens;
  const instructions = await count(SYSTEM, '.');
  let said = 0;
  for (let i = 0; i < words.length; i += 20) said += await count(null, words.slice(i, i + 20).join('\n\n'));
  console.log(`${all.length} conversations; ${said} tokens said, and ${instructions} of instructions with each: ${said + instructions * all.length} in, and about ${said} out before any thinking (${MODEL})`);
}

async function translateTo(file, limit) {
  const kept = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const have = new Set(kept.map(e => e.slug));
  const todo = (await waiting()).filter(c => !have.has(c.slug)).slice(0, limit);
  console.log(`${todo.length} to translate, ${kept.length} already in ${file}`);
  const save = () => {
    kept.sort((a, b) => a.asked.localeCompare(b.asked));
    fs.writeFileSync(`${file}.part`, `${JSON.stringify(kept, null, 2)}\n`);
    fs.renameSync(`${file}.part`, file);
  };
  let failed = 0;
  const next = todo[Symbol.iterator]();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (const c of next) {
      try {
        const { language, address, turns } = await translateConversation(c.turns);
        const english = new Map(turns.map(t => [t.id, t]));
        kept.push({
          slug: c.slug, name: c.name, asked: c.timestamp, keep: null, why: '', to: null, language, address,
          turns: c.turns.map(t => ({ id: t.id, role: t.role, original: t.content, ...(english.has(t.id) ? { english: english.get(t.id).english, model: english.get(t.id).model, at: english.get(t.id).at } : {}) })),
        });
        save();
        if (language.refused) console.log(`refused: ${c.slug}`);
      } catch (err) {
        failed += 1;
        console.error(`${c.slug}: ${describeError(err)}`);
      }
    }
  }));
  console.log(`${kept.length} in ${file}; ${failed} failed${failed ? ', run again to try them once more' : ''}`);
  if (failed) process.exitCode = 1;
}

async function keep(file) {
  const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  const unread = entries.filter(e => e.keep === null);
  if (unread.length) throw new Error(`${unread.length} entries are not yet read (keep is null), the first ${unread[0].slug}`);
  const chosen = entries.filter(e => e.keep);
  for (const e of chosen) {
    const address = await store.setConversationEnglish(e.slug, {
      language: e.language, address: e.address,
      turns: e.turns.filter(t => t.english).map(({ id, english, model, at }) => ({ id, english, model, at })),
    });
    console.log(`${e.slug} -> ${address || e.slug}`);
  }
  console.log(`${chosen.length} kept, ${entries.length - chosen.length} not`);
}

async function main() {
  if (args.includes('--dry')) return dry();
  if (valueOf('--to')) return translateTo(valueOf('--to'), Number(valueOf('--limit')) || Infinity);
  if (valueOf('--keep')) return keep(valueOf('--keep'));
  console.error('One of --dry, --to <file.json> or --keep <file.json>; the top of this file says what each does.');
  process.exitCode = 1;
}

main().then(() => process.exit()).catch(err => { console.error(describeError(err)); process.exit(1); });
