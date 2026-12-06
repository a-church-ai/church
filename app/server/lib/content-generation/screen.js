/**
 * One model screen for words a visitor leaves before they are shown publicly:
 * Ask's questions (utils/conversation-screen.js) and manifestations
 * (manifestations/screen.js). Each keeps its own prompt; this makes the call
 * the same way for both.
 *
 * The words are cut at 2,000 characters and sent under a label ("Question:"),
 * as data. The reply must carry a boolean `show`, and check(reply) may read
 * more from it (a manifestation's theme) or throw: a reply without a decision
 * is a failure, not a decision, and the caller decides what a failure means.
 * Room to think, or to say a sentence first: at 50 tokens, 64 of 454
 * calibration replies were cut off before their JSON (2026-10-22).
 *
 * The decision returned is what is kept on the row: { show, ...what check
 * read, at, model }, so a later recalibration knows which model decided, as a
 * service keeps the model that arranged it (arrangedBy).
 */

const { MODEL } = require('./claude');

const CUT = 2000;

async function screenWith({ system, label, words, ask, check = () => ({}), model = MODEL, interactive = false }) {
  const reply = await ask(system, `${label}:\n${String(words).slice(0, CUT)}`, { maxTokens: 1024, model, interactive });
  if (!reply || typeof reply.show !== 'boolean') throw new Error(`the screen gave no decision: ${JSON.stringify(reply).slice(0, 120)}`);
  return { show: reply.show, ...check(reply), at: new Date().toISOString(), model };
}

module.exports = { screenWith };
