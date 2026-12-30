// A project driven from outside: every act is a real `jorch` command, of the human in a terminal or of a session in its harness, and
// the state is read with `jorch export`. Nothing here writes in the registry. The harness is the fake one.
import { gitBehind, makeRepo, seed } from './repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanEnv } from '../../src/config.mjs';
import { useFake } from './fake-harness.mjs';

// The model of each tier. No test names one: the human changes them.
const [, TIERS] = readFileSync(new URL('../../setup/model-policy.toml', import.meta.url), 'utf8').split('[tiers.anthropic]');
export const MODELS = Object.fromEntries([...TIERS.matchAll(/^(\w+) = "(.+)"$/gm)].map(([, tier, model]) => [tier, model]));
export const PLUGIN = fileURLToPath(new URL('../../.claude', import.meta.url));

// `changes`: other values of the header, or `criterion`, `dod`, `scope`, `more` (text added at the end), `level` (lines of the
// task).
export function planText(id = 'hello', changes = {}) {
  const { criterion = ['true'], dod = ['it says hello'], scope = ['src/**', 'test/**'], more = '', level = [], ...header } = changes;
  const head = { id, status: 'ready', size: 'S', requires: '', acceptance: 'no', publication: 'no', ...header };
  return `---
${Object.entries(head).map(([key, value]) => `${key}: ${value}`.trimEnd()).join('\n')}
---
## Definition of done

${dod.map((text, index) => `- D${index + 1}: ${text}`).join('\n')}

## Task

${['role: implement', ...level].map((line) => `- ${line}`).join('\n')}
- scope: [${scope.map((word) => JSON.stringify(word)).join(', ')}]
- criterion: ${JSON.stringify(criterion)}

Say hello.
${more}`;
}
export const testFile = (name, body = '') => `import { test } from 'node:test';\ntest('${name}', () => {${body}});\n`;
export const WORK = { 'src/hello.mjs': "export const hello = 'hello';\n", 'test/hello.test.mjs': testFile('says hello') };

export const ok = (result) => assert.equal(result.code, 0, result.stderr || `ended by ${result.signal}`) ?? result;
export function refused(result, code, words = /./) {
  assert.equal(result.code, 3, result.stderr || result.stdout);
  assert.match(result.stderr, new RegExp(`^refused: ${code}: [^\\n]+\\n(notice \\d+: |$)`));
  assert.match(result.stderr, words);
}

// The limits here count the turns of this process, not the time: a clock goes on while a machine without memory gives nothing to
// anybody, and calls late what has not had its turn. 15 s of pauses here, to which each `check` adds its own time.
export async function until(what, check) {
  for (let turns = 750; turns > 0; turns--, await pause(20)) if (await check()) return;
  assert.fail(`never seen: ${what}`);
}

// Fails instead of waiting for ever, after `seconds` of turns. What is still running then is killed at the end of the test.
export function ends(promise, what = 'the end of a command', seconds = 30) {
  let over = false;
  const late = async () => {
    for (let turns = seconds * 10; turns > 0 && !over; turns--) await pause(100);
    if (!over) throw new Error(`never seen: ${what}`);
  };
  return Promise.race([promise, late()]).finally(() => (over = true));
}

// The adapters of the fake harness of the checkout `jorch`, with a signal that the command sends to itself, once: `POINT` is
// `<point>:<signal>`, and the points are `stop` (rights reserved or conditions read, nothing done yet), `stopped` (the groups are
// gone), `open` (the window is there), `archive` (the closure is recorded, the mark is not), `cost` (what a closed session has
// cost is read, not kept). With `:throw` at the end, the function then fails.
export function withPoints(root, jorch = fileURLToPath(new URL('../..', import.meta.url))) {
  const fake = pathToFileURL(join(jorch, 'test/helpers/fake-harness.mjs')).href;
  const file = join(root, 'points.mjs');
  writeFileSync(file, `import * as fake from ${JSON.stringify(fake)};
export * from ${JSON.stringify(fake)};
let [at, signal, then] = (process.env.POINT ?? '').split(':');
const reach = (name) => {
  if (at !== name) return;
  at = '';
  process.kill(process.pid, signal);
  if (then) throw new Error('the test said so');
};
export const stop = async (...args) => { reach('stop'); await fake.stop(...args); reach('stopped'); };
export const open = (...args) => { const look = fake.open(...args); reach('open'); return look; };
export const archive = (...args) => { reach('archive'); fake.archive(...args); };
export const costOf = (...args) => { const cost = fake.costOf(...args); reach('cost'); return cost; };
`);
  return file;
}

// A `git` first in PATH, which kills the command that calls it `before` or `after` the git command that holds `words`.
export function deadlyGit(t, words, when) {
  const act = when === 'before' ? 'kill -9 $PPID; exit 1' : '"$git" "$@"; kill -9 $PPID; exit 1';
  return gitBehind(t, `case "$*" in *"${words}"*) ${act};; esac`);
}

// A test that says it runs, then waits for `free`. It gives up after a while: nothing of it must survive a test that fails.
export function slowTest({ root }) {
  const [reached, freed] = ['reached', 'freed'].map((name) => join(root, name));
  const text = `import { existsSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
test('slow', async () => {
  writeFileSync(${JSON.stringify(reached)}, '');
  for (let turns = 1000; !existsSync(${JSON.stringify(freed)}) && turns > 0; turns--) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
});
`;
  return { text, reached: () => until('the tests of the work', () => existsSync(reached)), free: () => writeFileSync(freed, '') };
}

// A repository with its plans (`files`), the orchestrator S1 started by the human. `folder`: the checkout of jorch that everything runs,
// harness included, when it is not this one.
export async function startProject(t, files = { 'p.md': planText() }, folder = fileURLToPath(new URL('../..', import.meta.url))) {
  const made = makeRepo(t, files, 'dev', join(folder, 'src/cli.mjs'));
  const { root, repo, git, jorch } = made;
  const state = join(realpathSync(root), 'state');
  const fake = useFake(t, made.state);
  const adapters = withPoints(root, folder);

  // A command of its own process, as somebody: the last argument may be variables (POINT, PATH). It can be killed.
  const as = (identity) => (...args) => {
    const more = typeof args.at(-1) === 'object' ? args.pop() : {};
    const running = jorch(args, { env: { JORCH_ADAPTERS: adapters, ...identity, ...more } });
    return Object.assign(ends(running, `the end of jorch ${args.join(' ')}`), { child: running.child });
  };
  // The orders of a harness, none of which can last for ever.
  const harness = (address) => {
    const orders = Object.entries(fake.harness(address));
    return Object.fromEntries(orders.map(([act, order]) => [act, (...args) => ends(order(...args), `${act} ${args[0]} in ${address}`)]));
  };

  let texts = 0;
  const project = {
    ...{ ...made, commitOnTrunk: made.commit, state, fake, adapters, as, harness },
    H: as({}),
    O: harness('S1'),
    S: harness('S2'),
    path: (address = 'S2') => join(state, 'worktrees', address),
    out: (name, address = 'S2') => join(state, 'out', address, name),
    async rows(table = '') {
      const lines = ok(await jorch(['export'])).stdout.trim().split('\n').map((line) => JSON.parse(line));
      return table ? lines.filter((row) => row.table === table) : lines;
    },
    session: async (address = 'S2') => (await project.rows('session')).find((row) => row.address === address),
    plan: async (name = 'hello') => (await project.rows('plan')).find((row) => row.name === name),
    // A file that holds these words, for a command that reads its text from one.
    text(words) {
      const file = join(root, `text-${++texts}`);
      writeFileSync(file, words);
      return file;
    },
    // Everything recorded is that much older: how a delay passes.
    later: (ms) => seed(project.registry(), (tx) => {
      tx.run('UPDATE notice SET at = at - ?1, since = since - ?1, marked_at = marked_at - ?1', ms);
      tx.run('UPDATE session SET turn_at = turn_at - ?1, deaf_since = deaf_since - ?1', ms);
      tx.run('UPDATE gate SET asked_at = asked_at - ?', ms);
      tx.run('UPDATE request SET deadline = deadline - ?', ms);
    }),
    // The human says `words` to the orchestrator, which asks for their confirmation, and they give it, or lift `lift`.
    async instruct({ words, scope = 'all', repo: named, blocks = 'none', lift }) {
      if (words) await project.O.type(words);
      const args = lift ? ['--lift', lift] : ['--file', project.text(JSON.stringify({ words, scope, repo: named, blocks }))];
      const asked = JSON.parse(ok(await project.O.jorch('instruct', ...args)).stdout);
      await project.O.answer(asked, lift ? 'Lift it (Recommended)' : 'Confirm it (Recommended)');
      ok(await project.H('gate', 'list'));
    },
    // The question asked by `jorch gate ask`, answered in the window of the session that asked it.
    async gate(harness, option, ...ask) {
      await harness.answer(JSON.parse(ok(await harness.jorch('gate', 'ask', ...ask)).stdout), option);
      ok(await project.H('gate', 'list')); // any command of jorch judges what has been answered
    },
    // The trial of the head of a run, shown by the run and made by the human.
    async tried(address = 'S2') {
      const file = project.text(JSON.stringify({ run: ['true'], look: ['Open the page.'] }));
      ok(await project.harness(address).jorch('trial', '--file', file));
      ok(await project.H('try', address));
    },
    go: (file = 'p.md', option = 'Give the go (Recommended)') => project.gate(project.O, option, 'go', file),
    async launch(file = 'p.md', name = 'hello') {
      await project.go(file);
      return ok(await project.O.jorch('launch', name)).stdout;
    },
    write(files, address = 'S2') {
      for (const [name, text] of Object.entries(files)) {
        const file = join(project.path(address), name);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
    },
    inTree: (address, ...args) =>
      execFileSync('git', ['-C', project.path(address), ...args], { env: cleanEnv(), encoding: 'utf8', stdio: 'pipe' }).trim(),
    // What the typed agent of the task does. Returns the commit.
    commit(files, address = 'S2') {
      project.write(files, address);
      project.inTree(address, 'add', '-A');
      project.inTree(address, 'commit', '-q', '-m', 'work');
      return project.inTree(address, 'rev-parse', 'HEAD');
    },
    // The answer of a reviewer on a commit, kept by the session. Returns its file.
    review(commit, address = 'S2', findings = 'no finding') {
      const file = project.out('review.md', address);
      // A verdict that counts minor findings has their lines, or jorch refuses the review.
      const count = Number(/^(\d+) (?:minor|findings?)\b/.exec(findings)?.[1] ?? 0);
      writeFileSync(file, `${'minor src/hello.mjs:1 - a name\n'.repeat(count)}Verdict: ${findings}, commit ${commit}\n`);
      return file;
    },
    // Leaves the merges as an older version of jorch would have: without all the counts, a finding of a review is a cause.
    uncounted: () => seed(project.registry(), (tx) => void tx.run("UPDATE integration SET evidence = json_remove(evidence, '$.review.minor')")),
    // From the start of the task to a commit checked green and reviewed.
    async ready(files = WORK, address = 'S2') {
      const S = harness(address);
      ok(await S.jorch('task', 'start'));
      const head = project.commit(files, address);
      assert.match(ok(await S.jorch('task', 'check')).stdout, new RegExp(`^green: ${head}\n`));
      project.review(head, address);
      return head;
    },
    integrate: (address = 'S2') => harness(address).jorch('integrate', '--review', project.out('review.md', address)),
    // A whole and true report of what is merged, but for `changes`; a label changed to undefined is left out.
    async report(changes = {}, address = 'S2') {
      const [run] = (await project.rows('run')).filter((row) => row.session === address);
      const last = (await project.rows('integration')).filter((row) => row.run === run.id && row.state === 'integrated').at(-1);
      const fields = {
        ...{ Verdict: 'done', Integration: `${last?.expected}..${last?.merge}`, SHA: last?.head ?? 'n/a', 'Open points': 'none' },
        ...{ Detail: '\n- D1: test/hello.test.mjs\n- Deviations: none', Frictions: 'none', Review: 'no finding', Tests: '1 passed' },
        ...changes,
      };
      const texts = Object.entries(fields).filter(([, text]) => text !== undefined).map(([label, text]) => `${label}: ${text}\n`);
      writeFileSync(project.out('report.md', address), texts.join(''));
      return harness(address).jorch('report', project.out('report.md', address));
    },
    // The run of a launched session up to its report, its turn over.
    async finish(address = 'S2') {
      await project.ready({ ...WORK, [`src/${address}.mjs`]: '' }, address);
      ok(await project.integrate(address));
      ok(await project.report({}, address));
      await harness(address).endTurn();
    },
    merges: () => Number(git('rev-list', '--first-parent', '--merges', '--count', 'dev')),
    // What git and the processes know of a session: nothing once it is closed, unless its work is kept.
    left: (address = 'S2') => ({
      folder: existsSync(project.path(address)),
      branch: git('branch', '--list', address) !== '',
      listed: git('worktree', 'list', '--porcelain').includes(`/worktrees/${address}\n`),
      groups: fake.groups().filter((name) => name.startsWith(`${address}-`)).length,
    }),
    heads: () => git('worktree', 'list', '--porcelain'),
    startedIn: (address) => fake.runs().filter((run) => run.address === address),
    // The model and the effort that the last start of a session gives, to itself then to the agent that writes, and whether the
    // definitions of its agents are a copy.
    level(address = 'S2') {
      const { args } = project.startedIn(address).at(-1);
      const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : 'none');
      const [, header] = readFileSync(join(option('--plugin-dir'), 'agents/implement.md'), 'utf8').split('---\n');
      const line = (key) => new RegExp(`^${key}: (.*)$`, 'm').exec(header)?.[1] ?? 'none';
      const both = (read, dash = '') => `${read(`${dash}model`)} ${read(`${dash}effort`)}`;
      return [both(option, '--'), both(line), option('--plugin-dir') !== PLUGIN];
    },
    // The harness of a session dies: jorch sees it interrupted.
    async dies(address = 'S2') {
      await harness(address).die();
      await until(`the end of ${address}`, () => !fake.groups().some((name) => name.startsWith(`${address}-`)));
    },
    read: (name, address = 'S2') => readFileSync(join(project.path(address), name), 'utf8'),
  };
  ok(await project.H('start', repo, '--permission-mode', 'manual'));
  return project;
}
// A second repository, `web`, that the human adds; the first one is named `repo`. From then on a plan is written with its repository.
export async function addWeb(t, project, files = { 'p.md': planText() }) {
  const web = makeRepo(t, files);
  ok(await project.H('repo', 'add', web.repo, '--name', 'web'));
  return web;
}
// The first turn of a session is told after its start, by another process: whatever is compared before would change by itself.
export const begun = (project) => until('the first turn of every session at work', async () =>
  !(await project.rows('session')).some(({ state, turn }) => ['launched', 'active'].includes(state) && turn === null));
export const NOTHING = { folder: false, branch: false, listed: false, groups: 0 };
export const KEPT = { folder: true, branch: true, listed: true, groups: 0 };
