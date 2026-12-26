// A small task without a framing: a plan of one task, added to the trunk by one commit made without a checkout, as an idea is. Only the
// human reads it before it runs, in the question of its go.
import { readFileSync } from 'node:fs';
import { orRefuse, refuse, runGit } from './config.mjs';
import { onTrunk } from './idea.mjs';
import { BRIEFS, askGo, parse, withId } from './plan.mjs';
import { checkOrchestrator } from './registry.mjs';
import { refOf, repoFor } from './repo.mjs';
import { screened } from './secrets.mjs';

// The text to land. A character that moves the cursor or reverses a line would show the human another text than the one that runs.
function textOf(file) {
  const whole = screened(orRefuse('no-text', `cannot read ${file}`, () => readFileSync(file, 'utf8')), file).replaceAll('\r\n', '\n');
  const text = `${whole.trim() || refuse('no-text', `${file} is empty`)}\n`;
  const first = whole.slice(0, whole.search(/\S/)).split('\n').length; // the line of the file where the text begins
  const line = text.split('\n').findIndex((one) => /(?!\t)\p{Cc}|\p{Bidi_Control}/u.test(one));
  if (line >= 0) refuse('bad-plan', `line ${first + line} of ${file} holds a control character, or one that reverses a line: take it out`);
  return text;
}

// Refuses a plan that somebody relies on. A note, or a question without a yes, makes a row too, and holds nothing.
function checkFree(tx, repo, id, path) {
  const held = tx.get(`SELECT plan.*, session FROM plan LEFT JOIN run ON plan = plan.id AND live = 1 WHERE repo = ?
    AND (name = ? COLLATE NOCASE OR path = ?) AND (state <> 'no go' OR session IS NOT NULL)`, repo, id, path);
  if (!held) return;
  const over = ['done', 'abandoned'].includes(held.state);
  const way = over ? 'give this brief another id' : 'the human withdraws its go, and its run ends, first';
  refuse('plan-held', `plan ${refOf(tx, held)} (${held.path}) is ${held.state}${held.session ? `, run by ${held.session}` : ''}: ${way}`);
}

// `where`: the repository, by its name. Returns what to print.
export function brief(registry, actor, file, where) {
  checkOrchestrator(registry, actor);
  const text = textOf(file);
  const { id } = parse(text);
  const place = repoFor(registry, actor, where);
  const [{ path: repo, trunk }, path] = [place, `${BRIEFS}${id}.md`];
  const full = (name) => refOf(registry, { repo, name });
  const commit = onTrunk(registry, actor, 'brief', place, (expected) => {
    const { status, stdout: former } = runGit(repo, ['cat-file', 'blob', `${expected}:${path}`], [0, 128]);
    if (former === text) return null; // whatever has become of its plan
    const files = withId(place, id, expected).map((one) => one.file);
    const other = files.find((one) => one !== path);
    if (other) refuse('plan-id-taken', `the id ${id} is the one of ${full(other)}: give this brief another`);
    if (status === 0 && !files.length) refuse('plan-id-taken', `${full(path)} is there, with another id: give this brief another`);
    const check = (tx) => { checkOrchestrator(tx, actor); checkFree(tx, repo, id, path); };
    return { path, text, message: `Brief: ${id}\n\nJorch-Brief: ${actor.session ?? actor.name}\n`, object: path, check };
  });
  const lines = text.split('\n').length - 1;
  if (commit && lines > 40) console.error(`warning: ${path} has ${lines} lines, above 40: a framing may serve better`);
  const { state = 'no go' } = registry.get('SELECT state FROM plan WHERE repo = ? AND name = ?', repo, id) ?? {};
  const next = state === 'no go' ? `Next: ${askGo(registry, { repo, path })}` : `Plan ${full(id)} is ${state}`;
  return `${path} is on ${trunk} of ${repo}${commit ? `, commit ${commit}` : ' already, with this very text'}\n${next}`;
}
