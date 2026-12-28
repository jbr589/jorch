// The tab bar on a real tmux, read as the human sees it: a second server, that nobody looks at, holds the terminal which is attached.
// Without tmux these are skipped: the CI has none. What jorch does when tmux refuses is in harness.test.mjs, with a tmux of the test.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { cleanEnv } from '../src/config.mjs';
import { available, markTab, openWindow } from '../src/runner/tmux.mjs';
import { stopAtEnd } from './helpers/cleanup.mjs';

const skip = !available() && 'no tmux here';
// The style of a tab: its text colour, its background and `bold`. 234 is the background of the bar.
const [CURRENT, WAITS, OTHER, ORCHESTRATOR] = ['16 255 bold', '16 214 bold', '250 234', '141 234'];
const [BAR, ORANGE, WHITE] = ['234', '214', '255'];

// The cells of the lines of a capture with its escapes, each with its character, its colours and whether it is bold.
function cellsOf(lines) {
  let style = { fg: '', bg: '', bold: false }; // a style goes on from a line to the next
  return lines.map((line) => [...line.matchAll(/\x1b\[([\d;]*)m|(.)/gu)].flatMap(([, codes, char]) => {
    if (char) return [{ char, ...style }];
    const all = codes.split(';').map(Number);
    while (all.length) {
      const code = all.shift();
      if (code === 0) style = { fg: '', bg: '', bold: false };
      else if (code === 1 || code === 22) style = { ...style, bold: code === 1 };
      else if (code === 38 || code === 48) style = { ...style, [code === 38 ? 'fg' : 'bg']: `${all.splice(0, 2)[1]}` };
      else if (code === 39 || code === 49) style = { ...style, [code === 39 ? 'fg' : 'bg']: '' };
    }
    return [];
  }));
}

// The backgrounds of a line that are not the one of the bar: [colour, first column, last column].
function painted(cells) {
  const runs = [];
  cells.forEach(({ bg }, column) => {
    if (bg === BAR) return;
    const run = runs.at(-1);
    if (run?.[0] === bg && run[2] === column - 1) run[2] = column;
    else runs.push([bg, column, column]);
  });
  return runs;
}

// Where the `│` of each tab of a line is.
const borders = (line) => [...line].flatMap((char, column) => (char === '│' ? [column] : []));

function setup(t, columns = 200) {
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

  const mark = (address, state) => assert.equal(markTab(registry, registry.get('SELECT * FROM session WHERE address = ?', address), state), 'done');

  // The two lines at the top of the terminal: the text and the style of each tab, and what is painted.
  function read() {
    const cells = cellsOf(call(screen, 'capture-pane', '-p', '-e', '-N').stdout.split('\n').slice(0, 2));
    const full = cells.map((line) => line.map(({ char }) => char).join(''));
    const tabs = cells.flatMap((line, index) => borders(full[index]).map((at, nth, all) => {
      const tab = line.slice(at + 1, all[nth + 1]);
      // What begins a tab, its sign and its address: one style, or all those that are there.
      const style = [...new Set(tab.slice(0, 7).map(({ fg, bg, bold }) => `${fg} ${bg}${bold ? ' bold' : ''}`))].join(' and ');
      const text = tab.map(({ char }) => char).join('');
      return { text: all[nth + 1] ? text : text.trimEnd(), style };
    }));
    return { full, lines: full.map((line) => line.trimEnd()), tabs, painted: cells.map(painted) };
  }
  // Waits until what `pick` takes from the bar is this, then returns the bar.
  async function sees(pick, expected) {
    if (call(screen, 'has-session').status !== 0) {
      call(screen, 'new-session', '-d', '-x', `${columns}`, '-y', '10', '--', 'env', 'TERM=xterm-256color', 'tmux', '-u', '-L', server, 'attach');
    }
    for (const end = Date.now() + 10_000; ; await pause(50)) {
      const now = read();
      if (Date.now() < end && !isDeepStrictEqual(pick(now), expected)) continue;
      assert.deepEqual(pick(now), expected);
      return now;
    }
  }
  // Waits until the tabs begin with these words. A session that works beats: `○` counts as `●` here.
  const bar = (...expected) => sees(({ tabs }) => tabs.map(({ text }, index) => text.replace(/^(.)○/, '$1●')
    .slice(0, (expected[index] ?? text).length)), expected);
  // What a terminal sends for a click, at this column and line.
  const click = (column, line) => ['M', 'm'].forEach((act) => call(screen, 'send-keys', '-l', `\x1b[<0;${column};${line}${act}`));
  return { registry, repo, server, screen, call, tmux, add, open, look, mark, read, sees, bar, click };
}

test('a sign before the address says that a session works, waits or has finished, and none before it is known', { skip }, async (t) => {
  const { registry, open, look, bar } = setup(t);
  const [main, long, cut] = ['JORCH', 'ABCDEFGHIJKLMNOPQRSTU', 'ABCDEFGHIJKLMNOPQRSTUV'];
  const rows = [['S1', 'orchestrator', main], ['S2', 'run', long], ['S3', 'run', cut], ['S4', 'talk', 'X']]
    .map(([address, type, name]) => (open(address, type, name), { address, name }));
  const marked = (...states) => states.forEach((state, index) => state && assert.equal(markTab(registry, rows[index], state), 'done'));
  // `whole` is a text of 26 signs, the other one of 27: a name of 21 and of 22 beside `R`. A tab is 31 wide, its `│` included.
  const [whole, longer] = [`S2 R ${long}`, `S3 R ${cut}`.slice(0, 26) + '…'];
  assert.deepEqual([`S2 R ${long}`.length, `S3 R ${cut}`.length], [26, 27]);
  const widths = ({ tabs }) => assert.deepEqual(tabs.slice(0, -1).map(({ text }) => text.length), [30, 30, 30]);
  await bar('▶  S1 JORCH ', `   ${whole} `, `   ${longer}`, '   S4 T X');
  marked('done', 'works', 'waits');
  widths(await bar('▶✓ S1 JORCH ', ` ● ${whole} `, ` ? ${longer}`, '   S4 T X'));
  look('S2');
  widths(await bar('◆✓ S1 JORCH ', `▶● ${whole} `, ` ? ${longer}`, '   S4 T X'));
  look('S3');
  marked('works', 'waits', 'done');
  widths(await bar('◆● S1 JORCH ', ` ? ${whole} `, `▶✓ ${longer}`, '   S4 T X'));
  marked('waits', 'done', 'works');
  look('S4');
  widths(await bar('◆? S1 JORCH ', ` ✓ ${whole} `, ` ● ${longer}`, '▶  S4 T X'));
  marked(null, null, null, 'waits');
  await bar('◆? S1 JORCH ', ` ✓ ${whole} `, ` ● ${longer}`, '▶? S4 T X');
  assert.equal(markTab(registry, { address: 'S9', name: 'GONE' }, 'waits'), 'refused', 'no such window');
  markTab(registry, { address: 'S4', name: 'X' }, 'nonsense');
  await bar('◆? S1 JORCH ', ` ✓ ${whole} `, ` ● ${longer}`, '▶  S4 T X');
});

test('a tab is 31 wide and says the type of its session in a letter, none for an orchestrator, and a name is cut after it', { skip }, async (t) => {
  const { tmux, open, bar } = setup(t);
  const name = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const rows = [['S1', 'orchestrator'], ['S2', 'run'], ['S3', 'framing'], ['S171', 'talk'], ['S172', 'run']];
  rows.forEach(([address, type]) => open(address, type, name));
  open('S5', 'run', 'LAST'); // the last tab of a line has its spaces cut by what reads the screen
  // Beside an address of four signs, a name keeps 19.
  const texts = ['▶  S1 ABCDEFGHIJKLMNOPQRSTUVW…', '   S2 R ABCDEFGHIJKLMNOPQRSTU…', '   S3 F ABCDEFGHIJKLMNOPQRSTU…',
    '   S171 T ABCDEFGHIJKLMNOPQRS…', '   S172 R ABCDEFGHIJKLMNOPQRS…'];
  const { tabs } = await bar(...texts, '   S5 R LAST');
  assert.deepEqual(tabs.slice(0, -1).map(({ text }) => text), texts);
  assert.deepEqual(texts.map((text) => `│${text}`.length), [31, 31, 31, 31, 31]);
  // The type is not in the name of a window, which tmux takes as a target.
  assert.deepEqual(tmux('list-windows', '-F', '#{window_name}').split('\n'), rows.map(([address]) => `${address} ${name}`).concat('S5 LAST'));
});

test('a new server has the bar: two lines, an arrow on white for the current tab, a diamond for the orchestrator', { skip }, async (t) => {
  const { tmux, open, look, bar, click } = setup(t);
  open('S1', 'orchestrator', 'JORCH');
  open('S2', 'run', 'A-NAME-OF-MORE-THAN-22-SIGNS');
  const first = await bar('▶  S1 JORCH ', '   S2 R A-NAME-OF-MORE-THAN');
  assert.deepEqual(first.tabs.map(({ style }) => style), [CURRENT, OTHER]);
  assert.match(first.tabs[1].text, /^   S2 R A-NAME-OF-MORE-THAN-2…$/, 'cut at 26');
  // No help of the shortcuts, and nothing in its place: the first line ends with the last tab, the second is empty.
  assert.deepEqual([first.lines[0].length, first.lines[1]], [62, '']);
  look('S2');
  const { tabs } = await bar('◆  S1 JORCH ', '▶  S2 R A-NAME-OF-MORE-THAN');
  assert.deepEqual(tabs.map(({ style }) => style), [ORCHESTRATOR, CURRENT]);

  // Opened again and again, the settings are the same, and the tabs past the first line go to the second.
  const settings = () => ['-g', '-s', '-gw', '-gH'].map((which) => tmux('show-options', which).replace(/^message.*$/gm, ''));
  const before = settings();
  for (let index = 3; index <= 9; index++) open(`S${index}`, 'run', 'P');
  assert.deepEqual(settings(), before);
  const others = ['   S4 R P ', '   S5 R P ', '   S6 R P'];
  const second = ['   S7 R P ', '   S8 R P ', '   S9 R P']; // the last one of a line has no space left
  const { lines } = await bar('◆  S1', '▶  S2', '   S3 R P ', ...others, ...second);
  assert.match(lines[1], /^│   S7 R P +│   S8 R P +│   S9 R P$/); // six tabs of 31 fit in the first of 200 columns
  click(93, 1); // the last column of the third tab
  await bar('◆  S1', '   S2', '▶  S3 R P ', ...others, ...second);
  await pause(500); // sooner, tmux takes it for a double click
  click(95, 1); // the first column of the fourth tab after its `│`
  await bar('◆  S1', '   S2', '   S3 R P ', '▶  S4 R P ', ...others.slice(1), ...second);
  await pause(500);
  click(33, 2); // inside the second tab of the second line, its first column after the `│`
  await bar('◆  S1', '   S2', '   S3 R P ', ...others, '   S7 R P ', '▶  S8 R P ', '   S9 R P');
});

// 186 columns hold six tabs of 31, and five of a wider one: the sixth window is the one that tells.
test('six tabs of 31 fill a line of 186 columns, whether the sixth is the current one or not', { skip }, async (t) => {
  const { open, look, bar } = setup(t, 186);
  for (let index = 1; index <= 7; index++) open(`S${index}`, 'run', 'P');
  const texts = [1, 2, 3, 4, 5, 6, 7].map((index) => `   S${index} R P`); // the last one of a line has no space left
  for (const current of [1, 6]) {
    look(`S${current}`);
    const expected = texts.with(current - 1, `▶  S${current} R P`);
    const { lines } = await bar(...expected);
    assert.equal(lines[0].split('│').length - 1, 6);
    assert.equal(lines[1].split('│').length - 1, 1);
  }
});

// The screen stands for the terminal of the human: it keeps in a buffer what reaches its clipboard.
test('what the program of the window on screen copies reaches the clipboard of the terminal, and nothing from another window', { skip }, async (t) => {
  const { registry, repo, server, screen, call, add, bar } = setup(t);
  // A window that prints an OSC 52 with this text once the file of its name is there.
  const copies = (address, text) => openWindow(registry, add(address, 'run', 'P'), ['sh', '-c',
    'until [ -e "$1" ]; do sleep 0.05; done; printf \'\\033]52;c;%s\\007\' "$2"; sleep 600', 'sh',
    join(repo, address), Buffer.from(text).toString('base64')]);
  copies('S1', 'seen on screen');
  copies('S2', 'from another window');
  await bar('▶  S1 R P ', '   S2 R P');
  assert.equal(call(screen, 'set-option', '-s', 'set-clipboard', 'on').status, 0);
  const buffer = (socket) => call(socket, 'show-buffer').stdout;
  async function copy(address, socket, text) {
    writeFileSync(join(repo, address), '');
    for (const end = Date.now() + 10_000; buffer(socket) !== text && Date.now() < end;) await pause(50);
    assert.equal(buffer(socket), text);
  }
  await copy('S1', screen, 'seen on screen');
  // The server of jorch keeps what S2 copies, but sends none of it to the terminal.
  await copy('S2', server, 'from another window');
  await pause(500);
  assert.equal(buffer(screen), 'seen on screen');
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
  await bar('▶● S1 JORCH ', '   S3 T OLD ', '   S4 R P');
  tmux('next-window');
  await bar('◆● S1 JORCH ', '▶  S3 T OLD ', '   S4 R P');
});

test('a new orchestrator is the first tab, whatever the others are called, and only who looks at the former one is moved', { skip }, async (t) => {
  const { tmux, open, look, bar } = setup(t);
  open('S1', 'talk', 'JORCH');
  open('S2', 'orchestrator', 'JORCH'); // the human looks at the first tab, which is no orchestrator
  await bar('◆  S2 JORCH ', '▶  S1 T JORCH');
  open('S3', 'run', 'MAIN'); // of a plan `main`
  look('S3');
  open('S4', 'orchestrator', 'JORCH');
  await bar('◆  S4 JORCH ', '◆  S2 JORCH ', '   S1 T JORCH ', '▶  S3 R MAIN');
  look('S4');
  open('S5', 'orchestrator', 'JORCH');
  await bar('▶  S5 JORCH ', '◆  S4 JORCH ', '◆  S2 JORCH ', '   S1 T JORCH ', '   S3 R MAIN');
  // Its window gone, the others move up and a new one goes last: the next orchestrator takes the first place.
  tmux('kill-window', '-t', '=jorch:0');
  open('S6', 'run', 'P');
  look('S6');
  open('S7', 'orchestrator', 'JORCH');
  await bar('◆  S7 JORCH ', '◆  S4 JORCH ', '◆  S2 JORCH ', '   S1 T JORCH ', '   S3 R MAIN ', '▶  S6 R P');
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
  const { tabs } = await bar('▶  S1 JORCH ', '   S2 R #(touch ', '   S3 R #{pid},} ', '   #(touch ',
    '   S5 ##[fg=red]x ', '   S6 R LAST');
  assert.deepEqual(tabs.map(({ style }) => style), [CURRENT, ...Array(5).fill(OTHER)]);
  await pause(1500); // tmux runs the command of a format at most once a second
  assert.equal(existsSync(made), false);
});

test('show run inside the tmux of jorch changes the window of who looks at it, and attaches nothing', { skip }, async (t) => {
  const { registry, server, tmux, add, open, bar } = setup(t);
  open('S1', 'talk', 'A');
  const session = add('S2', 'talk', 'B');
  openWindow(registry, session, ['sleep', '600']);
  await bar('▶  S1 T A', '   S2 T B'); // somebody looks
  const [script, done] = [join(registry.dir, 'show.mjs'), join(registry.dir, 'shown')];
  const from = new URL('../src/runner/tmux.mjs', import.meta.url).href;
  writeFileSync(script, `import { writeFileSync } from 'node:fs';
import { show } from ${JSON.stringify(from)};
show(${JSON.stringify({ id: registry.id })}, ${JSON.stringify(session)});
writeFileSync(${JSON.stringify(done)}, process.env.TMUX.split(',')[0]);
`);
  // A window of this server, so that tmux gives it TMUX, as to a shell that the human has opened there.
  tmux('new-window', '-d', '-t', '=jorch:', '-n', 'shell', '--', process.execPath, script);
  await bar('   S1 T A', '▶  S2 T B');
  for (const end = Date.now() + 10_000; !existsSync(done) && Date.now() < end; ) await pause(50);
  assert.ok(readFileSync(done, 'utf8').endsWith(`/${server}`), 'it has returned, with the socket of this tmux');
  assert.equal(tmux('list-clients').split('\n').length, 1, 'nothing has attached');
});

test('a tab that waits is orange unless it is the current one, which is white in every state, and the others have the background of the bar', { skip }, async (t) => {
  const { open, look, mark, sees } = setup(t);
  open('S1', 'orchestrator', 'JORCH');
  open('S2', 'run', 'P');
  open('S3', 'talk', 'P');
  open('S4', 'orchestrator', 'JORCH'); // the tabs: S4, S1, S2, S3
  // The text of each tab up to its address, its style, and all that is painted. The tab of the place `n` has the columns 31n+1 to 31n+30.
  const shows = (tabs, ...orange) => sees((now) => [now.tabs.map(({ text, style }) => [text.slice(0, 5).replace('○', '●'), style]), now.painted],
    [tabs, [orange.map(([colour, place]) => [colour, 31 * place + 1, 31 * place + 30]), []]]);

  mark('S1', 'waits');
  mark('S2', 'waits');
  mark('S3', 'works');
  await shows([['▶  S4', CURRENT], ['◆? S1', WAITS], [' ? S2', WAITS], [' ● S3', OTHER]], [WHITE, 0], [ORANGE, 1], [ORANGE, 2]);
  look('S2');
  await shows([['◆  S4', ORCHESTRATOR], ['◆? S1', WAITS], ['▶? S2', CURRENT], [' ● S3', OTHER]], [ORANGE, 1], [WHITE, 2]);
  look('S1');
  mark('S4', 'done');
  mark('S2', 'done');
  await shows([['◆✓ S4', ORCHESTRATOR], ['▶? S1', CURRENT], [' ✓ S2', OTHER], [' ● S3', OTHER]], [WHITE, 1]);
  look('S3');
  await shows([['◆✓ S4', ORCHESTRATOR], ['◆? S1', WAITS], [' ✓ S2', OTHER], ['▶● S3', CURRENT]], [ORANGE, 1], [WHITE, 3]);
  look('S2');
  await shows([['◆✓ S4', ORCHESTRATOR], ['◆? S1', WAITS], ['▶✓ S2', CURRENT], [' ● S3', OTHER]], [ORANGE, 1], [WHITE, 2]);
});

test('the sign of a session that works is ● for a second then ○ for a second, all together, and ? and ✓ do not move', { skip }, async (t) => {
  const { open, mark, sees, read } = setup(t);
  for (let index = 1; index <= 4; index++) open(`S${index}`, 'run', 'P');
  ['works', 'works', 'waits', 'done'].forEach((state, index) => mark(`S${index + 1}`, state));
  const signs = ({ tabs }) => tabs.map(({ text }) => text[1]).join('');
  const together = /^(●●|○○)\?✓$/;
  let last = signs(await sees((now) => together.test(signs(now)), true));
  // When each change is seen. The first one may be early, as the terminal has just attached: the four phases after it are whole.
  const changes = [];
  for (const end = Date.now() + 12_000; changes.length < 6 && Date.now() < end; await pause(50)) {
    const now = signs(read());
    assert.match(now, together); // at each look
    if (now !== last) changes.push({ at: Date.now(), sign: now[0] });
    last = now;
  }
  assert.equal(changes.length, 6, 'the signs beat');
  assert.deepEqual(changes.slice(1).map(({ sign }) => sign), changes.slice(0, -1).map(({ sign }) => (sign === '●' ? '○' : '●')));
  // tmux draws again a little more than a second after the last time, so once in many minutes it steps over a second of the clock, and
  // the sign then stays for two. One phase of the four may be that long, not two: a beat that is slow each time, or every other, has two.
  const phases = changes.slice(2).map(({ at }, index) => at - changes[index + 1].at);
  const long = phases.filter((phase) => phase >= 1500);
  assert.ok(phases.every((phase) => phase > 600 && phase < 2500) && long.length <= 1, `phases of ${phases.join(', ')} ms`);
});

// The tabs `S<first>` to `S<last>`, none of them current: the last one of a line has no space left.
const plain = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => `   S${first + index} R P`);
// The same texts, each but the last one of its line with its space.
const spaced = (...lines) => lines.flatMap((line) => line.map((text, index) => (index < line.length - 1 && !text.endsWith('…') ? `${text} ` : text)));
const places = (width, count) => Array.from({ length: count }, (_, index) => width * index);

test('14 windows at 191 columns are all there in narrower tabs, and are 31 wide again once two have closed', { skip }, async (t) => {
  const { tmux, open, sees, bar } = setup(t, 191);
  const long = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let index = 1; index <= 14; index++) open(`S${index}`, 'run', index === 3 ? long : 'P');
  const cut = (width) => `   S3 R ${long}`.slice(0, width - 2) + '…';
  const laid = (width, first, second) => sees(({ lines }) => lines.map(borders), [places(width, first), places(width, second)]);
  const close = (address) => tmux('kill-window', '-t', `=jorch:=${address} P`);

  await laid(27, 7, 7);
  const { tabs, lines } = await bar(...spaced(['▶  S1 R P', ...plain(2, 2), cut(27), ...plain(4, 7)], plain(8, 14)));
  assert.equal(tabs[2].text, cut(27));
  assert.doesNotMatch(lines[1], /\+/);
  close('S14'); // 13 need seven places on a line still
  await laid(27, 7, 6);
  close('S2');
  await laid(31, 6, 6);
  await bar(...spaced(['▶  S1 R P', cut(31), ...plain(4, 7)], plain(8, 13)));
});

test('at 80 columns the tabs are 20 wide, and the end of the second line counts those not shown, on orange when one of them waits', { skip }, async (t) => {
  const { tmux, open, mark, sees, bar } = setup(t, 80);
  for (let index = 1; index <= 14; index++) open(`S${index}`, 'run', 'P');
  // The borders of the tabs, the end of the second line after them, and what is painted.
  const end = (tabs, text, ...painted) => sees((now) => [now.lines.map(borders), now.full[1].slice(20 * tabs), now.painted],
    [[places(20, 4), places(20, tabs)], text.padStart(80 - 20 * tabs), [[[WHITE, 1, 19]], painted]]);
  const seventh = [ORANGE, 41, 59]; // the last tab that is shown

  await end(3, ' +7 ');
  await bar(...spaced(['▶  S1 R P', ...plain(2, 4)], plain(5, 7).with(2, `${plain(7, 7)[0]}${' '.repeat(27)}+7`)));
  mark('S7', 'waits'); // shown: its own tab says it
  mark('S8', 'works');
  await end(3, ' +7 ', seventh);
  mark('S8', 'waits'); // the first one that is not shown
  await end(3, ' ? +7 ', seventh, [ORANGE, 74, 79]);
  mark('S8', 'done');
  mark('S14', 'waits'); // the last one
  const { tabs } = await end(3, ' ? +7 ', seventh, [ORANGE, 74, 79]);
  assert.equal(tabs.length, 7);
  mark('S7', 'done');
  mark('S14', 'done');
  await end(3, ' +7 ');
  for (let index = 14; index > 9; index--) tmux('kill-window', '-t', `=jorch:=S${index} P`);
  await end(3, ' +2 ');
  // Eight are all shown: nothing is left to count.
  tmux('kill-window', '-t', '=jorch:=S9 P');
  await sees((now) => [now.lines.map(borders), /\+/.test(now.lines[1])], [[places(20, 4), places(20, 4)], false]);
});

test('a click takes the narrow tab of the second line that is under it, after a window before it has closed', { skip }, async (t) => {
  const { tmux, open, sees, bar, click } = setup(t, 191);
  for (let index = 1; index <= 14; index++) open(`S${index}`, 'run', 'P');
  await bar(...spaced(['▶  S1 R P', ...plain(2, 7)], plain(8, 14)));
  tmux('kill-window', '-t', '=jorch:=S2 P');
  const second = spaced(plain(9, 14));
  const first = ['▶  S1 R P ', ...spaced(plain(3, 8))];
  await bar(...first, ...second);
  await sees(({ lines }) => lines.map(borders), [places(27, 7), places(27, 6)]);
  const clicked = (nth) => bar(...first.with(0, '   S1 R P '), ...second.with(nth, second[nth].replace(' ', '▶')));
  click(81, 2); // the last column of the third tab of the second line, S11
  await clicked(2);
  await pause(500); // sooner, tmux takes it for a double click
  click(83, 2); // the first column of the fourth one after its `│`
  await clicked(3);
});

test('a server that runs already has its holes closed, and loses the help, at the next window that opens', { skip }, async (t) => {
  const { tmux, add, open, sees, bar } = setup(t, 186);
  const rows = [1, 2, 3, 4].map((index) => add(`S${index}`, 'run', 'P'));
  tmux('new-session', '-d', '-s', 'jorch', '-n', 'S1 P', '--', 'sleep', '600');
  // As a version before this bar left it: its help, and windows where others have closed.
  tmux('set-option', '-g', 'status-right', ' C-b: n/p next/prev ');
  [3, 7, 9].forEach((place, index) => tmux('new-window', '-d', '-t', `=jorch:${place}`, '-n', `${rows[index + 1].address} P`, '--', 'sleep', '600'));
  open('S5', 'run', 'P'); // it takes the first hole
  await bar(...spaced(['▶  S1 R P', '   S5 R P', ...plain(2, 4)]));
  await sees(({ lines }) => [borders(lines[0]), lines[1]], [places(31, 5), '']);
  assert.equal(tmux('list-windows', '-F', '#{window_index}'), '0\n1\n2\n3\n4');
});
