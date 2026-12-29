// The question that confirms an instruction, or lifts one: the gate asks it, and `instruction.mjs` carries out its answer.
import { loadAdapters, quoted, refuse } from './config.mjs';
import { ask } from './gates-ask.mjs';
import { BLOCKED, inForce } from './guard.mjs';
import { terms } from './instruction.mjs';
import { findPlan } from './plan.mjs';
import { repoFor } from './repo.mjs';
import { jsonIn } from './secrets.mjs';

// What the file of a proposal holds, as the registry will keep it.
function read(tx, actor, file) {
  const { words, scope, repo, blocks, end: last = null } = jsonIn('bad-instruction', file);
  const plans = Array.isArray(scope) && scope.length > 0 && scope.every((name) => typeof name === 'string');
  const ends = last === null ? null : Date.parse(last);
  const wrong = typeof words !== 'string' || !words.trim() || !(plans || ['all', 'repo'].includes(scope))
    || !Object.hasOwn(BLOCKED, blocks) || Number.isNaN(ends) || (ends !== null && ends <= Date.now());
  if (wrong) {
    refuse('bad-instruction', `${file} gives words; scope: all, repo or a list of plans; blocks: \
${Object.keys(BLOCKED).join(', ')}; and, unless it holds until lifted, end: a date to come`);
  }
  const place = () => repoFor(tx, actor, repo, 'the field "repo" of the file').path;
  const targets = plans ? scope.map((name) => findPlan(tx, name).id) : scope === 'repo' ? [place()] : [];
  return { words: words.trim(), scope: plans ? 'plans' : scope, targets: JSON.stringify(targets), blocks, ends };
}

// Asks the gate that confirms an instruction, from its file, or that lifts one. Returns the input of the question tool.
export async function instruct(registry, actor, { file, lift }) {
  if (!actor.session) refuse('no-session', 'an instruction is asked by a session, where the human answers it');
  const { humanSaid, QUESTION_LIMIT: limit } = await loadAdapters();
  if (lift !== undefined) {
    const row = inForce(registry).find((one) => one.id === lift) ?? refuse('instruction-over', `I${lift} is not in force`);
    const question = `Lift instruction I${lift}?\n${quoted(row.words)}\n${terms(registry, row)}`;
    return ask(registry, actor, 'instruction', null, { limit, proposal: { target: `I${lift}`, subject: '', question, lift: true } });
  }
  const row = read(registry, actor, file);
  const all = (column, table) =>
    registry.all(`SELECT ${column} AS it FROM ${table} WHERE session = ?`, actor.session).map(({ it }) => it);
  if (!humanSaid(all('path', 'transcript'), all('fingerprint', 'sent_prompt'), row.words)) {
    const why = 'no entry of the human in this session holds these words: an instruction is in their words, so quote what they';
    refuse('not-said', `${why} typed themselves`);
  }
  const question = `Confirm this instruction?\n${quoted(row.words)}\n${terms(registry, row)}`;
  const { words, ...subject } = row;
  return ask(registry, actor, 'instruction', null, { limit, proposal: { target: words, subject: JSON.stringify(subject), question } });
}
