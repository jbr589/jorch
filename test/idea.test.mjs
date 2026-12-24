// An idea: one file added to the trunk by one commit, without any checkout, by the human or a session, beside whatever runs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeRepo, seed } from './helpers/repo.mjs';
import { openRegistry } from '../src/registry.mjs';
import { deadlyGit, ends, ok, refused, slowTest, startProject, testFile, WORK } from './helpers/e2e.mjs';

const ideas = (git) => git('ls-tree', '--name-only', 'dev', 'docs/ideas/').split('\n').filter(Boolean);
// Everything that a checkout would show to have moved.
const checkout = (git, repo) =>
  [git('rev-parse', 'HEAD'), git('status', '--porcelain', '--untracked-files=all'), readFileSync(join(repo, '.git', 'index'))];

test('the human or a session adds one file by one commit, and no checkout nor index moves', async (t) => {
  const made = await startProject(t);
  const { git, repo, root, H, O } = made;
  writeFileSync(join(repo, 'work-in-progress'), 'mine');
  const [before, base] = [checkout(git, repo), git('rev-parse', 'dev')];
  const file = join(root, 'idea.txt');
  writeFileSync(file, 'Cache the plans.\n\nThey are read at every command.\n');

  const first = ok(await H('idea', 'Cache the plans: à côté!', '--file', file)).stdout;
  assert.match(first, /^docs\/ideas\/cache-the-plans-a-cote\.md is on dev of /);
  assert.equal(git('rev-parse', 'dev~1'), base);
  assert.equal(git('diff', '--name-status', base, 'dev'), 'A\tdocs/ideas/cache-the-plans-a-cote.md');
  assert.equal(git('cat-file', 'blob', 'dev:docs/ideas/cache-the-plans-a-cote.md'),
    '---\ntitle: Cache the plans: à côté!\nsource: human\nstate: open\n---\n\nCache the plans.\n\nThey are read at every command.');
  assert.deepEqual(checkout(git, repo), before);

  // A title that gives the same name gets a number, one without a letter a name.
  ok(await made.O.jorch('idea', 'cache the plans a cote'));
  ok(await H('idea', 'Cache the plans a cote'));
  ok(await H('idea', '???'));
  assert.deepEqual(ideas(git).map((path) => path.slice('docs/ideas/'.length)),
    ['cache-the-plans-a-cote-2.md', 'cache-the-plans-a-cote-3.md', 'cache-the-plans-a-cote.md', 'idea.md']);
  assert.match(git('cat-file', 'blob', 'dev:docs/ideas/cache-the-plans-a-cote-2.md'), /source: session\nstate: open\n---$/);
  const event = (await made.rows('event')).filter((row) => row.act === 'idea');
  assert.deepEqual(event.map(({ actor }) => actor), ['H', 'S1', 'H', 'H']);
  assert.equal(event[0].object, 'docs/ideas/cache-the-plans-a-cote.md');
  assert.equal((await O.jorch('idea', ' ')).code, 2);
});

test('two ideas at once give two files', async (t) => {
  const made = await startProject(t);
  const both = await Promise.all([made.H('idea', 'same'), made.H('idea', 'same'), made.H('idea', 'same')]);
  both.forEach(ok);
  assert.deepEqual(ideas(made.git), ['docs/ideas/same-2.md', 'docs/ideas/same-3.md', 'docs/ideas/same.md']);
});

test('an idea lands while a run plays its tests, and the run lands at its next round', async (t) => {
  const made = await startProject(t);
  await made.launch();
  const slow = slowTest(made);
  slow.free();
  await made.ready({ ...WORK, 'test/slow.test.mjs': slow.text });
  const [reached, freed] = ['reached', 'freed'].map((name) => join(made.root, name));
  rmSync(reached, { force: true });
  rmSync(freed);
  const landing = made.integrate();
  await slow.reached();
  ok(await made.H('idea', 'heard in passing'));
  slow.free();
  ok(await ends(landing));
  assert.equal(made.merges(), 1);
  assert.deepEqual(ideas(made.git), ['docs/ideas/heard-in-passing.md']);
  assert.match(made.git('log', '-1', '--format=%s', 'dev^1'), /^Idea: heard in passing$/);
  assert.equal(made.git('show', 'dev:src/hello.mjs'), WORK['src/hello.mjs'].trim());
});

test('with several repositories, an idea lands on the trunk of the one that is named, of the session at work, or of the folder', async (t) => {
  const made = await startProject(t);
  const { H, O, root, git } = made;
  const web = makeRepo(t);
  web.git('branch', '-m', 'dev', 'next');
  ok(await H('repo', 'add', web.repo, '--name', 'web', '--trunk', 'next'));
  const there = () => web.git('ls-tree', '--name-only', 'next', 'docs/ideas/').split('\n').filter(Boolean);
  const idea = (title, options, ...more) => made.jorch(['idea', title, ...more], options);

  refused(await O.jorch('idea', 'which'), 'which-repository', /: say which one, with --repo <name>: repo, web$/m);
  refused(await idea('which', { cwd: root }), 'which-repository');
  refused(await O.jorch('idea', 'which', '--repo', 'api'), 'unknown-repository');
  assert.match(ok(await O.jorch('idea', 'by main', '--repo', 'web')).stdout, /^docs\/ideas\/by-main\.md is on next of /);
  ok(await idea('by its folder', { cwd: web.repo }));
  ok(await H('idea', 'here'));
  ok(await H('talk', 'CHAT', '--repo', 'web'));
  ok(await made.S.jorch('idea', 'by a session'));
  assert.deepEqual(there(), ['docs/ideas/by-a-session.md', 'docs/ideas/by-its-folder.md', 'docs/ideas/by-main.md']);
  assert.deepEqual(ideas(git), ['docs/ideas/here.md']);
  web.moveTo(join(root, 'elsewhere'));
  refused(await H('idea', 'lost', '--repo', 'web'), 'moved', /jorch repo move web <its new path>$/m);
});

test('an act of integration: refused to a session under an instruction, the human is reminded; a trunk checked out', async (t) => {
  const made = await startProject(t);
  const { git, H, O, state } = made;
  const registry = openRegistry({ dir: state });
  t.after(() => registry.close());
  seed(registry, (tx) => {
    const gate = tx.run(`INSERT INTO gate (session, type, target, question, options, state)
      VALUES ('S1', 'instruction', 'x', '', '[]', 'decided')`).lastInsertRowid;
    tx.run(`INSERT INTO instruction (words, scope, targets, blocks, gate, session)
      VALUES ('nothing lands tonight', 'all', '[]', 'integration', ?, 'S1')`, gate);
  });
  const base = git('rev-parse', 'dev');
  refused(await O.jorch('idea', 'not now'), 'instructed', /nothing lands tonight/);
  assert.equal(git('rev-parse', 'dev'), base);
  assert.match(ok(await H('idea', 'mine')).stderr, /^reminder: instruction I1 blocks every landing/);

  git('checkout', '-q', 'dev');
  refused(await H('idea', 'while checked out'), 'trunk-checked-out');
  git('checkout', '-q', 'main');
  assert.deepEqual(ideas(git), ['docs/ideas/mine.md']);
});

// A file of an idea, as the capture writes it.
const idea = (title, { source = 'human', state = 'open', body = '' } = {}) =>
  `---\ntitle: ${title}\nsource: ${source}\nstate: ${state}\n---\n${body}`;
const PATH = (name) => `docs/ideas/${name}.md`;
const noon = (day) => `${day}T12:00:00Z`;

// A commit of the tree of `of`, made on a given day, which becomes the trunk.
function dated({ git, repo }, day, of, ...parents) {
  const env = { ...process.env, GIT_AUTHOR_DATE: noon(day), GIT_COMMITTER_DATE: noon(day) };
  const args = ['-C', repo, 'commit-tree', `${of}^{tree}`, ...parents.flatMap((one) => ['-p', git('rev-parse', one)]), '-m', day];
  const commit = execFileSync('git', args, { env, encoding: 'utf8' }).trim();
  git('update-ref', 'refs/heads/dev', commit);
  return commit;
}
// The same for files added to the trunk, or deleted from it.
function commitOn(made, day, changes) {
  const tip = made.commitOnTrunk(changes);
  return dated(made, day, tip, `${tip}~1`);
}
// The same for files that the commit above cannot make: [mode, path, text], one character for each byte.
function plant({ repo }, ...files) {
  const data = (text) => `data ${text.length}\n${text}\n`;
  const all = files.map(([mode, path, text]) => `M ${mode} inline ${path}\n${data(text)}`).join('');
  const head = `commit refs/heads/dev\ncommitter test <test> 1772712000 +0000\n${data('planted')}from refs/heads/dev^0\n`;
  execFileSync('git', ['-C', repo, 'fast-import', '--quiet'], { input: Buffer.from(head + all, 'latin1') });
}
const facts = async (made, ...more) => JSON.parse(ok(await made.H('idea', '--list', '--json', ...more)).stdout);

test('the list gives the open ideas of the trunk, oldest first; --all adds those set aside; --json the same facts', async (t) => {
  const made = await startProject(t);
  const { H, O, git, repo } = made;
  assert.equal(ok(await H('idea', '--list')).stdout, `no open idea on dev of ${repo}\n`);
  commitOn(made, '2026-03-05', { [PATH('b-later')]: idea('Later', { source: 'session', body: '\nstate: abandoned\n' }) });
  commitOn(made, '2026-03-02', { [PATH('z-first')]: idea('First: à côté') });
  commitOn(made, '2026-03-07', { [PATH('gone')]: idea('Gone', { state: 'abandoned' }) });
  // Of another form: what it quotes further down, the head of an idea here, says nothing of it.
  commitOn(made, '2026-03-08', { [PATH('other')]: `# Notes of another tool\n\n${idea('Quoted', { state: 'abandoned' })}` });
  // In a folder of the folder too; an image beside the ideas is none.
  commitOn(made, '2026-03-09', { [PATH('sub/notes')]: 'Of another tool.\n', 'docs/ideas/sketch.png': 'An image.\n' });
  const before = checkout(git, repo);

  const open = '2026-03-02  z-first  First: à côté  by the human\n2026-03-05  b-later  Later\n2026-03-08  other\n'
    + '2026-03-09  sub/notes\n';
  assert.equal(ok(await H('idea', '--list')).stdout, open);
  assert.equal(ok(await O.jorch('idea', '--list')).stdout, open);
  assert.equal(ok(await H('idea', '--list', '--all')).stdout, '2026-03-02  z-first  open  First: à côté  by the human\n'
    + '2026-03-05  b-later  open  Later\n2026-03-07  gone  abandoned  Gone  by the human\n2026-03-08  other  open\n'
    + '2026-03-09  sub/notes  open\n');
  const at = (day) => Date.parse(noon(day));
  assert.deepEqual(await facts(made), [
    { name: 'z-first', title: 'First: à côté', source: 'human', state: 'open', at: at('2026-03-02') },
    { name: 'b-later', title: 'Later', source: 'session', state: 'open', at: at('2026-03-05') },
    { name: 'other', title: null, source: null, state: 'open', at: at('2026-03-08') },
    { name: 'sub/notes', title: null, source: null, state: 'open', at: at('2026-03-09') },
  ]);
  assert.deepEqual((await facts(made, '--all')).map(({ name }) => name), ['z-first', 'b-later', 'gone', 'other', 'sub/notes']);
  assert.deepEqual(checkout(git, repo), before);
  for (const wrong of [['--all'], ['--json', 'a title'], ['--list', 'x'], ['--list', '--drop', 'x'], ['--show', 'x', 'y'],
    ['--drop'], ['--list', '--file', 'x']]) {
    assert.equal((await H('idea', ...wrong)).code, 2, wrong.join(' '));
  }
});

test('the text of an idea is shown whole; no control character reaches the terminal, and a name is ready to be typed', async (t) => {
  const made = await startProject(t);
  const body = '\nOne\ttwo.\r\n\nLast line.\n';
  commitOn(made, '2026-03-05', {
    [PATH('plain')]: idea('Plain', { body }),
    [PATH('nasty')]: idea('Red \x1b[31m alert\x9b2J', { body: '\n\x1b]0;x\x07\n' }),
    [PATH('odd\x1bname')]: 'another form',
    [PATH('réglé_1.2')]: idea('\u202Enamuh eht yb\u202C \u2066x\u2069\u200F', { source: 'session' }),
    [PATH("it's; $(touch x)")]: idea('Shell', { source: 'session' }),
  });
  const whole = `${idea('Plain', { body: '\nOne\ttwo.\n\nLast line.\n' })}`;
  for (const name of ['plain', 'plain.md', PATH('plain')]) assert.equal(ok(await made.H('idea', '--show', name)).stdout, whole);
  const list = ok(await made.H('idea', '--list')).stdout;
  assert.match(list, /nasty  Red \uFFFD\[31m alert\uFFFD2J  by/);
  assert.match(list, /  'odd\uFFFDname'\n/);
  assert.match(list, /  réglé_1\.2  \uFFFDnamuh eht yb\uFFFD \uFFFDx\uFFFD\uFFFD\n/, 'nor one that reverses what follows it');
  const quoted = /  ('it.*')  Shell\n/.exec(list)[1];
  assert.equal(execFileSync('sh', ['-c', `printf %s ${quoted}`], { encoding: 'utf8' }), "it's; $(touch x)");
  const raw = (await facts(made)).map(({ name, title }) => `${name} ${title}`);
  assert.ok(raw.includes("it's; $(touch x) Shell") && raw.includes('réglé_1.2 \u202Enamuh eht yb\u202C \u2066x\u2069\u200F'));
  const shown = ok(await made.H('idea', '--show', 'nasty')).stdout;
  assert.doesNotMatch(list + shown, /(?![\n\t])\p{Cc}/u);
  assert.match(shown, /title: Red \uFFFD\[31m/);
});

test('the day of an idea is the one when its file came to the trunk: added again, or brought by a merge', async (t) => {
  const made = await startProject(t);
  commitOn(made, '2026-03-01', { [PATH('again')]: idea('Again') });
  commitOn(made, '2026-03-02', { [PATH('again')]: null });
  commitOn(made, '2026-03-03', { [PATH('again')]: idea('Again') });
  // Written on a branch on one day, merged on a later one.
  const before = made.git('rev-parse', 'dev');
  const side = commitOn(made, '2026-03-04', { [PATH('merged')]: idea('Merged') });
  dated(made, '2026-03-09', side, before, side);
  const days = async () => (await facts(made)).map(({ name, at }) => [name, new Date(at).toISOString().slice(0, 10)]);
  assert.deepEqual(await days(), [['again', '2026-03-03'], ['merged', '2026-03-09']]);

  // A trunk with a single commit, under a setting that hides what a first commit adds.
  made.git('config', 'log.showRoot', 'false');
  dated(made, '2026-03-11', 'dev');
  assert.deepEqual(await days(), [['again', '2026-03-11'], ['merged', '2026-03-11']]);
});

test('the human sets several aside by one commit that changes their state line and nothing else', async (t) => {
  const made = await startProject(t);
  const { H, git, repo } = made;
  // Bytes that are not UTF-8, both kinds of line ends, no last one, and a second line of state.
  const odd = Buffer.concat([Buffer.from(idea('Odd', { body: 'state: open\r\n' })), Buffer.from([0xe9, 0xff, 0x0a]),
    Buffer.from('end without line feed')]);
  commitOn(made, '2026-03-05', { [PATH('odd')]: odd, [PATH('two')]: idea('Two'), [PATH('kept')]: idea('Kept') });
  writeFileSync(join(repo, 'work-in-progress'), 'mine');
  const [before, base] = [checkout(git, repo), git('rev-parse', 'dev')];

  const said = ok(await H('idea', '--drop', 'odd', PATH('two'), 'two')).stdout;
  assert.equal(said, `set aside on dev of ${repo}, commit ${git('rev-parse', 'dev')}: odd, two\n`);
  assert.equal(git('rev-parse', 'dev~1'), base);
  assert.equal(git('diff', '--name-status', base, 'dev'), `M\t${PATH('odd')}\nM\t${PATH('two')}`);
  assert.equal(git('diff', '--numstat', base, 'dev'), `1\t1\t${PATH('odd')}\n1\t1\t${PATH('two')}`);
  const bytes = execFileSync('git', ['-C', repo, 'cat-file', 'blob', `dev:${PATH('odd')}`]);
  const expected = Buffer.from(odd.toString('latin1').replace('state: open\n', 'state: abandoned\n'), 'latin1');
  assert.deepEqual(bytes, expected);
  assert.deepEqual(checkout(git, repo), before);
  assert.deepEqual((await facts(made)).map(({ name }) => name), ['kept']);
  const [event] = (await made.rows('event')).filter((row) => row.act === 'idea-drop');
  assert.deepEqual([event.actor, JSON.parse(event.detail).ideas], ['H', [PATH('odd'), PATH('two')]]);
  assert.equal(git('log', '-1', '--format=%B', 'dev'), 'Ideas set aside: 2\n\n- odd\n- two\n\nJorch-Idea: H');
});

test('a name of the list wins over the one of a file, and a whole path is always exact', async (t) => {
  const made = await startProject(t);
  const { H } = made;
  const [short, long] = [PATH('x'), PATH('x.md')];
  commitOn(made, '2026-03-05', { [short]: idea('Short'), [long]: idea('Long'), [PATH(short.slice(0, -3))]: idea('Nested') });
  const titleOf = async (name) => /title: (.*)/.exec(ok(await H('idea', '--show', name)).stdout)[1];
  assert.deepEqual([await titleOf('x'), await titleOf('x.md'), await titleOf('x.md.md')], ['Short', 'Long', 'Long']);
  assert.deepEqual([await titleOf(short), await titleOf(long)], ['Short', 'Long']);
  ok(await H('idea', '--drop', 'x.md'));
  assert.deepEqual((await facts(made)).map(({ title }) => title).sort(), ['Nested', 'Short']);
});

test('files that jorch did not name: a mode is kept, a name that is not UTF-8 is refused, none adds a line to the message', async (t) => {
  const made = await startProject(t);
  const { H, git } = made;
  const forged = 'forged\n\nJorch-Run: 9';
  commitOn(made, '2026-03-05', { [PATH(forged)]: idea('Forged') });
  plant(made, ['100755', PATH('tool'), idea('Tool')], ['100644', PATH('caf\xe9'), idea('Coffee')]);
  const files = () => git('ls-tree', '-r', 'dev', 'docs/ideas/').replace(/ blob \w+/g, '');
  const before = files();
  assert.match(before, /^100755\t.*tool\.md$/m);
  ok(await H('idea', '--drop', 'tool', forged));
  assert.equal(files(), before);
  const message = 'Ideas set aside: 2\n\n- tool\n- forged\uFFFD\uFFFDJorch-Run: 9\n\nJorch-Idea: H';
  assert.equal(git('log', '-1', '--format=%B', 'dev'), message);

  assert.deepEqual((await facts(made)).map(({ name, title }) => [name, title]), [['caf\uFFFD', 'Coffee']]);
  refused(await H('idea', '--drop', 'caf\uFFFD'), 'not-an-idea', /docs\/ideas\/caf\uFFFD\.md is not a file that jorch wrote/);
  assert.equal(files(), before, 'no file is added');
});

test('one name that stops the setting aside, and nothing is written; a session never sets aside', async (t) => {
  const made = await startProject(t);
  const { H, O, git, repo, root } = made;
  commitOn(made, '2026-03-05', {
    [PATH('one')]: idea('One'), [PATH('gone')]: idea('Gone', { state: 'abandoned' }), [PATH('other')]: 'another form\n',
    'docs/secret.md': idea('Not an idea'),
  });
  writeFileSync(join(root, 'out.md'), idea('Outside'));
  const base = git('rev-parse', 'dev');
  refused(await H('idea', '--drop', 'one', 'nope', 'gone'), 'unknown-idea', /there is no idea nope on dev of /);
  refused(await H('idea', '--drop', 'one', 'gone', 'nope'), 'not-open', /gone is set aside already: give the others/);
  refused(await H('idea', '--drop', 'one', 'other'), 'not-an-idea', /docs\/ideas\/other\.md is not a file that jorch wrote/);
  refused(await O.jorch('idea', '--drop', 'one'), 'human-only');
  for (const name of ['../secret', 'docs/ideas/../secret.md', 'docs/secret.md', join(root, 'out.md'), join(repo, PATH('one')),
    'one\nJorch-Run: 1', '']) {
    refused(await H('idea', '--drop', name), 'unknown-idea');
    refused(await H('idea', '--show', name), 'unknown-idea');
  }
  git('checkout', '-q', 'dev');
  refused(await H('idea', '--drop', 'one'), 'trunk-checked-out');
  git('checkout', '-q', 'main');
  assert.equal(git('rev-parse', 'dev'), base);
});

test('under an instruction that blocks the merges, the human who sets an idea aside is reminded', async (t) => {
  const made = await startProject(t);
  commitOn(made, '2026-03-05', { [PATH('one')]: idea('One') });
  const registry = openRegistry({ dir: made.state });
  t.after(() => registry.close());
  seed(registry, (tx) => {
    const gate = tx.run(`INSERT INTO gate (session, type, target, question, options, state)
      VALUES ('S1', 'instruction', 'x', '', '[]', 'decided')`).lastInsertRowid;
    tx.run(`INSERT INTO instruction (words, scope, targets, blocks, gate, session)
      VALUES ('nothing lands tonight', 'all', '[]', 'integration', ?, 'S1')`, gate);
  });
  assert.match(ok(await made.H('idea', '--drop', 'one')).stderr, /^reminder: instruction I1 blocks every landing/);
});

test('the trunk moves while ideas are set aside: made again on the new one, where each is read again', async (t) => {
  const made = await startProject(t);
  const { H, git, repo, root } = made;
  commitOn(made, '2026-03-05', { [PATH('one')]: idea('One'), [PATH('two')]: idea('Two') });
  // Moves the trunk to `commit` just before the first landing.
  const moving = (name, changes) => {
    const tip = git('rev-parse', 'dev');
    const commit = made.commitOnTrunk(changes);
    git('update-ref', 'refs/heads/dev', tip);
    const bin = join(root, name);
    mkdirSync(bin);
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$*" in *update-ref*) [ -e '${bin}/done' ] || { : > '${bin}/done'
      '${real}' -C '${repo}' update-ref refs/heads/dev ${commit}; };; esac\nexec '${real}' "$@"\n`, { mode: 0o700 });
    return { PATH: `${bin}:${process.env.PATH}` };
  };
  ok(await H('idea', '--drop', 'one', moving('first', { [PATH('one')]: idea('One', { body: '\nMore.\n' }) })));
  assert.equal(git('cat-file', 'blob', `dev:${PATH('one')}`), idea('One', { state: 'abandoned', body: '\nMore.' }));

  const env = moving('second', { [PATH('two')]: idea('Two', { state: 'abandoned' }) });
  refused(await H('idea', '--drop', 'two', env), 'not-open');
});

test('two settings aside and a capture at once lose no idea', async (t) => {
  const made = await startProject(t);
  commitOn(made, '2026-03-05', { [PATH('one')]: idea('One'), [PATH('two')]: idea('Two') });
  const all = await Promise.all([made.H('idea', '--drop', 'one'), made.H('idea', '--drop', 'two'), made.H('idea', 'three')]);
  all.forEach(ok);
  assert.deepEqual((await facts(made, '--all')).map(({ name, state }) => [name, state]),
    [['one', 'abandoned'], ['two', 'abandoned'], ['three', 'open']]);
});

for (const [when, again] of [['before', 'ends well'], ['after', 'says not-open']]) {
  test(`killed just ${when} the trunk moves, the same setting aside ${again}`, async (t) => {
    const made = await startProject(t);
    commitOn(made, '2026-03-05', { [PATH('one')]: idea('One') });
    const env = deadlyGit(made, 'update-ref', when);
    assert.equal((await made.H('idea', '--drop', 'one', env)).signal, 'SIGKILL');
    const next = await made.H('idea', '--drop', 'one');
    if (when === 'before') ok(next);
    else refused(next, 'not-open');
    assert.equal((await facts(made, '--all'))[0].state, 'abandoned');
  });
}

test('360 ideas are listed in less than a second', async (t) => {
  const made = await startProject(t);
  const names = Array.from({ length: 360 }, (_, n) => `idea-${n}`);
  made.commitOnTrunk(Object.fromEntries(names.map((name) => [PATH(name), idea(name, { body: `\n${'words '.repeat(200)}\n` })])));
  const start = performance.now();
  const out = ok(await made.H('idea', '--list')).stdout;
  const time = performance.now() - start;
  t.diagnostic(`360 ideas listed in ${Math.round(time)} ms, ${out.length} characters`);
  assert.equal(out.split('\n').length, 361);
  assert.ok(time < 1000, `${time} ms`);
});

// ---- Several repositories ----

// `web`, a second repository whose trunk is `next`: each trunk has an idea named `same`. S2 is a talk in `web`.
async function both(t) {
  const made = await startProject(t);
  const web = makeRepo(t);
  made.commitOnTrunk({ [PATH('same')]: idea('Here') });
  web.commit({ [PATH('same')]: idea('There') });
  web.git('branch', '-m', 'dev', 'next');
  ok(await made.H('repo', 'add', web.repo, '--name', 'web', '--trunk', 'next'));
  ok(await made.H('talk', 'CHAT', '--repo', 'web'));
  return { ...made, web, from: (cwd, ...args) => made.jorch(['idea', ...args], { cwd }) };
}
// What names no repository is refused to the orchestrator and outside of them, and so is one that is not known or is gone.
async function needsRepo({ H, O, root, web, from }, ...act) {
  refused(await O.jorch('idea', ...act), 'which-repository', /: say which one, with --repo <name>: repo, web$/m);
  refused(await from(root, ...act), 'which-repository');
  refused(await H('idea', ...act, '--repo', 'api'), 'unknown-repository');
  web.moveTo(join(root, 'elsewhere'));
  refused(await H('idea', ...act, '--repo', 'web'), 'moved', /jorch repo move web <its new path>$/m);
}

test('with several repositories, the list is the one of the repository named, of the session at work, or of the folder', async (t) => {
  const made = await both(t);
  const { H, O, S, root, web, from } = made;
  const titles = async (running) => JSON.parse(ok(await running).stdout).map(({ title }) => title);
  assert.deepEqual(await titles(O.jorch('idea', '--list', '--json', '--repo', 'web')), ['There']);
  assert.deepEqual(await titles(O.jorch('idea', '--list', '--json', '--repo', 'repo')), ['Here']);
  assert.deepEqual(await titles(S.jorch('idea', '--list', '--json')), ['There']);
  assert.deepEqual(await titles(from(web.repo, '--list', '--json')), ['There']);
  assert.deepEqual(await titles(H('idea', '--list', '--json')), ['Here']);
  ok(await from(root, '--drop', 'same', '--repo', 'web'));
  assert.equal(ok(await O.jorch('idea', '--list', '--repo', 'web')).stdout, `no open idea on next of ${web.repo}\n`);
  await needsRepo(made, '--list');
});

test('with several repositories, an idea is shown from the one named, of the session at work, or of the folder', async (t) => {
  const made = await both(t);
  const { H, O, S, web, from } = made;
  const title = async (running) => /^title: (.*)$/m.exec(ok(await running).stdout)[1];
  assert.equal(await title(O.jorch('idea', '--show', 'same', '--repo', 'web')), 'There');
  assert.equal(await title(O.jorch('idea', '--show', 'same', '--repo', 'repo')), 'Here');
  assert.equal(await title(S.jorch('idea', '--show', 'same')), 'There');
  assert.equal(await title(from(web.repo, '--show', 'same')), 'There');
  assert.equal(await title(H('idea', '--show', 'same')), 'Here');
  // The command that the refusal gives reads the same repository.
  refused(await O.jorch('idea', '--show', 'nope', '--repo', 'web'), 'unknown-idea',
    /there is no idea nope on next of .*: jorch idea --list --all --repo web names them$/m);
  await needsRepo(made, '--show', 'same');
});

test('with several repositories, the human sets ideas aside in the one named or of the folder, and the other does not move', async (t) => {
  const made = await both(t);
  const { H, O, git, root, web, from } = made;
  const state = (one, trunk) => /^state: (.*)$/m.exec(one('show', `${trunk}:${PATH('same')}`))[1];
  const here = git('rev-parse', 'dev');
  refused(await O.jorch('idea', '--drop', 'same', '--repo', 'web'), 'human-only');
  assert.match(ok(await from(root, '--drop', 'same', '--repo', 'web')).stdout, new RegExp(`^set aside on next of ${web.repo}, commit `));
  assert.deepEqual([state(web.git, 'next'), git('rev-parse', 'dev')], ['abandoned', here]);
  refused(await from(web.repo, '--drop', 'same'), 'not-open');
  const there = web.git('rev-parse', 'next');
  ok(await H('idea', '--drop', 'same'));
  assert.deepEqual([state(git, 'dev'), web.git('rev-parse', 'next')], ['abandoned', there]);
  await needsRepo(made, '--drop', 'same');
});
