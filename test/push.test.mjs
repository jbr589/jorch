// Criteria 1 to 6 and 12 of increment 6a-1, for the push: what leaves, where, when, and what is said when nothing does. The remote is a
// bare repository on the disk, the forge gives recorded answers, and every call of git is written.
import { CLI, makeRepo, run } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { whereItGoes } from '../src/push.mjs';
import { removeAtEnd, stopAtEnd } from './helpers/cleanup.mjs';
import { ends, ok, planText, refused, startProject, testFile, until } from './helpers/e2e.mjs';
import { ANSWERS, HOSTS, REFUSALS, falseForge, pushFile } from './helpers/forge.mjs';
import { NOEXEC } from './helpers/noexec.mjs';
import { DURING, MINUTE, SSH, setUp } from './helpers/push.mjs';
import { BLINDS } from './helpers/scan-cases.mjs';
import { OWN, RULE, excusing, falseScanner, planted } from './helpers/scanner.mjs';

test('the first push is made by the human, in two calls: the first one shows, the second one sends; then jorch pushes alone', async (t) => {
  const made = setUp(t);
  const { H, O, S, due, forge, file, notices } = made;
  const merge = made.merge();
  refused(await S('push', 'repo'), 'first-push', /jorch push repo shows what would leave, then jorch push repo --first sends it|for the human/);
  refused(await O('push', 'repo', '--first'), 'first-push');
  refused(await O('push'), 'first-push');
  refused(await due(), 'first-push');
  refused(await due(), 'first-push');
  assert.equal(notices().length, 1, 'told once');
  assert.match(notices()[0].text, /^dev of repo does not leave, first-push: [^\n]+\nNext: tell the human, who alone can settle it\. /);
  assert.deepEqual([made.network(), forge.refs()], [[], []]);

  const shown = ok(await H('push', 'repo')).stdout;
  const count = made.git('rev-list', '--count', 'dev');
  assert.match(shown, new RegExp(`^project: \\S+remote.git, which no forge was asked about
its branches: none
would leave, to dev, which would be made: ${count} commits, up to ${merge}
files: ([^\n]+, )?work-1\\.txt(, [^\n]+)?
Nothing was sent\\. If this is the right project, and all of it may leave: jorch push repo --first
$`));
  assert.deepEqual([made.pushes(), forge.refs()], [[], []], 'nothing was sent');

  const sent = ok(await H('push', '--first'));
  assert.equal(sent.stdout, `repo: the remote holds ${merge}, ${count} commits were sent\n`);
  assert.deepEqual(forge.refs(), ['refs/heads/dev']);
  assert.equal(forge.tip(), merge);
  assert.deepEqual(file.read(), { folder: made.repo, trunk: 'dev', address: forge.bare, commit: merge, head: merge, last: 1 });
  assert.equal(notices()[0].handled, 1, 'closed by the success');

  const next = made.merge();
  assert.equal(ok(await due()).stdout, `repo: the remote holds ${next}, 2 commits were sent\n`, 'said once');
  assert.equal(forge.tip(), next);
  assert.match(await made.line(), /^push repo: pushed, nothing is left here only; CI never read: config\.json gives the forge "none"$/);
  assert.deepEqual(await made.human(), []);
  const acts = made.registry.all("SELECT actor, act FROM event WHERE act LIKE 'push%'").map(({ actor, act }) => `${actor} ${act}`);
  assert.deepEqual(acts, ['T push-failed', 'H push', 'T pushed', 'T push', 'T pushed']);
});

test('with several repositories the orchestrator names one; without the setting nothing is pushed, by nobody, and nothing is read of it', async (t) => {
  const made = setUp(t);
  made.configure({});
  made.merge();
  for (const who of [made.H, made.O]) refused(await who('push', 'repo'), 'no-remote');
  assert.deepEqual([made.look(), existsSync(join(made.state, 'push')), made.scanner.calls(), made.network()], [[], false, [], []]);
  assert.deepEqual([await made.human(), await made.line()], [[], undefined]);
  const web = makeRepo(t);
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'web')", web.repo);
  refused(await made.O('push'), 'which-repository', /jorch push <name>: repo, web/);
  assert.equal((await made.H('push', 'repo', '--first', '--due')).code, 2);
});

// ---- Where ----

test('C1: a folder copied from another project: held while the setting names the right address; with the wrong one, shown and not sent', async (t) => {
  const right = SSH.gitlab.replace('widget', 'right');
  const made = setUp(t, { forge: 'gitlab' });
  const { H, O, due, forge } = made;
  // The other project has no `dev`; the folder knows its last commit.
  execFileSync(forge.real, ['-C', made.repo, 'push', '-q', forge.bare, 'main'], { env: cleanEnv() });
  const before = forge.inRemote('for-each-ref');
  made.configure({ repo: { ...made.setting, address: right } });
  made.merge();
  for (const who of [due, () => H('push', 'repo', '--first')]) refused(await who(), 'other-address', /acme\/widget\.git, and config\.json names \S+acme\/right\.git/);
  assert.deepEqual(made.network(), []);
  made.configure();
  for (const who of [due, () => O('push', 'repo')]) refused(await who(), 'first-push');
  const { stdout } = ok(await H('push', 'repo'));
  assert.match(stdout, /^project: https:\/\/gitlab\.example\.com\/acme\/widget\nits branches: main \(last commit known here\)\nwould leave, to dev, which would be made: 3 commits, up to /);
  assert.equal(forge.inRemote('for-each-ref'), before);
  assert.deepEqual(made.pushes(), []);
  execFileSync(forge.real, ['-C', made.repo, 'push', '-q', forge.bare, 'dev^2:refs/heads/main'], { env: cleanEnv() });
  assert.match(ok(await H('push', 'repo')).stdout, /which would be made: 1 commit, up to /);
});

test('C2: a repository gives up its name and another one takes it, setting unchanged: nothing leaves', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  const other = makeRepo(t, { 'theirs.txt': 'x\n' });
  made.fixture("UPDATE repo SET label = 'former'");
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", other.repo);
  const at = made.forge.tip();
  refused(await made.due(), 'other-address', /to nowhere, and config\.json names/);
  other.git('remote', 'add', 'origin', join(other.root, 'elsewhere.git'));
  refused(await made.H('push', 'repo', '--first'), 'other-address');
  other.git('remote', 'set-url', 'origin', made.setting.address);
  refused(await made.due(), 'first-push');
  assert.deepEqual([made.forge.tip(), made.network()], [at, []]);
});

test('what counts is where git pushes: another remote, a rewriting, a second address, a reading that changes it; a credential is left out', async (t) => {
  const made = setUp(t);
  const { due, forge, git, setting } = made;
  made.merge();
  await made.begin();
  const at = forge.tip();
  made.merge();
  const other = join(made.root, 'other.git');
  execFileSync(forge.real, ['init', '-q', '--bare', other]);
  const section = `url.${other}`;
  const cases = {
    'origin changed': [['config', 'remote.origin.url', other], ['config', 'remote.origin.url', setting.address]],
    pushurl: [['config', 'remote.origin.pushurl', other], ['config', '--unset', 'remote.origin.pushurl']],
    pushInsteadOf: [['config', `${section}.pushInsteadOf`, setting.address], ['config', '--remove-section', section]],
    insteadOf: [['config', `${section}.insteadOf`, setting.address], ['config', '--remove-section', section]],
    'two addresses': [['remote', 'set-url', '--add', 'origin', other], ['remote', 'set-url', '--delete', 'origin', other]],
  };
  for (const [name, [set, undo]] of Object.entries(cases)) {
    git(...set);
    refused(await due(), 'other-address');
    git(...undo);
    assert.deepEqual([name, forge.tip(), made.network()], [name, at, []]);
  }
  // Git pushes to the right one, by a first rewriting, and only a reading of that address goes elsewhere.
  git('config', 'remote.origin.url', 'short:widget');
  git('config', `url.${setting.address}.insteadOf`, 'short:widget');
  ok(await made.H('push', 'repo'));
  const right = forge.tip();
  made.merge();
  git('config', `${section}.insteadOf`, setting.address);
  refused(await due(), 'other-address', /a setting of git \(insteadOf\) makes/);
  assert.equal(forge.tip(), right);
  git('config', '--remove-section', section);
  ok(await due());
  assert.equal(forge.tip(), made.dev());
});

test('a credential in the address of git is neither compared, nor kept, nor shown, whatever characters it holds', async (t) => {
  for (const password of ['open-sesame', `o'pen"sesame`, 'open@sesame%40', "'sesame'"]) {
    const made = setUp(t, { forge: 'gitlab', address: 'https://gitlab.example.com/acme/widget.git' });
    const { forge, git, due, H } = made;
    const whole = `https://someone:${password}@gitlab.example.com/acme/widget.git`;
    git('remote', 'set-url', 'origin', whole);
    forge.https(whole);
    made.merge();
    const said = [await H('push', 'repo'), await H('push', 'repo', '--first')].map(ok);
    forge.refuses([`fatal: refused for ${whole}`, `"${whole}", says the forge`]);
    made.merge();
    said.push(await due());
    refused(said.at(-1), 'push-refused', /refused for https:\/\/gitlab\.example\.com\/acme\/widget\.git/);
    assert.match(said.at(-1).stderr, /"https:\/\/gitlab\.example\.com\/acme\/widget\.git\\", says the forge/);
    const words = join(made.root, 'words');
    writeFileSync(words, `fatal: Authentication failed for '${whole}/'\n`);
    forge.on('git', `case " $* " in *' ls-remote --symref '*) cat '${words}' >&2; exit 128;; esac`);
    said.push(await due());
    refused(said.at(-1), 'no-access', /Authentication failed for 'https:\/\/gitlab\.example\.com/);
    said.push(await H('status', '--json'), await H('export'));
    const kept = readdirSync(made.state, { recursive: true }).map((name) => join(made.state, name)).filter((name) => statSync(name).isFile());
    const all = [...said.flatMap(({ stdout, stderr }) => [stdout, stderr]), ...kept.map((name) => readFileSync(name, 'latin1'))];
    assert.ok(kept.some((name) => name.endsWith('push/repo.json')));
    assert.deepEqual(all.filter((text) => text.includes('sesame') || text.includes('someone')), [], password);
    assert.equal(made.file.read().address, made.setting.address);
  }
});

test('an address that git cannot use is shown without its credential too; nothing before the host makes one address pass for another', async (t) => {
  const made = setUp(t, { forge: 'gitlab', address: 'https://gitlab.example.com/acme/widget.git' });
  made.merge();
  const place = 'other.example.org/acme/widget.git';
  const cases = {
    [`https://someone:open sesame@${place}`]: `https://${place}`,
    [`https://someone:open/se@same@${place}`]: `https://${place}`,
    [`HTTPS://open-sesame@${place}`]: `HTTPS://${place}`,
    [`ssh://someone:o'pen"se@same@${place}`]: `ssh://someone@${place}`,
    [`ssh://someone:open sesame@${place}`]: `ssh://someone@${place}`,
    [`ftp://someone:open/sesame@${place}`]: `ftp://someone@${place}`,
    [`ssh://git@${place}`]: `ssh://git@${place}`,
  };
  for (const [address, shown] of Object.entries(cases)) {
    made.git('remote', 'set-url', 'origin', address);
    const { stderr } = await made.H('push', 'repo', '--first');
    assert.match(stderr, /^refused: other-address: /);
    assert.ok(stderr.includes(`git pushes origin of repo to ${shown}, and config.json names https://gitlab.example.com/acme/widget.git: `), stderr);
  }
  for (const sign of ['/', '?', '#', '\\']) {
    const address = `https://other.example.org${sign}x@gitlab.example.com/acme/widget.git`;
    made.git('remote', 'set-url', 'origin', address);
    made.configure();
    refused(await made.H('push', 'repo', '--first'), 'other-address');
    // Named by the setting itself, it is asked to no forge that it does not lead to.
    made.configure({ repo: { ...made.setting, address } });
    if (sign !== '/') refused(await made.H('push', 'repo', '--first'), 'bad-config');
  }
  assert.deepEqual(made.network(), []);
});

test('the folder moved, another trunk or another address: the first push is for the human again, and the scan of a merge goes on', async (t) => {
  const made = setUp(t);
  const { due, forge, git, file } = made;
  made.merge();
  await made.begin();
  const { commit } = file.read();
  made.merge();
  const other = join(made.root, 'other.git');
  execFileSync(forge.real, ['init', '-q', '--bare', other]);
  git('remote', 'set-url', 'origin', other);
  made.configure({ repo: { ...made.setting, address: other } });
  refused(await due(), 'first-push');
  git('remote', 'set-url', 'origin', forge.bare);
  made.configure();
  git('branch', 'next', 'dev');
  made.fixture("UPDATE repo SET trunk = 'next'");
  refused(await due(), 'first-push');
  made.fixture("UPDATE repo SET trunk = 'dev'");
  const place = made.moveTo(join(made.root, 'moved'));
  ok(await made.H('repo', 'move', 'repo', place));
  refused(await due(), 'first-push');
  assert.equal(file.read().commit, commit, 'known to the merges as before');
  assert.deepEqual([forge.tip(), forge.refs(), made.pushes()], [commit, ['refs/heads/dev'], []]);
  ok(await made.H('push', 'repo', '--first'));
  assert.equal(forge.tip(), made.dev());
  assert.equal(file.read().folder, place);
});

test('a second repository on the same project and trunk is refused, however its address is written; the one known for longer pushes', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  made.merge();
  const web = makeRepo(t);
  const address = 'git@GitLab.example.com:Acme/Widget';
  web.git('remote', 'add', 'origin', address);
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'web')", web.repo);
  made.configure({ repo: made.setting, web: { ...made.setting, address } });
  refused(await made.H('push', 'web', '--first'), 'same-address', /web names the project and the trunk that repo pushes to already/);
  const lift = made.instruct({ blocks: 'push' });
  refused(await made.as()('push', 'web', '--due'), 'instructed'); // before the other repositories are looked at
  lift();
  refused(await made.as()('push', 'web', '--due'), 'same-address');
  await made.begin();
  made.fixture("UPDATE repo SET trunk = 'main' WHERE label = 'web'");
  assert.match(ok(await made.H('push', 'web')).stdout, /to main, which would be made/);
});

// ---- Private only ----

test('the forge is asked at the host of the address, in small letters and without a port, for the path alone; it answers for the same one', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  const { forge, git, H } = made;
  made.merge();
  const [gl, gh] = ['glab api --hostname gitlab.example.com projects/', 'gh api --hostname github.example.com repos/'];
  const page = (path) => ({ exit: 0, stderr: '', stdout: { visibility: 'private', web_url: `https://gitlab.example.com/${path}` } });
  const cases = [
    ['gitlab', SSH.gitlab, `${gl}acme%2Fwidget`],
    ['gitlab', 'git@GitLab.Example.com:Acme/Widget.git', `${gl}Acme%2FWidget`],
    ['gitlab', 'ssh://git@gitlab.example.com/acme/widget/', `${gl}acme%2Fwidget`],
    ['gitlab', 'https://gitlab.example.com:443/acme/widget.git/', `${gl}acme%2Fwidget`],
    ['gitlab', 'git@gitlab.example.com:acme/tools/lint/widget.git', `${gl}acme%2Ftools%2Flint%2Fwidget`, page('acme/tools/lint/widget')],
    ['github', SSH.github, `${gh}acme/widget`],
    ['github', 'https://GitHub.example.com/Acme/Widget', `${gh}Acme/Widget`],
  ];
  for (const [kind, address, call, own] of cases) {
    git('remote', 'set-url', 'origin', address);
    made.configure({ repo: { ...made.setting, forge: kind, address } });
    if (address.startsWith('https')) forge.https(address);
    forge.answers('private', own);
    forge.forget();
    const { stdout } = ok(await H('push', 'repo'));
    assert.deepEqual([address, forge.calls('forge')], [address, [call]]);
    assert.match(stdout, new RegExp(`^project: https://${HOSTS[kind]}/acme/`));
  }
});

test('an address that leads elsewhere than the forge asked is a wrong setting: neither ssh nor https on port 443', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  made.merge();
  const wrong = ['https://gitlab.example.com:8443/acme/widget.git', 'http://gitlab.example.com/acme/widget.git',
    'git://gitlab.example.com/acme/widget.git', made.forge.bare];
  for (const address of wrong) {
    made.git('remote', 'set-url', 'origin', address);
    made.configure({ repo: { ...made.setting, address } });
    refused(await made.H('push', 'repo', '--first'), 'bad-config', /neither ssh nor https on port 443/);
  }
  assert.deepEqual(made.network(), []);
  made.configure({ repo: { ...made.setting, forge: 'bitbucket' } });
  refused(await made.due(), 'bad-config', /the forge being "gitlab", "github" or "none"/);
  assert.match((await made.human()).at(-1).text, /^nothing is pushed: push in \S+config\.json must give/);
});

test('only a private project receives something: each recorded answer, by its content and never by the exit code of glab', async (t) => {
  const causes = /signed out, or its token is refused, or the project is not shown to this account\. The human signs in: (glab|gh) auth login --hostname g/;
  const answer = (stdout, exit = 0) => ({ exit, stderr: '', stdout });
  const project = { visibility: 'private', web_url: 'https://gitlab.example.com/acme/other' };
  const cases = [
    ['gitlab', 'internal', 'not-private', /acme\/widget is internal: jorch pushes to a private project only/],
    ['gitlab', 'public', 'not-private', /acme\/widget is public/],
    ['gitlab', 'public-signed-out', 'not-private'],
    ['gitlab', 'signed-out', 'signed-out', causes],
    ['gitlab', 'not-shown', 'signed-out', causes, { ...ANSWERS.gitlab['not-shown'] }],
    ['gitlab', 'bad-token', 'signed-out', causes],
    ['gitlab', 'offline', 'no-answer', /error connecting to gitlab\.example\.com/],
    ['gitlab', 'mute', 'no-answer', /i\/o timeout/],
    ['gitlab', 'a server error, exit 0', 'no-answer', /500/, answer({ message: '500 Internal Server Error' })],
    ['gitlab', 'no JSON, exit 0', 'no-answer', /<html>/, answer('<html>')],
    ['gitlab', 'another project', 'not-private', /was asked about acme\/widget, and answers about "https:\/\/gitlab\.example\.com\/acme\/other"/, answer(project)],
    ['gitlab', 'another host', 'not-private', /answers about/, answer({ ...project, web_url: 'https://other.example.com/acme/widget' })],
    ['github', 'public', 'not-private', /is public/, { ...ANSWERS.github.public, stdout: { ...ANSWERS.github.public.stdout, html_url: 'https://github.example.com/acme/widget' } }],
    ['github', 'signed-out', 'signed-out', causes],
    ['github', 'bad-token', 'signed-out', causes],
    ['github', 'not-shown', 'signed-out', causes, ANSWERS.github['not-shown']],
    ['github', 'offline', 'no-answer'],
    ['github', 'mute', 'no-answer'],
  ];
  for (const kind of ['gitlab', 'github']) {
    const made = setUp(t, { forge: kind });
    made.merge();
    await made.begin();
    const at = made.forge.tip();
    made.merge();
    for (const [, name, code, words = /./, own] of cases.filter(([one]) => one === kind)) {
      made.forge.answers(name, own);
      const before = made.notices().length;
      for (const who of [made.due, () => made.H('push', 'repo'), () => made.H('push', 'repo', '--first')]) refused(await who(), code, words);
      assert.deepEqual([name, made.forge.tip(), made.pushes()], [name, at, []]);
      // An answer is told at once, a silence is not.
      const { why } = made.file.read();
      assert.equal(why.code, code);
      assert.equal(made.notices().length > before || why.told === why.text, code !== 'no-answer', name);
    }
    // Private again: it leaves, and the page is kept for the status.
    made.forge.answers('private');
    ok(await made.due());
    assert.equal(made.forge.tip(), made.dev());
    assert.match(await made.line(), /; CI running on [0-9a-f]{8} since \S+$/);
    assert.equal(made.file.read().page, `https://${HOSTS[kind]}/acme/widget`);
    assert.deepEqual(made.notices().filter(({ handled }) => !handled), []);
  }
});

test('a call that has no end is cut at its limit, with all that it has started, and is no answer', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  made.merge();
  await made.begin();
  const at = made.forge.tip();
  made.merge();
  const hurry = new URL('./helpers/hurry.mjs', import.meta.url).href;
  const delays = join(made.root, 'delays');
  const env = { NODE_OPTIONS: `--import=${hurry}`, DELAYS: delays, OVER: '20000', TIMES: '60' };
  const quick = () => made.as()('push', 'repo', '--due', '--apart', env);
  made.forge.answers('endless');
  refused(await quick(), 'no-answer', /out of time/);
  made.forge.answers('private');
  const pid = join(made.root, 'pid');
  made.forge.on('ssh', `sleep 600 & echo $! > '${pid}'; wait`);
  refused(await quick(), 'no-answer', /the remote of repo does not answer: "SIGKILL, out of time"/);
  assert.equal(identity(Number(readFileSync(pid, 'utf8'))), null, 'no process is left');
  assert.ok(readFileSync(delays, 'utf8').split('\n').includes('30000'));
  assert.deepEqual([made.forge.tip(), made.pushes()], [at, []]);
});

test('no command of the forge on this machine is said by its name', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  made.merge();
  const bin = join(made.root, 'few');
  mkdirSync(bin);
  for (const name of ['sh', 'env', 'flock', 'setsid', 'tr', 'cat', 'git', 'gitleaks', 'ssh', 'sed', 'node']) {
    const own = [made.forge.bin, ...made.PATH.split(':')].map((folder) => join(folder, name)).find((file) => existsSync(file));
    writeFileSync(join(bin, name), `#!/bin/sh\nexec '${own}' "$@"\n`, { mode: 0o700 });
  }
  await made.begin();
  made.merge();
  refused(await made.H('push', 'repo', { PATH: bin }), 'no-command', /glab is not on this machine/);
  rmSync(join(bin, 'gitleaks'));
  for (const _ of [1, 2]) refused(await made.due({ PATH: bin }), 'no-scanner', /gitleaks is not on this machine: install it/);
  assert.deepEqual(made.notices().map(({ handled }) => handled), [1, 0], 'one for each reason, and the new one closes the former');
  assert.deepEqual((await made.human()).map(({ text }) => text.split(':')[0]), ['no-scanner']);
  assert.deepEqual(made.pushes(), []);
});

// ---- When, and by whom ----

test('an instruction that blocks push or all holds the push of T and of O, and reminds H; everything leaves when it ends', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  const words = /instruction I\d+ blocks [^\n]*: "nothing leaves tonight"/;
  for (const blocks of ['push', 'all']) {
    const lift = made.instruct({ blocks });
    const at = made.forge.tip();
    made.merge();
    for (const who of [made.due, () => made.O('push', 'repo')]) refused(await who(), 'instructed', words);
    assert.deepEqual([made.forge.tip(), made.network()], [at, []]);
    lift();
    ok(await made.due());
    assert.equal(made.forge.tip(), made.dev());
    made.forge.forget();
  }
  for (const blocks of ['launch', 'integration', 'none']) {
    const lift = made.instruct({ blocks });
    made.merge();
    ok(await made.due());
    lift();
  }
  const lift = made.instruct({ blocks: 'push', scope: 'repo', targets: [made.repo] });
  made.merge();
  made.git('remote', 'set-url', 'origin', '/elsewhere');
  refused(await made.due(), 'instructed', words); // before the address is looked at
  made.git('remote', 'set-url', 'origin', made.setting.address);
  assert.match(ok(await made.H('push', 'repo')).stderr, /^reminder: instruction I\d+ blocks/m);
  assert.equal(made.forge.tip(), made.dev(), 'the human is not held');
  lift();
  made.instruct({ blocks: 'push', scope: 'repo', targets: ['/elsewhere'] });
  made.merge();
  ok(await made.due());
});

test('an instruction on a plan holds the ranges that have a merge of it, and those alone; one confirmed during the checks counts', async (t) => {
  const made = setUp(t, { lines: DURING });
  made.merge();
  await made.begin();
  const lift = made.instruct({ blocks: 'push', scope: 'plans', targets: [2] });
  made.merge();
  ok(await made.due());
  made.merge({ plan: 2 });
  made.merge();
  const at = made.forge.tip();
  refused(await made.due(), 'instructed');
  assert.deepEqual([made.forge.tip(), made.pushes().length], [at, 1]);
  assert.match(ok(await made.H('push', 'repo')).stderr, /^reminder: instruction/m);
  assert.equal(made.forge.tip(), made.dev());
  lift();
  // The scanner runs: an instruction arrives.
  made.merge();
  made.during(made.writes("UPDATE instruction SET state = 'active', scope = 'all', targets = '[]'"));
  const before = made.pushes().length;
  refused(await made.due(), 'instructed');
  assert.equal(made.pushes().length, before);
});

test('after the first push, O and H alone push by hand: neither a run nor a talk does, and nothing is kept of it', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES ('S9', 'S9', ?, 'talk', 'active', 1, ?, 0, ?, 'manual')`, made.repo, identity(), Date.now());
  const [at, before] = [made.forge.tip(), made.file.read()];
  made.merge();
  for (const session of ['S2', 'S9']) refused(await made.as(session)('push', 'repo'), 'not-orchestrator');
  assert.deepEqual([made.forge.tip(), made.network(), made.file.read(), made.notices()], [at, [], before, []]);
  for (const who of [made.O, made.H]) {
    ok(await who('push', 'repo'));
    assert.equal(made.forge.tip(), made.dev());
    made.merge();
  }
});

test('a push of a session, whatever conversation it names, and the one that a wait starts by itself, leave', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  made.merge();
  // Before the first hook of a conversation, the registry does not know it.
  ok(await made.O('push', 'repo', { CLAUDE_CODE_SESSION_ID: 'not-known-yet' }));
  assert.equal(made.forge.tip(), made.dev());

  made.merge();
  const former = process.env.CLAUDE_CODE_SESSION_ID;
  t.after(() => (former === undefined ? delete process.env.CLAUDE_CODE_SESSION_ID : (process.env.CLAUDE_CODE_SESSION_ID = former)));
  process.env.CLAUDE_CODE_SESSION_ID = 'not-known-yet'; // the push that it starts has no JORCH_SESSION: none may reach it
  assert.deepEqual(await made.after(() => made.look()), ['repo']);
  assert.equal(made.forge.tip(), made.dev());
});

test('what refuses the caller alone is for them: no work, no alert, no failure, and T pushes at once', async (t) => {
  const cases = {
    unacknowledged: "UPDATE instruction SET state = 'active'",
    'not-orchestrator': "UPDATE lease SET session = 'S2'",
  };
  for (const [code, sql] of Object.entries(cases)) {
    for (const when of ['before the work', 'during the scan']) {
      await t.test(`${code}, ${when}`, async (t) => {
        const made = setUp(t, { lines: DURING });
        made.merge();
        await made.begin();
        made.instruct({ blocks: 'launch' })();
        made.merge();
        const [at, before, scans] = [made.forge.tip(), made.file.read(), made.scanner.calls().length];
        if (when === 'during the scan') made.during(made.writes(sql));
        else made.fixture(sql);
        refused(await made.O('push', 'repo'), code);
        assert.equal(made.scanner.calls().length > scans, when === 'during the scan');
        assert.deepEqual([made.forge.tip(), made.pushes(), made.file.read(), made.notices()], [at, [], before, []]);
        const told = made.registry.all("SELECT session FROM acknowledgement WHERE refused_at IS NOT NULL").map(({ session }) => session);
        assert.deepEqual(told, code === 'unacknowledged' ? ['S1'] : [], 'told when that instruction ends');
        made.during('');
        assert.deepEqual(await made.after(() => made.look()), ['repo']);
        assert.equal(made.forge.tip(), made.dev());
      });
    }
  }
});

test('a merge that lands while the trunk and the merges are read is neither lost nor forgotten: it leaves', async (t) => {
  for (const when of ['before', 'after']) {
    const made = setUp(t);
    const { forge, git } = made;
    const sent = made.merge();
    await made.begin();
    const merge = made.merge();
    const { session, run, head, expected } = made.registry.get('SELECT * FROM integration WHERE "merge" = ?', merge);
    made.fixture('DELETE FROM integration WHERE "merge" = ?', merge);
    git('branch', '-f', 'dev', sent);
    // The first reading of the trunk by the work itself, and the landing just before it or just after.
    const land = `'${forge.real}' -C '${made.repo}' update-ref refs/heads/dev ${merge}
${made.writes(`INSERT INTO integration (session, run, state, head, expected, "merge") VALUES ('${session}', ${run}, 'integrated', '${head}', '${expected}', '${merge}')`)}`;
    const landed = join(made.root, 'landed');
    forge.on('git', `if [ ! -f '${landed}' ] && [ "$3 $6" = 'rev-parse refs/heads/dev^{commit}' ] && grep -aq -- --apart /proc/$PPID/cmdline; then
touch '${landed}'
${when === 'before' ? land : ''}
'${forge.real}' "$@"
${when === 'after' ? land : ''}
exit 0; fi`);
    ok(await made.due());
    assert.ok(existsSync(landed));
    if (made.look().length) await until('the end of a push', () => made.file.read().began === undefined && forge.tip() === merge);
    assert.deepEqual([forge.tip(), made.notices()], [merge, []], when);
  }
});

test('an address changed while the scanner reads: nothing leaves', async (t) => {
  const made = setUp(t, { lines: DURING });
  const { forge } = made;
  made.merge();
  await made.begin();
  const at = forge.tip();
  const other = join(made.root, 'other.git');
  execFileSync(forge.real, ['init', '-q', '--bare', other]);
  made.merge();
  made.during(`'${forge.real}' -C '${made.repo}' config remote.origin.url '${other}'`);
  refused(await made.due(), 'other-address');
  assert.deepEqual([forge.tip(), made.pushes()], [at, []]);
  assert.equal(execFileSync(forge.real, ['-C', other, 'for-each-ref'], { encoding: 'utf8' }), '');
});

test('a time to come, of the last look or of the last failure, counts as old', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  made.merge();
  assert.deepEqual(made.look(0, Date.now() - 5000), [], 'somebody has just looked');
  assert.deepEqual(await made.after(() => made.look(0, Date.now() + 60 * MINUTE)), ['repo']);
  made.forge.away();
  made.merge();
  refused(await made.due(), 'no-answer');
  assert.deepEqual(made.look(), [], 'it has just failed');
  made.file.write({ ...made.file.read(), failed: Date.now() + 60 * MINUTE });
  made.forge.back();
  assert.deepEqual(await made.after(() => made.look()), ['repo']);
  assert.equal(made.forge.tip(), made.dev());
});

test('E6: 25 merges while the remote is out of reach, told once after 30 minutes, tried every 10, then one push sends them all', async (t) => {
  const made = setUp(t);
  const { forge, file, notices, due } = made;
  made.merge();
  await made.begin();
  forge.away();
  const merges = [made.merge()];
  refused(await due(), 'no-answer', /the remote of repo does not answer: "/);
  assert.equal(notices().length, 0, 'not told at once');
  const since = file.read().why.since;
  // Just before and at the deadline of the next try.
  const { failed } = file.read();
  assert.deepEqual([made.look(failed + 10 * MINUTE - 2000 - Date.now()), notices().length], [[], 0]);
  assert.deepEqual(await made.after(() => made.look(failed + 10 * MINUTE + 1 - Date.now())), ['repo']);
  for (let count = 1; count < 25; count++) merges.push(made.merge({ plan: 1 + (count % 2) }));
  file.later(30 * MINUTE - (Date.now() - since) - 5000);
  refused(await due(), 'no-answer');
  assert.equal(notices().length, 0, 'just before');
  file.later(6000);
  refused(await due(), 'no-answer');
  assert.equal(notices().length, 1);
  assert.match(notices()[0].text, /^dev of repo does not leave, no-answer: the remote of repo does not answer: "/);
  ok(await made.O('ack', String(notices()[0].id)));
  file.later(11 * MINUTE);
  refused(await due(), 'no-answer');
  assert.equal(notices().length, 1, 'told once, even acknowledged');
  assert.match(await made.line(), /^push repo: 50 commits have not left, with 25 merges: no-answer: .*, since \d{4}-/);
  forge.back();
  forge.forget();
  assert.deepEqual(await made.after(() => made.look(11 * MINUTE)), ['repo']);
  assert.equal(made.pushes().length, 1);
  assert.equal(forge.tip(), merges.at(-1));
  for (const merge of merges) forge.inRemote('merge-base', '--is-ancestor', merge, 'dev');
  assert.match(await made.line(), /pushed, nothing is left here only/);
  assert.deepEqual(made.look(), [], 'nothing more to do');
});

test('the newest merge is the one of the trunk, not of the last number; one landed without its record leaves, one under test does not', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  // The run was prepared first, a framing landed meanwhile, then the run on top of it: its number is the smaller one.
  const framing = made.merge();
  const run = made.merge({ plan: 2 });
  const [one, two] = made.registry.all('SELECT id, "merge" FROM integration ORDER BY id DESC LIMIT 2');
  made.fixture('UPDATE integration SET "merge" = ? WHERE id = ?', two.merge, one.id);
  made.fixture('UPDATE integration SET "merge" = ? WHERE id = ?', one.merge, two.id);
  ok(await made.due());
  assert.equal(made.forge.tip(), run);
  made.forge.inRemote('merge-base', '--is-ancestor', framing, 'dev');

  const killed = made.merge({ state: 'prepared' });
  assert.deepEqual(await made.after(() => made.look()), ['repo']);
  assert.equal(made.forge.tip(), killed);

  made.merge({ plan: 2, state: 'prepared' });
  made.git('branch', '-f', 'dev', killed); // its tests still run
  assert.deepEqual(made.look(), []);
  ok(await made.H('push', 'repo'));
  assert.equal(made.forge.tip(), killed);
});

test('an idea alone, or a commit of H after the last merge, starts no push; it leaves with the next one, or with the push of H', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  const at = made.forge.tip();
  const idea = made.commit({ 'docs/ideas/one.md': 'one\n' }, 'Idea: one');
  assert.deepEqual(await made.after(() => made.look()), ['repo'], 'the trunk has moved: looked at');
  assert.deepEqual([made.network(), made.forge.tip()], [[], at], 'and nothing is asked of the network');
  assert.deepEqual(made.look(), [], 'nor looked at again');
  assert.match(await made.line(), /^push repo: 1 commit has not left, with 0 merges: they leave with the next merge, or with jorch push; CI/);
  ok(await made.O('push', 'repo'));
  assert.equal(made.forge.tip(), at);
  const merge = made.merge();
  ok(await made.due());
  assert.equal(made.forge.tip(), merge);
  made.forge.inRemote('merge-base', '--is-ancestor', idea, 'dev');
  const second = made.commit({ 'by-hand.txt': 'x\n' }, 'by hand');
  assert.match(ok(await made.H('push')).stdout, /, 1 commit was sent\n/);
  assert.equal(made.forge.tip(), second);
});

// ---- The remote has moved ----

test('a commit made on the forge: nothing is overwritten, told once; merged into the trunk by hand, everything leaves by itself', async (t) => {
  const made = setUp(t);
  const { forge, git, notices } = made;
  made.merge();
  await made.begin();
  const theirs = made.onRemote();
  forge.inRemote('tag', 'v1', theirs);
  const mine = made.merge();
  for (const who of [made.due, made.due, () => made.O('push', 'repo'), () => made.H('push', 'repo'), () => made.H('push', 'repo', '--first')]) {
    refused(await who(), 'remote-moved', new RegExp(`dev of repo lacks 1 commit of its remote, ${theirs}: to be merged into it`));
  }
  assert.deepEqual([forge.tip(), made.dev(), made.pushes(), notices().length], [theirs, mine, [], 1]);
  assert.deepEqual([git('tag'), existsSync(join(made.repo, '.git/FETCH_HEAD'))], ['', false], 'what is brought here moves no reference');
  assert.match(forge.calls('git').find((call) => / fetch /.test(call)), / --no-tags /); // whatever a setting says of this remote
  assert.deepEqual(await made.human(), [], 'O settles it');
  git('checkout', '-q', '--detach', 'dev');
  git('merge', '-q', '--no-ff', '-m', 'take theirs', theirs);
  git('branch', '-f', 'dev', 'HEAD');
  assert.deepEqual(await made.after(() => made.look()), ['repo']);
  assert.equal(forge.tip(), made.dev());
  assert.equal(notices().at(-1).handled, 1);
});

test('E3: the branch moved back on the remote while the trunk holds what was there: taken-off; taken off on both sides, the next merge leaves', async (t) => {
  const made = setUp(t);
  const { forge, git } = made;
  const first = made.merge();
  await made.begin();
  const second = made.merge();
  ok(await made.due());
  forge.inRemote('update-ref', 'refs/heads/dev', first);
  assert.deepEqual(made.look(), [], 'no merge since: nothing is looked at');
  refused(await made.O('push', 'repo'), 'taken-off');
  made.merge();
  refused(await made.due(), 'taken-off', new RegExp(`the remote of repo no longer holds ${second}, which dev still has`));
  refused(await made.O('push', 'repo'), 'taken-off');
  assert.equal(forge.tip(), first);
  assert.deepEqual((await made.human()).map(({ text }) => text.split(':')[0]), ['taken-off']);
  git('branch', '-f', 'dev', first);
  const next = made.merge();
  ok(await made.due());
  assert.equal(forge.tip(), next);
  assert.deepEqual(made.notices().filter(({ handled }) => !handled), []);
  // Or H gives it again.
  forge.inRemote('update-ref', 'refs/heads/dev', first);
  ok(await made.H('push', 'repo'));
  assert.equal(forge.tip(), next);
});

// A run begun on `base`, which lands on whatever the trunk has become: it brings back what `base` holds.
function landsLate(made, base) {
  const { git } = made;
  const head = git('commit-tree', `${base}^{tree}`, '-p', base, '-m', 'late work');
  const on = made.dev();
  const merge = git('commit-tree', `${on}^{tree}`, '-p', on, '-p', head, '-m', 'Merge late');
  git('branch', '-f', 'dev', merge);
  const sql = "INSERT INTO integration (session, run, state, head, expected, \"merge\") VALUES ('S2', 1, 'integrated', ?, ?, ?)";
  made.fixture(sql, head, on, merge);
  return merge;
}

test('what was taken off the remote is still known after the next pushes: a run begun before does not bring it back', async (t) => {
  const made = setUp(t);
  const { forge, file, git } = made;
  const first = made.merge();
  await made.begin();
  const second = made.merge();
  ok(await made.due());
  forge.inRemote('update-ref', 'refs/heads/dev', first);
  git('branch', '-f', 'dev', first);
  const next = made.merge();
  ok(await made.due());
  assert.equal(forge.tip(), next);
  assert.ok(file.read().taken.includes(second));
  made.merge();
  ok(await made.due());
  const at = forge.tip();
  const late = landsLate(made, second);
  refused(await made.due(), 'taken-off', new RegExp(`the remote of repo no longer holds ${second}, which dev still has`));
  refused(await made.O('push', 'repo'), 'taken-off');
  assert.equal(forge.tip(), at);
  assert.deepEqual((await made.human()).map(({ text }) => text.split(':')[0]), ['taken-off']);
  // H gives it again: the remote holds it, and nothing of it is kept as taken off.
  ok(await made.H('push', 'repo'));
  assert.deepEqual([forge.tip(), file.read().taken, await made.human()], [late, undefined, []]);
  made.merge();
  ok(await made.due());
  assert.equal(forge.tip(), made.dev());
});

test('of several merges taken off, a run begun on an older one does not bring it back, during a silence neither', async (t) => {
  const made = setUp(t);
  const { forge, file, git } = made;
  const first = made.merge();
  await made.begin();
  const second = made.merge();
  made.merge();
  ok(await made.due());
  forge.inRemote('update-ref', 'refs/heads/dev', first);
  git('branch', '-f', 'dev', first);
  const next = made.merge();
  ok(await made.due());
  landsLate(made, second);
  refused(await made.due(), 'taken-off', new RegExp(`no longer holds ${second}, which`));
  forge.away();
  refused(await made.due(), 'no-answer');
  assert.deepEqual((await made.human()).map(({ text }) => text.split(':')[0]), ['taken-off']);
  // Taken off the trunk again, though the last commit seen on the remote is on it.
  git('branch', '-f', 'dev', next);
  assert.deepEqual(await made.human(), []);
  forge.back();
  assert.equal(file.read().commit, next);
});

test('taken off and not yet followed by a push: an older commit that the trunk keeps holds the push, and a silence that follows', async (t) => {
  const made = setUp(t);
  const { forge, git } = made;
  const first = made.merge();
  await made.begin();
  const second = made.merge();
  made.merge();
  ok(await made.due());
  forge.inRemote('update-ref', 'refs/heads/dev', first);
  // The trunk is cleaned of the last merge alone.
  git('branch', '-f', 'dev', second);
  made.merge();
  refused(await made.due(), 'taken-off', new RegExp(`no longer holds ${second}, which`));
  forge.away();
  refused(await made.due(), 'no-answer');
  assert.deepEqual((await made.human()).map(({ text }) => text.split(':')[0]), ['taken-off']);
  forge.back();
  assert.equal(forge.tip(), first);
});

test('the branch deleted and made again by H without what was there: it is known as taken off', async (t) => {
  const made = setUp(t);
  const { forge, file, git } = made;
  const first = made.merge();
  await made.begin();
  const second = made.merge();
  ok(await made.due());
  forge.inRemote('update-ref', '-d', 'refs/heads/dev');
  git('branch', '-f', 'dev', first);
  ok(await made.H('push', 'repo', '--first'));
  assert.ok(file.read().taken.includes(second));
  landsLate(made, second);
  refused(await made.due(), 'taken-off');
});

test('the commit last seen on the remote pruned by git, a file with another content, or about another address: nothing breaks', async (t) => {
  const made = setUp(t);
  const { file } = made;
  made.merge();
  await made.begin();
  const gone = 'f'.repeat(40);
  file.write({ ...file.read(), commit: gone });
  made.merge();
  ok(await made.due());
  assert.deepEqual(file.read().taken, [gone]);
  file.write({ ...file.read(), taken: 'not a commit' });
  made.merge();
  ok(await made.due());
  assert.deepEqual(file.read().taken, ['not a commit']);
  // About another address: what it says was taken off is about another project. The preview writes none of it, and the push drops it.
  const about = { ...file.read(), address: 'elsewhere', taken: ['e'.repeat(40)] };
  file.write(about);
  made.merge();
  ok(await made.H('push', 'repo'));
  assert.deepEqual(file.read(), about);
  ok(await made.H('push', 'repo', '--first'));
  assert.equal(file.read().taken, undefined);
});

test('the branch gone from the remote is no-branch, not a silence: H makes it again, whether a merge has landed since or not', async (t) => {
  const made = setUp(t);
  const { forge } = made;
  made.merge();
  await made.begin();
  for (const more of [true, false]) {
    forge.inRemote('update-ref', '-d', 'refs/heads/dev');
    if (more) {
      made.merge();
      refused(await made.due(), 'no-branch', /the human makes it with jorch push repo --first/);
      assert.deepEqual((await made.human()).map(({ text }) => text.split(':')[0]), ['no-branch']);
    }
    refused(await made.O('push', 'repo'), 'no-branch');
    refused(await made.H('push', 'repo'), 'no-branch');
    assert.equal(forge.tip(), null);
    ok(await made.H('push', 'repo', '--first'));
    assert.equal(forge.tip(), made.dev());
  }
});

test('an alert lasts as long as its cause is seen on the remote, although nothing is left to send; the status says it', async (t) => {
  const cases = {
    'taken-off': (made, first) => made.forge.inRemote('update-ref', 'refs/heads/dev', first),
    'no-branch': (made) => made.forge.inRemote('update-ref', '-d', 'refs/heads/dev'),
  };
  for (const [code, act] of Object.entries(cases)) {
    await t.test(code, async (t) => {
      const made = setUp(t);
      const first = made.merge();
      await made.begin();
      const second = made.merge();
      ok(await made.due());
      act(made, first);
      refused(await made.O('push', 'repo'), code);
      const pushed = () => made.registry.all("SELECT * FROM event WHERE act = 'pushed'").length;
      const before = pushed();
      const stands = async () => {
        assert.deepEqual([made.notices().map(({ handled }) => handled), pushed(), made.file.read().why.code], [[0], before, code]);
        assert.match(await made.line(), new RegExp(`^push repo: nothing new to send, ${code}: .*, since \\d{4}-[^;]*; CI never read: config\\.json gives the forge "none"$`));
        assert.deepEqual((await made.human()).map(({ text }) => text.split(':')[0]), [code]);
      };
      await stands();
      made.forge.forget();
      assert.deepEqual(await made.after(() => made.look(11 * MINUTE)), ['repo']);
      assert.equal(made.network().length, 1, 'the remote was looked at');
      await stands();
      // Given again by somebody: seen there, and only then said.
      made.forge.inRemote('update-ref', 'refs/heads/dev', second);
      assert.deepEqual(await made.after(() => made.look(11 * MINUTE)), ['repo']);
      assert.deepEqual([made.notices().map(({ handled }) => handled), pushed(), made.file.read().why], [[1], before + 1, undefined]);
      assert.match(await made.line(), /^push repo: pushed, nothing is left here only; CI never read: config\.json gives the forge "none"$/);
    });
  }
});

test('an alert about a commit that H alone wanted to send ends once the remote is seen to hold every merge; the status still counts it', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  made.commit({ 'token.txt': `${planted()}\n` }, 'by hand');
  refused(await made.H('push', 'repo'), 'secret');
  assert.match(await made.line(), /^push repo: 1 commit has not left, with 0 merges: secret: /);
  made.forge.forget();
  made.forge.away();
  await made.after(() => made.look(11 * MINUTE));
  assert.deepEqual([made.notices().map(({ handled }) => handled), made.file.read().why.code], [[0], 'no-answer']);
  made.forge.back();
  await made.after(() => made.look(11 * MINUTE));
  assert.equal(made.network().length, 2);
  assert.deepEqual([made.notices().map(({ handled }) => handled), made.pushes()], [[1], []]);
  assert.match(await made.line(), /^push repo: 1 commit has not left, with 0 merges: they leave with the next merge, or with jorch push; CI/);
});

test('a reason is told once, whatever silence comes between, told or not; a success in between starts anew', async (t) => {
  const made = setUp(t);
  const { forge, git, file, due } = made;
  const sent = made.merge();
  await made.begin();
  const merge = made.merge({ files: { 'token.txt': `${planted()}\n` } });
  const handled = () => made.notices().map((one) => one.handled);
  refused(await due(), 'secret');
  assert.deepEqual(handled(), [0]);
  forge.away();
  refused(await due(), 'no-answer');
  forge.back();
  refused(await due(), 'secret');
  assert.deepEqual(handled(), [0], 'a short silence');
  forge.away();
  refused(await due(), 'no-answer');
  file.later(31 * MINUTE);
  for (const _ of [1, 2]) refused(await due(), 'no-answer');
  assert.deepEqual(handled(), [0, 0], 'told, and the secret is still there');
  forge.back();
  refused(await due(), 'secret');
  assert.deepEqual(handled(), [0, 1], 'the silence is over, and the secret is not told again');
  ok(await made.O('ack', String(made.notices()[0].id)));
  forge.away();
  refused(await due(), 'no-answer');
  forge.back();
  refused(await due(), 'secret');
  assert.deepEqual(handled(), [1, 1], 'nor once acknowledged');

  const row = made.registry.get('SELECT session, run, state, head, expected, "merge" FROM integration WHERE "merge" = ?', merge);
  made.fixture('DELETE FROM integration WHERE "merge" = ?', merge);
  git('branch', '-f', 'dev', sent);
  ok(await due());
  git('branch', '-f', 'dev', merge);
  made.fixture('INSERT INTO integration (session, run, state, head, expected, "merge") VALUES (?, ?, ?, ?, ?, ?)', ...Object.values(row));
  refused(await due(), 'secret');
  assert.deepEqual(handled(), [1, 1, 0]);
});

test('the branch made again: the scan leaves out what the remote was last seen to hold', async (t) => {
  const made = setUp(t);
  const { forge } = made;
  made.merge();
  await made.begin();
  made.commit({ 'token.txt': `${planted()}\n` }, 'sent by hand');
  execFileSync(forge.real, ['-C', made.repo, 'push', '-q', forge.bare, 'dev'], { env: cleanEnv() });
  ok(await made.O('push', 'repo'));
  forge.inRemote('update-ref', '-d', 'refs/heads/dev');
  made.merge();
  ok(await made.H('push', 'repo', '--first'));
  assert.equal(forge.tip(), made.dev());
});

test('the trunk rewritten with merges not sent yet: H is told, one push of theirs sends all, and nothing is told again', async (t) => {
  const made = setUp(t);
  const { forge, git } = made;
  const sent = made.merge();
  await made.begin();
  const lost = [made.merge(), made.merge()];
  git('branch', '-f', 'dev', sent);
  const rewritten = made.commit({ 'clean.txt': 'x\n' }, 'the same without the secret');
  for (const _ of [1, 2]) refused(await made.due(), 'rewritten', new RegExp(`dev of repo no longer has ${lost.join(', ')}, landed since the last push`));
  assert.equal(made.notices().length, 1);
  assert.deepEqual([forge.tip(), (await made.human()).map(({ text }) => text.split(':')[0])], [sent, ['rewritten']]);
  ok(await made.H('push', 'repo'));
  assert.equal(forge.tip(), rewritten);
  made.commit({ 'idea.md': 'x\n' }, 'Idea: x');
  assert.deepEqual(await made.after(() => made.look()), ['repo']);
  assert.deepEqual([made.notices().length, made.notices()[0].handled, await made.human()], [1, 1, []]);
});

test('never by force, no tag, no submodule: in the source, and in the calls with every setting that asks for it', async (t) => {
  const FORBIDDEN = /--force|--no-verify|--tags\b|--mirror|--follow-tags|--recurse-submodules=(?!no\b)/;
  const made = setUp(t);
  const { forge, git } = made;
  const lib = join(made.root, 'lib.git');
  execFileSync(forge.real, ['init', '-q', '--bare', lib]);
  for (const [name, value] of [['push.followTags', 'true'], ['submodule.recurse', 'true'], ['push.recurseSubmodules', 'on-demand']]) git('config', name, value);
  git('config', 'remote.origin.push', '+refs/heads/*:refs/heads/*');
  // A submodule whose commit is nowhere else, and an annotated tag on the way.
  const sub = join(made.repo, 'lib');
  const inSub = (...args) => execFileSync(forge.real, ['-C', sub, '-c', 'user.name=x', '-c', 'user.email=x', ...args], { env: cleanEnv(), encoding: 'utf8', stdio: 'pipe' }).trim();
  mkdirSync(sub);
  inSub('init', '-q', '-b', 'main');
  inSub('remote', 'add', 'origin', lib);
  inSub('commit', '-q', '--allow-empty', '-m', 'only here');
  git('checkout', '-q', '--detach', 'dev');
  git('update-index', '--add', '--cacheinfo', `160000,${inSub('rev-parse', 'HEAD')},lib`);
  writeFileSync(join(made.repo, '.gitmodules'), `[submodule "lib"]\n\tpath = lib\n\turl = ${lib}\n`);
  git('add', '.gitmodules');
  git('commit', '-q', '-m', 'submodule');
  const merge = git('commit-tree', 'HEAD^{tree}', '-p', 'dev', '-p', 'HEAD', '-m', 'Merge');
  git('branch', '-f', 'dev', merge);
  made.fixture('INSERT INTO integration (session, run, state, head, expected, "merge") VALUES (\'S2\', 1, \'integrated\', ?, ?, ?)', merge, merge, merge);
  git('tag', '-a', '-m', 'v1', 'v1', merge);
  await made.H('push', 'repo');
  ok(await made.H('push', 'repo', '--first'));
  assert.deepEqual(forge.refs(), ['refs/heads/dev']);
  assert.equal(execFileSync(forge.real, ['-C', lib, 'for-each-ref'], { encoding: 'utf8' }), '');
  assert.equal(made.pushes().length, 1);
  assert.match(made.pushes()[0], new RegExp(` push --porcelain --no-follow-tags --recurse-submodules=no origin ${merge}:refs/heads/dev $`));
  for (const call of forge.calls('git')) assert.doesNotMatch(call, FORBIDDEN);
  for (const call of made.pushes()) assert.doesNotMatch(call, / \+| -f /);
  const src = new URL('../src/', import.meta.url).pathname;
  const sources = readdirSync(src, { recursive: true }).filter((name) => name.endsWith('.mjs'));
  assert.ok(sources.includes('push.mjs'));
  for (const name of sources) {
    const text = readFileSync(join(src, name), 'utf8');
    if (/['"`]push['"`]/.test(text)) assert.doesNotMatch(text, FORBIDDEN, name);
    assert.doesNotMatch(text, /--force-with-lease|['"`]\+(refs\/|\$\{)/, name);
  }
});

// ---- What must not leave ----

test('a secret on the trunk is not pushed, in a commit, one corrected since, a merge or a message; freed, it leaves, and no other one', async (t) => {
  const made = setUp(t);
  const { forge, git } = made;
  made.merge();
  await made.begin();
  const at = forge.tip();
  const cases = {
    commit: (text) => made.merge({ files: { 'token.txt': `${text}\n` } }),
    corrected: (text) => (made.commit({ 'token.txt': `${text}\n` }), made.merge({ files: { 'token.txt': 'none\n' } })),
    message: (text) => (made.commit({ 'b.txt': 'b\n' }, `say ${text}`), made.merge()),
    'merge alone': (text) => {
      const merge = made.merge();
      made.commit({ 'token.txt': `${text}\n` });
      const tree = git('rev-parse', 'dev^{tree}');
      const changed = git('commit-tree', tree, '-p', `${merge}^1`, '-p', `${merge}^2`, '-m', 'Merge run 1');
      git('branch', '-f', 'dev', changed);
      made.fixture('UPDATE integration SET "merge" = ? WHERE "merge" = ?', changed, merge);
    },
    'three parents': (text) => {
      const one = made.merge();
      const [two, three] = ['x', 'y'].map((name) => git('commit-tree', `${one}^{tree}`, '-p', one, '-m', name));
      made.commit({ 'token.txt': `${text}\n` });
      const merge = git('commit-tree', 'dev^{tree}', '-p', one, '-p', two, '-p', three, '-m', 'Merge');
      git('branch', '-f', 'dev', merge);
      made.fixture('UPDATE integration SET "merge" = ? WHERE "merge" = ?', merge, one);
    },
  };
  const texts = [];
  for (const [name, plant] of Object.entries(cases)) {
    git('branch', '-f', 'dev', at);
    made.fixture('DELETE FROM integration WHERE id > 1');
    texts.push(planted());
    plant(texts.at(-1));
    const result = await made.due();
    refused(result, 'secret', new RegExp(`[0-9a-f]{40}:(token\\.txt|\\(message\\)):${RULE}:\\d+: .* jorch gate ask secret '[0-9a-f]{40}:.*' --repo repo`));
    assert.deepEqual([name, forge.tip(), made.pushes()], [name, at, []]);
    assert.ok(made.notices().at(-1).text.includes(`--repo repo`));
  }
  const kept = readdirSync(made.state, { recursive: true }).map((name) => join(made.state, name)).filter((name) => statSync(name).isFile());
  for (const name of kept) for (const text of texts) assert.ok(!readFileSync(name, 'latin1').includes(text), name);

  const finding = /'([0-9a-f]{40}:token.txt:[^']+)'/.exec(made.notices().at(-1).text)[1];
  made.fixture(`INSERT INTO gate (session, type, target, subject, question, options, state, decision, repo, decided_at)
    VALUES ('S1', 'arbitration', ?, 'secret', '', '[["none","free"]]', 'decided', 'free', ?, 1)`, finding, made.repo);
  made.merge({ files: { 'beside.txt': `${planted()}\n` } });
  const other = await made.due();
  refused(other, 'secret', /beside\.txt/);
  assert.ok(!other.stderr.includes(finding));
  assert.equal(forge.tip(), at);
});

test('C3: what excuses a secret counts once the remote holds it, and neither with the secret nor as a mark in its line', async (t) => {
  const made = setUp(t);
  const { forge } = made;
  made.merge();
  await made.begin();
  const base = made.dev();
  made.merge({ files: { 'fixture.txt': `${planted()}\n`, '.gitleaks.toml': excusing('fixture.txt') } });
  refused(await made.due(), 'secret');
  made.fixture('DELETE FROM integration WHERE id > 1');
  made.merge({ on: base, files: { 'fixture.txt': `${planted()} ${['gitleaks', 'allow'].join(':')}\n` } });
  refused(await made.due(), 'secret');
  made.fixture('DELETE FROM integration WHERE id > 1');
  made.merge({ on: base, files: { '.gitleaks.toml': excusing('fixture.txt') } });
  ok(await made.due());
  made.merge({ files: { 'fixture.txt': `${planted()}\n` } });
  ok(await made.due());
  assert.equal(forge.tip(), made.dev());
});

test('C4: a setting of git that hides a text from its reader hides none from the push, and holds nothing back by itself', async (t) => {
  for (const [name, blind] of Object.entries(BLINDS)) {
    await t.test(name, async (t) => {
      const made = setUp(t);
      made.merge();
      await made.begin();
      const [base, at] = [made.dev(), made.forge.tip()];
      const merge = made.merge({ files: { 'token.txt': `${planted()}\n` } });
      blind(made, `${merge}^2`);
      refused(await made.due(), 'secret', /token\.txt/);
      assert.equal(made.forge.tip(), at);
      made.fixture('DELETE FROM integration WHERE id > 1');
      made.merge({ on: base, files: { 'token.txt': 'nothing\n' } });
      ok(await made.due());
      assert.equal(made.forge.tip(), made.dev());
    });
  }
});

test('E1: a secret already on the trunk holds it with the merges that follow; the trunk cleaned by H, their push sends all', async (t) => {
  const made = setUp(t);
  const { forge, git } = made;
  const sent = made.merge();
  await made.begin();
  const text = planted();
  made.commit({ 'token.txt': `${text}\n` }, 'by hand');
  made.merge();
  made.merge({ plan: 2 });
  for (const who of [made.due, () => made.H('push', 'repo')]) refused(await who(), 'secret');
  assert.equal(forge.tip(), sent);
  git('branch', '-f', 'dev', sent);
  made.commit({ 'work-2.txt': '2\n', 'work-3.txt': '3\n' }, 'the two works, without it');
  refused(await made.due(), 'rewritten');
  ok(await made.H('push', 'repo'));
  assert.equal(forge.tip(), made.dev());
  assert.deepEqual(made.notices().filter(({ handled }) => !handled), []);
  assert.ok(!execFileSync(forge.real, ['-C', forge.bare, 'log', '-p', '--all'], { encoding: 'utf8' }).includes(text));
});

test('E2: an image, a rename, a deletion or a changed right, and nothing else, is pushed', async (t) => {
  const made = setUp(t, { files: { 'docs/a.md': 'a\n', 'docs/b.md': 'b\n', 'run.sh': 'x\n' } });
  const { git } = made;
  made.merge();
  await made.begin();
  const cases = {
    image: { 'docs/i.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]) },
    rename: { 'docs/a.md': null, 'docs/c.md': 'a\n' },
    deletion: { 'docs/b.md': null },
  };
  for (const [name, files] of Object.entries(cases)) {
    made.merge({ files });
    ok(await made.due());
    assert.equal(made.forge.tip(), made.dev(), name);
  }
  git('checkout', '-q', '--detach', 'dev');
  git('update-index', '--chmod=+x', 'run.sh');
  git('commit', '-q', '-m', 'right');
  git('branch', '-f', 'dev', 'HEAD');
  git('checkout', '-q', '-f', 'main');
  ok(await made.H('push', 'repo'));
  assert.equal(made.forge.tip(), made.dev());
});

test('a scan that fails holds the push; rules that name another file are not used, and the push that repairs them leaves', async (t) => {
  const made = setUp(t, { lines: 'if [ -f "$(dirname "$0")/fails" ]; then echo "1:00PM ERR unreadable" >&2; echo "[]"; exit 0; fi' });
  const { forge } = made;
  const strange = `[extend]\npath = "other.toml"\n`;
  made.merge({ files: { '.gitleaks.toml': strange } });
  await made.begin();
  const fails = join(made.scanner.env.PATH.split(':')[0], 'fails');
  writeFileSync(fails, '');
  const at = forge.tip();
  made.merge({ files: { '.gitleaks.toml': OWN } });
  assert.match((await made.due()).stderr, /^refused: scan-failed: /m);
  assert.equal(forge.tip(), at);
  rmSync(fails);
  const { stderr } = ok(await made.due());
  assert.match(stderr, /^warning: .*\.gitleaks\.toml/);
  assert.equal(forge.tip(), made.dev());
});

test('a scan that keeps failing is told once, whatever time of day and temporary folder the scanner names at each try', async (t) => {
  // `$7` is a file of the temporary folder of the scan, and `$$` another number at each call.
  const lines = `[ "$1" = git ] && [ -f "$(dirname "$0")/fails" ] &&
{ echo "$(($$ % 12 + 1)):$(($$ % 50 + 10))AM ERR failed to scan $7" >&2; exit 1; }`;
  const made = setUp(t, { lines });
  made.merge();
  await made.begin();
  writeFileSync(join(made.scanner.env.PATH.split(':')[0], 'fails'), '');
  made.merge();
  for (const _ of [1, 2, 3]) {
    refused(await made.due(), 'scan-failed');
    made.file.later(11 * MINUTE);
  }
  assert.equal(made.notices().length, 1);
  assert.equal(made.file.read().why.text, 'gitleaks failed: ERR failed to scan jorch-scan/rules.toml');
});

test('git-lfs is given the address of the setting, whatever a .lfsconfig or a setting names: itself for ssh, /info/lfs for https', async (t) => {
  const elsewhere = 'https://files.example.org/lfs';
  const cases = [
    [SSH.gitlab, SSH.gitlab],
    ['https://gitlab.example.com/acme/widget.git', 'https://gitlab.example.com/acme/widget.git/info/lfs'],
    ['https://gitlab.example.com/acme/widget', 'https://gitlab.example.com/acme/widget.git/info/lfs'],
    ['https://gitlab.example.com/acme/widget/', 'https://gitlab.example.com/acme/widget.git/info/lfs'],
  ];
  for (const [address, expected] of cases) {
    const made = setUp(t, { forge: 'gitlab', address, files: { '.lfsconfig': `[lfs]\n\turl = ${elsewhere}\n\tpushurl = ${elsewhere}\n` } });
    made.git('config', 'lfs.url', elsewhere);
    made.git('config', 'lfs.pushurl', elsewhere);
    made.forge.https(address);
    const seen = join(made.root, 'seen');
    made.hook(`for name in lfs.url lfs.pushurl; do git config --get "$name" >> '${seen}'; done`);
    made.merge();
    await made.begin();
    assert.equal(readFileSync(seen, 'utf8'), `${expected}\n${expected}\n`, address);
  }
});

test('where git-lfs could send a file, a rewriting of the address that it is given holds the push: objects, attributes or hook', async (t) => {
  const triggers = {
    'objects in the git folder': (made) => mkdirSync(join(made.repo, '.git/lfs/objects/ab'), { recursive: true }),
    'objects where lfs.storage says': (made) => {
      made.git('config', 'lfs.storage', join(made.root, 'files'));
      mkdirSync(join(made.root, 'files/objects/ab'), { recursive: true });
    },
    'the attributes of the commit, in a folder': (made) => made.merge({ files: { 'docs/img/.gitattributes': '*.png filter=lfs diff=lfs merge=lfs -text\n' } }),
    'info/attributes': (made) => {
      mkdirSync(join(made.repo, '.git/info'), { recursive: true });
      writeFileSync(join(made.repo, '.git/info/attributes'), '*.png filter=lfs\n');
    },
    'the attributes of H': (made) => {
      mkdirSync(join(made.home, '.config/git'), { recursive: true });
      writeFileSync(join(made.home, '.config/git/attributes'), '*.png filter=lfs\n');
    },
    'the hook, where core.hooksPath says': (made) => made.hook('exit 0 # git lfs pre-push "$@"'),
  };
  for (const [name, trigger] of Object.entries(triggers)) {
    await t.test(name, async (t) => {
      const made = setUp(t, { forge: 'gitlab', address: 'https://gitlab.example.com/acme/widget.git' });
      const { forge, git } = made;
      forge.https(made.setting.address);
      made.merge();
      await made.begin();
      // It rewrites what git-lfs is given, and not the address of the trunk, which the check of the address would see.
      const set = (rule) => git('config', `url.https://files.example.org/.${rule}`, 'https://gitlab.example.com/acme/widget.git/info');
      set('insteadOf');
      made.merge();
      ok(await made.due());
      assert.equal(forge.tip(), made.dev(), 'without git-lfs, nothing is held');
      trigger(made);
      made.merge();
      const at = forge.tip();
      refused(await made.due(), 'other-address', /insteadof would send the files of Git LFS of repo elsewhere than https:\/\/gitlab\.example\.com/);
      git('config', '--unset', 'url.https://files.example.org/.insteadOf');
      set('pushInsteadOf');
      refused(await made.due(), 'other-address', /pushinsteadof would/);
      assert.equal(forge.tip(), at);
      git('config', '--unset', 'url.https://files.example.org/.pushInsteadOf');
      git('config', 'url.https://files.example.org/.insteadOf', 'https://elsewhere.example.com/');
      ok(await made.due());
      assert.equal(forge.tip(), made.dev(), 'another rewriting holds nothing');
    });
  }
});

// ---- What is said ----

test('a refusal is told with its words, quoted: those of a server, as recorded, and of a hook, on either stream', async (t) => {
  const made = setUp(t);
  const { forge } = made;
  made.merge();
  await made.begin();
  const at = forge.tip();
  for (const [name, { remote }] of Object.entries(REFUSALS)) {
    forge.refuses(remote);
    made.merge();
    const result = await made.due();
    refused(result, 'push-refused', /"\[remote rejected\] \(pre-receive hook declined\) \| remote: /);
    const said = /by its remote or by a hook of this machine: \(1\) (".*")$/m.exec(result.stderr)[1];
    for (const line of remote) assert.ok(JSON.parse(said).includes(line), `${name}: ${line}`);
    assert.equal(forge.tip(), at);
  }
  forge.refuses(null);
  const token = planted();
  made.hook(`echo 'said on the output'; echo 'said "on" the error stream' >&2; echo '${token}' >&2; exit 1`);
  const result = await made.due();
  refused(result, 'push-refused', /said on the output \| said \\"on\\" the error stream \| \(a line that looks like a secret\)/);
  assert.ok(!result.stderr.includes(token));
  assert.doesNotMatch(result.stderr, /Done|\\t/);
  const count = made.notices().length;
  refused(await made.due(), 'push-refused');
  assert.equal(made.notices().length, count, 'the same words: told once');
});

test('the exit code of git proves nothing: what the remote holds is said pushed, and what it does not hold is not', async (t) => {
  const made = setUp(t);
  const { forge } = made;
  made.merge();
  await made.begin();
  forge.on('git', `case " $* " in *' push '*) '${forge.real}' "$@"; exit 1;; esac`);
  made.merge();
  ok(await made.due());
  assert.equal(forge.tip(), made.dev());
  forge.on('git', "case \" $* \" in *' push '*) exit 0;; esac");
  made.merge();
  refused(await made.due(), 'push-refused');
  assert.notEqual(made.file.read().commit, made.dev());
});

test('a push that a session asks for, or that its wait starts, does not use its temporary folder', async (t) => {
  const made = setUp(t);
  const { forge, state } = made;
  made.merge();
  await made.begin();
  const machine = process.env.TMPDIR;
  const own = join(machine, `jorch-${made.registry.id}`, 'S1');
  mkdirSync(own, { recursive: true });
  t.after(() => (process.env.TMPDIR = machine));
  const seen = join(made.root, 'seen');
  forge.on('git', `case " $* " in *' push '*) echo "$TMPDIR" >> '${seen}';; esac`);
  made.merge();
  ok(await made.O('push', 'repo', { TMPDIR: own }));
  made.merge();
  process.env.TMPDIR = own; // the `wait` of a session
  await made.after(() => made.look());
  assert.equal(readFileSync(seen, 'utf8'), `${machine}\n${machine}\n`);
});

test('git asks nobody, but in the terminal of H, where the agent of ssh is lent too', async (t) => {
  const made = setUp(t);
  const { forge } = made;
  made.merge();
  await made.begin();
  const seen = join(made.root, 'asked');
  forge.on('git', `case " $* " in *' ls-remote --symref '*)
  { echo "\${GIT_TERMINAL_PROMPT-unset} \${GIT_ASKPASS-unset} \${SSH_AUTH_SOCK-unset}"; read -r word 2>/dev/null < /dev/tty && echo "read $word"; } >> '${seen}' 2>/dev/null
  echo "fatal: could not read Username for 'https://gitlab.example.com': terminal prompts disabled" >&2; exit 128;; esac`);
  made.merge();
  refused(await made.due({ SSH_AUTH_SOCK: '/agent' }), 'no-access', /terminal prompts disabled.*: the human signs in, or runs in a terminal, where git can ask: jorch push repo$/m);
  assert.equal(readFileSync(seen, 'utf8'), '0 true unset\n');
  assert.equal(made.notices().length, 1, 'told at once');
  rmSync(seen);
  const command = [process.execPath, CLI, 'push', 'repo'].map((word) => `'${word}'`).join(' ');
  const env = cleanEnv({ PATH: made.PATH, HOME: made.home, ...made.fake.env, JORCH_STATE_DIR: made.state, SSH_AUTH_SOCK: '/agent' });
  spawnSync('script', ['-qec', command, '/dev/null'], { cwd: made.repo, env, input: 'typed\n', timeout: 60_000 });
  assert.equal(readFileSync(seen, 'utf8'), 'unset unset /agent\nread typed\n');
});

// ---- One at a time, and to its end ----

test('a push killed before, during or after the sending is told, not started again at once, and the next one ends in the same state', async (t) => {
  const cases = {
    before: () => "*' ls-remote --symref '*) kill -9 $PPID; exit 1",
    during: () => "*' push '*) kill -9 $PPID; exit 1",
    after: (real) => `*' push '*) '${real}' "$@"; kill -9 $PPID; exit 1`,
  };
  for (const [name, act] of Object.entries(cases)) {
    await t.test(name, async (t) => {
      const made = setUp(t);
      const { forge, file } = made;
      made.merge();
      await made.begin();
      const merge = made.merge();
      forge.on('git', `case " $* " in ${act(forge.real)};; esac`);
      refused(await made.due(), 'stopped', /the push of repo was stopped before its end: it had 10 minutes in all/);
      forge.on('git', '');
      assert.equal(typeof file.read().began, 'number');
      assert.deepEqual([made.look(), made.look(9 * MINUTE)], [[], []], 'it may still be under way');
      const again = made.look(10 * MINUTE + 1);
      assert.deepEqual(again, ['repo']);
      await until('the news', () => file.read().why?.code === 'stopped');
      assert.equal(made.notices().length, 1);
      assert.match(made.notices()[0].text, /^dev of repo does not leave, stopped: the last push of repo was stopped before its end/);
      const { failed } = file.read();
      assert.deepEqual(made.look(failed + 10 * MINUTE - 2000 - Date.now()), [], 'not at once');
      assert.equal(forge.tip() === merge, name === 'after');
      forge.forget();
      assert.deepEqual(await made.after(() => made.look(failed + 10 * MINUTE + 1 - Date.now())), ['repo']);
      assert.equal(forge.tip(), merge);
      assert.equal(made.pushes().length, name === 'after' ? 0 : 1);
      assert.equal(file.read().commit, merge);
      assert.equal(made.notices()[0].handled, 1);
    });
  }
});

test('two pushes at once: one sends, the other is told that it is under way; nothing that a hook leaves behind holds the next one', async (t) => {
  const made = setUp(t);
  const { forge } = made;
  made.merge();
  await made.begin();
  const pid = join(made.root, 'pid');
  made.hook(`setsid sleep 600 & echo $! >> '${pid}'`);
  const left = () => readFileSync(pid, 'utf8').trim().split('\n').map(Number);
  stopAtEnd(t, () => existsSync(pid) && left().forEach((one) => identity(one) && process.kill(one)));
  const reached = join(made.root, 'reached');
  const open = join(made.root, 'open');
  forge.on('git', `case " $* " in *' push '*) ls -l /proc/$PPID/fd > '${open}'; touch '${reached}'; sleep 3;; esac`);
  made.merge();
  const first = made.due();
  await until('the sending', () => existsSync(reached));
  assert.match(await made.line(), /a push is under way/);
  assert.doesNotMatch(readFileSync(open, 'utf8'), /repo\.lock/, 'the lock is held by nothing that the push could leave behind');
  const before = made.file.read();
  refused(await made.due(), 'in-progress');
  refused(await made.O('push', 'repo'), 'in-progress');
  assert.deepEqual(made.file.read(), before);
  assert.deepEqual(made.look(), []);
  ok(await first);
  assert.equal(made.pushes().length, 1);
  assert.deepEqual(made.notices(), []);
  assert.ok(identity(left()[0]), 'what the hook has left still runs');
  made.merge();
  ok(await made.due());
  assert.equal(forge.tip(), made.dev());
});

test('a push that cannot start is told once, and not started again every 10 seconds', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  made.merge();
  const adapters = join(made.root, 'adapters.mjs');
  const fakeModule = new URL('./helpers/fake-harness.mjs', import.meta.url).href;
  writeFileSync(adapters, `export * from ${JSON.stringify(fakeModule)};\nexport const apart = () => ['sh', '-c', 'echo "no bus here" >&2; exit 1'];\n`);
  for (const _ of [1, 2]) {
    const result = await made.due({ JORCH_ADAPTERS: adapters });
    assert.match(result.stderr, /^refused: no-start: the push of repo could not start: no bus here$/m);
  }
  assert.equal(made.notices().length, 1);
  assert.deepEqual([made.look(), made.look(9 * MINUTE)], [[], []]);
  assert.match(await made.line(), /no-start: the push of repo could not start: no bus here, since /);
});

test('E4: a live wait starts one push and awaits nothing: items come at once, ten waits start no other, a relieved session none', async (t) => {
  const made = setUp(t);
  const { forge, fixture, fake } = made;
  made.merge();
  await made.begin();
  const [reached, freed] = ['reached', 'freed'].map((name) => join(made.root, name));
  forge.on('git', `case " $* " in *' push '*) touch '${reached}'; n=0; while [ ! -f '${freed}' ] && [ $n -lt 900 ]; do sleep 0.1; n=$((n+1)); done;; esac`);
  // Every try that is started takes the lock by this command, whether it gets it or not.
  const tries = join(made.root, 'tries');
  const flock = execFileSync('sh', ['-c', 'command -v flock'], { encoding: 'utf8' }).trim();
  writeFileSync(join(forge.bin, 'flock'), `#!/bin/sh\necho x >> '${tries}'\nexec '${flock}' "$@"\n`, { mode: 0o700 });
  made.merge();
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES (?, ?1, ?, 'talk', ?, 1, ?, 0, ?, 'manual')`;
  fixture(session, 'S9', made.repo, 'relieved', identity(), Date.now());
  const folder = join(made.state, 'push');
  const old = () => utimesSync(folder, 0, 0);
  old();
  ok(await made.as('S9')('wait'));
  assert.equal(statSync(folder).mtimeMs, 0, 'a relieved session does not even look');

  // The very wait that starts the push gives its items while it runs, and so do the next ones. The machine may be slow: the time given is
  // counted in turns, and from the moment when another `wait`, started after the item was there, has given one of its own.
  for (let count = 0; count < 4; count++) {
    const waiting = made.O('wait');
    if (count === 0) await until('the sending', () => existsSync(reached));
    else await pause(700);
    const [id, other] = ['S0', 'S2'].map((to) =>
      fixture("INSERT INTO notice (recipient, kind, object, text) VALUES (?, 'sent-back', 'S2', 'do it')", to).lastInsertRowid);
    assert.match(ok(await made.S('wait')).stdout, new RegExp(`notice ${other}: `));
    assert.match(ok(await ends(waiting, `the item of wait ${count}`, 3)).stdout, new RegExp(`notice ${id}: `));
    ok(await made.O('ack', String(id)));
    ok(await made.S('ack', String(other)));
  }
  for (const count of Array(10).keys()) fixture(session, `S1${count}`, made.repo, 'active', identity(), Date.now());
  const waits = [...Array(10).keys()].map((count) => made.as(`S1${count}`)('wait'));
  waits.forEach((one) => one.catch(() => {}));
  await until('the ten waits', () => made.registry.get("SELECT count(*) AS n FROM session WHERE address LIKE 'S1_' AND listener IS NOT NULL").n === 10);
  old();
  await until('a look', () => statSync(folder).mtimeMs > 0);
  await pause(1500); // the time that another try would take to begin
  waits.forEach(({ child }) => child.kill('SIGKILL')); // their sessions are closed: the push goes on
  assert.notEqual(forge.tip(), made.dev(), 'the push still runs');
  writeFileSync(freed, '');
  await until('the end of the push', () => made.file.read().began === undefined);
  assert.equal(forge.tip(), made.dev());
  assert.deepEqual([made.pushes().length, readFileSync(tries, 'utf8')], [1, 'x\n']);
  assert.deepEqual(readdirSync(made.home), [], 'and no other registry was opened');
  assert.equal(fake.groups().length, 0);
});

// ---- What is seen ----

test('a credential helper that a push of --due calls has no display and no terminal to open a window or to ask in', async (t) => {
  const server = createServer((_, answer) => answer.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }).end());
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const made = setUp(t, { address: `http://127.0.0.1:${server.address().port}/widget.git` });
  const { repo, git, file, setting } = made;
  const seen = join(made.root, 'seen');
  git('config', 'credential.helper', `!f() { { env; echo "tty=$(ps -o tty= -p $$ | tr -d ' ')"; echo "asked=$1"; } >> '${seen}'; }; f`);
  mkdirSync(join(made.state, 'push'), { recursive: true });
  file.write({ folder: repo, trunk: 'dev', address: setting.address, commit: made.dev() });
  made.merge();
  // In a terminal and with a display, as the `wait` of a session in a desktop has them.
  const env = cleanEnv({ PATH: made.PATH, HOME: made.home, ...made.fake.env, JORCH_STATE_DIR: made.state, DISPLAY: ':9', WAYLAND_DISPLAY: 'wayland-9' });
  const command = [process.execPath, CLI, 'push', 'repo', '--due'].map((word) => `'${word}'`).join(' ');
  const running = run('script', ['-qec', command, '/dev/null'], { env, cwd: repo });
  const { code, stdout } = await ends(running, 'the end of the push', 60);
  assert.equal(code, 3, stdout);
  assert.match(stdout, /^refused: no-access: /m);
  const lines = readFileSync(seen, 'utf8').split('\n');
  assert.ok(lines.includes('asked=get'), 'the helper was not called');
  assert.ok(lines.includes('GIT_ASKPASS=true') && lines.includes('GIT_TERMINAL_PROMPT=0'));
  assert.deepEqual(lines.filter((line) => /^(DISPLAY|WAYLAND_DISPLAY)=/.test(line)), []);
  assert.deepEqual([...new Set(lines.filter((line) => line.startsWith('tty=')))], ['tty=?']);
});

test('status calls no network: what has not left and why, what waits for H, and a setting that is wrong or names no repository', async (t) => {
  const made = setUp(t);
  made.merge();
  assert.match(await made.line(), /^push repo: 4 commits have not left, with 1 merge: the first push is not made; CI never read: config\.json gives the forge "none"$/);
  assert.deepEqual((await made.human()).map(({ about, text }) => [about, text]),
    [['repo', 'first-push: jorch push repo shows what would leave, then jorch push repo --first sends it']]);
  await made.begin();
  made.merge();
  assert.match(await made.line(), /^push repo: 2 commits have not left, with 1 merge: the next live session sends them, or jorch push; CI never read: config\.json gives the forge "none"$/);
  made.configure({ repo: { remote: 'origin' }, gone: made.setting });
  const human = await made.human();
  assert.deepEqual(human.map(({ about }) => about).sort(), ['gone', 'repo']);
  assert.match(human.find(({ about }) => about === 'gone').text, /no repository has this name: jorch repo list/);
  assert.match(human.find(({ about }) => about === 'repo').text, /^nothing is pushed: /);
  for (const push of [[], 'yes', 3]) {
    made.configure(push);
    assert.equal((await made.human()).length, 1, JSON.stringify(push));
    refused(await made.H('push', 'repo'), 'bad-config');
    assert.deepEqual(made.look(), []);
  }
  writeFileSync(join(made.state, 'config.json'), '{');
  ok(await made.H('status'));
  refused(await made.H('push', 'repo'), 'bad-config');
  writeFileSync(join(made.state, 'push/repo.json'), '{');
  made.configure();
  assert.match(await made.line(), /the first push is not made/);
  assert.deepEqual(made.network(), []);
});

test('nominal: runs land and leave by a live wait, however slow the remote; work that waits for its acceptance does not leave', async (t) => {
  const plans = { 'p.md': planText(), 'q.md': planText('other'), 'r.md': planText('third', { acceptance: 'yes' }), '.gitleaks.toml': OWN };
  const forge = falseForge();
  removeAtEnd(t, forge.root);
  const scanner = falseScanner(t);
  const { PATH } = process.env;
  process.env.PATH = `${forge.bin}:${scanner.env.PATH}`;
  t.after(() => (process.env.PATH = PATH));
  const project = await startProject(t, plans);
  const { H, O, git, state, harness } = project;
  const file = pushFile(state);
  git('remote', 'add', 'origin', forge.bare);
  const pushes = () => forge.calls('git').filter((call) => / push /.test(call)).length;
  const work = (address) => ({ [`src/${address}.mjs`]: '', [`test/${address}.test.mjs`]: testFile(address) });
  const land = async (address) => {
    ok(await project.integrate(address));
    ok(await project.report({}, address));
    await harness(address).endTurn();
  };
  // What is left for O is done, then its `wait` lives until `check` is true.
  const waits = async (what, check) => {
    const open = (await project.rows('notice')).filter(({ handled, recipient }) => !handled && ['S0', 'S1'].includes(recipient));
    for (const { id } of open) ok(await O.jorch('ack', String(id)));
    const waiting = project.as({ JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' })('wait');
    waiting.catch(() => {});
    await until(what, check);
    waiting.child.kill('SIGKILL');
  };
  const holdsAll = () => forge.tip() === git('rev-parse', 'dev') && file.read().began === undefined;
  // Without the setting, as before.
  await project.launch();
  await project.ready(work('S2'), 'S2');
  await land('S2');
  assert.deepEqual([pushes(), scanner.calls(), existsSync(join(state, 'push'))], [0, [], false]);
  writeFileSync(join(state, 'config.json'), JSON.stringify({ push: { repo: { remote: 'origin', address: forge.bare, forge: 'none' } } }));
  ok(await H('push', 'repo', '--first'));
  assert.ok(holdsAll());

  // The remote takes its time: a merge, a report and a closure do not.
  const [reached, freed] = ['reached', 'freed'].map((name) => join(forge.root, name));
  forge.on('git', `case " $* " in *' push '*) touch '${reached}'; n=0; while [ ! -f '${freed}' ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done;; esac`);
  await project.launch('q.md', 'other');
  await project.ready(work('S3'), 'S3');
  await land('S3');
  await waits('the sending', () => existsSync(reached));
  await project.launch('r.md', 'third');
  await project.ready(work('S4'), 'S4');
  refused(await project.integrate('S4'), 'not-accepted');
  ok(await O.jorch('close', 'S3'));
  assert.deepEqual([project.left('S3').folder, typeof file.read().began, pushes()], [false, 'number', 2], 'closed, and the push goes on');
  writeFileSync(freed, '');
  await until('the end of the push', holdsAll);
  let looks = 0;
  await waits('some looks of a wait', async () => (await pause(100), ++looks > 30));
  assert.equal(pushes(), 2, 'nothing to push before the yes');
  await project.gate(harness('S4'), 'Accept it (Recommended)', 'acceptance', '--file', project.text('Open the page.'));
  await land('S4');
  await waits('the last push', holdsAll);
  assert.equal(pushes(), 3);
  assert.deepEqual((await project.rows('report')).map(({ precheck }) => precheck), ['OK', 'OK', 'OK']);
  const merges = (await project.rows('integration')).filter((row) => row.state === 'integrated').map((row) => row.merge);
  assert.equal(merges.length, 3);
  for (const merge of merges) forge.inRemote('merge-base', '--is-ancestor', merge, 'dev');
  assert.match(ok(await H('status')).stdout, /^push repo: pushed, nothing is left here only; CI never read: config\.json gives the forge "none"$/m);
});

// ---- What the reviews of the scan and of the push left open ----

test('a temporary folder that runs no script: after a conflict where nothing is found, the push is refused scan-failed', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  const { forge, git } = made;
  const at = forge.tip();
  git('checkout', '-q', '--detach', 'dev');
  const tree = (text) => {
    writeFileSync(join(made.repo, 'a.txt'), text);
    git('add', '-A');
    return git('write-tree');
  };
  const on = (text, ...parents) => git('commit-tree', tree(text), ...parents.flatMap((one) => ['-p', one]), '-m', text);
  const [mine, theirs] = [on('mine\n', at), on('theirs\n', at)];
  git('branch', '-f', 'dev', on('both\n', mine, theirs));
  git('reset', '-q', '--hard');
  git('checkout', '-q', 'main');
  refused(await made.as()('push', 'repo', '--apart', NOEXEC), 'scan-failed', /runs no script, .* Set TMPDIR to a folder that runs scripts$/m);
  assert.deepEqual([forge.tip(), made.pushes()], [at, []]);
  assert.equal(made.file.read().why.code, 'scan-failed');
});

test('the page of the former project is not given once the folder, the trunk, the address or the forge has changed', async (t) => {
  const page = `https://${HOSTS.gitlab}/acme/widget`;
  // The page of the project is given while the CI is not read yet: what was read of it is taken out of the file.
  const pushed = async () => {
    const made = setUp(t, { forge: 'gitlab' });
    made.merge();
    await made.begin();
    made.file.write({ ...made.file.read(), ci: undefined });
    assert.match(await made.line(), new RegExp(`; CI not read yet: ${page}$`));
    return made;
  };
  const gone = async (made) => assert.doesNotMatch(await made.line(), /acme\/widget/);
  const other = SSH.gitlab.replace('widget', 'right');
  const move = (made, address) => {
    made.git('remote', 'set-url', 'origin', address);
    made.configure({ repo: { ...made.setting, address } });
  };
  await t.test('the folder: the file is about the one that the repository has left', async () => {
    const made = await pushed();
    made.file.write({ ...made.file.read(), folder: join(made.root, 'former') });
    await gone(made);
  });
  await t.test('the trunk', async () => {
    const made = await pushed();
    made.git('branch', 'next', 'dev');
    made.fixture("UPDATE repo SET trunk = 'next'");
    await gone(made);
  });
  await t.test('the address, nothing pushed yet', async () => {
    const made = await pushed();
    move(made, other);
    await gone(made);
  });
  await t.test('the address of a project whose trunk is up to date: the forge is not asked', async () => {
    const made = await pushed();
    move(made, other);
    made.forge.forget();
    ok(await made.H('push', 'repo', '--first'));
    const asked = made.forge.calls('forge').filter((call) => !call.includes('/pipelines?')); // the CI of the new one is read
    assert.deepEqual([made.pushes(), asked], [[], []]);
    assert.equal(made.file.read().page, undefined);
    await gone(made);
  });
  await t.test('the forge, changed to none', async () => {
    const made = await pushed();
    made.configure({ repo: { ...made.setting, forge: 'none' } });
    await gone(made);
    ok(await made.due());
    await gone(made);
    ok(await made.H('push', 'repo'));
    assert.equal(made.file.read().page, undefined, 'nor kept by a success');
    await gone(made);
  });
});

test('what only the human can settle stays theirs while the remote is silent, acknowledged or not, until its cause is over', async (t) => {
  const made = setUp(t);
  const { forge, file, due, notices } = made;
  made.merge();
  await made.begin();
  const { commit } = file.read();
  made.merge();
  ok(await due());
  forge.inRemote('update-ref', 'refs/heads/dev', commit);
  made.merge();
  refused(await due(), 'taken-off');
  const [before] = await made.human();
  assert.match(before.text, /^taken-off: /);
  forge.away();
  const silent = async () => {
    refused(await due(), 'no-answer');
    assert.deepEqual((await made.human()).map(({ text, since }) => [text, since]), [[before.text, null]]);
  };
  await silent();
  assert.deepEqual(notices().map(({ handled }) => handled), [0]);
  ok(await made.O('ack', String(notices()[0].id)));
  await silent();
  // A silence that has lasted is told, and takes nothing from the human.
  file.later(31 * MINUTE);
  await silent();
  assert.equal(notices().length, 2);
  // A file of a former version, where no code stands beside the reason told: read as it was, and completed by the next silence.
  const { why: { toldCode, ...why }, ...kept } = file.read();
  assert.equal(toldCode, 'taken-off');
  file.write({ ...kept, why: { ...why, code: 'taken-off', text: why.told, silent: false } });
  await silent();
  file.write({ ...kept, why });
  assert.deepEqual(await made.human(), []);
  forge.back();
  ok(await made.H('push', 'repo'));
  assert.deepEqual(await made.human(), []);
});

test('an unexpected error of the call of the human that only shows is for them alone; the same in another push is kept and told', async (t) => {
  const made = setUp(t);
  made.merge();
  // The empty tree, which a range with nothing on the remote begins at, cannot be written.
  const words = `fatal: unable to reach https://someone:sesame@example.com/acme`;
  writeFileSync(join(made.root, 'words'), `${words}\n`);
  made.forge.on('git', `case " $* " in *' hash-object '*) cat '${join(made.root, 'words')}' >&2; exit 128;; esac`);
  const shown = await made.H('push', 'repo');
  refused(shown, 'push-failed', /unable to reach https:\/\/example\.com\/acme/);
  assert.equal(shown.stderr.trim().split('\n').length, 1, `no stack: ${shown.stderr}`);
  assert.doesNotMatch(shown.stderr, /sesame|someone/);
  assert.deepEqual([made.file.read(), made.notices()], [{}, []]);

  refused(await made.H('push', 'repo', '--first'), 'push-failed', /unable to reach/);
  assert.equal(made.file.read().why.code, 'push-failed');
  assert.equal(made.notices().length, 1);
});

test('the call that only shows, when it cannot start, records nothing either', async (t) => {
  const made = setUp(t);
  made.merge();
  const adapters = join(made.root, 'adapters.mjs');
  const fakeModule = new URL('./helpers/fake-harness.mjs', import.meta.url).href;
  const script = 'echo "no bus at https://someone:sesame@example.com" >&2; exit 1';
  writeFileSync(adapters, `export * from ${JSON.stringify(fakeModule)};\nexport const apart = () => ['sh', '-c', ${JSON.stringify(script)}];\n`);
  const { code, stderr } = await made.H('push', 'repo', { JORCH_ADAPTERS: adapters });
  assert.equal(code, 3, stderr);
  assert.match(stderr, /^refused: no-start: the push of repo could not start: no bus at https:\/\/example\.com$/m);
  assert.doesNotMatch(stderr, /sesame|someone/, 'nor in the words as they come');
  assert.deepEqual([made.file.read(), made.notices()], [null, []]);

  // Each line is cleaned by itself: a port is no beginning of a credential that ends on the next line.
  const two = 'echo "no bus at https://a.example.com:1" >&2; echo "ask root@host" >&2; exit 1';
  writeFileSync(adapters, `export * from ${JSON.stringify(fakeModule)};\nexport const apart = () => ['sh', '-c', ${JSON.stringify(two)}];\n`);
  assert.match((await made.H('push', 'repo', { JORCH_ADAPTERS: adapters })).stderr, /^no bus at https:\/\/a\.example\.com:1\nask root@host\n/);
  writeFileSync(adapters, `export * from ${JSON.stringify(fakeModule)};\nexport const apart = () => ['sh', '-c', ${JSON.stringify(script)}];\n`);

  // Any other call records it, before the first push and after.
  const env = { JORCH_ADAPTERS: adapters };
  const recorded = async (who, call) => {
    assert.match((await call()).stderr, /^refused: no-start: /m, who);
    assert.equal(made.file.read()?.why?.code, 'no-start', who);
    rmSync(made.file.file);
  };
  await recorded('--first', () => made.H('push', 'repo', '--first', env));
  await recorded('--due', () => made.due(env));
  await recorded('the orchestrator', () => made.O('push', 'repo', env));
  await made.begin();
  assert.match((await made.H('push', 'repo', env)).stderr, /^refused: no-start: /m);
  assert.equal(made.file.read().why.code, 'no-start', 'the human, once the first push is made');
});

test('the call that only shows gives no stack for an error of either half, outside the work itself', async (t) => {
  const made = setUp(t);
  made.merge();
  const only = async (words, more = {}) => {
    const { code, stderr } = await made.H('push', 'repo', more);
    assert.equal(code, 3, stderr);
    assert.match(stderr, words);
    assert.equal(stderr.trim().split('\n').length, 1, `no stack: ${stderr}`);
    assert.deepEqual(made.notices(), []);
  };
  ok(await made.H('push', 'repo'));
  const folder = join(made.state, 'push');
  // A folder stands where the file of the push goes: not even root can write it.
  const blocked = () => {
    rmSync(made.file.file, { recursive: true, force: true });
    mkdirSync(made.file.file, { recursive: true });
  };
  blocked();
  await only(/^refused: push-failed: EISDIR/);
  rmSync(folder, { recursive: true });
  writeFileSync(folder, '');
  await only(/^refused: push-failed: EEXIST/); // nor the folder be made
  rmSync(folder);
  const adapters = join(made.root, 'adapters.mjs');
  const fakeModule = new URL('./helpers/fake-harness.mjs', import.meta.url).href;
  const thrown = "() => { throw new Error('no bus at https://someone:sesame@example.com'); }";
  writeFileSync(adapters, `export * from ${JSON.stringify(fakeModule)};\nexport const apart = ${thrown};\n`);
  await only(/^refused: push-failed: no bus at https:\/\/example\.com$/m, { JORCH_ADAPTERS: adapters });

  // Any other call is not made a refusal: it fails as before.
  blocked();
  const { code, stderr } = await made.H('push', 'repo', '--first');
  assert.equal(code, 1, stderr);
  assert.match(stderr, /EISDIR[^]*\n +at /);
});

// What a former try has told, as it stands in the file when the next one meets a silence.
const toldBefore = (file, code, kept = file.read()) =>
  file.write({ ...kept, why: { code, text: 'x', since: Date.now(), told: 'x', toldCode: code, silent: false } });

test('a silence ends what its own try has checked again, and keeps the rest', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  const { forge, file, git } = made;
  made.merge();
  await made.begin();
  const first = made.dev();
  made.merge();
  ok(await made.due());
  made.merge();
  const good = file.read();
  const stays = async (codes, call, kept = good) => {
    const found = [];
    for (const code of codes) {
      toldBefore(file, code, kept);
      refused(await call(), 'no-answer');
      found.push([code, (await made.human()).some(({ text }) => text === `${code}: x`)]);
    }
    return found;
  };
  const all = ['bad-config', 'same-address', 'first-push', 'rewritten', 'other-address', 'no-branch', 'taken-off', 'no-access',
    'no-scanner', 'no-command', 'signed-out', 'not-private'];
  const but = (...kept) => all.map((code) => [code, kept.includes(code)]);

  forge.away();
  assert.deepEqual(await stays(all, made.due), but('no-branch', 'taken-off', 'no-access', 'signed-out', 'not-private'));
  // Without the scanner and the command of the forge, on a machine that has only what a push runs besides them.
  const bin = join(made.root, 'bare-bin');
  mkdirSync(bin);
  for (const name of ['sh', 'env', 'tr', 'setsid', 'flock', 'git-upload-pack']) {
    symlinkSync(execFileSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(), join(bin, name));
  }
  for (const name of ['git', 'ssh']) symlinkSync(join(forge.bin, name), join(bin, name));
  assert.deepEqual(await stays(['no-scanner', 'no-command'], () => made.due({ PATH: bin })), [['no-scanner', true], ['no-command', true]]);
  forge.back();
  forge.answers('offline');
  assert.deepEqual(await stays(all, made.due), but('signed-out', 'not-private'));
  forge.answers('private');
  made.hook(`mv '${forge.bare}' '${forge.bare}.away'; exit 1`); // the push goes, and what became of it is not seen
  for (const code of ['signed-out', 'not-private', 'no-command']) {
    assert.deepEqual(await stays([code], made.due), [[code, false]]);
    forge.back();
  }
  git('config', '--unset', 'core.hooksPath');

  // Where the check was not passed, the reason stays.
  forge.answers('offline');
  forge.inRemote('update-ref', '-d', 'refs/heads/dev');
  assert.deepEqual(await stays(['no-branch'], () => made.H('push', 'repo', '--first')), [['no-branch', true]]);
  forge.inRemote('update-ref', 'refs/heads/dev', first);
  assert.deepEqual(await stays(['taken-off'], () => made.H('push', 'repo')), [['taken-off', true]]);
  // The trunk no longer has what was seen there: nothing is taken off any more.
  const dev = made.dev();
  made.merge({ on: first });
  assert.deepEqual(await stays(['taken-off'], () => made.H('push', 'repo')), [['taken-off', false]]);
  git('branch', '-f', 'dev', dev);
  forge.away();
  const { commit, address, ...never } = good;
  assert.deepEqual(await stays(['first-push'], () => made.H('push', 'repo', '--first'), never), [['first-push', true]]);
  // A landed merge that the trunk has lost, the older ones being sent; then one that is not sent yet, which T sends.
  git('branch', '-f', 'dev', good.head);
  assert.deepEqual(await stays(['rewritten'], () => made.H('push', 'repo')), [['rewritten', true]]);
  made.merge({ on: good.head });
  assert.deepEqual(await stays(['rewritten'], made.due), [['rewritten', false]]);
});

test('a wrong address, a missing branch and a changed address: a silence that follows gives none of them back', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  const { forge, file, git, due, setting } = made;
  made.merge();
  await made.begin();
  const { commit } = file.read();
  made.merge();

  git('remote', 'set-url', 'origin', '/elsewhere.git');
  refused(await due(), 'other-address');
  git('remote', 'set-url', 'origin', setting.address);
  forge.away();
  refused(await due(), 'no-answer');
  assert.deepEqual(await made.human(), []);
  forge.back();

  forge.inRemote('update-ref', '-d', 'refs/heads/dev');
  refused(await due(), 'no-branch');
  forge.inRemote('update-ref', 'refs/heads/dev', commit);
  forge.answers('offline');
  refused(await due(), 'no-answer');
  assert.deepEqual(await made.human(), []);
  forge.answers('private');

  forge.inRemote('update-ref', '-d', 'refs/heads/dev');
  refused(await due(), 'no-branch');
  forge.away();
  refused(await due(), 'no-answer');
  const human = async () => (await made.human()).map(({ text }) => text.split(':')[0]);
  assert.deepEqual(await human(), ['no-branch']);
  const kept = file.read();
  const other = SSH.gitlab.replace('widget', 'right');
  git('remote', 'set-url', 'origin', other);
  made.configure({ repo: { ...setting, address: other } });
  assert.deepEqual(await human(), ['first-push']);
  refused(await made.H('push', 'repo', '--first'), 'no-answer');
  assert.deepEqual(await human(), ['first-push']);
  // What is told at the new address, before its first push, is its own: the file is still about the former one.
  forge.back();
  forge.answers('signed-out', ANSWERS.gitlab['signed-out']); // nothing is recorded of that project
  assert.match((await made.H('push', 'repo', '--first')).stderr, /^refused: signed-out: /m); // after a warning on the rules
  forge.answers('offline');
  assert.match((await made.H('push', 'repo', '--first')).stderr, /^refused: no-answer: /m); // after a warning on the rules
  assert.deepEqual(await human(), ['signed-out']);
  forge.answers('private');
  forge.away();
  // A file of a former version says nothing of the address of its reason: it is the one of the file.
  const { toldFor, ...why } = kept.why;
  assert.equal(toldFor.address, setting.address);
  file.write({ ...kept, why: { ...why, code: 'no-branch', silent: false } });
  refused(await made.H('push', 'repo', '--first'), 'no-answer');
  assert.deepEqual(await human(), ['first-push']);
});

test('signed out of the forge stays while it is silent, at an address that holds a credential, which no file repeats', async (t) => {
  const address = 'https://someone:sesame@gitlab.example.com/acme/widget.git';
  const made = setUp(t, { forge: 'gitlab', address });
  made.forge.https(address);
  made.merge();
  await made.begin();
  made.merge();
  made.forge.answers('signed-out');
  refused(await made.due(), 'signed-out');
  made.forge.answers('offline');
  refused(await made.due(), 'no-answer');
  assert.match((await made.human())[0]?.text ?? '', /^signed-out: /);
  assert.doesNotMatch(JSON.stringify(made.file.read()), /sesame/);
});

test('a rewriting that would send the files of Git LFS elsewhere stays while the remote is silent', async (t) => {
  const address = 'https://gitlab.example.com/acme/widget.git';
  const lfs = { '.gitattributes': '*.png filter=lfs\n' };
  for (const [name, who] of [['the newest merge alone, which T would send', 'due'], ['the head alone, which the human would send', 'H']]) {
    await t.test(name, async (t) => {
      const made = setUp(t, { forge: 'gitlab', address });
      const { forge, git } = made;
      forge.https(address);
      made.merge();
      await made.begin();
      git('config', 'url.https://files.example.org/.insteadOf', `${address}/info`);
      const call = () => (who === 'due' ? made.due() : made.H('push', 'repo'));
      if (who === 'due') {
        made.merge({ files: lfs });
        git('checkout', '-q', 'dev');
        git('rm', '-q', '.gitattributes');
        git('commit', '-q', '-m', 'without');
        git('checkout', '-q', 'main');
      } else {
        made.merge();
        git('checkout', '-q', 'dev');
        made.commit(lfs, 'with');
        git('checkout', '-q', 'main');
      }
      refused(await call(), 'other-address', /Git LFS/);
      forge.away();
      refused(await call(), 'no-answer');
      assert.match((await made.human())[0]?.text ?? '', /^other-address: .*Git LFS/);
    });
  }
});

test('a live wait goes on with a config.json that is not JSON, and still delivers an item', async (t) => {
  const made = setUp(t);
  writeFileSync(join(made.state, 'config.json'), '{ "push": ');
  const waiting = made.O('wait');
  await until('the wait', () => made.registry.get("SELECT listener FROM session WHERE address = 'S1'").listener);
  await pause(2500); // two looks
  assert.equal(waiting.child.exitCode, null, 'it goes on');
  const { lastInsertRowid: id } = made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES ('S0', 'sent-back', 'S2', 'do it')");
  assert.match(ok(await waiting).stdout, new RegExp(`notice ${id}: `));
});

test('a trunk that is not on the remote: the exceptions are those of the commit last seen, and the main branch is brought', async (t) => {
  const made = setUp(t);
  const { forge, git } = made;
  made.merge();
  await made.begin();
  made.commit({ '.gitleaks.toml': excusing('token.txt') }, 'except');
  ok(await made.H('push', 'repo'));
  // The main branch of the remote: it holds a secret of this repository, not the exception, and ends on a commit that is not here.
  git('checkout', '-q', '--detach', 'main');
  git('checkout', '-q', 'dev', '--', 'a.txt', '.gitleaks.toml');
  writeFileSync(join(made.repo, '.gitleaks.toml'), OWN);
  writeFileSync(join(made.repo, 'other.txt'), `${planted()}\n`);
  git('add', '-A');
  git('commit', '-q', '-m', 'aside');
  const aside = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  execFileSync(forge.real, ['-C', made.repo, 'push', '-q', forge.bare, `${aside}:refs/heads/main`], { env: cleanEnv() });
  const main = made.onRemote(aside, 'theirs.txt', 'main');
  git('checkout', '-q', 'dev');
  git('merge', '-q', '--no-ff', '-X', 'ours', '-m', 'aside', aside);
  git('checkout', '-q', 'main');
  const head = made.commit({ 'token.txt': `${planted()}\n` }, 'token');
  forge.inRemote('update-ref', '-d', 'refs/heads/dev');
  assert.throws(() => git('cat-file', '-e', main));
  ok(await made.H('push', 'repo', '--first'));
  assert.equal(forge.tip(), head);
  git('cat-file', '-e', main);
});

// What `human` of the status says, each by its code alone.
const codes = async (made) => (await made.human()).filter(({ about }) => about === 'repo').map(({ text }) => text.split(':')[0]);
// A reason that only the human can settle, then a silence of the remote: it is still theirs.
const silenced = async (made, code, call = made.due, next = call) => {
  refused(await call(), code);
  made.forge.away();
  refused(await next(), 'no-answer');
  assert.deepEqual(await codes(made), [code]);
};

test('a commit taken off here too ends taken-off during a silence, before any try and after one', async (t) => {
  const made = setUp(t);
  const { forge, file, git, due } = made;
  made.merge();
  await made.begin();
  const { commit } = file.read();
  made.merge();
  ok(await due());
  forge.inRemote('update-ref', 'refs/heads/dev', commit);
  const dev = made.merge();
  await silenced(made, 'taken-off');
  git('branch', '-f', 'dev', commit);
  assert.deepEqual(await codes(made), []);
  refused(await made.H('push', 'repo'), 'no-answer');
  assert.deepEqual(await codes(made), []);
  git('branch', '-f', 'dev', dev);
  assert.deepEqual(await codes(made), ['taken-off'], 'given back to the trunk');
  git('branch', '-D', 'dev');
  assert.deepEqual(await codes(made), ['taken-off'], 'what a trunk that cannot be read has, nothing says');
});

test('a forge that is no longer asked, or another one, ends what the former one said, during a silence', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  const { forge, file, setting } = made;
  made.merge();
  await made.begin();
  made.merge();
  const ask = (name) => made.configure({ repo: { ...setting, forge: name } });
  forge.answers('signed-out');
  await silenced(made, 'signed-out');
  const kept = file.read();
  ask('github');
  assert.deepEqual(await codes(made), []);
  ask('none');
  assert.deepEqual(await codes(made), []);
  // A file of a former version names no forge: none that is asked says enough.
  const { toldCode, toldFor, ...why } = kept.why;
  assert.equal(toldFor.forge, 'gitlab');
  for (const code of ['signed-out', 'not-private', 'no-command']) {
    ask('gitlab');
    file.write({ ...kept, why: { ...why, toldCode: code, silent: false } });
    assert.deepEqual(await codes(made), [code]);
    ask('none');
    assert.deepEqual(await codes(made), [], code);
  }
});

test('a changed trunk or folder ends what was said of the former one, during a silence and the tries that follow', async (t) => {
  const made = setUp(t);
  const { forge, file, git } = made;
  made.merge();
  await made.begin();
  made.merge();
  forge.inRemote('update-ref', '-d', 'refs/heads/dev');
  await silenced(made, 'no-branch');
  made.configure({ repo: { ...made.setting, forge: 'github' } });
  assert.deepEqual(await codes(made), ['no-branch'], 'a forge has no part in it');
  made.configure();
  const kept = file.read();
  const folder = join(made.root, 'former'); // as after a move of the repository
  file.write({ ...kept, folder, why: { ...kept.why, toldFor: { ...kept.why.toldFor, folder } } });
  assert.deepEqual(await codes(made), ['first-push']);
  file.write(kept);
  git('branch', 'next', 'dev');
  made.fixture("UPDATE repo SET trunk = 'next'");
  assert.deepEqual(await codes(made), ['first-push']);
  refused(await made.H('push', 'repo', '--first'), 'no-answer');
  assert.deepEqual(await codes(made), ['first-push']);
});

test('a setting of git put right ends other-address during a silence, before any try', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  made.merge();
  made.git('remote', 'set-url', 'origin', '/elsewhere.git');
  refused(await made.due(), 'other-address');
  // A file of a former version, completed by a silence that no try of this version can give with the wrong address.
  const kept = made.file.read();
  made.file.write({ ...kept, why: { ...kept.why, code: 'no-answer', toldCode: 'other-address' } });
  assert.deepEqual(await codes(made), ['other-address']);
  made.git('remote', 'set-url', 'origin', made.setting.address);
  assert.deepEqual(await codes(made), []);
});

test('a trunk that has its merges again ends rewritten during a silence, before any try', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  const { commit } = made.file.read();
  made.merge();
  ok(await made.due());
  made.merge();
  const dev = made.dev();
  made.git('branch', '-f', 'dev', commit);
  await silenced(made, 'rewritten', made.due, () => made.H('push', 'repo'));
  made.git('branch', '-f', 'dev', dev);
  assert.deepEqual(await codes(made), []);
  // A merge that was recorded and never landed is not one that the trunk has lost.
  made.forge.back();
  ok(await made.H('push', 'repo'));
  made.merge({ plan: 2, state: 'prepared' });
  made.git('branch', '-f', 'dev', dev);
  ok(await made.due());
});

test('the repository that had the project first, out of the setting, ends same-address during a silence', async (t) => {
  const made = setUp(t);
  made.merge();
  await made.begin();
  made.merge();
  made.fixture("INSERT INTO repo (rowid, path, trunk, label) VALUES (0, ?, 'dev', 'older')", join(made.root, 'older'));
  made.configure({ repo: made.setting, older: made.setting });
  refused(await made.due(), 'same-address');
  const kept = made.file.read();
  made.file.write({ ...kept, why: { ...kept.why, code: 'no-answer', toldCode: 'same-address' } });
  assert.deepEqual(await codes(made), ['same-address']);
  made.configure();
  assert.deepEqual(await codes(made), []);
});

test('an address that suits, or no forge to suit, ends bad-config during a silence', async (t) => {
  const address = 'http://gitlab.example.com/acme/widget.git';
  const made = setUp(t, { forge: 'gitlab', address });
  made.merge();
  refused(await made.H('push', 'repo', '--first'), 'bad-config');
  const kept = made.file.read();
  made.file.write({ ...kept, why: { ...kept.why, code: 'no-answer', toldCode: 'bad-config' } });
  assert.deepEqual(await codes(made), ['bad-config']);
  made.configure({ repo: { ...made.setting, forge: 'none' } });
  assert.deepEqual(await codes(made), ['first-push']);
});

test('what a silent try sees at another project ends nothing of this one', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  const { forge, file, git, setting } = made;
  made.merge();
  await made.begin();
  const { commit } = file.read();
  made.merge();
  forge.inRemote('update-ref', '-d', 'refs/heads/dev');
  await silenced(made, 'no-branch');
  forge.back();
  forge.inRemote('update-ref', 'refs/heads/dev', commit);
  const other = SSH.gitlab.replace('widget', 'right');
  git('remote', 'set-url', 'origin', other);
  made.configure({ repo: { ...setting, address: other } });
  forge.answers('offline'); // the branch is seen there, then the forge is silent
  assert.match((await made.H('push', 'repo', '--first')).stderr, /^refused: no-answer: /m);
  git('remote', 'set-url', 'origin', setting.address);
  made.configure();
  assert.deepEqual(await codes(made), ['no-branch']);
});

// ---- A talk that lands ----

test('the merge of a talk leaves like that of a run: the push sends the newest merge, whoever asked it', async (t) => {
  const made = setUp(t);
  const { H, due, forge, fixture, repo, git } = made;
  made.merge();
  ok(await H('push', 'repo', '--first'));
  fixture(`INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES ('S4', 'CHAT', ?, 'talk', 'active', 1, ?, 0, ?, 'manual')`, repo, identity(), Date.now());
  const on = git('rev-parse', 'dev');
  const head = made.commit({ 'art.txt': 'x\n' }, 'art');
  const merge = git('commit-tree', `${head}^{tree}`, '-p', on, '-p', head, '-m', 'Merge session S4');
  git('branch', '-f', 'dev', merge);
  fixture(`INSERT INTO integration (session, state, head, expected, "merge") VALUES ('S4', 'integrated', ?, ?, ?)`, head, on, merge);
  assert.equal(ok(await due()).stdout, `repo: the remote holds ${merge}, 2 commits were sent\n`);
  assert.equal(forge.tip(), merge);
});

test('whether the trunk leaves is said as it is: no setting, unreadable, before the first push, held, failed, or leaving', async (t) => {
  const made = setUp(t);
  const { H, state, setting, registry, repo, file, forge } = made;
  const row = registry.get('SELECT * FROM repo WHERE path = ?', repo);
  const said = () => whereItGoes(registry, state, row);
  const to = forge.bare;
  const first = `Then dev stays on this machine: its first push to ${to} has not been made. You make it: jorch push repo, then jorch push repo --first.`;
  assert.equal(said(), first);
  made.merge();
  ok(await H('push', 'repo', '--first'));
  assert.equal(said(), `Then dev leaves for ${to}.`);
  const lift = made.instruct({ blocks: 'push' });
  assert.match(said(), new RegExp(`^Then dev stays on this machine for now, instruction I\\d+ blocks every push: "nothing leaves tonight"\\. It is to go to ${to}\\.$`));
  lift();
  file.write({ ...file.read(), why: { code: 'no-access' } });
  assert.equal(said(), `Then dev is to leave for ${to}, where the last try failed (no-access): jorch status says more.`);
  made.configure({});
  assert.equal(said(), 'Then dev stays on this machine: jorch does not push this repository. To have it do so: docs/getting-started.md, "The push of the trunk"');
  const guide = readFileSync(new URL('../docs/getting-started.md', import.meta.url), 'utf8');
  assert.match(guide, /^## The push of the trunk$/m); // the part that it names
  made.configure({ repo: { remote: 'origin' } });
  assert.match(said(), /^Whether dev then leaves this machine cannot be said: push in \S+config\.json must give /);
  writeFileSync(join(state, 'config.json'), '{');
  assert.match(said(), /^Whether dev then leaves this machine cannot be said: \S+config\.json cannot be read/);
  made.configure({ repo: { ...setting, forge: 'gitlab', address: 'http://gitlab.example.com/a/b.git' } });
  assert.match(said(), /cannot be said: .* is neither ssh nor https/);
  // No credential is shown.
  made.configure({ repo: { ...setting, address: 'https://me:secret@example.com/a.git' } });
  assert.equal(said(), 'Then dev stays on this machine: its first push to https://example.com/a.git has not been made. You make it: jorch push repo, then jorch push repo --first.');
});
