// A repository that jorch pushes, with everything that a push calls: used by test/push.test.mjs, and by test/host/push.test.mjs with the
// system in the place of the fake one.
import { makeRepo, seed } from './repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VERSION, cleanEnv } from '../../src/config.mjs';
import { identity } from '../../src/hold.mjs';
import { startDue } from '../../src/push.mjs';
import { rootOf } from '../../src/repo.mjs';
import { ends, ok, planText, until } from './e2e.mjs';
import { useFake } from './fake-harness.mjs';
import { falseForge, pushFile } from './forge.mjs';
import { OWN, falseScanner } from './scanner.mjs';

export const MINUTE = 60_000;
export const DURING = 'if [ -x "$(dirname "$0")/during" ]; then "$(dirname "$0")/during"; fi';
export const SSH = { gitlab: 'ssh://git@gitlab.example.com:2200/acme/widget.git', github: 'git@github.example.com:acme/widget.git' };

// What is put before everything else in PATH: the false commands of a push, and the scanner.
function falseTools(t, root, lines) {
  const forge = falseForge(root);
  const scanner = falseScanner(t, lines);
  return { forge, scanner, PATH: `${forge.bin}:${scanner.env.PATH}` };
}

// The repository `repo` with its setting, whose remote is empty. `S1` is the orchestrator, `S2` runs the plan `hello`, `S3` the plan
// `other`. The process of the test stands for their harnesses.
export function setUp(t, { forge: kind = 'none', address, files = {}, lines = '' } = {}) {
  const made = makeRepo(t, { 'a.txt': 'one\n', '.gitleaks.toml': OWN, 'p.md': planText(), 'q.md': planText('other'), ...files });
  const { git, repo, state } = made;
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label, root) VALUES (?, 'dev', 'repo', ?)", repo, rootOf(repo, 'dev'));
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES (?, ?1, ?, ?, 'active', 1, ?, 0, ?, 'manual')`;
  for (const [name, type] of [['S1', 'orchestrator'], ['S2', 'run'], ['S3', 'run']]) fixture(session, name, repo, type, identity(), Date.now());
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  for (const [plan, address, name, path] of [[1, 'S2', 'hello', 'p.md'], [2, 'S3', 'other', 'q.md']]) {
    fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, ?, ?, 'running')", repo, name, path);
    fixture("INSERT INTO run (plan, session, revision, version) VALUES (?, ?, 'r', ?)", plan, address, VERSION);
  }
  const tools = falseTools(t, made.root, lines);
  const home = join(made.root, 'home'); // neither the settings of git of whoever runs this, nor their registry
  mkdirSync(home);
  const { forge } = tools;
  const fake = useFake(t, state);
  const setting = { remote: 'origin', address: address ?? SSH[kind] ?? forge.bare, forge: kind };
  git('remote', 'add', 'origin', setting.address);
  const configure = (push = { repo: setting }) => writeFileSync(join(state, 'config.json'), JSON.stringify({ push }));
  configure();
  const file = pushFile(state);
  const as = (session) => (...args) => {
    const more = typeof args.at(-1) === 'object' ? args.pop() : {};
    const env = { PATH: tools.PATH, HOME: home, ...fake.env, ...(session && { JORCH_SESSION: session, JORCH_ATTEMPT: '1' }), ...more };
    const running = made.jorch(args, { env });
    return Object.assign(ends(running, `the end of jorch ${args.join(' ')}`, 60), { child: running.child });
  };
  const notices = (kind = 'push-blocked') => registry.all('SELECT * FROM notice WHERE kind = ? ORDER BY id', kind);
  let count = 0;
  const project = {
    ...{ ...made, ...tools, fake, home, registry, fixture, setting, configure, file, as, notices },
    H: as(), O: as('S1'), S: as('S2'),
    due: (more = {}) => as()('push', 'repo', '--due', more),
    // The merge of a run of `plan`, landed as `integrate` does. `state`: what the registry had the time to write.
    merge({ plan = 1, state: now = 'integrated', files: changed, on = git('rev-parse', 'dev') } = {}) {
      git('branch', '-f', 'dev', on);
      const head = made.commit(changed ?? { [`work-${++count}.txt`]: `${count}\n` }, `work ${count}`);
      const merge = git('commit-tree', `${head}^{tree}`, '-p', on, '-p', head, '-m', `Merge run ${plan}`);
      git('branch', '-f', 'dev', merge);
      const sql = 'INSERT INTO integration (session, run, state, head, expected, "merge") VALUES (?, ?, ?, ?, ?, ?)';
      fixture(sql, ['', 'S2', 'S3'][plan], plan, now, head, on, merge);
      return merge;
    },
    dev: () => git('rev-parse', 'dev'),
    // An instruction confirmed by the human; returns what lifts it.
    instruct({ blocks, scope = 'all', targets = [] }) {
      const { lastInsertRowid: gate } = fixture(`INSERT INTO gate (session, type, target, question, options, state)
        VALUES ('S1', 'instruction', 'x', '', '[]', 'decided')`);
      const { lastInsertRowid: id } = fixture(`INSERT INTO instruction (words, scope, targets, blocks, gate, session)
        VALUES ('nothing leaves tonight', ?, ?, ?, ?, 'S1')`, scope, JSON.stringify(targets), blocks, gate);
      return () => fixture("UPDATE instruction SET state = 'lifted' WHERE id = ?", id);
    },
    // What a live `wait` starts, had it looked `after` ms from now, the last look being of `dated`.
    look(after = 0, dated = 0) {
      const before = { ...process.env };
      Object.assign(process.env, { PATH: tools.PATH, HOME: home, ...fake.env });
      if (existsSync(join(state, 'push'))) utimesSync(join(state, 'push'), dated / 1000, dated / 1000);
      try {
        return startDue(registry, Date.now() + after);
      } finally {
        Object.assign(process.env, { PATH: before.PATH, HOME: before.HOME });
        delete process.env.JORCH_ADAPTERS;
      }
    },
    // The end of a push that `act` starts and does not wait for.
    async after(act) {
      const before = JSON.stringify(file.read());
      const result = await act();
      await until('the end of a push', () => JSON.stringify(file.read()) !== before && file.read()?.began === undefined);
      return result;
    },
    // The first push, made by the human.
    async begin() {
      ok(await project.H('push', 'repo', '--first'));
      assert.equal(forge.tip(), project.dev());
      forge.forget();
    },
    // Lines of a shell that the scanner runs before it reads; the project is then set up with `lines: DURING`.
    during: (text) => writeFileSync(join(tools.scanner.env.PATH.split(':')[0], 'during'), `#!/bin/sh\n${text}\n`, { mode: 0o700 }),
    // The line of a shell that writes in the registry, whatever process runs it.
    writes(sql) {
      const script = join(made.root, `write-${++count}.mjs`);
      writeFileSync(script, `import { DatabaseSync } from 'node:sqlite';
new DatabaseSync(${JSON.stringify(join(state, 'registry.db'))}, { timeout: 5000 }).exec(${JSON.stringify(sql)});`);
      return `'${process.execPath}' '${script}'`;
    },
    // The calls that would have left this machine: every `ls-remote`, but the one that only reads an address.
    network: () => [...forge.calls('git').filter((call) => / (ls-remote(?! --get-url)|fetch|push) /.test(call)), ...forge.calls('forge')],
    pushes: () => forge.calls('git').filter((call) => / push /.test(call)),
    status: async () => ok(await project.H('status')).stdout,
    line: async () => (await project.status()).split('\n').find((line) => line.startsWith('push repo: ')),
    human: async () => JSON.parse(ok(await project.H('status', '--json')).stdout).human.filter(({ kind }) => kind === 'push'),
    // A hook of this machine, which git runs before it sends.
    hook(text) {
      const folder = join(made.root, 'hooks');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'pre-push'), `#!/bin/sh\n${text}\n`, { mode: 0o700 });
      git('config', 'core.hooksPath', folder);
    },
    // Commits made on the server by somebody else, on top of `from`.
    onRemote(from = 'origin/dev', name = 'theirs.txt', branch = 'dev') {
      const clone = join(made.root, `clone-${++count}`);
      const run = (...args) => execFileSync(forge.real, ['-C', clone, '-c', 'user.name=x', '-c', 'user.email=x', ...args], { env: cleanEnv(), encoding: 'utf8', stdio: 'pipe' }).trim();
      execFileSync(forge.real, ['clone', '-q', forge.bare, clone], { env: cleanEnv(), stdio: 'pipe' });
      run('checkout', '-q', '--detach', from);
      writeFileSync(join(clone, name), 'theirs\n');
      run('add', name);
      run('commit', '-q', '-m', 'theirs');
      run('push', '-q', '-f', 'origin', `HEAD:refs/heads/${branch}`);
      return run('rev-parse', 'HEAD');
    },
  };
  return project;
}
