// The human is taken to the window of what they open, from a terminal of theirs only, and `jorch resume` alone brings the
// orchestrator back. `script` is the terminal; the harness is the fake one, whose `show` only says which window it would show.
import { ok, refused, startProject, until } from '../helpers/e2e.mjs';
import { CLI, PROJECT, makeRepo, run, seed } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { shellQuote } from '../../src/config.mjs';

const O1 = { JORCH_SESSION: 'S1', JORCH_ATTEMPT: '1' };
const REPLACE = (repo) => ['start', repo, '--permission-mode', 'manual', '--replace'];
const warning = (address) => `warning: tmux has failed to show the window of ${address}: jorch show ${address}\n`;
const runs = (address) => `${address} runs already. See its window with: jorch show ${address}\n`;

// `jorch` with a terminal for its input and output, but for what `redirect` takes from it. Both its streams are read in `said`, in
// the order of their writing. The input is finite: `script` keeps all that it reads. `env`: more variables.
async function terminal(project, words, { redirect = '', env = {} } = {}) {
  const command = [process.execPath, CLI, ...words].map(shellQuote).join(' ') + redirect;
  const all = { JORCH_STATE_DIR: join(project.root, 'state'), JORCH_ADAPTERS: project.adapters, ...env };
  const options = { cwd: project.repo, env: all };
  const { code, stdout } = await run('timeout', ['60', 'script', '-qec', command, '/dev/null'], options);
  return { code, said: stdout.replaceAll('\r\n', '\n') };
}
const windows = (said) => [...said.matchAll(/^window of (\S+)$/gm)].map((found) => found[1]);
// Adapters whose `show` does `body`, with the rest of those of the project.
function showing(project, body) {
  const file = join(project.root, `show-${body.length}.mjs`);
  const points = JSON.stringify(pathToFileURL(project.adapters).href);
  const config = JSON.stringify(new URL('../../src/config.mjs', import.meta.url).href);
  const own = `export const show = (registry, session) => { ${body} };`;
  writeFileSync(file, `export * from ${points};\nimport { refuse } from ${config};\n${own}\n`);
  return { JORCH_ADAPTERS: file };
}
const NO_WINDOW = "refuse('no-window', `tmux cannot show ${session.address}`);";
const stopped = (child) => until('the command stops', () => readFileSync(`/proc/${child.pid}/stat`, 'utf8').split(') ')[1][0] === 'T');
// From one orchestrator to the next, up to before or after its transfer.
async function hand(project, from) {
  ok(await project.harness(from).jorch('handover', '--note', project.text('x')));
  await project.harness(from).endTurn();
}
const talk = async (project, name) => /^(S\d+) is a talk/.exec(ok(await project.H('talk', name)).stdout)[1];
const orchestrator = async (project) => (await project.rows('lease')).find(({ state }) => state === 'active')?.session;
const starts = (project) => project.fake.runs().length;

test('start, resume, reopen, talk and frame take the human to the window from their terminal only, and after their text', async (t) => {
  const documents = JSON.stringify({ ...PROJECT, documents: ['docs/**'] });
  const project = await startProject(t, { 'jorch.json': documents });
  const { repo } = project;
  // Each makes what its command needs, and returns the words and the text that the command says, the address apart.
  let count = 0;
  const cases = {
    start: async () => [REPLACE(repo), /^(S\d+) is the orchestrator\. See it with: no window to look at\n/],
    talk: async () => [['talk', `T${++count}`], /^(S\d+) is a talk\. See it with: no window to look at\n/],
    frame: async () => [['frame', `F${++count}`, 'a need'], /^(S\d+) is a framing\. See it with: no window to look at\n/],
    resume: async () => {
      const address = await talk(project, `R${++count}`);
      await project.dies(address);
      return [['resume', address], /^(S\d+) goes on\. See it with: no window to look at\n/];
    },
    reopen: async () => {
      const address = await talk(project, `C${++count}`);
      ok(await project.H('abandon', address));
      return [['reopen', address], /^(S\d+) is reopened\. See it with: no window to look at\n/];
    },
  };
  for (const [verb, make] of Object.entries(cases)) {
    let [words, text] = await make();
    const seen = await terminal(project, words);
    const [, address] = text.exec(seen.said) ?? assert.fail(`${verb}: ${seen.said}`);
    const { attempt } = await project.session(address);
    assert.equal(seen.code, 0, seen.said);
    assert.match(seen.said, new RegExp(`\\nwindow of ${address}-${attempt}\\n$`), `${verb}: the window, last`);
    for (const redirect of [' | cat', ' </dev/null']) { // only the input is a terminal, then only the output
      [words, text] = await make();
      const half = await terminal(project, words, { redirect });
      assert.deepEqual([half.code, windows(half.said)], [0, []], `${verb}${redirect}: ${half.said}`);
      assert.match(half.said, text);
    }
    [words, text] = await make();
    const piped = ok(await project.H(...words));
    assert.match(piped.stdout, text);
    assert.deepEqual(windows(piped.stdout), [], `${verb} without a terminal`);
  }
});

test('a session that opens one is shown no window, even in a terminal, and nor is the human who launches or is refused', async (t) => {
  const project = await startProject(t);
  const { repo } = project;
  const address = await talk(project, 'ONE');
  await project.dies(address);
  // The one of the five that a session may run without a gate.
  const resumed = await terminal(project, ['resume', address], { env: O1 });
  assert.deepEqual([resumed.code, windows(resumed.said)], [0, []], resumed.said);
  assert.match(resumed.said, /^S2 goes on/);
  for (const words of [REPLACE(repo), ['talk', 'TWO'], ['frame', 'TWO', 'n'], ['reopen', 'S2']]) {
    const tried = await terminal(project, words, { env: O1 });
    assert.deepEqual([tried.code, windows(tried.said)], [3, []], tried.said);
  }
  const failed = await terminal(project, ['reopen', 'S2']); // the human, who is refused: it is not closed
  assert.deepEqual([failed.code, windows(failed.said)], [3, []]);
  assert.match(failed.said, /^refused: not-closed: /);
  await project.go();
  const launched = await terminal(project, ['launch', 'hello']);
  assert.deepEqual([launched.code, windows(launched.said)], [0, []], launched.said);
  assert.match(launched.said, /^S3 /);
});

test('the window comes after what is due is looked at, and one that cannot be shown is a warning, not a refusal', async (t) => {
  const project = await startProject(t);
  await talk(project, 'ONE');
  await project.dies('S2');
  // Nobody has run a command since: the notice of its interruption is written by the one that is run now.
  const count = "console.log(`notices ${registry.get(\"SELECT count(*) AS n FROM notice WHERE kind = 'interrupted'\").n}`);";
  const seen = await terminal(project, ['talk', 'TWO'], { env: showing(project, count) });
  assert.match(seen.said, /^S3 is a talk\. [^\n]+\nnotices 1\n$/);

  const failing = showing(project, NO_WINDOW);
  const warned = await terminal(project, ['talk', 'THREE'], { env: failing });
  assert.equal(warned.code, 0, warned.said);
  assert.equal(warned.said, `S4 is a talk. See it with: no window to look at\n${warning('S4')}`);
  assert.equal((await project.session('S4')).state, 'active');
  assert.ok(project.fake.groups().includes('S4-1'));
  const shown = await terminal(project, ['show', 'S4'], { env: failing });
  assert.deepEqual([shown.code, shown.said], [3, 'refused: no-window: tmux cannot show S4\n']);
});

test('jorch resume, alone or with S0, brings back the holder of the job as with its address, for the human only', async (t) => {
  const project = await startProject(t);
  const { O, H } = project;
  await talk(project, 'ONE');
  const stranger = project.as({ JORCH_SESSION: 'S2', JORCH_ATTEMPT: '1' });
  const asked = async () => {
    for (const words of [['resume'], ['resume', 'S0']]) {
      refused(await O.jorch(...words), 'human-only', /in a terminal: jorch resume S1$/m);
      refused(await stranger(...words), 'not-orchestrator', /S2 does not hold the lease/);
    }
  };
  await asked(); // while it runs
  assert.equal(starts(project), 2);
  await project.dies('S1');
  await project.as(O1)('resume').then((result) => refused(result, 'human-only'));
  refused(await stranger('resume', 'S0'), 'not-orchestrator');
  assert.equal(ok(await H('resume')).stdout, 'S1 goes on. See it with: no window to look at\n');
  await project.dies('S1');
  const seen = await terminal(project, ['resume', 'S0']);
  assert.equal(seen.said, 'S1 goes on. See it with: no window to look at\nwindow of S1-3\n');
  assert.deepEqual(project.startedIn('S1').map(({ attempt, resumed }) => [attempt, resumed]), [[1, false], [2, true], [3, true]]);
  // The refusals of the resume are its own.
  await project.dies('S1');
  project.fake.set({ start: 'die' });
  refused(await H('resume'), 'start-failed', /the harness of S1 has not reported its start/);
});

test('jorch resume on an orchestrator that is there starts nothing, takes the human to it, and needs none of the checks', async (t) => {
  const project = await startProject(t);
  const { H, O, fake } = project;
  const said = runs('S1');
  const there = async (window = 'S1-1') => {
    const before = starts(project);
    for (const words of [['resume'], ['resume', 'S0']]) assert.equal(ok(await H(...words)).stdout, said);
    const seen = await terminal(project, ['resume']);
    assert.deepEqual([seen.code, seen.said], [0, `${said}window of ${window}\n`]);
    assert.equal(starts(project), before);
    refused(await H('resume', 'S1'), 'not-interrupted', /it runs, is being started, or is over/);
  };
  await there();
  await O.permission(); // waiting
  assert.match(ok(await H('status')).stdout, /^S1 JORCH: active, waiting/m);
  await there();
  // Its key, the trust of its folder and the user manager are what a start asks for: nothing starts here.
  seed(project.registry(), (tx) => tx.run("UPDATE session SET key_file = ? WHERE address = 'S1'", join(project.root, 'gone')));
  for (const words of [['resume'], ['resume', 'S0']]) assert.equal(ok(await H(...words)).stdout, said);
  refused(await H('resume', 'S1'), 'no-key');
  seed(project.registry(), (tx) => tx.run("UPDATE session SET key_file = NULL WHERE address = 'S1'"));
  for (const code of ['not-trusted', 'no-user-manager']) {
    fake.set({ preflight: code });
    assert.equal(ok(await H('resume')).stdout, said);
  }
});

test('an orchestrator that is being started is there: no window yet is a warning', async (t) => {
  const project = await startProject(t);
  const { H, O, fake } = project;
  await O.die();
  await until('the end of S1', () => !fake.groups().length);
  fake.set({ hold: true });
  const first = H('resume', 'S1');
  await until('the reservation', async () => (await project.session('S1')).attempt === 2);
  const seen = await terminal(project, ['resume'], { env: showing(project, NO_WINDOW) });
  assert.deepEqual([seen.code, seen.said], [0, `${runs('S1')}${warning('S1')}`]);
  fake.set({});
  ok(await first);
  assert.equal(starts(project), 2);
});

test('resumed or replaced by another one meanwhile, the orchestrator is shown, not refused, to who named no session', async (t) => {
  const project = await startProject(t);
  const { H, fake } = project;
  const meanwhile = async (act) => {
    await project.dies(await orchestrator(project));
    const late = H('resume', { POINT: 'preflight:SIGSTOP' }); // it has seen the holder gone, and has written nothing
    await stopped(late.child).catch(async () => assert.fail(JSON.stringify(await late)));
    await act();
    late.child.kill('SIGCONT');
    return ok(await late).stdout;
  };
  assert.equal(await meanwhile(async () => ok(await H('resume', 'S1'))), runs('S1'));
  assert.deepEqual(project.startedIn('S1').map(({ attempt }) => attempt), [1, 2]);
  const relieved = await meanwhile(async () => {
    ok(await H('resume', 'S1'));
    await hand(project, 'S1');
    ok(await project.harness('S2').jorch('takeover'));
  });
  assert.equal(relieved, runs('S2'));
  const replaced = await meanwhile(async () => ok(await H('start', project.repo, '--permission-mode', 'manual', '--replace')));
  assert.equal(replaced, runs('S3'));
  assert.equal(fake.runs().filter(({ address }) => address === 'S3').length, 1);
});

test('around a handover, the job is with its holder: the outgoing one up to its transfer, then the new one, alive or gone', async (t) => {
  const project = await startProject(t);
  const { H, O } = project;
  await hand(project, 'S1');
  const incoming = project.harness('S2');
  assert.equal(ok(await H('resume')).stdout, runs('S1'));
  refused(await incoming.jorch('resume'), 'not-yet');
  refused(await O.jorch('resume'), 'human-only');
  ok(await incoming.jorch('takeover'));
  assert.equal(ok(await H('resume', 'S0')).stdout, runs('S2'));
  refused(await O.jorch('resume'), 'relieved');
  refused(await incoming.jorch('resume'), 'human-only');
  await project.dies('S2');
  refused(await O.jorch('resume'), 'relieved');
  assert.equal(ok(await H('resume')).stdout, 'S2 goes on. See it with: no window to look at\n');
  assert.deepEqual([project.startedIn('S1').length, project.startedIn('S2').length], [1, 2], 'the relieved one does not come back');
});

test('when nobody holds the job, jorch resume gives the command that starts one, of the last holder', async (t) => {
  const project = await startProject(t);
  const { H, repo } = project;
  await talk(project, 'ONE');
  // The next orchestrator, in another mode, is never started: its launcher dies.
  await H('start', repo, '--permission-mode', 'auto', '--replace', { POINT: 'stop:SIGKILL' });
  assert.equal(await orchestrator(project), 'S3');
  // Its start has failed: the resume goes its usual way, which clears it and says what to run.
  const command = `jorch start '${repo}' --permission-mode auto --replace`;
  const failed = await H('resume');
  refused(failed, 'not-orchestrator', /S3 is not the orchestrator, and nobody holds the job now: /);
  assert.ok(failed.stderr.includes(command), failed.stderr);
  for (const words of [['resume'], ['resume', 'S0']]) {
    const result = await H(...words);
    refused(result, 'not-orchestrator');
    assert.equal(result.stderr, `refused: not-orchestrator: nobody holds the job: ${command}\n`);
  }
  assert.ok(ok(await H('status')).stdout.includes(`the orchestrator is gone: ${command}`));
  const seen = await terminal(project, ['resume']);
  assert.deepEqual([seen.code, windows(seen.said)], [3, []]);
  refused(await project.as(O1)('resume'), 'not-orchestrator');

  const never = makeRepo(t);
  const result = await never.jorch(['resume'], { env: { JORCH_ADAPTERS: project.adapters } });
  assert.equal(result.stderr, 'refused: not-orchestrator: nobody holds the job: jorch start <repository> --permission-mode <mode>\n');
  assert.equal(result.code, 3);
});
