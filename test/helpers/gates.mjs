// What the tests of the gates share: a repository with a plan and its sessions, the answers of the human, and the window where they
// write. It registers no test.
import { answer } from './answer.mjs';
import { ask } from './ask.mjs';
import { MODELS } from './e2e.mjs';
import { approveAll } from './fake-harness.mjs';
import { PROJECT, makeRepo, seed } from './repo.mjs';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { VERSION, git as gitIn } from '../../src/config.mjs';
import { yes } from '../../src/gates-answer.mjs';
import { commitOf, createWorktree } from '../../src/git.mjs';
import { caller, notify } from '../../src/registry.mjs';

export const APPROVED = await approveAll();

export const HUMAN = caller({});
export const as = (session, attempt = 1) => caller({ JORCH_SESSION: session, JORCH_ATTEMPT: String(attempt) });
export const MAIN = as('S1');
export const RUN = as('S2');
export const refused = (code) => (error) => error.code === code;
// The levels as a question writes them: that of the role, with the line of the estimate under it, and one that is asked.
export const NONE = 'Estimate: none given.\nTrial: none.';
export const ROLE = `Writes the work: implement, tier standard (${MODELS.standard} today), usual effort.\n${NONE}`;
export const tier = (name, effort = 'usual effort') => `tier ${name} (${MODELS[name] ?? 'no model'} today), ${effort}`;
export const plan = (prompt = 'Say hello.', id = 'hello') => `---
id: ${id}
status: ready
size: S
requires:
acceptance: no
publication: no
---
## Definition of done

- D1: it says hello

## Task

- role: implement
- scope: ["src/**"]
- criterion: ["true"]

${prompt}
`;

// A repository with the plan `p.md`, and the orchestrator S1, active under attempt 1.
export function setUp(t, text = plan()) {
  const made = makeRepo(t, { 'p.md': text });
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  const session = "INSERT INTO session (address, name, repo, type, state, attempt) VALUES (?, 'X', ?, ?, 'active', 1)";
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  fixture(session, 'S1', made.repo, 'orchestrator');
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  return {
    ...made,
    registry,
    fixture,
    revision: () => made.git('rev-parse', 'dev:p.md'),
    plan: () => registry.get('SELECT * FROM plan'),
    gate: (id = 1) => registry.get('SELECT * FROM gate WHERE id = ?', id),
    notices: (where = '') => registry.all(`SELECT recipient, kind, object, text FROM notice${where} ORDER BY id`),
    // The go is given, then S2 runs the plan at `revision`.
    launch(revision = made.git('rev-parse', 'dev:p.md')) {
      answer(registry, MAIN, reply(ask(registry, MAIN, 'go', 'p.md'), 0));
      fixture("UPDATE plan SET state = 'running', attempts = 3");
      fixture(session, 'S2', made.repo, 'run');
      fixture("INSERT INTO run (id, plan, session, revision, version) VALUES (1, 1, 'S2', ?, ?)", revision, VERSION);
      fixture('INSERT INTO task (run) VALUES (1)');
      fixture('DELETE FROM notice');
    },
  };
}

// What the harness gives to its hook once the human has chosen: `choice` is the rank of an option, or a free text.
export function reply({ questions }, choice, id = 'toolu_1') {
  const chosen = (question) => (typeof choice === 'number' ? question.options[choice].label : choice);
  const answers = Object.fromEntries(questions.map((question) => [question.question, chosen(question)]));
  return { tool_use_id: id, tool_input: { questions }, tool_response: { questions, answers, annotations: {} } };
}

// A choice of design, worded by the session in a file.
export function choice(root, change = {}) {
  const file = join(root, 'choice.json');
  const options = [{ label: 'Red', description: 'The warm one.' }, { label: 'Blue (Recommended)', description: 'The cold one.' }];
  writeFileSync(file, JSON.stringify({ about: 'hello', subject: 'colour', question: 'Which colour?', options, ...change }));
  return file;
}

export const need = (registry, actor, text = 'Tidy the docs.', kind = 'framing') =>
  ask(registry, actor, 'go', undefined, { need: text, kind });
export const MAIN2 = as('S3', 2);
export const relieve = ({ fixture, repo }) => {
  fixture("UPDATE lease SET state = 'relieved'");
  fixture("UPDATE session SET state = 'closed' WHERE address = 'S1'");
  const session = "INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'M', ?, 'orchestrator', 'active', 2)";
  fixture(session, repo);
  fixture("INSERT INTO lease (session) VALUES ('S3')");
};

// The rows of the three answers of the real harness, with none of its text. The dialog of the terminal adds `annotations`, the one
// of Remote Control does not, and a hook writes what it likes: only `permissionDecision.source` tells who answered.
export const HUMAN_SAID = { decision: 'accept', source: 'user_temporary', grantScope: 'once' };
export const HOOK_SAID = { decision: 'accept', source: 'hook', reasonType: 'hook' };
export const WHERE = { terminal: {}, 'Remote Control': undefined };

// The answer as it happens: the hook of jorch receives it, and only then does the conversation of the session hold its row.
export function conversation({ jorch, root }, session, registry) {
  const path = join(root, `${session}.jsonl`);
  const env = { JORCH_SESSION: session, JORCH_ATTEMPT: '1' };
  writeFileSync(path, '');
  const hook = async (more) => {
    const input = JSON.stringify({ session_id: `TALK-${session}`, transcript_path: path, ...more });
    assert.equal((await jorch(['hook'], { env, input })).code, 0);
  };
  return {
    path,
    env,
    // `id`: of the call, null when the harness gives none.
    hook: async (question, choice, annotations, id = 'toolu_1') => {
      const payload = reply(question, choice, id ?? undefined);
      payload.tool_response.annotations = annotations;
      const call = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', ...payload };
      await hook(id === null ? { ...call, tool_use_id: undefined } : call);
      return (permissionDecision) => {
        const content = [{ type: 'tool_result', tool_use_id: payload.tool_use_id, content: 'answered' }];
        const row = { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content } };
        appendFileSync(path, `${JSON.stringify({ ...row, toolUseResult: payload.tool_response, permissionDecision })}\n`);
      };
    },
    event: (name, more) => hook({ hook_event_name: name, ...more }),
    endTurn: () => hook({ hook_event_name: 'Stop', background_tasks: [] }),
    command: (...args) => jorch(args, { env }), // any command of the session
    goOn: async () => assert.equal((await jorch(['gate', 'list'], { env })).code, 0),
    told: (kind) => registry.all('SELECT recipient, text FROM notice WHERE kind = ?', kind),
  };
}

// The run S2 of a plan that asks the acceptance, its worktree at `head`, a commit checked green and tried by the human: `check`
// writes both. `trial`: the file of a trial.
export function accepting(t) {
  const made = setUp(t, plan().replace('acceptance: no', 'acceptance: yes').replace('["src/**"]', '["src/**", "work.txt"]'));
  const { root, repo, state, git, registry, fixture } = made;
  made.launch();
  mkdirSync(join(state, 'worktrees'));
  const path = join(realpathSync(state), 'worktrees', 'S2');
  // The work of these tests has no test of its own.
  made.commit({ 'jorch.json': JSON.stringify({ ...PROJECT, notCode: [...PROJECT.notCode, 'work.txt', '.gitleaksignore'] }) });
  const base = git('rev-parse', 'dev');
  createWorktree(repo, { path, branch: 'S2', base });
  fixture("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S2', ?, 'S2', ?, 'owned')", path, base);
  const trial = join(root, 'trial.json');
  writeFileSync(trial, JSON.stringify({ run: ['true'], look: ['Open the page.'], note: 'New: the total.' }));
  const work = (text) => {
    writeFileSync(join(path, 'work.txt'), text);
    gitIn(path, ['add', '-A']);
    gitIn(path, ['commit', '-q', '-m', 'work']);
    return commitOf(path, 'HEAD');
  };
  const check = (commit) => {
    fixture("UPDATE task SET state = 'done', checked_commit = ?", commit);
    tried(commit);
    return commit;
  };
  // As `jorch try` leaves it: this commit was shown, then run with exit code 0.
  const tried = (commit) => {
    fixture("UPDATE trial SET state = 'dropped' WHERE state = 'open'");
    fixture(`INSERT INTO trial (session, plan, head, what, tried_at, tried) VALUES ('S2', 1, ?, '{}', ?, '{"code":0}')`,
      commit, Date.now());
  };
  const head = check(work('1\n'));
  return { ...made, path, trial, work, check, head, ask: (by = RUN, more) => ask(registry, by, 'acceptance', undefined, more) };
}

// Another run, S3, of the plan `other`, which asks the acceptance too. `question()`: it waits for an answer; `tell()`: it has it.
export function beside({ registry, fixture, repo, commit, git }) {
  commit({ 'q.md': plan('Other.', 'other').replace('acceptance: no', 'acceptance: yes') });
  const revision = git('rev-parse', 'dev:q.md');
  fixture("INSERT INTO session (address, name, repo, type, state, attempt) VALUES ('S3', 'X', ?, 'run', 'active', 1)", repo);
  fixture("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'other', 'q.md', ?, 'running')", repo, revision);
  fixture("INSERT INTO run (id, plan, session, revision, version) VALUES (2, 2, 'S3', ?, ?)", revision, VERSION);
  const sql = `INSERT INTO gate (session, type, plan, revision, target, subject, question, options)
    VALUES ('S3', 'acceptance', 2, ?, 'other', 'abc', 'Q', '[]')`;
  const id = () => registry.get("SELECT max(id) AS id FROM gate WHERE session = 'S3'").id;
  const tell = () => seed(registry, (tx) => void notify(tx, 'S3', 'gate-decided', `G${id()}`, 'yes', 'go on'));
  return { question: () => fixture(sql, revision), tell };
}

// The yes given ahead to close each former orchestrator. `end`: '' when it has none.
export const ahead = (made, end = '', by = MAIN) => ask(made.registry, by, 'closure', undefined, { until: end });
export const FAR = '2099-06-01T06:00:00.000Z';

// `web`, a second repository whose trunk has a plan of the same name, with the same text.
export function several(t) {
  const made = setUp(t);
  const web = makeRepo(t, { 'p.md': plan() });
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'web')", web.repo);
  const states = () => Object.fromEntries(made.registry.all('SELECT repo, state FROM plan').map(({ repo, state }) =>
    [repo === web.repo ? 'web' : 'repo', state]));
  const asked = (file) => ask(made.registry, MAIN, 'go', file);
  const yes = (question, id) => answer(made.registry, MAIN, reply(question, 0, id));
  return { ...made, web, states, asked, yes };
}
export const ORDER = 'the number first, then the rest, before the number of another gate, and no plan or need named earlier under another number';
export const says = (code, message) => (error) => error.code === code && (assert.equal(error.message, message), true);

export const checkPayer = () => {}; // no key pays in these tests
export const BROWSER = 'With Claude in Chrome: this session can act in your browser, with the accounts signed in there.';

// The times that git has written for the moves of the trunk, an hour earlier: what is typed now comes well after them.
export const logOf = (repo) => join(repo, '.git/logs/refs/heads/dev');
export const backdate = (repo) =>
  writeFileSync(logOf(repo), readFileSync(logOf(repo), 'utf8').replace(/> (\d+) /g, (_, seconds) => `> ${seconds - 3600} `));

// The window of S1, its conversation written as the harness does: the texts of the session and the messages of the human.
export function talking(made, files) {
  if (files) made.commit(files);
  backdate(made.repo);
  const path = join(made.root, 'S1.jsonl');
  writeFileSync(path, '');
  made.fixture("INSERT INTO transcript VALUES ('S1', 'window', ?)", path);
  let clock = 0;
  const row = (fields) => {
    clock = Math.max(clock + 1, Date.now());
    appendFileSync(path, `${JSON.stringify({ timestamp: new Date(clock).toISOString(), ...fields })}\n`);
    return clock;
  };
  const type = (content, rest) => row({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content }, ...rest });
  return {
    ...made,
    type,
    say: (text) => row({ type: 'assistant', message: { content: [{ type: 'text', text }] } }),
    announce: (file = 'p.md', more) => ask(made.registry, MAIN, 'go', file, { announce: true, ...more }),
    yes: (name, words, actor = MAIN) => yes(made.registry, actor, name, words),
    // The words are typed, then quoted for this name.
    async go(name, words = `go for ${name}`) {
      await pause(5); // after what was just done, whose time is that of the clock
      type(words);
      return yes(made.registry, MAIN, name, words);
    },
    gates: () => made.registry.all('SELECT id, state, asks, decision FROM gate ORDER BY id')
      .map((gate) => Object.values(gate).join(' ')),
    // What a refusal must leave as it was.
    rows: () => ['gate', 'plan', 'notice'].map((table) => made.registry.all(`SELECT * FROM ${table} ORDER BY id`)),
  };
}
export const written = (t, files) => talking(setUp(t), files);
export const TWO_PLANS = { 'q.md': plan('Say more.', 'more') };

export const findings = (commit, ...lines) => lines.map((line) => `${commit}:src/a b.txt:some-rule:${line}`);
export const SECRET = { type: 'arbitration', subject: 'secret', plan: null, revision: null };
