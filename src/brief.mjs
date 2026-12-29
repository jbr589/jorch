// A small task without a framing: a plan of one task, added to the trunk by one commit made without a checkout, as an idea is. Only the
// human reads it before it runs, in the question of its go: what could not pass is refused here, before it lands.
import { readFileSync } from 'node:fs';
import { git, loadAdapters, orRefuse, refuse, runGit } from './config.mjs';
import { checkBrief } from './gates-texts.mjs';
import { addFile } from './git.mjs';
import { holding, said } from './guard.mjs';
import { onTrunk, tipOf } from './idea.mjs';
import { BRIEFS, askGo, parse, withId } from './plan.mjs';
import { checkOrchestrator } from './registry.mjs';
import { refOf, repoFor } from './repo.mjs';
import { screened } from './secrets.mjs';
import { playTexts } from './texts.mjs';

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

// `--check` lands nothing: a framing may run it too, on the brief of its own repository, which it writes for the orchestrator.
function checkAuthor(registry, actor, where) {
  const own = registry.get("SELECT repo FROM session WHERE address = ? AND type = 'framing'", actor.session ?? null);
  if (!own) return checkOrchestrator(registry, actor);
  if (repoFor(registry, actor, where).path !== own.repo) {
    refuse('not-orchestrator', `${actor.session} is a framing: it checks a brief of its own repository only`);
  }
}

// `where`: the repository, by its name. Returns what to print. With `check`, nothing lands.
export async function brief(registry, actor, file, { repo: where, check: dry }) {
  if (dry) checkAuthor(registry, actor, where);
  else checkOrchestrator(registry, actor);
  const text = textOf(file);
  const { id } = parse(text);
  const place = repoFor(registry, actor, where);
  const [{ path: repo, trunk }, path] = [place, `${BRIEFS}${id}.md`];
  const full = (name) => refOf(registry, { repo, name });
  // What the brief changes on the trunk at `expected`: null when it has this very text, whatever has become of its plan.
  const change = (expected) => {
    const { status, stdout: former } = runGit(repo, ['cat-file', 'blob', `${expected}:${path}`], [0, 128]);
    if (former === text) return null;
    const files = withId(place, id, expected).map((one) => one.file);
    const other = files.find((one) => one !== path);
    if (other) refuse('plan-id-taken', `the id ${id} is the one of ${full(other)}: give this brief another`);
    if (status === 0 && !files.length) refuse('plan-id-taken', `${full(path)} is there, with another id: give this brief another`);
    const check = (tx) => { checkOrchestrator(tx, actor); checkFree(tx, repo, id, path); };
    return { path, text, message: `Brief: ${id}\n\nJorch-Brief: ${actor.session ?? actor.name}\n`, object: path, check };
  };
  // Judged on a commit of the present tip that the trunk may never have: its blob is the one of the go.
  const tip = tipOf(place);
  const made = change(tip);
  let warning = null;
  if (made) {
    checkFree(registry, repo, id, path);
    const commit = addFile({ repo, expected: tip, ...made });
    const { effortRival: rival, QUESTION_LIMIT: limit } = await loadAdapters();
    checkBrief(registry, { repo, path, name: id, revision: git(repo, ['rev-parse', `${commit}:${path}`]) }, { limit, rival });
    warning = await playTexts(registry, { repo, expected: tip, commit });
  }
  const commit = made && !dry ? onTrunk(registry, actor, 'brief', place, change) : null;
  const lines = text.split('\n').length - 1;
  if (made && lines > 40) console.error(`warning: ${path} has ${lines} lines, above 40: a framing may serve better`);
  if (warning) console.error(`warning: ${warning}`);
  if (dry) {
    const held = holding(registry, { repo }, 'integration');
    if (held) console.error(`warning: ${said(held)}: jorch brief is refused to a session while it stands`);
    const there = made ? '' : `, which ${trunk} has already, with this very text`;
    return `This brief can land as ${path} on ${trunk} of ${repo}${there}: --check has landed nothing`;
  }
  const { state = 'no go' } = registry.get('SELECT state FROM plan WHERE repo = ? AND name = ?', repo, id) ?? {};
  const next = state === 'no go' ? `Next: ${askGo(registry, { repo, path })}` : `Plan ${full(id)} is ${state}`;
  return `${path} is on ${trunk} of ${repo}${commit ? `, commit ${commit}` : ' already, with this very text'}\n${next}`;
}
