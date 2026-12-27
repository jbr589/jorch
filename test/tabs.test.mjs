// The tab bar on a real tmux, read as the human sees it: a second server, that nobody looks at, holds the terminal which is attached.
// Without tmux these are skipped: the CI has none. What jorch does when tmux refuses is in harness.test.mjs, with a tmux of the test.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv } from '../src/config.mjs';
import { available, markTab, openWindow } from '../src/runner/tmux.mjs';
import { stopAtEnd } from './helpers/cleanup.mjs';

const skip = !available() && 'no tmux here';
const [VIOLET, ORANGE] = ['141', '214'];

function setup(t) {
  const { state, repo, ...project } = makeRepo(t);
  const registry = project.registry();
  seed(registry, (tx) => tx.run("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", repo));
  const [server, screen] = [`jorch-${registry.id}`, `jorch-${registry.id}-screen`];
  const call = (socket, ...args) => spawnSync('tmux', ['-L', socket, '-f', '/dev/null', ...args], { env: cleanEnv(), encoding: 'utf8' });
  for (const socket of [server, screen]) stopAtEnd(t, () => void call(socket, 'kill-server'));
  const tmux = (...args) => {
    const { status, stdout, stderr } = call(server, ...args);
    assert.equal(status, 0, stderr);
    return stdout.trim();
  };
  const add = (address, type, name) => seed(registry, (tx) => {
    tx.run('INSERT INTO session (address, name, repo, type) VALUES (?, ?, ?, ?)', address, name, repo, type);
    return tx.get('SELECT * FROM session WHERE address = ?', address);
  });
  const open = (address, type, name) => openWindow(registry, add(address, type, name), ['sleep', '600']);
  const look = (address) => tmux('select-window', '-t', tmux('list-windows', '-F', '#{window_id} #{window_name}').split('\n')
    .find((line) => line.split(' ')[1] === address).split(' ')[0]);

  // The two lines at the top of the terminal: the text and the style of each tab.
  function read() {
    const lines = call(screen, 'capture-pane', '-p', '-e').stdout.split('\n').slice(0, 2);
    const tabs = lines.flatMap((line) => line.split('│').slice(1)).map((tab) => {
      const [style] = /^(?:\x1b\[[\d;]*m)*/.exec(tab);
      const [, colour] = /[34]8;5;(141|214)m/.exec(style) ?? [];
      return { text: tab.replace(/\x1b\[[\d;]*m/g, ''), bold: style.includes('\x1b[1m'), colour };
    });
    return { lines: lines.map((line) => line.replace(/\x1b\[[\d;]*m/g, '')), tabs };
  }
  // Waits until the tabs begin with these words, then returns the bar.
  async function bar(...expected) {
    if (call(screen, 'has-session').status !== 0) {
      call(screen, 'new-session', '-d', '-x', '200', '-y', '10', '--', 'tmux', '-u', '-L', server, 'attach');
    }
    const seen = ({ tabs }) => tabs.map(({ text }, index) => text.slice(0, (expected[index] ?? text).length));
    for (const end = Date.now() + 10_000; ; await pause(50)) {
      const now = read();
      if (Date.now() < end && seen(now).join('\n') !== expected.join('\n')) continue;
      assert.deepEqual(seen(now), expected);
      return now;
    }
  }
  // What a terminal sends for a click, at this column and line.
  const click = (column, line) => ['M', 'm'].forEach((act) => call(screen, 'send-keys', '-l', `\x1b[<0;${column};${line}${act}`));
  return { registry, repo, tmux, add, open, look, bar, click };
}

test('a sign before the address says that a session works, waits or has finished, and none before it is known', { skip }, async (t) => {
  const { registry, open, look, bar } = setup(t);
  const [main, long, cut] = ['JORCH', 'ABCDEFGHIJKLMNOPQRSTU', 'ABCDEFGHIJKLMNOPQRSTUV'];
  const rows = [['S1', 'orchestrator', main], ['S2', 'run', long], ['S3', 'run', cut], ['S4', 'talk', 'X']]
    .map(([address, type, name]) => (open(address, type, name), { address, name }));
  const marked = (...states) => states.forEach((state, index) => state && assert.equal(markTab(registry, rows[index], state), 'done'));
  // `whole` is a text of 28 signs, the other one of 29: a name of 21 and of 22 beside `run`. A tab is 33 wide, its `│` included.
  const [whole, longer] = [`S2 run ${long}`, `S3 run ${cut}`.slice(0, 28) + '…'];
  assert.deepEqual([`S2 run ${long}`.length, `S3 run ${cut}`.length], [28, 29]);
  const widths = ({ tabs }) => assert.deepEqual(tabs.slice(0, -1).map(({ text }) => text.length), [32, 32, 32]);
  await bar('▶  S1 JORCH ', `   ${whole} `, `   ${longer}`, '   S4 talk X');
  marked('done', 'works', 'waits');
  widths(await bar('▶✓ S1 JORCH ', ` ● ${whole} `, ` ? ${longer}`, '   S4 talk X'));
  look('S2');
  widths(await bar('◆✓ S1 JORCH ', `▶● ${whole} `, ` ? ${longer}`, '   S4 talk X'));
  look('S3');
  marked('works', 'waits', 'done');
  widths(await bar('◆● S1 JORCH ', ` ? ${whole} `, `▶✓ ${longer}`, '   S4 talk X'));
  marked('waits', 'done', 'works');
  look('S4');
  widths(await bar('◆? S1 JORCH ', ` ✓ ${whole} `, ` ● ${longer}`, '▶  S4 talk X'));
  marked(null, null, null, 'waits');
  await bar('◆? S1 JORCH ', ` ✓ ${whole} `, ` ● ${longer}`, '▶? S4 talk X');
  assert.equal(markTab(registry, { address: 'S9', name: 'GONE' }, 'waits'), 'refused', 'no such window');
  markTab(registry, { address: 'S4', name: 'X' }, 'nonsense');
  await bar('◆? S1 JORCH ', ` ✓ ${whole} `, ` ● ${longer}`, '▶  S4 talk X');
});

test('a tab is 33 wide and says the type of its session, none for an orchestrator, and a name is cut after the type', { skip }, async (t) => {
  const { tmux, open, bar } = setup(t);
  const name = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const types = ['orchestrator', 'run', 'framing', 'talk'];
  types.forEach((type, index) => open(`S${index + 1}`, type, name));
  open('S5', 'run', 'LAST'); // the last tab of a line has its spaces cut by what reads the screen
  const texts = ['▶  S1 ABCDEFGHIJKLMNOPQRSTUVWXY…', '   S2 run ABCDEFGHIJKLMNOPQRSTU…', '   S3 frame ABCDEFGHIJKLMNOPQRS…',
    '   S4 talk ABCDEFGHIJKLMNOPQRST…'];
  const { tabs } = await bar(...texts, '   S5 run LAST');
  assert.deepEqual(tabs.slice(0, -1).map(({ text }) => text), texts);
  assert.deepEqual(texts.map((text) => `│${text}`.length), [33, 33, 33, 33]);
  // The type is not in the name of a window, which tmux takes as a target.
  assert.deepEqual(tmux('list-windows', '-F', '#{window_name}').split('\n'), [1, 2, 3, 4].map((i) => `S${i} ${name}`).concat('S5 LAST'));
});

test('a new server has the bar: two lines, an arrow and bold for the current tab, a diamond for the orchestrator', { skip }, async (t) => {
  const { tmux, open, look, bar, click } = setup(t);
  open('S1', 'orchestrator', 'JORCH');
  open('S2', 'run', 'A-NAME-OF-MORE-THAN-22-SIGNS');
  const first = await bar('▶  S1 JORCH ', '   S2 run A-NAME-OF-MORE-THAN');
  assert.deepEqual(first.tabs.map(({ bold, colour }) => [bold, colour]), [[true, VIOLET], [false, ORANGE]]);
  assert.match(first.tabs[1].text, /^   S2 run A-NAME-OF-MORE-THAN-2…$/, 'cut at 28');
  assert.match(first.lines[1], /C-b: n\/p next\/prev · w list · d detach/);
  look('S2');
  const { tabs } = await bar('◆  S1 JORCH ', '▶  S2 run A-NAME-OF-MORE-THAN');
  assert.deepEqual(tabs.map(({ bold, colour }) => [bold, colour]), [[false, VIOLET], [true, ORANGE]]);

  // Opened again and again, the settings are the same, and the tabs past the first line go to the second.
  const settings = () => ['-g', '-s', '-gw', '-gH'].map((which) => tmux('show-options', which).replace(/^message.*$/gm, ''));
  const before = settings();
  for (let index = 3; index <= 9; index++) open(`S${index}`, 'run', 'P');
  assert.deepEqual(settings(), before);
  const others = [4, 5, 6].map((index) => `   S${index} run P `);
  const second = [7, 8, 9].map((index) => `   S${index} run P `);
  const { lines } = await bar('◆  S1', '▶  S2', '   S3 run P ', ...others, ...second);
  assert.match(lines[1], /^│   S7 run P +│   S8 run P +│   S9 run P /); // six tabs of 33 fit in the first of 200 columns
  click(99, 1); // the last column of the third tab
  await bar('◆  S1', '   S2', '▶  S3 run P ', ...others, ...second);
  await pause(500); // sooner, tmux takes it for a double click
  click(35, 2); // inside the second tab of the second line, its first column after the `│`
  await bar('◆  S1', '   S2', '   S3 run P ', ...others, '   S7 run P ', '▶  S8 run P ', '   S9 run P ');
});

test('a server that runs already gets the bar, and its orchestrator and the types of its sessions are known', { skip }, async (t) => {
  const { registry, tmux, add, open, bar } = setup(t);
  const { address, name } = add('S1', 'orchestrator', 'JORCH');
  tmux('new-session', '-d', '-s', 'jorch', '-n', `${address} ${name}`, '--', 'sleep', '600'); // as a version without tabs did
  assert.equal(markTab(registry, { address, name }, 'works'), 'done'); // nothing shows it yet
  add('S2', 'framing', 'GONE'); // a session whose window is gone stops none of the others
  add('S3', 'talk', 'OLD');
  tmux('new-window', '-d', '-t', '=jorch:', '-n', 'S3 OLD', '--', 'sleep', '600');
  open('S4', 'run', 'P');
  await bar('▶● S1 JORCH ', '   S3 talk OLD ', '   S4 run P ');
  tmux('next-window');
  await bar('◆● S1 JORCH ', '▶  S3 talk OLD ', '   S4 run P ');
});

test('a new orchestrator is the first tab, whatever the others are called, and only who looks at the former one is moved', { skip }, async (t) => {
  const { tmux, open, look, bar } = setup(t);
  open('S1', 'talk', 'JORCH');
  open('S2', 'orchestrator', 'JORCH'); // the human looks at the first tab, which is no orchestrator
  await bar('◆  S2 JORCH ', '▶  S1 talk JORCH ');
  open('S3', 'run', 'MAIN'); // of a plan `main`
  look('S3');
  open('S4', 'orchestrator', 'JORCH');
  await bar('◆  S4 JORCH ', '◆  S2 JORCH ', '   S1 talk JORCH ', '▶  S3 run MAIN ');
  look('S4');
  open('S5', 'orchestrator', 'JORCH');
  await bar('▶  S5 JORCH ', '◆  S4 JORCH ', '◆  S2 JORCH ', '   S1 talk JORCH ', '   S3 run MAIN ');
  // Its window gone, another may take the first place: the next orchestrator takes it back.
  tmux('kill-window', '-t', '=jorch:0');
  open('S6', 'run', 'P');
  look('S6');
  open('S7', 'orchestrator', 'JORCH');
  await bar('◆  S7 JORCH ', '▶  S6 run P ', '◆  S4 JORCH ', '◆  S2 JORCH ', '   S1 talk JORCH ', '   S3 run MAIN ');
});

test('a name is only text: it runs nothing, gives no style and breaks no tab', { skip }, async (t) => {
  const { repo, tmux, open, bar } = setup(t);
  const made = join(repo, 'made');
  open('S1', 'orchestrator', 'JORCH');
  // No plan nor session may have such names.
  const names = [`#(touch ${made})`, '#{pid},}', 'a,b}c', '#[fg=red]x'];
  names.forEach((name, index) => open(`S${index + 2}`, 'run', name));
  // A window that something else has renamed: `##` is what makes tmux keep a `#`.
  tmux('rename-window', '-t', '=jorch:=S4 a,b}c', `##(touch ${made})`);
  open('S6', 'run', 'LAST');
  // As the target of a mark, tmux does not find the window of a name that holds `#[`: its tab has no type, as it has no sign.
  const { tabs } = await bar('▶  S1 JORCH ', '   S2 run #(touch ', '   S3 run #{pid},} ', '   #(touch ',
    '   S5 ##[fg=red]x ', '   S6 run LAST ');
  assert.deepEqual(tabs.map(({ colour }) => colour), [VIOLET, ...Array(5).fill(ORANGE)]);
  await pause(1500); // tmux runs the command of a format at most once a second
  assert.equal(existsSync(made), false);
});
