// The repositories: how one is added, how it is known again when its folder has moved, and every check that keeps a copy, a clone
// or another repository from taking its place, each with a folder that this check alone refuses.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanEnv } from '../src/config.mjs';
import { notify } from '../src/registry.mjs';
import { KINDS } from '../src/names.mjs';
import { useFake } from './helpers/fake-harness.mjs';
import { NOTHING, WORK, addWeb, begun, deadlyGit, ok, planText, refused, startProject } from './helpers/e2e.mjs';

const gitIn = (path, ...args) =>
  execFileSync('git', ['-C', path, ...args], { env: cleanEnv(), encoding: 'utf8', stdio: 'pipe' }).trim();
const copy = (from, to) => (execFileSync('cp', ['-a', from, to]), to);
const clone = (from, to) => (gitIn(from, 'clone', '-q', from, to), to);
// What only its reflog or an old file still holds goes away.
const cleanUp = (path) => {
  gitIn(path, 'reflog', 'expire', '--expire=now', '--all');
  gitIn(path, 'gc', '-q', '--prune=now');
};
const firstOf = (path, trunk = 'dev') => gitIn(path, 'rev-list', '--first-parent', '--max-parents=0', trunk);

// The human alone, with the fake harness and no session.
function alone(t, files) {
  const made = makeRepo(t, files);
  const fake = useFake(t, made.state);
  const H = (...args) => {
    const more = typeof args.at(-1) === 'object' ? args.pop() : {};
    return made.jorch(args, { env: { ...fake.env, ...more } });
  };
  const rows = () => made.registry().all('SELECT * FROM repo ORDER BY rowid').map((row) => ({ ...row }));
  return { ...made, fake, H, rows };
}
// What a refusal must leave as it was, once every session has begun: all but the log, and what is noted of the life of the sessions.
async function kept(project) {
  await begun(project);
  return (await project.rows()).filter(({ table }) => table !== 'event')
    .map(({ turn_at: turn, deaf_since: deaf, listener, ...row }) => row);
}
// The same without the notices: any command tells why a plan waits.
const still = async (project) => (await kept(project)).filter(({ table }) => table !== 'notice');

// ---- Adding ----

test('the human adds a repository once: it has the name of its folder, with a number when it is taken', async (t) => {
  const { H, repo, rows, root } = alone(t);
  const [second, third] = [makeRepo(t).repo, makeRepo(t).repo];
  assert.equal(ok(await H('repo', 'list')).stdout, 'no repository is known: jorch repo add <path>\n');
  assert.equal(ok(await H('repo', 'add', repo)).stdout, `repo: ${repo}, trunk dev\n`);
  assert.equal(ok(await H('repo', 'add', second)).stdout, `repo-2: ${second}, trunk dev\n`);
  assert.equal(ok(await H('repo', 'add', third)).stdout, `repo-3: ${third}, trunk dev\n`);
  const before = rows();
  assert.deepEqual(before[0], { path: repo, trunk: 'dev', label: 'repo', root: firstOf(repo) });
  ok(await H('repo', 'add', join(second, 'missing', '..'))); // the same one, written otherwise
  ok(await H('repo', 'add', second));
  assert.deepEqual(rows(), before);
  const odd = copy(makeRepo(t).repo, join(root, '_My Project.v2'));
  assert.match(ok(await H('repo', 'add', odd)).stdout, /^my-project-v2: /);
  const all = [['my-project-v2', odd], ['repo', repo], ['repo-2', second], ['repo-3', third]];
  assert.equal(ok(await H('repo', 'list')).stdout, all.map(([name, path]) => `${name}: ${path}, trunk dev\n`).join(''));
});

test('only the human adds a repository or says where it is: a session may list them', async (t) => {
  const project = await startProject(t);
  const { repo } = makeRepo(t);
  refused(await project.O.jorch('repo', 'add', repo), 'human-only');
  refused(await project.O.jorch('repo', 'move', 'repo', repo), 'human-only');
  assert.match(ok(await project.O.jorch('repo', 'list')).stdout, /^repo: \S+, trunk dev\n$/);
});

test('a name of other letters or that is taken, a folder that is no main checkout, a trunk that is not there: refused', async (t) => {
  const { H, repo, rows, root } = alone(t);
  ok(await H('repo', 'add', repo));
  const second = makeRepo(t);
  for (const name of ['Repo', 'a b', '-a', '', 'a:b']) refused(await H('repo', 'add', second.repo, `--name=${name}`), 'bad-name');
  refused(await H('repo', 'add', second.repo, '--name', 'repo'), 'name-taken');
  refused(await H('repo', 'add', second.repo, '--trunk', 'nope'), 'no-trunk', /nope/);
  refused(await H('repo', 'add', root), 'not-main-checkout');
  assert.equal(rows().length, 1);
  assert.match(ok(await H('repo', 'add', second.repo, '--name', 'other', '--trunk', 'main')).stdout, /^other: \S+, trunk main\n/);
});

test('a command that says two things, or nothing, is an error of usage', async (t) => {
  const { H } = alone(t);
  for (const words of [[], ['add'], ['add', 'a', 'b'], ['add', 'a', '--without', 'c'], ['list', 'a'], ['list', '--name', 'a'],
    ['move', 'a'], ['move', 'a', 'b', '--trunk', 'c'], ['other']]) {
    const { code, stderr } = await H('repo', ...words);
    assert.deepEqual([code, stderr.startsWith('usage: jorch repo add ')], [2, true], words.join(' '));
  }
});

test('what a launch would miss is a warning: the trunk checked out, no jorch.json, a folder not approved', async (t) => {
  const { H, repo, fake, git, commit, rows } = alone(t);
  const warnings = async () => ok(await H('repo', 'add', repo)).stdout.split('\n').slice(1, -1);
  assert.deepEqual(await warnings(), []);
  fake.set({ untrusted: [repo] });
  assert.match((await warnings()).join('\n'), /^warning: it is not approved in the harness: [^\n]+$/);
  fake.set({});
  commit({ 'jorch.json': null });
  assert.match((await warnings()).join('\n'), /^warning: cannot read jorch\.json [^\n]+$/);
  git('checkout', '-q', 'dev');
  fake.set({ untrusted: [repo] });
  const all = await warnings();
  assert.equal(all.length, 3);
  assert.match(all[0], /^warning: dev is checked out in /);
  assert.equal(rows().length, 1);
});

test('added again, it takes another name or another trunk, and keeps what is not said', async (t) => {
  const { H, repo, git, rows } = alone(t);
  git('branch', 'next', 'dev');
  const now = () => rows().map(({ label, trunk }) => `${label} ${trunk}`);
  ok(await H('repo', 'add', repo, '--trunk', 'next'));
  assert.deepEqual(now(), ['repo next']);
  ok(await H('repo', 'add', repo, '--name', 'site'));
  assert.deepEqual(now(), ['site next']);
  ok(await H('repo', 'add', repo, '--name', 'site', '--trunk', 'dev'));
  assert.deepEqual(now(), ['site dev']);
  ok(await H('repo', 'add', repo));
  assert.deepEqual(now(), ['site dev']);
});

test('the trunk of a repository changes during the run of another one, not during its own; a new name changes nothing', async (t) => {
  const project = await startProject(t);
  const { H, O, repo, git } = project;
  const other = makeRepo(t);
  ok(await H('repo', 'add', other.repo));
  await project.launch();
  for (const one of [git, other.git]) one('branch', 'next', 'dev');
  refused(await H('repo', 'add', repo, '--trunk', 'next'), 'run-live');
  assert.match(ok(await H('repo', 'add', other.repo, '--trunk', 'next')).stdout, /^repo-2: \S+, trunk next\n/);
  // The run ends as usual under the new name.
  ok(await H('repo', 'add', repo, '--name', 'site'));
  await project.finish();
  ok(await O.jorch('ack', 'S2'));
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual([(await project.plan()).state, project.merges(), project.left()], ['done', 1, NOTHING]);
  ok(await H('repo', 'add', repo, '--trunk', 'next'));
});

test('the first commit is the one of the trunk, whatever other history was merged into it', async (t) => {
  const { H, repo, git, rows } = alone(t);
  const first = git('rev-parse', 'main');
  git('checkout', '-q', '--orphan', 'side');
  git('commit', '-q', '--allow-empty', '-m', 'another beginning', '--date', '2001-01-01T00:00:00');
  git('checkout', '-q', 'dev');
  git('merge', '-q', '--allow-unrelated-histories', '-m', 'both', 'side');
  git('checkout', '-q', 'main');
  assert.equal(git('rev-list', '--max-parents=0', 'dev').split('\n').length, 2);
  ok(await H('repo', 'add', repo));
  assert.equal(rows()[0].root, first);
});

// ---- A folder that has moved, and what is given for it ----

// A repository `repo` known with a session S1 that owns a kept worktree, and a copy of it as it was then. Then `more(tx, id)` makes
// jorch know an object that only the true folder holds, and that folder is lost.
async function lostWith(t, more) {
  const made = alone(t, { 'p.md': planText() });
  const { repo, root, state, git, H } = made;
  ok(await H('repo', 'add', repo));
  const tree = join(state, 'worktrees', 'S1');
  const base = git('rev-parse', 'dev');
  git('worktree', 'add', '-q', '-b', 'S1', tree, base);
  const registry = made.registry();
  seed(registry, (tx) => {
    tx.run("INSERT INTO session (address, name, repo, type, state) VALUES ('S1', 'HELLO', ?, 'run', 'closed')", repo);
    tx.run("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S1', ?, 'S1', ?, 'owned')", tree, base);
    const plan = "INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'no go')";
    tx.run(plan, repo, git('rev-parse', 'dev:p.md'));
    tx.run("INSERT INTO run (plan, session, revision, version, live) VALUES (1, 'S1', 'r', '0', 0)");
    tx.run('INSERT INTO task (run) VALUES (1)');
  });
  const former = copy(repo, join(root, 'former'));
  const id = git('commit-tree', 'dev^{tree}', '-p', 'dev', '-m', 'known by jorch');
  writeFileSync(join(root, 'text'), 'another text');
  const text = git('hash-object', '-w', join(root, 'text'));
  seed(registry, (tx) => more(tx, { id, text, repo }));
  made.moveTo(join(root, 'lost'));
  return { ...made, former, tree, id, text, registry };
}

test('a former copy is refused by each object that jorch knows and that it lacks, and by no other', async (t) => {
  const asks = {
    'a merge': ['id', /\(merged by S1\)/, (tx, { id }) =>
      tx.run("INSERT INTO integration (session, state, head, \"merge\") VALUES ('S1', 'integrated', ?1, ?1)", id)
        && tx.run("UPDATE worktree SET state = 'removed'")],
    'the text of a plan in the queue': ['text', /\(the text of the plan hello\)/, (tx, { text }) =>
      tx.run("UPDATE plan SET state = 'queued', revision = ?", text)],
    'the text of a plan that runs': ['text', /\(the text of the plan hello\)/, (tx, { text }) =>
      tx.run("UPDATE plan SET state = 'running', revision = ?", text)],
    'the base of a kept session': ['id', /\(the base of S1\)/, (tx, { id }) => tx.run('UPDATE worktree SET base = ?', id)],
    'a commit checked green': ['id', /\(checked in S1\)/, (tx, { id }) =>
      tx.run('UPDATE task SET results = ?', JSON.stringify({ [id]: { green: true } }))],
    'a commit checked red': ['id', /\(checked in S1\)/, (tx, { id }) =>
      tx.run('UPDATE task SET results = ?', JSON.stringify({ [id]: { green: false } }))],
    'a commit that was to be merged': ['id', /\(to be merged by S1\)/, (tx, { id }) =>
      tx.run("INSERT INTO integration (session, state, head) VALUES ('S1', 'refused', ?)", id)],
  };
  for (const [what, [object, words, more]] of Object.entries(asks)) {
    await t.test(what, async (t) => {
      const made = await lostWith(t, more);
      const { H, former, repo, rows, moveTo, root } = made;
      const move = await H('repo', 'move', 'repo', former);
      refused(move, 'other-repository', words);
      assert.equal(move.stderr.split(made[object]).length, 3, 'named, then in the command that confirms it');
      assert.equal(rows()[0].path, repo);
      // The true folder holds it. Put elsewhere, it is taken without a word more.
      ok(await H('repo', 'move', 'repo', moveTo(join(root, 'true'))));
    });
  }
  const free = {
    'a merge that was only prepared': (tx, { id }) =>
      tx.run(`INSERT INTO integration (session, state, head, "merge") SELECT 'S1', 'prepared', base, ? FROM worktree`, id),
    'the text of a plan that is done': (tx, { text }) => tx.run("UPDATE plan SET state = 'done', revision = ?", text),
    'what a session whose work was removed knew': (tx, { id }) => {
      tx.run("UPDATE worktree SET state = 'removed', base = ?", id);
      tx.run('UPDATE task SET results = ?', JSON.stringify({ [id]: { green: true } }));
      tx.run("INSERT INTO integration (session, state, head) VALUES ('S1', 'refused', ?)", id);
    },
    'what another repository knows': (tx, { id, text }) => {
      tx.run("INSERT INTO repo (path, trunk, label) VALUES ('/other', 'dev', 'other')");
      tx.run("INSERT INTO session (address, name, repo, type, state) VALUES ('S2', 'X', '/other', 'talk', 'closed')");
      tx.run("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S2', '/nowhere', 'S2', ?, 'owned')", id);
      tx.run("INSERT INTO integration (session, state, head, \"merge\") VALUES ('S2', 'integrated', ?1, ?1)", id);
      tx.run("INSERT INTO plan (repo, name, path, revision, state) VALUES ('/other', 'x', 'x.md', ?, 'queued')", text);
    },
  };
  for (const [what, more] of Object.entries(free)) {
    await t.test(`${what} is not asked`, async (t) => {
      const { H, former } = await lostWith(t, more);
      ok(await H('repo', 'move', 'repo', former));
    });
  }
});

test('all that is missing is named at once, and the human confirms each commit', async (t) => {
  const { H, former, id, text, rows, repo } = await lostWith(t, (tx, { id, text }) => {
    tx.run("UPDATE plan SET state = 'queued', revision = ?", text);
    tx.run('UPDATE worktree SET base = ?', id);
  });
  const without = (...ids) => H('repo', 'move', 'repo', former, ...ids.flatMap((one) => ['--without', one]));
  const { stderr } = await without();
  for (const one of [id, text]) assert.ok(stderr.includes(`${one} (`), stderr);
  refused(await without(id), 'other-repository', new RegExp(` lacks ${text} \\([^)]*\\): `));
  refused(await without(id, firstOf(former)), 'other-repository');
  assert.equal(rows()[0].path, repo);
  // The command that the refusal gives, as it is.
  const [, command] = /jorch (repo move repo [^\n]+)/.exec(stderr);
  ok(await H(...command.replaceAll("'", '').split(' ')));
  assert.equal(rows()[0].path, former);
});

test('a clone is refused by the worktree that it does not know, whatever is confirmed; not once this folder is gone', async (t) => {
  const made = await lostWith(t, () => {});
  const { H, root, tree, rows, repo } = made;
  const other = clone(join(root, 'lost'), join(root, 'clone'));
  refused(await H('repo', 'move', 'repo', other), 'other-repository', new RegExp(`does not know the worktree ${tree}: `));
  refused(await H('repo', 'move', 'repo', other, '--without', firstOf(other, 'origin/dev')), 'other-repository');
  assert.equal(rows()[0].path, repo);
  rmSync(tree, { recursive: true });
  ok(await H('repo', 'move', 'repo', other)); // it holds the base: nothing more is known of that session
});

test('of several reasons, the first one is given: still there, another repository, a worktree, then what is missing', async (t) => {
  const checked = (tx, { id }) => tx.run('UPDATE task SET results = ?', JSON.stringify({ [id]: {} }));
  const { H, repo, root, moveTo, id } = await lostWith(t, checked);
  const { repo: unrelated } = makeRepo(t);
  const lost = join(root, 'lost');
  const old = clone(join(root, 'former'), join(root, 'old')); // it knows neither the worktree nor the commit
  moveTo(repo);
  refused(await H('repo', 'move', 'repo', unrelated), 'not-moved');
  moveTo(lost);
  refused(await H('repo', 'move', 'repo', unrelated), 'other-repository', /the first commit of repo/);
  refused(await H('repo', 'move', 'repo', old), 'other-repository', /does not know the worktree/);
  refused(await H('repo', 'move', 'repo', join(root, 'former')), 'other-repository', new RegExp(`lacks ${id}`));
});

test('while its former folder holds it, a copy or a clone is refused, and nothing changes', async (t) => {
  const { H, repo, root, rows } = alone(t);
  ok(await H('repo', 'add', repo));
  const before = rows();
  for (const other of [copy(repo, join(root, 'copy')), clone(repo, join(root, 'clone'))]) {
    refused(await H('repo', 'move', 'repo', other), 'not-moved', /still holds repo/);
  }
  // A clone at the former place counts as well.
  renameSync(repo, join(root, 'true'));
  clone(join(root, 'true'), repo);
  refused(await H('repo', 'move', 'repo', join(root, 'true')), 'not-moved');
  assert.deepEqual(rows(), before);
});

test('a link or another repository at the former place does not count as the former folder', async (t) => {
  for (const put of [(from, to) => symlinkSync(to, from), (from) => copy(makeRepo(t).repo, from), (from) => mkdirSync(from)]) {
    const { H, repo, root, rows, moveTo } = alone(t);
    ok(await H('repo', 'add', repo));
    const place = moveTo(join(root, 'elsewhere'));
    put(repo, place);
    assert.equal(ok(await H('repo', 'move', 'repo', place)).stdout, `repo: ${place}, trunk dev\n`);
    assert.equal(rows()[0].path, place);
  }
});

test('another repository is refused, even with the text of a plan in the queue; so is one that is known by another name', async (t) => {
  const files = { 'p.md': planText() };
  const { H, repo, root, rows, moveTo, registry, git } = alone(t, files);
  ok(await H('repo', 'add', repo));
  seed(registry(), (tx) => tx.run("INSERT INTO plan (repo, name, path, revision, state) VALUES (?, 'hello', 'p.md', ?, 'queued')",
    repo, git('rev-parse', 'dev:p.md')));
  const [unrelated, fork] = [makeRepo(t, files).repo, clone(repo, join(root, 'fork'))];
  assert.equal(gitIn(unrelated, 'rev-parse', 'dev:p.md'), git('rev-parse', 'dev:p.md'));
  gitIn(fork, 'branch', 'dev', 'origin/dev');
  ok(await H('repo', 'add', fork)); // both are there: no name is asked
  moveTo(join(root, 'elsewhere'));
  const [first, before] = [firstOf(fork), rows()];
  refused(await H('repo', 'move', 'repo', unrelated), 'other-repository', new RegExp(`does not hold ${first}, the first commit of repo`));
  refused(await H('repo', 'move', 'repo', unrelated, '--without', first), 'other-repository');
  refused(await H('repo', 'move', 'repo', fork), 'other-repository', /is known as fork/);
  refused(await H('repo', 'move', 'nope', fork), 'unknown-repository', /fork, repo/);
  refused(await H('repo', 'move', 'repo', join(root, 'nowhere')), 'not-main-checkout');
  assert.deepEqual(rows(), before);
});

test('without a first commit noted, only its folder is the repository: put back, it is noted', async (t) => {
  const { H, repo, root, rows, moveTo, registry } = alone(t);
  ok(await H('repo', 'add', repo));
  const first = rows()[0].root;
  seed(registry(), (tx) => tx.run('UPDATE repo SET root = NULL'));
  const place = join(root, 'elsewhere');
  refused(await H('repo', 'move', 'repo', copy(repo, join(root, 'copy'))), 'not-moved');
  moveTo(place);
  const lost = await H('repo', 'move', 'repo', place);
  refused(lost, 'other-repository', /never noted: put its folder back in \S+, note it with jorch repo add \S+, .*, or .* --name/);
  moveTo(repo);
  ok(await H('status')); // which notes nothing
  assert.equal(rows()[0].root, null);
  const [, again] = /note it with jorch repo add '([^']+)'/.exec(lost.stderr);
  ok(await H('repo', 'add', again));
  assert.equal(rows()[0].root, first);
  moveTo(place);
  ok(await H('repo', 'move', 'repo', place));
});

// ---- The new folder given to `start` or to `add` first ----

test('added or started from its new folder, it is refused with the command to type; with a name, it is another one', async (t) => {
  const project = await startProject(t);
  const { H, root, moveTo } = project;
  const start = (path) => H('start', path, '--permission-mode', 'manual', '--replace');
  const place = moveTo(join(root, 'new place'));
  const before = await kept(project);
  const words = new RegExp(`repo is no longer in \\S+: jorch repo move repo '${place}'\\. .* jorch repo add '${place}' --name `);
  refused(await H('repo', 'add', place), 'moved', words);
  project.fake.set({ untrusted: [place] }); // nobody has to approve a folder that is then refused
  refused(await start(place), 'moved', words);
  refused(await H('start', place, '--permission-mode', 'manual'), 'moved', words); // before the question of the role
  project.fake.set({});
  assert.deepEqual(await kept(project), before);
  // An unrelated folder is added as usual meanwhile.
  const { repo: unrelated } = makeRepo(t);
  assert.match(ok(await H('repo', 'add', unrelated)).stdout, /^repo-2: /);
  const fork = clone(place, join(root, 'fork'));
  gitIn(fork, 'branch', 'dev', 'origin/dev');
  refused(await H('repo', 'add', fork), 'moved');
  assert.match(ok(await H('repo', 'add', fork, '--name', 'fork')).stdout, /^fork: /);
  ok(await H('repo', 'add', fork)); // known now
  assert.equal(ok(await H('repo', 'move', 'repo', place)).stdout, `repo: ${place}, trunk dev\n`);
  ok(await start(place));
  assert.deepEqual((await project.rows('repo')).map(({ label, path }) => [label, path]),
    [['repo', place], ['repo-2', unrelated], ['fork', fork]]);
});

test('another repository in the folder of a known one does not take its row; a history made again there does, with a name', async (t) => {
  const { H, repo, root, rows, moveTo, git } = alone(t);
  ok(await H('repo', 'add', repo));
  const before = rows();
  const place = moveTo(join(root, 'elsewhere'));
  copy(makeRepo(t).repo, repo);
  refused(await H('repo', 'add', repo), 'moved', /<its new path>\. If another .* there now: .* Only if its history was made again there: jorch repo add '.*' --name repo$/m);
  refused(await H('start', repo, '--permission-mode', 'manual'), 'moved');
  assert.deepEqual(rows(), before);
  assert.match(ok(await H('repo', 'list')).stdout, /\nwarning: it is no longer there: jorch repo move repo <its new path>\n$/);
  ok(await H('repo', 'move', 'repo', place));
  git('checkout', '-q', '--orphan', 'again', 'dev');
  git('commit', '-q', '-m', 'all in one');
  git('branch', '-f', 'dev', 'again');
  git('branch', '-D', 'main');
  cleanUp(place);
  refused(await H('repo', 'add', place), 'moved');
  ok(await H('repo', 'add', place, '--name', 'repo'));
  assert.equal(rows()[0].root, firstOf(place));
  ok(await H('repo', 'add', place));
});

test('a history made again in place is not added under the name of the former one while work is open there', async (t) => {
  const gate = `INSERT INTO gate (session, type, repo, target, subject, question, options, state, decision)
    VALUES ('S1', 'go', ?, 'a need', 'talk', '', '[]', 'decided', 'go')`;
  const asks = {
    'a plan in the queue': (tx) => tx.run("UPDATE plan SET state = 'queued'"),
    'a plan that runs': (tx) => tx.run("UPDATE plan SET state = 'running'"),
    'a session at work': (tx) => tx.run("UPDATE session SET state = 'active'"),
    'the go of a need, not used': (tx, { repo }) => tx.run(gate, repo),
  };
  const words = /: jorch repo move repo <its new path>\. .* first \(jorch gate withdraw, jorch abandon\), then jorch repo add '.*' --name repo$/m;
  for (const [what, more] of Object.entries(asks)) {
    await t.test(what, async (t) => {
      const { H, repo, rows, registry } = await lostWith(t, (tx, made) => {
        tx.run("UPDATE worktree SET state = 'removed'");
        more(tx, made);
      });
      copy(makeRepo(t).repo, repo);
      const before = rows();
      for (const more of [['--name', 'repo'], []]) refused(await H('repo', 'add', repo, ...more), 'moved', words);
      assert.deepEqual(rows(), before);
      seed(registry, (tx) => {
        tx.run("UPDATE plan SET state = 'no go'");
        tx.run("UPDATE session SET state = 'closed'");
        tx.run('UPDATE gate SET executed = 1');
      });
      ok(await H('repo', 'add', repo, '--name', 'repo'));
      assert.equal(rows()[0].root, firstOf(repo));
    });
  }
  await t.test('a worktree kept, as long as it is on the disk', async (t) => {
    const { H, repo, tree } = await lostWith(t, () => {});
    copy(makeRepo(t).repo, repo);
    const words = new RegExp(`jorch abandon, then remove by hand ${tree}\\), then `);
    refused(await H('repo', 'add', repo, '--name', 'repo'), 'moved', words);
    rmSync(tree, { recursive: true });
    ok(await H('repo', 'add', repo, '--name', 'repo'));
  });
  await t.test('not the orchestrator, which holds no work there', async (t) => {
    const { H, repo } = await lostWith(t, (tx) => {
      tx.run("UPDATE worktree SET state = 'removed'");
      tx.run("UPDATE session SET type = 'orchestrator', state = 'active'");
    });
    copy(makeRepo(t).repo, repo);
    ok(await H('repo', 'add', repo, '--name', 'repo'));
  });
});

test('a folder that is lost: its work is ended as the refusal says, then what stands there takes its row', async (t) => {
  const files = { 'kiwi.md': planText('kiwi'), 'plum.md': planText('plum') };
  const project = await startProject(t);
  const { H, O, root } = project;
  const web = await addWeb(t, project, files);
  for (const name of ['kiwi', 'plum']) await project.go(`web:${name}.md`);
  await project.gate(O, 'Give the go (Recommended)', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'which port?', '--repo', 'web');
  ok(await O.jorch('launch', 'web:kiwi'));
  await project.ready();
  const GO = 'Give the go (Recommended)';
  const open = JSON.parse(ok(await O.jorch('gate', 'ask', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'which host?', '--repo', 'web')).stdout);
  const former = web.repo;
  web.moveTo(join(root, 'lost'));
  const other = makeRepo(t, files); // the same texts, another history
  other.moveTo(former);
  const add = (...name) => H('repo', 'add', former, ...name);
  const tree = project.path();
  const before = await still(project);
  for (const name of [['--name', 'web'], []]) refused(await add(...name), 'moved');
  const start = await H('start', former, '--permission-mode', 'manual', '--replace');
  refused(start, 'moved', new RegExp(`by hand ${tree}\\), then `));
  refused(await O.jorch('launch', 'web:plum'), 'moved');
  assert.deepEqual(await still(project), before);

  const need = /^G(\d+) go decided, .* in web on .*: not used$/m.exec(ok(await H('gate', 'list')).stdout)[1];
  for (const words of [['gate', 'withdraw', 'web:plum'], ['gate', 'withdraw', `G${need}`], ['abandon', 'S2']]) {
    ok(await H(...words));
    refused(await add('--name', 'web'), 'moved');
  }
  rmSync(tree, { recursive: true });
  assert.equal(ok(await add('--name', 'web')).stdout, `web: ${former}, trunk dev\n`);
  await O.answer(open, GO); // its dialog was still on the screen
  assert.partialDeepStrictEqual((await project.rows('gate')).at(-1), { target: 'which host?', state: 'lapsed', decision: null });
  refused(await O.jorch('launch', 'web:plum'), 'no-go');
  await project.go('web:plum.md');
  assert.match(ok(await O.jorch('launch', 'web:plum')).stdout, /^S3 runs web:plum\. /);
  assert.match(other.git('worktree', 'list'), /\/worktrees\/S3 /);
});

test('another repository put in the folder of one that is gone: it is given nothing of it, which waits and goes on once back', async (t) => {
  const files = Object.fromEntries(['kiwi', 'plum', 'fig'].map((name) => [`${name}.md`, planText(name)]));
  const project = await startProject(t);
  const { H, O, root, fake, text, rows } = project;
  const web = await addWeb(t, project, files);
  const old = copy(web.repo, join(root, 'old'));
  const GO = 'Give the go (Recommended)';
  for (const name of ['kiwi', 'plum']) await project.go(`web:${name}.md`);
  await project.gate(O, GO, 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'which port?', '--repo', 'web');
  const need = String((await rows('gate')).at(-1).id);
  ok(await O.jorch('launch', 'web:kiwi'));
  await project.ready();
  ok(await O.jorch('note', 'web:plum', '--file', text('use port 8080')));
  await project.instruct({ words: 'launch nothing in web', scope: 'repo', repo: 'web', blocks: 'launch' });
  const open = JSON.parse(ok(await O.jorch('gate', 'ask', 'go', 'web:fig.md')).stdout);

  const former = web.repo;
  const place = web.moveTo(join(root, 'elsewhere'));
  const other = makeRepo(t, files); // the same texts, another history
  other.moveTo(former);
  const aside = `${former}//(web)`;
  assert.equal(ok(await H('repo', 'add', former, '--name', 'other')).stdout, `other: ${former}, trunk dev
web: ${aside}, trunk dev\nwarning: it is no longer there: jorch repo move web <its new path>\n`);
  await O.answer(open, GO);
  assert.deepEqual((await rows('repo')).map(({ label, path }) => [label, path]).slice(1),
    [['web', aside], ['other', former]]);
  // What is put at the path that is written passes for nothing: it is checked as any other folder.
  copy(old, aside);
  assert.match(ok(await H('repo', 'list')).stdout, /^web: .*\nwarning: it is no longer there: /m);
  refused(await H('repo', 'move', 'web', aside), 'other-repository');
  refused(await O.jorch('launch', 'web:plum'), 'moved', /<its new path>$/m); // nothing to add there
  rmSync(aside, { recursive: true });
  const waiting = ok(await H('status')).stdout.split('\n').filter((line) => line.startsWith('waits for you, '));
  assert.ok(waiting.some((line) => /^waits for you, web: .* jorch repo move web <its new path>/.test(line)), waiting.join('\n'));
  assert.ok(!waiting.some((line) => line.startsWith('waits for you, other')));
  for (const name of ['kiwi', 'plum', 'fig']) refused(await O.jorch('launch', `other:${name}`), 'unknown-plan');
  refused(await O.jorch('launch', '--gate', need), 'moved', /: web is no longer in /);
  await project.gate(O, GO, 'go', 'other:plum.md');
  assert.match(ok(await O.jorch('launch', 'other:plum')).stdout, /^S3 runs other:plum\. /, 'the instruction is on web');
  assert.doesNotMatch(fake.runs().at(-1).prompt, /8080/);
  assert.match(other.git('worktree', 'list'), /\/worktrees\/S3 /);

  assert.equal(ok(await H('repo', 'move', 'web', place)).stdout, `web: ${place}, trunk dev\n`);
  refused(await O.jorch('launch', 'web:plum'), 'instructed');
  await project.instruct({ lift: 'I1' });
  assert.match(ok(await O.jorch('launch', 'web:plum')).stdout, /^S4 runs web:plum\. /);
  assert.match(fake.runs().at(-1).prompt, /8080/);
  ok(await project.integrate());
  assert.equal(web.git('rev-list', '--merges', '--count', 'dev'), '1');
  assert.equal(other.git('rev-list', '--merges', '--count', 'dev'), '0');
  await project.gate(O, GO, 'go', 'web:fig.md');
  assert.equal((await project.plan('fig')).state, 'queued');
});

test('another repository put in the folder where the orchestrator runs: it goes on there, and its former home waits', async (t) => {
  const project = await startProject(t, { 'kiwi.md': planText('kiwi') });
  const { H, O, repo, root } = project;
  await project.go('kiwi.md');
  const options = ['red', 'blue'].map((label) => ({ label, description: 'x' }));
  const choice = project.text(JSON.stringify({ about: 'S1', subject: 'colour', question: 'Which colour?', options }));
  const ask = async () => ok(await O.jorch('gate', 'ask', 'arbitration', '--file', choice)).stdout;
  const asked = await ask();
  const place = project.moveTo(join(root, 'elsewhere'));
  makeRepo(t).moveTo(repo);
  ok(await H('repo', 'add', repo, '--name', 'other'));
  assert.equal(await ask(), asked, 'the same question, not a second one');
  assert.equal((await project.session('S1')).repo, repo);
  refused(await O.jorch('launch', 'repo:kiwi'), 'moved');
  await project.dies('S1');
  ok(await H('resume', 'S1'));
  ok(await H('repo', 'move', 'repo', place));
  assert.match(ok(await O.jorch('launch', 'repo:kiwi')).stdout, /^S2 runs repo:kiwi\. /);
});

test('the orchestrator is resumed and relieved where its history was made again: only the work of that repository waits', async (t) => {
  const project = await startProject(t, { 'kiwi.md': planText('kiwi') });
  const { H, O, repo, git, text } = project;
  await project.go('kiwi.md');
  git('checkout', '-q', '--orphan', 'again', 'dev');
  git('commit', '-q', '-m', 'all in one');
  for (const branch of ['dev', 'main']) git('branch', '-f', branch, 'again');
  cleanUp(repo);
  const way = `Only if its history was made again there: jorch repo add '${repo}' --name repo`;
  refused(await O.jorch('launch', 'kiwi'), 'moved', new RegExp(`${way}$`, 'm'));
  await project.dies('S1');
  ok(await H('resume', 'S1'));
  ok(await O.jorch('handover', '--note', text('nothing special')));
  await O.endTurn();
  const N = project.harness('S2');
  ok(await N.jorch('takeover'));
  refused(await H('repo', 'add', repo, '--name', 'repo'), 'moved', /end its work first \(jorch gate withdraw, /);
  ok(await H('gate', 'withdraw', 'kiwi'));
  ok(await H('repo', 'add', repo, '--name', 'repo'));
  await project.gate(N, 'Give the go (Recommended)', 'go', 'kiwi.md');
  assert.match(ok(await N.jorch('launch', 'kiwi')).stdout, /^S3 runs kiwi\. /);
});

// ---- The whole move, with sessions ----

test('whatever is started in a repository that is gone is refused with the command to type, not for its approval', async (t) => {
  const project = await startProject(t);
  const { H, O, S, root, text } = project;
  const web = await addWeb(t, project, { 'kiwi.md': planText('kiwi'), 'plum.md': planText('plum') });
  for (const name of ['kiwi', 'plum']) await project.go(`web:${name}.md`);
  await project.gate(O, 'Give the go (Recommended)', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', 'which port?', '--repo', 'web');
  const { id } = (await project.rows('gate')).at(-1);
  ok(await O.jorch('launch', 'web:kiwi'));
  ok(await H('talk', 'CHAT', '--repo', 'web'));
  ok(await H('abandon', 'S3'));
  web.moveTo(join(root, 'web moved'));
  const before = await still(project);
  const words = /: web is no longer in \S+: jorch repo move web <its new path>$/m;
  refused(await S.jorch('handover', '--note', text('go on')), 'moved', words);
  for (const act of [['launch', 'web:plum'], ['launch', '--gate', String(id)]]) refused(await O.jorch(...act), 'moved', words);
  for (const act of ['talk', 'frame']) refused(await H(act, 'MORE', 'a need', '--repo', 'web'), 'moved', words);
  refused(await H('reopen', 'S3'), 'moved', words);
  assert.deepEqual(await still(project), before);
  await project.dies('S2');
  refused(await O.jorch('resume', 'S2'), 'moved', words);
  await project.dies('S1');
  project.moveTo(join(root, 'home moved'));
  refused(await H('resume', 'S1'), 'moved', /: repo is no longer in \S+: jorch repo move repo <its new path>$/m);
  assert.equal(project.fake.runs().length, 3);
});

test('moved during a run, with a checked commit and files not committed: the run is merged and closed', async (t) => {
  const project = await startProject(t, { 'p.md': planText(), 'q.md': planText('other') });
  const { H, O, S, root, moveTo } = project;
  await project.go('q.md');
  await project.launch();
  const before = copy(project.repo, join(root, 'before the commit'));
  await project.ready();
  project.write({ 'src/draft.mjs': 'draft\n' });
  const place = moveTo(join(root, 'new place'));
  assert.throws(() => project.inTree('S2', 'status'));
  refused(await H('repo', 'move', 'repo', before), 'other-repository', /checked in S2/);
  const { stdout, stderr } = ok(await H('repo', 'move', 'repo', place));
  assert.deepEqual([stdout, stderr], [`repo: ${place}, trunk dev\n`, ''], 'a worktree that git has repaired is no warning');
  assert.equal(project.inTree('S2', 'status', '--porcelain', '-uall'), '?? src/draft.mjs');
  assert.equal(project.read('src/draft.mjs'), 'draft\n');
  rmSync(join(project.path(), 'src/draft.mjs'));
  ok(await project.integrate());
  ok(await project.report());
  await S.endTurn();
  ok(await O.jorch('ack', 'S2'));
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual([(await project.plan()).state, project.merges(), project.left()], ['done', 1, NOTHING]);
  // The go that was not used is used there.
  ok(await O.jorch('launch', 'other'));
  assert.equal(project.fake.runs().at(-1).cwd, project.path('S3'));
});

test('a run abandoned with its worktree kept, its commit checked red: a former copy is refused, the true folder is not', async (t) => {
  const project = await startProject(t, { 'p.md': planText('hello', { criterion: ['false'] }) });
  const { H, S, root, moveTo } = project;
  await project.launch();
  const former = copy(project.repo, join(root, 'former'));
  ok(await S.jorch('task', 'start'));
  const red = project.commit(WORK);
  assert.match((await S.jorch('task', 'check')).stdout, /^red/);
  ok(await H('abandon', 'S2'));
  const place = moveTo(join(root, 'elsewhere'));
  refused(await H('repo', 'move', 'repo', former), 'other-repository', new RegExp(`lacks ${red} \\(checked in S2\\)`));
  ok(await H('repo', 'move', 'repo', place));
  assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), red);
});

test('a merge undone and cleaned up is refused, then accepted once the human says so', async (t) => {
  const project = await startProject(t);
  const { H, O, git, root, moveTo } = project;
  const base = git('rev-parse', 'dev');
  await project.launch();
  await project.finish();
  ok(await O.jorch('ack', 'S2'));
  ok(await O.jorch('close', 'S2'));
  const merge = git('rev-parse', 'dev');
  git('branch', '-f', 'dev', base);
  const place = moveTo(join(root, 'elsewhere'));
  cleanUp(place);
  refused(await H('repo', 'move', 'repo', place), 'other-repository', new RegExp(`lacks ${merge} \\(merged by S2\\): `));
  ok(await H('repo', 'move', 'repo', place, '--without', merge));
  ok(await H('repo', 'move', 'repo', place)); // given again, nothing more is asked
  assert.equal((await project.rows('repo'))[0].path, place);
});

test('a move killed half-way, then given again, ends as one that was not', async (t) => {
  const project = await startProject(t);
  const { H, root, repo, moveTo } = project;
  await project.launch();
  const head = await project.ready();
  const before = await kept(project);
  const place = moveTo(join(root, 'elsewhere'));
  // During the checks: nothing has changed.
  const early = await H('repo', 'move', 'repo', place, deadlyGit(t, 'cat-file --batch-check', 'after'));
  assert.equal(early.signal, 'SIGKILL');
  assert.deepEqual(await kept(project), before);
  // Between the rows and the worktrees.
  const late = await H('repo', 'move', 'repo', place, deadlyGit(t, 'worktree repair', 'before'));
  assert.equal(late.signal, 'SIGKILL');
  const moved = await kept(project);
  assert.equal(moved.find(({ table }) => table === 'repo').path, place);
  assert.deepEqual(moved.filter((row) => row.repo === repo), []);
  assert.throws(() => project.inTree('S2', 'status'));
  assert.equal(ok(await H('repo', 'move', 'repo', place)).stdout, `repo: ${place}, trunk dev\n`);
  assert.deepEqual(await kept(project), moved);
  assert.equal(project.inTree('S2', 'rev-parse', 'HEAD'), head);
  ok(await project.integrate());
});

test('a worktree that git cannot repair is a warning: the others are, and the rows have followed', async (t) => {
  const made = await lostWith(t, () => {});
  const { H, root, tree, git, rows } = made;
  const mine = join(root, 'mine');
  git('worktree', 'add', '-q', '--detach', mine, 'dev');
  rmSync(join(mine, '.git'));
  mkdirSync(join(mine, '.git'));
  const { stderr } = ok(await H('repo', 'move', 'repo', join(root, 'lost')));
  assert.match(stderr, new RegExp(`^warning: error: [^\\n]*${mine}\\n`));
  assert.equal(gitIn(tree, 'rev-parse', '--abbrev-ref', 'HEAD'), 'S1');
  assert.equal(rows()[0].path, join(root, 'lost'));
});

// ---- Where the former path is ----

test('after a move, the former path is in no column but the log and the texts already given', async (t) => {
  const project = await startProject(t, { 'p.md': planText(), 'q.md': planText('other') });
  const { H, O, S, repo, root, registry: open, moveTo } = project;
  const other = makeRepo(t);
  ok(await H('repo', 'add', other.repo));
  await project.instruct({ words: 'no push tonight', scope: 'repo', repo: 'repo', blocks: 'none' });
  ok(await O.jorch('ack', 'I1'));
  ok(await O.jorch('ack', '1'));
  await project.go('q.md');
  ok(await H('gate', 'withdraw', 'other'));
  await project.launch();
  ok(await S.jorch('ack', 'I1'));
  ok(await S.jorch('request', 'JORCH', 'question', '--file', project.text('which port?'), '--object', 'hello'));
  ok(await H('note', 'hello', '--file', project.text('the port is taken')));
  await project.ready();
  // Questions that wait: one that is to confirm an instruction on this repository, one with free words.
  await O.type('nothing lands tonight');
  const asked = JSON.parse(ok(await O.jorch('instruct', '--file',
    project.text(JSON.stringify({ words: 'nothing lands tonight', scope: 'repo', repo: 'repo', blocks: 'integration' })))).stdout);
  const options = ['80', '8080'].map((label) => ({ label, description: label }));
  const choice = { about: 'S2', subject: `{ not JSON, in ${repo}`, question: 'Which port?', options };
  ok(await S.jorch('gate', 'ask', 'arbitration', '--file', project.text(JSON.stringify(choice))));
  const registry = open();
  // What this project has not done, and a notice of every kind, in the words of those that jorch writes.
  seed(registry, (tx) => {
    for (const kind of KINDS) notify(tx, 'S0', kind, kind === 'go-withdrawn' ? `hello in ${repo}` : 'S2', `about ${repo}`, 'nothing');
    notify(tx, 'S0', 'go-withdrawn', `hello in ${other.repo}`, 'about the other one', 'nothing');
    tx.run("INSERT INTO session (address, name, repo, type, state) VALUES ('S9', 'X', ?, 'talk', 'closed')", other.repo);
    tx.run("INSERT INTO request (sender, addressee, type, text, repo, deadline) VALUES ('S0', 'S9', 'act', 'x', ?, 0)", other.repo);
    tx.run(`INSERT INTO handover (outgoing, outgoing_attempt, incoming, note, deadline, state)
      VALUES ('S1', 1, 'S9', 'x', 0, 'given-up')`);
    tx.run("INSERT INTO report (session, version, verdict, fields, detail, precheck) VALUES ('S9', 1, 'done', '{}', '', 'OK')");
    tx.run("INSERT INTO integration (session, state, head) VALUES ('S9', 'refused', 'c')");
    tx.run("INSERT INTO trial (session, plan, head, what) SELECT session, plan, 'c', '{}' FROM run WHERE session = 'S2'");
  });
  const tables = registry.all("SELECT name FROM sqlite_schema WHERE type = 'table'").map(({ name }) => name);
  const places = (path) => {
    const rows = registry.dump().flatMap(({ table, ...row }) =>
      Object.entries(row).filter(([, value]) => String(value).includes(path)).map(([column]) => `${table}.${column}`));
    return Object.fromEntries([...new Set(rows)].sort().map((place) => [place, rows.filter((one) => one === place).length]));
  };
  const all = registry.dump();
  assert.deepEqual(tables.filter((name) => !all.some(({ table }) => table === name)), [], 'every table has a row');
  assert.deepEqual(KINDS.filter((kind) => !all.some((row) => row.kind === kind)), []);
  const [before, theirs] = [places(repo), places(other.repo)];
  const place = moveTo(join(root, 'new place'));
  ok(await H('repo', 'move', 'repo', place));
  const after = places(repo);
  // `gate.subject` is here the subject of a choice, in the words of a session.
  assert.deepEqual(Object.keys(after), ['event.detail', 'gate.subject', 'notice.text']);
  assert.equal(after['gate.subject'], 1);
  const now = places(place);
  for (const column of ['repo.path', 'plan.repo', 'session.repo', 'request.repo', 'gate.repo', 'instruction.targets', 'notice.object']) {
    assert.ok(before[column] > 0, column);
    assert.equal(now[column], before[column], column);
  }
  assert.equal(now['gate.subject'], 2);
  assert.deepEqual(places(other.repo), theirs, 'the other repository stays as it was');

  // What was written with the former path works with the new one: the instruction, once confirmed, and the notice of the lost go.
  await O.answer(asked, 'Confirm it (Recommended)');
  ok(await H('gate', 'list'));
  const [, second] = await project.rows('instruction');
  assert.deepEqual(JSON.parse(second.targets), [place]);
  refused(await project.integrate(), 'instructed', /I2/);
  const lost = async () => (await project.rows('notice')).filter(({ kind, object, handled }) =>
    kind === 'go-withdrawn' && object === `other in ${place}` && !handled).length;
  assert.equal(await lost(), 1);
  await project.go('q.md');
  assert.equal(await lost(), 0);
});
