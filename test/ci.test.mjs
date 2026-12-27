// Criteria 7 and 8 of increment 6a-2: the CI of the trunk is read, and a red is told once. The forge is false (test/helpers/forge.mjs),
// with the answers of test/fixtures/forge; the judgement of an answer is given its clock.
import assert from 'node:assert/strict';
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { FORGES, advance, ciDue } from '../src/ci.mjs';
import { identity } from '../src/hold.mjs';
import { ends, ok, refused, until } from './helpers/e2e.mjs';
import { ANSWERS, pushFile } from './helpers/forge.mjs';
import { MINUTE, SSH, setUp } from './helpers/push.mjs';
import { makeRepo } from './helpers/repo.mjs';

const HOUR = 60 * MINUTE;
const T0 = 1_700_000_000_000;
const PAGES = { gitlab: 'https://gitlab.example.com/acme/widget/-/pipelines/', github: 'https://github.example.com/acme/widget/actions/runs/' };

// One run of each forge, from the recorded ones.
const gl = (sha, status, id = 1, more = {}) => ({ ...ANSWERS.gitlab['gl-green'].stdout[0], id, sha, status, web_url: `${PAGES.gitlab}${id}`, ...more });
const gh = (sha, conclusion, id = 1, more = {}) => ({
  ...ANSWERS.github['gh-other'].stdout.workflow_runs[0], id, head_sha: sha, conclusion, html_url: `${PAGES.github}${id}`,
  ...(conclusion === null && { status: 'in_progress' }), ...more,
});
const answerOf = (kind, runs) => (kind === 'gitlab' ? runs : { total_count: runs.length, workflow_runs: runs });
const recorded = (kind, stdout) => ({ exit: 0, stderr: '', stdout });

// What an entry seen at `T0` becomes, `after` it.
const judge = (kind, runs, after = 10 * MINUTE, entry = {}) =>
  advance(kind, answerOf(kind, runs), [{ commit: 'aaa', seen: T0, ...entry }], 'dev', T0 + after)[0];
const said = ({ state, word }) => (word === undefined ? state : `${state} ${word}`);

test('D2: each status of a pipeline of GitLab, by the table; a job allowed to fail has left the pipeline a success', () => {
  const table = {
    success: 'green', failed: 'red', created: 'running', waiting_for_resource: 'running', preparing: 'running',
    waiting_for_callback: 'running', pending: 'running', running: 'running', scheduled: 'running', canceling: 'running',
    canceled: 'unknown canceled', skipped: 'unknown skipped', manual: 'unknown manual', sleeping: 'unknown sleeping',
  };
  for (const [status, state] of Object.entries(table)) assert.equal(said(judge('gitlab', [gl('aaa', status)])), state, status);
  const long = judge('gitlab', [gl('aaa', `two\nlines ${'x'.repeat(100)}`)]).word;
  assert.deepEqual([long.includes('\n'), long.length], [false, 60]);
});

test('D2: the runs of GitHub, by the table: one red is red, green needs all of them ended, and the newest run of each workflow counts', () => {
  const two = (first, second) => [gh('aaa', first, 1, { workflow_id: 11 }), gh('aaa', second, 2, { workflow_id: 12 })];
  const waiting = (id) => gh('aaa', null, id, { workflow_id: id, status: 'waiting' });
  const cases = [
    [two('success', 'success'), 'green'], [two('success', 'neutral'), 'green'], [two('success', 'skipped'), 'green'],
    [two('success', 'failure'), 'red'], [two('failure', null), 'red'], [two(null, 'timed_out'), 'red'],
    [two('cancelled', 'startup_failure'), 'red'],
    [two('success', null), 'running'], [two('cancelled', null), 'running'], [[waiting(1), gh('aaa', null, 2, { workflow_id: 2 })], 'running'],
    [[gh('aaa', null, 1, { status: 'queued' })], 'running'],
    [two('success', 'cancelled'), 'unknown cancelled'], [two('success', 'action_required'), 'unknown action_required'],
    [two('success', 'stale'), 'unknown stale'], [two('success', 'odd_word'), 'unknown odd_word'],
    [[gh('aaa', 'success', 1, { workflow_id: 11 }), waiting(2)], 'unknown waiting'],
    [two('skipped', 'neutral'), 'unknown skipped'], [[gh('aaa', 'neutral')], 'unknown neutral'],
    [[gh('aaa', 'failure', 1), gh('aaa', 'success', 2)], 'green'], [[gh('aaa', 'success', 2), gh('aaa', 'failure', 1)], 'green'],
    [[gh('aaa', 'success', 1), gh('aaa', 'failure', 2)], 'red'],
  ];
  for (const [runs, state] of cases) {
    assert.equal(said(judge('github', runs)), state, JSON.stringify(runs.map((run) => [run.workflow_id, run.id, run.status, run.conclusion])));
  }
});

test('D1: only a run started by a push, on the trunk and on the full commit, counts; the newest pipeline of the commit', () => {
  const others = {
    gitlab: [gl('aaa', 'failed', 1, { ref: 'next' }), gl('aaa', 'failed', 2, { source: 'merge_request_event' }), gl('aaab', 'failed', 3),
      gl('aa', 'failed', 4), { ...ANSWERS.gitlab['gl-request'].stdout[0], sha: 'aaa' }],
    github: [gh('aaa', 'failure', 1, { head_branch: 'next' }), gh('aaa', 'failure', 2, { event: 'pull_request' }), gh('aaab', 'failure', 3),
      gh('aa', 'failure', 4)],
  };
  for (const [kind, runs] of Object.entries(others)) {
    for (const run of runs) assert.equal(judge(kind, [run]).state, 'none', JSON.stringify(run));
  }
  const newest = [gl('aaa', 'success', 9), gl('aaa', 'failed', 8)];
  for (const runs of [newest, newest.toReversed()]) assert.equal(judge('gitlab', runs).state, 'green');
  assert.equal(FORGES.gitlab.place('acme/tools/widget', 'release/1#a'),
    'projects/acme%2Ftools%2Fwidget/pipelines?ref=release%2F1%23a&source=push&per_page=100');
  assert.equal(FORGES.github.place('acme/widget', 'release/1&a'), 'repos/acme/widget/actions/runs?branch=release%2F1%26a&event=push&per_page=100');
});

test('D3: no run is none at 5 minutes and not before, a run still going on is unknown at 3 hours; green is not said in the first minute', () => {
  for (const kind of ['gitlab', 'github']) {
    assert.equal(judge(kind, [], 5 * MINUTE - 1).state, 'running');
    assert.equal(judge(kind, [], 5 * MINUTE).state, 'none');
  }
  const [going, green] = [[gl('aaa', 'running')], [gl('aaa', 'success')]];
  assert.equal(said(judge('gitlab', going, 3 * HOUR - 1)), 'running');
  assert.equal(said(judge('gitlab', going, 3 * HOUR)), 'unknown no end after 3 hours');
  assert.equal(said(judge('github', [gh('aaa', null)], 3 * HOUR)), 'unknown no end after 3 hours');
  assert.equal(judge('gitlab', green, MINUTE - 1).state, 'running');
  assert.equal(judge('gitlab', green, MINUTE).state, 'green');
  assert.equal(judge('gitlab', [gl('aaa', 'failed')], 1).state, 'red', 'a red is said at once');
});

test('D4: a red stays red, with its date and page, until it turns green itself; a state keeps its date while it lasts', () => {
  const red = { state: 'red', since: T0 + 7, page: `${PAGES.gitlab}3` };
  for (const runs of [[gl('aaa', 'running', 4)], [gl('aaa', 'canceled', 4)], [], [gl('aaa', 'failed', 4)]]) {
    assert.deepEqual(judge('gitlab', runs, 4 * HOUR, red), { commit: 'aaa', seen: T0, ...red, ...(runs[0]?.status === 'failed' && { page: `${PAGES.gitlab}4` }) });
  }
  assert.equal(judge('gitlab', [gl('aaa', 'success', 4)], 4 * HOUR, red).state, 'green');
  const green = { state: 'green', since: T0 + 7 };
  assert.deepEqual(judge('gitlab', [gl('aaa', 'failed', 4)], HOUR, green), { commit: 'aaa', seen: T0, ...green });
  assert.equal(judge('gitlab', [gl('aaa', 'running')], HOUR, { state: 'running', since: T0 + 7 }).since, T0 + 7);
  assert.equal(judge('gitlab', [gl('aaa', 'success')], HOUR, { state: 'running', since: T0 + 7 }).since, T0 + HOUR);
  // What is no address of a page is not shown, whatever the forge puts there.
  for (const page of ['javascript:alert(1)', 'https://x y', 5]) assert.equal(judge('gitlab', [gl('aaa', 'failed', 1, { web_url: page })]).page, undefined);
});

const entries = (...list) => list.map(([commit, state, seen = T0]) => ({ commit, seen, ...(state && { state, since: seen }) }));
const states = (list) => list.map(({ commit, state }) => `${commit} ${state}`);

test('a full page gives no result to the commit of its oldest run, nor to one that is no longer on it: each keeps what it had', () => {
  const list = entries(['old', 'running'], ['gone', 'running'], ['top', 'running']);
  const fill = (count) => Array.from({ length: count }, (_, id) => gl('top', 'running', 100 + id));
  const full = [...fill(99), gl('old', 'success', 5)];
  assert.deepEqual(states(advance('gitlab', full, list, 'dev', T0 + HOUR)), ['old running', 'gone running', 'top running']);
  assert.deepEqual(states(advance('gitlab', [...fill(98), gl('old', 'failed', 5), gl('gone', 'success', 4)], list, 'dev', T0 + HOUR)),
    ['old red', 'gone running', 'top running'], 'the commit of the oldest run is `gone`, and `old` has its result');
  assert.deepEqual(states(advance('gitlab', full.slice(1), list, 'dev', T0 + HOUR)), ['old green', 'gone none', 'top running'], '99 runs');
});

test('on a full page without a run of it, the newest commit keeps what a former reading gave it; one of which no run was seen is judged', () => {
  const page = `${PAGES.gitlab}7`;
  const others = Array.from({ length: 100 }, (_, id) => gl('other', 'success', 100 + id));
  const newest = (entry, after, runs = others) => advance('gitlab', runs, [{ commit: 'top', seen: T0, since: T0 + 1, ...entry }], 'dev', T0 + after)[0];
  const [running, odd] = [{ state: 'running', page }, { state: 'unknown', word: 'canceled', page }];
  for (const entry of [running, odd, { state: 'red', page }]) {
    assert.deepEqual(newest(entry, HOUR), { commit: 'top', seen: T0, since: T0 + 1, ...entry }, entry.state);
  }
  assert.equal(newest(running, HOUR, others.slice(1)).state, 'none', '99 runs: none of them is its own');
  assert.equal(newest({ state: 'running' }, HOUR).state, 'none', 'no run of it was ever seen');
  assert.equal(newest({ state: undefined }, MINUTE).state, 'running');
  // Kept, it does not run for ever.
  assert.deepEqual(newest(running, 3 * HOUR - 1).state, 'running');
  for (const after of [3 * HOUR, 5 * HOUR]) {
    assert.deepEqual(newest(running, after), { commit: 'top', seen: T0, since: T0 + after, state: 'unknown', word: 'no end after 3 hours', page });
  }
  assert.deepEqual(newest(odd, 5 * HOUR).word, 'canceled');
  const late = T0 + 5 * HOUR;
  const due = (list, answered, after) => ciDue({ read: late, answered, commits: list }, 'top', late + after);
  assert.equal(due([newest(running, 5 * HOUR)], late, 100 * HOUR), false, 'read no more');
  const red = { commit: 'old', seen: T0, state: 'red' };
  assert.deepEqual([10 * MINUTE - 1, 10 * MINUTE].map((after) => due([red, newest(running, 5 * HOUR)], late, after)), [false, true], 'nor each minute under a red');
});

test('older than 3 hours, a commit leaves once an answer is read: not the last green, nor the newest, nor a red and what follows it', () => {
  const read = (list, now) => states(advance('gitlab', [], list, 'dev', now));
  const list = entries(['base', 'running'], ['a', 'none'], ['b', 'none', T0 + 1], ['top', 'none']);
  assert.deepEqual(read(list, T0 + 3 * HOUR), ['base none', 'b none', 'top none']);
  const red = entries(['base', 'green'], ['a', 'none'], ['r', 'red'], ['b', 'none'], ['s', 'red'], ['c', 'none'], ['top', 'none']);
  assert.deepEqual(read(red, T0 + 9 * HOUR), ['base green', 'r red', 'b none', 's red', 'c none', 'top none']);
});

test('when to read: a minute while it runs, ten otherwise, never after green, and the delay alone never ends it', () => {
  const read = T0 + HOUR;
  const ci = (state, more = {}) => ({ read, answered: read, commits: entries(['top', state]), ...more });
  const due = (value, after) => ciDue(value, 'top', read + after);
  for (const [value, delay] of [[ci('running'), MINUTE], [ci(undefined), MINUTE], [ci('red'), 10 * MINUTE], [ci('none'), 10 * MINUTE],
    [ci('unknown'), 10 * MINUTE], [ci('running', { no: { since: 1, why: 'x' } }), 10 * MINUTE], [ci('green', { no: { since: 1, why: 'x' } }), 10 * MINUTE]]) {
    assert.deepEqual([due(value, delay - 1), due(value, delay), due(value, -delay)], [false, true, true], JSON.stringify(value));
  }
  assert.equal(due(ci('green'), 999 * HOUR), false);
  // Seen on the remote since the last reading, which may have failed, or never followed: at once.
  for (const no of [undefined, { since: 1, why: 'x' }]) {
    assert.equal(ciDue({ read, no, commits: entries(['top', undefined, read + 1]) }, 'top', read + 2), true);
    assert.equal(ciDue({ read, no, commits: entries(['top', undefined, read]) }, 'top', read + 2), false, 'read once');
  }
  // Green, while the file still holds what came after it: at once, but for a reading that failed.
  const back = (no) => ({ read, no, answered: read, commits: entries(['top', 'green'], ['gone', 'red']) });
  assert.deepEqual([due(back(), 1), due(back({ since: 1, why: 'x' }), 10 * MINUTE - 1), due(back({ since: 1, why: 'x' }), 10 * MINUTE)], [true, false, true]);
  assert.equal(ciDue({ read, commits: entries(['other', 'green']) }, 'top', read + 1), true);
  assert.equal(ciDue(undefined, 'top', read), true);
  assert.equal(ciDue({ commits: entries(['top', undefined]) }, 'top', read), true, 'a date that is not one counts as old');
  // An answer read 3 hours or more after the push ends it, but not while a red goes on; an answer read before does not.
  const late = (answered, list = entries(['top', 'none'])) => due({ read, answered, commits: list }, 100 * HOUR);
  assert.deepEqual([late(T0 + 3 * HOUR - 1), late(T0 + 3 * HOUR)], [true, false]);
  assert.equal(late(T0 + 9 * HOUR, entries(['old', 'red'], ['top', 'unknown'])), true);
});

// ---- A repository, its pushes and its CI ----

// `c[n]`: the merge number n that has been pushed, `c1` by the first push. `read` says what the forge shows of each, by its number: the
// status of its pipeline, or the conclusion of its runs.
async function world(t, kind = 'gitlab') {
  const made = setUp(t, { forge: kind });
  const c = [null, made.merge()];
  await made.begin();
  const run = kind === 'gitlab' ? gl : gh;
  const runs = (map) => Object.entries(map).map(([n, status]) => run(c[n], status, 100 + Number(n)));
  const forge = (list) => made.forge.runs(recorded(kind, answerOf(kind, list)));
  const push = async (count = 1) => {
    for (let i = 0; i < count; i++) {
      c.push(made.merge());
      ok(await made.due());
    }
  };
  const look = async () => ok(await made.H('push', 'repo'));
  const read = async (map, later = 2 * MINUTE) => {
    forge(Array.isArray(map) ? map : runs(map));
    made.file.later(later);
    await look();
  };
  const reds = () => made.notices('trunk-red');
  const open = () => reds().filter(({ handled }) => !handled).map(({ object }) => c.indexOf(object.slice('repo:'.length)));
  const told = () => reds().map(({ object }) => c.indexOf(object.slice('repo:'.length)));
  const short = (n) => c[n].slice(0, 8);
  const ci = () => made.file.read().ci;
  const shown = () => ci().commits.map((one) => `${c.indexOf(one.commit)} ${one.state}`);
  const calls = () => made.forge.calls('forge').filter((call) => /pipelines\?|actions\/runs\?/.test(call));
  // What a live `wait` starts, `after` ms from now, until the forge has answered it.
  const looked = async (after) => {
    const before = ci()?.answered ?? 0;
    const started = made.look(after);
    await until('the reading', () => ci()?.answered > before);
    return started;
  };
  return { made, c, runs, forge, push, look, read, reds, open, told, short, ci, shown, calls, looked };
}

test('D1: one call by glab or gh for each reading, of the runs of the branch and of no job; with the forge none, nothing is asked', async (t) => {
  for (const [kind, call] of Object.entries({
    gitlab: 'glab api --hostname gitlab.example.com projects/acme%2Fwidget/pipelines?ref=dev&source=push&per_page=100',
    github: 'gh api --hostname github.example.com repos/acme/widget/actions/runs?branch=dev&event=push&per_page=100',
  })) {
    const { made, look, calls, ci } = await world(t, kind);
    made.forge.forget();
    await look();
    assert.deepEqual(made.forge.calls('forge'), [call]);
    assert.equal(ci().commits.length, 1);
  }
  const made = setUp(t);
  made.merge();
  await made.begin();
  ok(await made.H('push', 'repo'));
  made.file.later(HOUR);
  assert.deepEqual(made.look(), []);
  assert.deepEqual([made.forge.calls('forge'), made.file.read().ci], [[], undefined]);
});

test('D2: what is no result changes no state and tells nothing, and status says since when the CI could not be read, and why', async (t) => {
  const answer = (stdout, exit = 0, stderr = '') => ({ exit, stdout, stderr });
  const own = (kind, name) => ANSWERS[kind][name];
  const cases = {
    gitlab: [
      ['signed-out', own('gitlab', 'signed-out'), /signed-out: gitlab\.example\.com does not show acme\/widget/],
      ['signed out, glab 1.53', { ...own('gitlab', 'signed-out'), exit: 1 }, /signed-out: /],
      ['not shown', own('gitlab', 'not-shown'), /signed-out: /],
      ['bad token', own('gitlab', 'bad-token'), /signed-out: /],
      ['offline', own('gitlab', 'offline'), /no-answer: gitlab\.example\.com does not say what the CI of acme\/widget says: "[^"]*error connecting/],
      ['mute', own('gitlab', 'mute'), /no-answer: .*i\/o timeout/],
      ['an error, exit 0', answer({ message: '500 Internal Server Error' }), /no-answer: .*500/],
      ['no JSON', answer('<html>'), /no-answer: .*<html>/],
      ['a list of words', answer(['x']), /no-answer: /],
      ['a list with a hole', answer([null]), /no-answer: /],
    ],
    github: [
      ['not shown', own('github', 'gh-not-shown'), /signed-out: github\.example\.com does not show/],
      ['signed out', own('github', 'signed-out'), /signed-out: /],
      ['offline', own('github', 'offline'), /no-answer: /],
      ['no list', answer({ total_count: 1 }), /no-answer: /],
      ['odd runs', answer({ workflow_runs: ['x'] }), /no-answer: /],
    ],
  };
  for (const [kind, list] of Object.entries(cases)) {
    const { made, push, read, look, reds, ci, shown } = await world(t, kind);
    await push();
    await read({ 2: 'success' });
    const [before, at] = [shown(), ci().commits[0].since];
    let since;
    for (const [name, value, why] of list) {
      made.forge.runs(value);
      await look();
      since ??= ci().no.since;
      assert.match(ci().no.why, why, name);
      assert.deepEqual([name, shown(), ci().commits[0].since, ci().no.since, reds()], [name, before, at, since, []]);
      assert.match(await made.line(), new RegExp(`; CI green on [0-9a-f]{8} since \\S+, the CI could not be read since ${new Date(since).toISOString()}: `), name);
    }
    made.forge.runs(recorded(kind, answerOf(kind, [])));
    await look();
    assert.equal(ci().no, undefined);
    assert.doesNotMatch(await made.line(), /could not be read/);
  }
});

test('D2: the command of the forge gone from this machine is why the CI cannot be read, and no push-blocked', async (t) => {
  const { made, ci } = await world(t);
  const bin = join(made.root, 'few');
  execFileSync('mkdir', [bin]);
  for (const name of ['sh', 'env', 'flock', 'setsid', 'tr', 'cat', 'git', 'gitleaks', 'ssh', 'sed', 'node']) {
    const own = [made.forge.bin, ...made.PATH.split(':')].map((folder) => join(folder, name)).find((file) => {
      try {
        return execFileSync('test', ['-x', file]) !== null;
      } catch {
        return false;
      }
    });
    writeFileSync(join(bin, name), `#!/bin/sh\nexec '${own}' "$@"\n`, { mode: 0o700 });
  }
  ok(await made.H('push', 'repo', { PATH: bin }));
  assert.match(ci().no.why, /^no-command: glab is not on this machine/);
  assert.deepEqual(made.notices(), []);
});

test('D3: a machine that slept all night reads the red of the evening, and tells it', async (t) => {
  const { made, c, push, forge, runs, open, shown, looked } = await world(t);
  await push();
  forge(runs({ 2: 'failed' }));
  made.file.later(14 * HOUR);
  assert.deepEqual(await looked(), ['repo']);
  assert.deepEqual([open(), shown().at(-1), made.forge.tip()], [[2], '2 red', c[2]]);
});

test('D4: a red is told once, with the merges since the last green, and a green of it or of a later commit ends it', async (t) => {
  const { made, c, push, read, reds, open, told, short } = await world(t);
  await push(2);
  await read({ 2: 'success', 3: 'failed' });
  assert.equal(reds()[0].text, `dev of repo is red at ${c[3]}: ${PAGES.gitlab}103. Merges since the last green, none of them blamed: hello (${short(3)})
Next: tell the human, give the page, and propose a plan that repairs it; nothing is held back`);
  assert.deepEqual([reds()[0].recipient, reds()[0].object, open()], ['S0', `repo:${c[3]}`, [3]]);
  await read({ 2: 'success', 3: 'failed' });
  ok(await made.O('ack', String(reds()[0].id)));
  await push();
  await read({ 3: 'failed', 4: 'failed' });
  await push();
  await read({ 3: 'failed', 5: 'canceled' });
  assert.deepEqual(told(), [3], 'the same again, a later one, a result missing: nothing more, acknowledged too');
  await push();
  await read({ 6: 'success' });
  assert.deepEqual([told(), open()], [[3], []]);
  await push();
  await read({ 7: 'failed' });
  assert.deepEqual([told(), open()], [[3, 7], [7]], 'told again after a green');
  await read({ 7: 'success' });
  assert.deepEqual(open(), [], 'the green of the commit itself closes it');
});

test('D4: a red whose run gives no page is told with its commit; a single commit in no merge is counted as one', async (t) => {
  const { made, c, push, read, reds, short } = await world(t);
  await read({ 1: 'success' });
  const mine = made.git('commit-tree', `${c[1]}^{tree}`, '-p', c[1], '-m', 'mine');
  made.git('branch', '-f', 'dev', mine);
  await push();
  await read([gl(c[2], 'failed', 7, { web_url: 'nowhere' })]);
  assert.equal(reds()[0].text, `dev of repo is red at ${c[2]}. Merges since the last green, none of them blamed: hello (${short(2)}); 1 more commit is in no merge
Next: tell the human, give the commit, and propose a plan that repairs it; nothing is held back`);
  assert.match(await made.line(), new RegExp(`^push repo: CI red on ${short(2)} since \\S+Z, merges since the last green: hello \\(${short(2)}\\);`));
});

test('D5: with no green, 90 merges are named by the 20 newest and 70 more, a framing by its session, and what is in no merge is counted', async (t) => {
  const made = setUp(t, { forge: 'gitlab' });
  const merges = Array.from({ length: 88 }, () => made.merge());
  merges.push(made.merge({ plan: 2 }));
  // A framing lands a merge of its own, and the human a commit that is in no merge.
  made.fixture(`INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES ('S7', 'S7', ?, 'framing', 'active', 1, ?, 0, ?, 'manual')`, made.repo, identity(), Date.now());
  const on = made.dev();
  const framed = made.git('commit-tree', `${on}^{tree}`, '-p', on, '-p', made.git('commit-tree', `${on}^{tree}`, '-p', on, '-m', 'plan'), '-m', 'Merge session S7');
  made.fixture(`INSERT INTO integration (session, state, head, expected, "merge") VALUES ('S7', 'integrated', ?, ?, ?)`, framed, on, framed);
  const mine = made.git('commit-tree', `${framed}^{tree}`, '-p', framed, '-m', 'mine');
  made.git('branch', '-f', 'dev', mine);
  await made.begin();
  made.forge.runs(recorded('gitlab', [gl(mine, 'failed', 5)]));
  ok(await made.H('push', 'repo'));
  const [notice] = made.notices('trunk-red');
  const short = (merge) => merge.slice(0, 8);
  const named = [`S7 (${short(framed)})`, `other (${short(merges[88])})`, ...merges.slice(70, 88).reverse().map((one) => `hello (${short(one)})`)];
  const rest = Number(made.git('rev-list', '--count', 'dev')) - 90 * 2;
  assert.equal(notice.text.split('\n')[0], `dev of repo is red at ${mine}: ${PAGES.gitlab}5. No green has been seen yet, and the red may be older than all of these merges, none of them blamed: ${named.join(', ')} and 70 more; ${rest} more commits are in no merge`);
  const since = new Date(made.file.read().ci.commits.at(-1).since).toISOString();
  assert.equal(await made.line(), `push repo: CI red on ${short(mine)} since ${since}: ${PAGES.gitlab}5, no green seen yet, merges that it holds: ${named.join(', ')} and 70 more; pushed, nothing is left here only`);
});

test('D6: nothing is held back under a red: the next merge leaves without a warning, and nothing else is told', async (t) => {
  const { made, c, push, read, open } = await world(t);
  await push();
  await read({ 2: 'failed' });
  c.push(made.merge());
  const result = await made.due();
  ok(result);
  assert.deepEqual([result.stderr, made.forge.tip(), open(), made.notices().length], ['', c[3], [2], 0]);
});

// ---- D7: one reader, which holds nothing back ----

test('D7: two readings at once: one reads, the other is told that it is under way', async (t) => {
  const { made, forge, calls } = await world(t);
  made.forge.runs({ ...ANSWERS.gitlab['gl-no-run'], hang: 3000 });
  const before = calls().length;
  const first = made.H('push', 'repo');
  await until('the call', () => calls().length > before);
  refused(await made.H('push', 'repo'), 'in-progress', /another push of repo, or a reading of its CI, is under way/);
  ok(await first);
  assert.equal(calls().length, before + 1);
});

test('D7: a forge that takes 20 seconds delays no item: ten waits with an item each deliver them all, and one of them reads', async (t) => {
  const { made, calls, ci } = await world(t);
  made.forge.runs({ ...ANSWERS.gitlab['gl-no-run'], hang: 20_000 });
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES (?, ?1, ?, 'talk', 'active', 1, ?, 0, ?, 'manual')`;
  const names = Array.from({ length: 10 }, (_, n) => `S1${n}`);
  names.forEach((name) => made.fixture(session, name, made.repo, identity(), Date.now()));
  made.file.later(2 * MINUTE);
  const [before, answered] = [calls().length, ci().answered];
  // They wait with nothing to give: one of them starts the reading, and each still gives the item that comes during it.
  const waits = names.map((name) => made.as(name)('wait'));
  await until('the call', () => calls().length > before);
  const start = Date.now();
  const ids = names.map((name) =>
    made.fixture("INSERT INTO notice (recipient, kind, object, text) VALUES (?, 'sent-back', 'S2', 'do it')", name).lastInsertRowid);
  const given = await Promise.all(waits);
  given.forEach((result, n) => assert.match(ok(result).stdout, new RegExp(`notice ${ids[n]}: `)));
  assert.ok(Date.now() - start < 15_000);
  assert.deepEqual([ci().answered, calls().length], [answered, before + 1], 'the forge has not answered yet');
  await ends((async () => {
    while (!(ci().answered > answered)) await pause(100);
  })(), 'the answer', 40);
});

test('D7: a reader that is killed is told neither as a push that was killed nor as one that could not start, and the next look goes on', async (t) => {
  const { made, push, forge, runs, open, looked } = await world(t);
  await push();
  made.forge.runs({ kill: true });
  made.file.later(2 * MINUTE);
  refused(await made.H('push', 'repo'), 'stopped', /the reading of the CI of repo was stopped before its end/);
  assert.deepEqual([made.notices(), made.file.read().why, made.file.read().began], [[], undefined, undefined]);
  // The same, and nothing but a reading was started.
  made.file.later(2 * MINUTE);
  refused(await made.as()('push', 'repo', '--due', '--read'), 'stopped', /the reading of the CI/);
  assert.deepEqual(made.notices(), []);
  forge(runs({ 2: 'failed' }));
  assert.deepEqual(made.look(MINUTE - 5000), []);
  made.file.later(MINUTE + 1000);
  assert.deepEqual(await looked(), ['repo']);
  assert.deepEqual(open(), [2]);
});

test('D7: a reading that cannot start is kept as a CI that could not be read, and tried again 10 minutes later, whatever the file held', async (t) => {
  for (const held of [true, false]) {
    const { made, ci, looked } = await world(t);
    if (!held) made.file.write({ ...made.file.read(), ci: undefined });
    const adapters = join(made.root, 'adapters.mjs');
    const fake = new URL('./helpers/fake-harness.mjs', import.meta.url).href;
    writeFileSync(adapters, `export * from ${JSON.stringify(fake)};\nexport const apart = () => ['sh', '-c', 'echo "no bus here" >&2; exit 1'];\n`);
    made.file.later(2 * MINUTE);
    const result = await made.as()('push', 'repo', '--due', '--read', { JORCH_ADAPTERS: adapters });
    assert.match(result.stderr, /^refused: no-start: the reading of the CI of repo could not start: no bus here$/m);
    assert.match(ci().no.why, /could not start: no bus here$/);
    assert.deepEqual([made.notices(), made.file.read().failed], [[], undefined]);
    assert.deepEqual([made.look(), made.look(9 * MINUTE)], [[], []]);
    made.file.later(10 * MINUTE + 1000);
    assert.deepEqual(await looked(), ['repo']);
    assert.equal(ci().no, undefined);
  }
});

test('a commit that has just been sent is read at once, also after a reading that failed; when that one fails too, 10 minutes start again', async (t) => {
  const { made, c, push, ci, calls, looked } = await world(t);
  made.forge.runs(ANSWERS.gitlab.offline);
  made.file.later(2 * MINUTE);
  ok(await made.H('push', 'repo'));
  const [since, before] = [ci().no.since, calls().length];
  await push();
  assert.deepEqual([calls().length, ci().no.since, ci().commits.at(-1).commit], [before + 1, since, c[2]], 'read by the push itself');
  assert.deepEqual([made.look(), made.look(9 * MINUTE)], [[], []]);
  made.forge.runs(ANSWERS.gitlab['gl-no-run']);
  made.file.later(10 * MINUTE + 1000);
  assert.deepEqual(await looked(), ['repo']);
  assert.equal(calls().length, before + 2);
});

test('a push by hand says what it has sent before it reads the CI: a reading that is killed does not lose that line', async (t) => {
  const { made, c } = await world(t);
  made.forge.runs({ kill: true });
  for (const [who, more] of [[made.H, {}], [made.O, { files: { 'more.txt': 'x\n' } }]]) {
    c.push(made.merge(more));
    const result = await who('push', 'repo');
    refused(result, 'stopped', /the reading of the CI of repo was stopped before its end/);
    assert.equal(result.stdout, `repo: the remote holds ${c.at(-1)}, 2 commits were sent\n`);
  }
  made.forge.runs(ANSWERS.gitlab['gl-no-run']);
  assert.equal(ok(await made.H('push', 'repo')).stdout, `repo: the remote holds ${c.at(-1)}, nothing was left to send\n`, 'said once');
});

test('a wrong setting of one repository stops neither the reading of the others nor their push', async (t) => {
  const { made, c, ci, calls, looked } = await world(t);
  const web = makeRepo(t);
  made.fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'web')", web.repo);
  // The wrong one is looked at first; its own push is tried, and refused, once.
  made.fixture("UPDATE repo SET rowid = -1 WHERE label = 'web'");
  for (const wrong of [{ remote: 'origin' }, 5, { ...made.setting, forge: 'bitbucket' }]) {
    made.configure({ web: wrong, repo: made.setting });
    const page = pushFile(made.state, 'web');
    page.write({ folder: web.repo, trunk: 'dev', address: made.setting.address, commit: web.git('rev-parse', 'dev'), head: web.git('rev-parse', 'dev') });
    made.file.later(2 * MINUTE);
    const before = calls().length;
    assert.deepEqual(await looked(), ['repo'], JSON.stringify(wrong));
    assert.equal(calls().length, before + 1);
    page.write({});
    c.push(made.merge());
    assert.deepEqual((await made.after(() => made.look())).sort(), ['repo', 'web']);
    assert.equal(made.forge.tip(), c.at(-1));
    await until('the reading of what was pushed', () => ci().commits.at(-1).state && ci().commits.at(-1).commit === c.at(-1));
    await until('the refusal of web', () => page.read()?.why?.code === 'bad-config');
  }
});

test('D7: a reading that is due never makes a push that has failed be tried again before its 10 minutes', async (t) => {
  const { made, c, ci, calls, looked } = await world(t);
  made.forge.refuses(['not today']);
  c.push(made.merge());
  refused(await made.due(), 'push-refused');
  const kept = made.file.read();
  made.file.write({ ...kept, ci: { ...kept.ci, read: kept.ci.read - 2 * MINUTE } });
  const [pushes, before] = [made.pushes().length, calls().length];
  assert.deepEqual(await looked(), ['repo']);
  assert.deepEqual([made.pushes().length, calls().length, made.file.read().failed], [pushes, before + 1, kept.failed]);
  assert.deepEqual(await made.after(() => made.look(kept.failed + 10 * MINUTE + 1000 - Date.now())), ['repo']);
  assert.equal(made.pushes().length, pushes + 1);
});

// ---- D8: status ----

test('D8: status says the state, the commit and since when, a red first with the newer commit beside it, and calls no network', async (t) => {
  const { made, c, push, read, short, ci } = await world(t);
  const line = async () => {
    made.forge.forget();
    const found = await made.line();
    assert.deepEqual(made.network(), []);
    return found;
  };
  const iso = (n) => new Date(ci().commits.find((one) => one.commit === c[n]).since).toISOString();
  const sent = 'push repo: pushed, nothing is left here only';
  assert.equal(await line(), `${sent}; CI running on ${short(1)} since ${iso(1)}`);
  await read({ 1: 'success' });
  assert.equal(await line(), `${sent}; CI green on ${short(1)} since ${iso(1)}`);
  await push();
  await read({ 1: 'success' }, 10 * MINUTE);
  assert.equal(await line(), `${sent}; CI none on ${short(2)} since ${iso(2)}`);
  await read({ 1: 'success', 2: 'manual' });
  assert.equal(await line(), `${sent}; CI unknown on ${short(2)} since ${iso(2)}: manual`);
  await read({ 1: 'success', 2: 'failed' });
  const red = () => `CI red on ${short(2)} since ${iso(2)}: ${PAGES.gitlab}102, merges since the last green: hello (${short(2)})`;
  assert.equal(await line(), `push repo: ${red()}; pushed, nothing is left here only`);
  await push();
  // Pushed, and not read yet.
  made.file.write({ ...made.file.read(), ci: { ...ci(), commits: ci().commits.map((one) => (one.commit === c[3] ? { commit: c[3], seen: one.seen } : one)) } });
  assert.equal(await line(), `push repo: ${red()}; newer: not read yet on ${short(3)}; pushed, nothing is left here only`);
  // The merge that came after the notice is in the red once the commit that holds it is red.
  await read({ 2: 'failed', 3: 'running' });
  assert.equal(await line(), `push repo: ${red()}; newer: running on ${short(3)} since ${iso(3)}; pushed, nothing is left here only`);
  await read({ 2: 'failed', 3: 'failed' });
  assert.equal(await line(), `push repo: CI red on ${short(3)} since ${iso(3)}: ${PAGES.gitlab}103, merges since the last green: hello (${short(3)}), hello (${short(2)}); pushed, nothing is left here only`);
});

test('D8: a newer commit not read yet is said beside the last one that was; a forge none and a first push to make have words of their own', async (t) => {
  const { made, c, read, short, ci } = await world(t);
  await read({ 1: 'success' });
  c.push(made.merge());
  made.forge.refuses(['no']);
  refused(await made.due(), 'push-refused');
  assert.match(await made.line(), new RegExp(`; CI green on ${short(1)} since \\S+$`));
  made.file.write({ ...made.file.read(), commit: c[2], ci: { ...ci(), commits: [...ci().commits, { commit: c[2], seen: Date.now() }] } });
  assert.match(await made.line(), new RegExp(`; CI not read yet on ${short(2)}, after green on ${short(1)} since \\S+$`));
  made.configure({ repo: { ...made.setting, forge: 'none' } });
  assert.match(await made.line(), /; CI never read: config\.json gives the forge "none"$/);
  made.configure();
  made.fixture("UPDATE repo SET trunk = 'main'");
  assert.match(await made.line(), /; CI not read before the first push$/);
});

test('D8: since when the CI could not be read, and why, stands beside a red, and beside a CI not read yet', async (t) => {
  const { made, read, short, ci } = await world(t);
  const failed = () => `the CI could not be read since ${new Date(ci().no.since).toISOString()}: ${ci().no.why}`;
  const [sent, first] = ['pushed, nothing is left here only', made.file.read()];
  await read({ 1: 'failed' });
  made.forge.runs(ANSWERS.gitlab.offline);
  ok(await made.H('push', 'repo'));
  const since = new Date(ci().commits[0].since).toISOString();
  assert.equal(await made.line(), `push repo: CI red on ${short(1)} since ${since}: ${PAGES.gitlab}101, no green seen yet, merges that it holds: hello (${short(1)}); ${failed()}; ${sent}`);
  made.file.write({ ...first, ci: undefined });
  ok(await made.H('push', 'repo'));
  assert.equal(await made.line(), `push repo: ${sent}; CI not read yet, ${failed()}: https://gitlab.example.com/acme/widget`);
});

test('D8: what git cannot read is not called a CI that was never read; a reading asks no forge through another address', async (t) => {
  const { made, read, ci, calls } = await world(t);
  await read({ 1: 'success' });
  const kept = made.file.read();
  made.file.write({ ...kept, commit: 'f'.repeat(40) });
  assert.match(await made.line(), /; CI not shown: git cannot read ffffffff here$/);
  // Neither ssh nor https on port 443: the forge could be another server.
  const address = 'https://gitlab.example.com:8443/acme/widget.git';
  made.configure({ repo: { ...made.setting, address } });
  made.file.write({ ...kept, address, ci: { ...ci(), commits: [{ commit: kept.commit, seen: Date.now() }] } });
  const before = calls().length;
  made.file.later(2 * MINUTE);
  ok(await made.as()('push', 'repo', '--due', '--read'));
  assert.match(ci().no.why, /^bad-config: .*neither ssh nor https on port 443/);
  assert.equal(calls().length, before);
});

// ---- D9 ----

test('D9: an instruction that blocks push or all does not stop the reading of wait; a push by hand that is refused reads nothing', async (t) => {
  for (const blocks of ['push', 'all']) {
    const { made, c, calls, forge, runs, open } = await world(t);
    made.instruct({ blocks });
    c.push(made.merge());
    const [before, pushes] = [calls().length, made.pushes().length];
    refused(await made.O('push', 'repo'), 'instructed');
    assert.equal(calls().length, before);
    forge(runs({ 1: 'failed' }));
    c.push(made.merge()); // a push is due too: it is refused, and the reading is made all the same
    made.file.later(2 * MINUTE);
    const failed = made.file.read().failed;
    assert.deepEqual(await made.after(() => made.look()), ['repo']);
    await until('the reading', () => calls().length > before && open().length);
    assert.deepEqual([made.pushes().length, made.file.read().why.code, open()], [pushes, 'instructed', [1]], blocks);
    assert.ok(made.file.read().failed > failed, 'the push was tried');
  }
});

// ---- D12 ----

test('D12: a success on a file from before this version keeps the commit that it named, for the reading to start at', async (t) => {
  const { made, c, push, ci } = await world(t);
  made.file.write({ ...made.file.read(), ci: undefined });
  await push();
  assert.deepEqual(ci().commits.map((one) => one.commit), [c[1], c[2]]);
});

test('D12: a success keeps what the file says of the CI, as long as the folder, the trunk and the address are the same', async (t) => {
  const { made, c, push, read, ci, shown } = await world(t);
  await push();
  await read({ 2: 'failed' });
  const red = ci().commits.at(-1);
  await push();
  assert.deepEqual([ci().commits.find((one) => one.commit === c[2]), ci().commits.at(-1).commit], [red, c[3]]);
  made.git('branch', 'next', 'dev');
  made.fixture("UPDATE repo SET trunk = 'next'");
  made.forge.runs(recorded('gitlab', []));
  ok(await made.H('push', 'repo', '--first'));
  assert.deepEqual(shown(), ['3 running']);
  const other = SSH.gitlab.replace('widget', 'right');
  made.git('remote', 'set-url', 'origin', other);
  made.configure({ repo: { ...made.setting, address: other } });
  const before = ci();
  made.forge.answers('private', { exit: 0, stderr: '', stdout: { visibility: 'private', web_url: 'https://gitlab.example.com/acme/right' } });
  ok(await made.H('push', 'repo', '--first'));
  assert.ok(ci().commits.length === 1 && ci().commits[0].seen > before.commits[0].seen);
});

test('a file written before this version is read from the commit that it names, dated of that moment', async (t) => {
  const { made, c, ci, shown, looked } = await world(t);
  made.file.write({ ...made.file.read(), ci: undefined });
  const start = Date.now();
  assert.deepEqual(await looked(), ['repo']);
  assert.deepEqual([shown(), ci().commits[0].commit], [['1 running'], c[1]]);
  assert.ok(ci().commits[0].seen >= start);
});

test('a file with odd content in ci stops no look and no status', async (t) => {
  const { made, c, ci } = await world(t);
  for (const odd of [5, 'x', { commits: 'x' }, { commits: [null, 3, { commit: 4 }], read: 'x', no: 'x' }, { commits: [{ commit: '--all', seen: 1 }] }]) {
    made.file.write({ ...made.file.read(), ci: odd });
    assert.match(await made.line(), /; CI not read yet/, JSON.stringify(odd));
    ok(await made.H('push', 'repo'));
    assert.deepEqual(ci().commits.map((one) => one.commit), [c[1]], JSON.stringify(odd));
  }
});

// ---- The closing without a reading ----

test('a notice of a repository that is no longer read under its name is closed by the look, without a call', async (t) => {
  const ways = {
    renamed: (made) => made.fixture("UPDATE repo SET label = 'web'"),
    'out of the setting': (made) => made.configure({}),
    'no setting at all': (made) => writeFileSync(join(made.state, 'config.json'), '{}'),
    'forge none': (made) => made.configure({ repo: { ...made.setting, forge: 'none' } }),
  };
  for (const [name, change] of Object.entries(ways)) {
    const { made, push, read, open, calls } = await world(t);
    await push();
    await read({ 2: 'failed' });
    for (const keeps of [() => made.configure({ repo: { remote: 'origin' } }), () => made.configure([]), () => made.configure()]) {
      keeps();
      made.look();
      assert.deepEqual(open(), [2], name);
    }
    const before = calls().length;
    change(made);
    made.look();
    assert.deepEqual([name, open(), calls().length], [name, [], before]);
  }
});

// ---- The sequences ----

test('S1: c3 red and told, c4 green while c5 runs, then c5 red: told again; the same with c4 and c5 in one answer', async (t) => {
  for (const steps of [[{ 4: 'success', 5: 'running' }, { 4: 'success', 5: 'failed' }], [{ 4: 'success', 5: 'failed' }]]) {
    const { push, read, told, open } = await world(t);
    await push(2);
    await read({ 3: 'failed' });
    await push(2);
    for (const step of steps) await read({ 3: 'failed', ...step });
    assert.deepEqual([told(), open()], [[3, 5], [5]]);
  }
});

test('S2: c3 red and told, played again: running, then red: one notice, open all along; then green: closed', async (t) => {
  const { made, push, read, told, open, short } = await world(t);
  await push(2);
  await read({ 2: 'success', 3: 'failed' });
  for (const status of ['running', 'failed']) {
    await read({ 2: 'success', 3: status });
    assert.deepEqual([told(), open()], [[3], [3]]);
    assert.match(await made.line(), new RegExp(`^push repo: CI red on ${short(3)} `));
  }
  await read({ 2: 'success', 3: 'success' });
  assert.deepEqual([told(), open()], [[3], []]);
});

test('S3: c3 red and told, c4 red: nothing more; c3 played again and green: closed, and c4 is told, with its own merges alone', async (t) => {
  const { push, read, told, open, reds, short } = await world(t);
  await push(2);
  await read({ 3: 'failed' });
  await push();
  await read({ 3: 'failed', 4: 'failed' });
  assert.deepEqual(told(), [3]);
  await read({ 3: 'success', 4: 'failed' }, 4 * HOUR);
  assert.deepEqual([told(), open()], [[3, 4], [4]]);
  assert.match(reds()[1].text, new RegExp(`none of them blamed: hello \\(${short(4)}\\)\\nNext:`));
});

test('S4: c5 red and told, then the older c4 turns green: nothing more, the notice stays', async (t) => {
  const { push, read, told, open } = await world(t);
  await push(4);
  await read({ 4: 'running', 5: 'failed' });
  await read({ 4: 'success', 5: 'failed' });
  assert.deepEqual([told(), open()], [[5], [5]]);
});

test('S5: c2 green, c3 red and told, then replaced by the human by another commit, red too: closed, and the new one is told', async (t) => {
  for (const green of [true, false]) {
    const { made, c, push, read, told, open, runs, forge, look } = await world(t);
    await push(2);
    const first = green ? { 2: 'success' } : {};
    await read({ ...first, 3: 'failed' });
    assert.deepEqual(told(), [3]);
    // The human rewrites the trunk and sends it by themselves: the new commit is `c4`.
    c.push(made.merge({ on: c[2] }));
    execFileSync(made.forge.real, ['-C', made.repo, 'push', '-q', '-f', made.forge.bare, 'dev']);
    forge(runs({ ...first, 3: 'failed', 4: 'failed' }));
    made.file.later(2 * MINUTE);
    await look();
    assert.deepEqual([told(), open()], [[3, 4], [4]], `with a green: ${green}`);
    await read({ ...first, 3: 'failed', 4: 'failed' });
    assert.deepEqual(told(), [3, 4]);
  }
});

test('the remote is seen back on the last green commit, after a try that had failed: the notice of the red that left is closed by the next reading', async (t) => {
  for (const mute of [false, true]) {
    const { made, c, push, read, open, shown, ci, looked, runs, forge } = await world(t);
    await push(2);
    await read({ 2: 'success', 3: 'failed' });
    assert.deepEqual([open(), shown()], [[3], ['2 green', '3 red']]);
    made.forge.away();
    refused(await made.H('push', 'repo'), 'no-answer');
    made.forge.back();
    // The human takes the red commit off, there and here.
    made.forge.inRemote('update-ref', 'refs/heads/dev', c[2]);
    made.git('branch', '-f', 'dev', c[2]);
    if (mute) made.forge.runs(ANSWERS.gitlab.offline);
    ok(await made.due());
    assert.equal(made.file.read().commit, c[2]);
    if (mute) {
      assert.deepEqual([open(), Boolean(ci().no), made.look(9 * MINUTE)], [[3], true, []], 'not read: 10 minutes');
      forge(runs({ 2: 'success', 3: 'failed' }));
      made.file.later(10 * MINUTE + 1000);
      assert.deepEqual(await looked(), ['repo']);
    }
    assert.deepEqual([open(), shown(), made.look(HOUR)], [[], ['2 green'], []], 'closed, and read no more');
  }
});

test('S5: the first commit followed, red, rewritten away: the new one is followed, and told', async (t) => {
  const { made, c, read, open, forge, runs, look, shown } = await world(t);
  await read({ 1: 'failed' });
  const under = made.git('rev-parse', `${c[1]}^`);
  c.push(made.merge({ on: under }));
  execFileSync(made.forge.real, ['-C', made.repo, 'push', '-q', '-f', made.forge.bare, 'dev']);
  forge(runs({ 1: 'failed', 2: 'failed' }));
  // An older commit that the file still follows is in the history: the newest one is followed alone all the same.
  const kept = made.file.read();
  made.file.write({ ...kept, ci: { ...kept.ci, commits: [...kept.ci.commits, { commit: under, seen: Date.now() }] } });
  await look();
  assert.deepEqual([open(), shown()], [[2], ['2 red']]);
});

test('S6: a reader killed after the notice and before the file, also on a first answer read after 3 hours: one notice', async (t) => {
  for (const age of [2 * MINUTE, 4 * HOUR]) {
    const { made, push, forge, runs, told, ci, looked } = await world(t);
    await push();
    forge(runs({ 2: 'failed' }));
    made.file.later(age);
    const env = { NODE_OPTIONS: `--import=${new URL('./helpers/die.mjs', import.meta.url).href}`, DIE_AFTER: String(Date.now() - MINUTE) };
    const killed = await made.as()('push', 'repo', '--due', '--read', '--apart', env);
    assert.equal(killed.signal, 'SIGKILL', killed.stderr);
    assert.deepEqual([told(), ci().commits.at(-1).state === 'red'], [[2], false], 'told, and not written');
    made.file.later(2 * MINUTE);
    assert.deepEqual(await looked(), ['repo']);
    assert.deepEqual([told(), ci().commits.at(-1).state], [[2], 'red']);
  }
});

test('S7: c3 red and told, c4 cancelled: still red on c3; c3, or c4, played again after 5 hours and green closes it', async (t) => {
  for (const again of [{ 3: 'success', 4: 'canceled' }, { 3: 'failed', 4: 'success' }]) {
    const { made, push, read, forge, runs, told, open, short, looked } = await world(t);
    await push(2);
    await read({ 3: 'failed' });
    await push();
    await read({ 3: 'failed', 4: 'canceled' });
    await read({ 3: 'failed', 4: 'canceled' }, 4 * HOUR);
    assert.match(await made.line(), new RegExp(`^push repo: CI red on ${short(3)} .*; newer: unknown on ${short(4)} since \\S+: canceled;`));
    forge(runs(again));
    made.file.later(5 * HOUR);
    assert.deepEqual(await looked(), ['repo']);
    assert.deepEqual([told(), open()], [[3], []], JSON.stringify(again));
  }
});

test('S8: GitHub, two workflows: c3 red by one and green by the other, told; a full page that cuts the red one off leaves it red', async (t) => {
  const { made, c, push, read, told, open, shown } = await world(t, 'github');
  await push(2);
  const green = gh(c[3], 'success', 200, { workflow_id: 12 });
  await read([green, gh(c[3], 'failure', 201, { workflow_id: 11 })]);
  assert.deepEqual([told(), open()], [[3], [3]]);
  await read([...Array.from({ length: 99 }, (_, n) => gh('f'.repeat(40), 'success', 300 + n)), green]);
  assert.deepEqual([told(), open(), shown().at(-1)], [[3], [3], '3 red']);
});
