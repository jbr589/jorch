// `jorch read`: the conversation of a session as a text. The conversations are written by hand, with made-up words and the form of
// the rows of the harness; the registry is seeded.
import { makeRepo, run, seed, tempDir, CLI } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { shellQuote } from '../src/config.mjs';
import { fingerprint } from '../src/harness/claude-code.mjs';
import { wrap } from '../src/read.mjs';

const SECRET = `AKIA${'0'.repeat(16)}`;
const HIDDEN = '<hidden: looks like an AWS access key id>';
const KEY_HIDDEN = '<hidden: looks like a private key>';
const BEGIN = `-----BEGIN ${'PRIVATE'} KEY-----`;
const END = `-----END ${'PRIVATE'} KEY-----`;
const TZ = 'Asia/Tokyo'; // nine hours after the times of the rows, all year
const PROMPT = 'Follow the plan.\nThen report.';

// The rows of the harness.
const stamp = (minute) => `2026-03-10T00:${String(minute).padStart(2, '0')}:00.000Z`;
const said = (content, more = {}, minute = 12) =>
  ({ type: 'user', timestamp: stamp(minute), origin: { kind: 'human' }, message: { role: 'user', content }, ...more });
const machine = (content, more = {}) => said(content, { origin: undefined, isMeta: true, ...more });
const claude = (content, more = {}, minute = 13) =>
  ({ type: 'assistant', timestamp: stamp(minute), message: { role: 'assistant', content }, ...more });
const text = (words) => ({ type: 'text', text: words });
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (id, content, more = {}, beside = []) => ({
  type: 'user', timestamp: stamp(14),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...more.block }, ...beside] },
  ...more.row,
});
const queued = (prompt, origin = 'human', minute = 15) =>
  ({ type: 'attachment', timestamp: stamp(minute), attachment: { type: 'queued_command', prompt, origin: origin && { kind: origin } } });
const asked = (id, questions) => claude([use(id, 'AskUserQuestion', { questions })]);
const answered = (id, questions, answers, annotations, source = 'user_temporary') => result(id, 'answered',
  { row: { toolUseResult: { questions, answers, annotations }, permissionDecision: { source } } });
const question = (words, ...labels) => ({ question: words, header: 'H', options: labels.map((label) => ({ label, description: 'd' })) });

// A registry with the session S7 of the repository `library`, and its conversations, each a list of rows or of lines.
function setUp(t, conversations = [], { state = 'closed' } = {}) {
  const made = makeRepo(t);
  const registry = made.registry();
  const folder = tempDir(t);
  const sql = (query, ...values) => seed(registry, (tx) => tx.run(query, ...values));
  sql("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'library')", made.repo);
  const session = (address, name, type = 'talk', now = state) =>
    sql('INSERT INTO session (address, name, repo, type, state) VALUES (?, ?, ?, ?, ?)', address, name, made.repo, type, now);
  session('S7', 'LOAN-REMINDERS');
  const paths = [];
  // Named so that the order of the names is not the one in which they come.
  const conversation = (rows, path = join(folder, `${'zyxw'[paths.length]}.jsonl`)) => {
    if (rows) writeFileSync(path, rows.map((row) => `${typeof row === 'string' ? row : JSON.stringify(row)}\n`).join(''));
    sql('INSERT INTO transcript (session, harness_id, path) VALUES (?, ?, ?)', 'S7', `H${paths.length}`, path);
    paths.push(path);
    return path;
  };
  conversations.forEach((rows) => conversation(rows));
  const env = { TZ };
  const read = async (...args) => {
    const { code, stdout, stderr } = await made.jorch(['read', ...args], { env });
    assert.deepEqual([code, stderr], [0, '']);
    return stdout.slice(0, -1);
  };
  const refused = async (...args) => {
    const { code, stdout, stderr } = await made.jorch(args, { env });
    assert.deepEqual([code, stdout], [3, '']);
    return stderr.slice(0, -1);
  };
  return { ...made, registry, folder, sql, session, paths, conversation, read, refused };
}
const HEAD = 'S7 LOAN-REMINDERS, talk, library: closed';
const lines = (...all) => all.join('\n');

test('every conversation in the order in which they came, each entry under who speaks and when', async (t) => {
  const two = [question('Which branch?', 'main', 'dev'), question('How many?', 'one', 'two', 'three')];
  const one = [question('Should late borrowers get it?', 'Yes', 'No')];
  const made = setUp(t, [[
    said(PROMPT, {}, 11),
    { type: 'queue-operation', operation: 'enqueue', timestamp: stamp(12), content: 'Never shown twice.' },
    { type: 'mode', mode: 'auto' },
    said('Should late borrowers get the email too?\n  Now.'),
    claude([{ type: 'thinking', thinking: 'silent' }]),
    claude([text('I look at how the loans are stored.')]),
    claude([use('t1', 'Bash', { command: 'ls loans', description: 'List the loan files' })]),
    result('t1', 'loans.csv'),
    claude([use('t2', 'Agent', { prompt: 'long', summary: 'Review the reminder' }), use('t3', 'Read', { limit: 3, file_path: 'a/b.mjs' }),
      use('t4', 'Empty', {})], {}, 16),
    claude([text('Done.'), text(' \n '), text('Really.')], {}, 17),
    claude([text('\n')], {}, 17),
    claude([text('Not mine.')], { isSidechain: true }),
    queued('And the fines?'),
    asked('q1', one),
    answered('q1', one, { [one[0].question]: 'Yes' }, { [one[0].question]: { notes: 'Only once.' } }),
    asked('q2', two),
    answered('q2', two, { [two[1].question]: ['one', 'two'], [two[0].question]: 'dev' }, {}, undefined),
    asked('q3', one),
    answered('q3', one, { [one[0].question]: 'No' }, undefined, 'hook'),
    asked('q4', one),
    answered('q4', one, {}, {}),
    said(PROMPT, {}, 18),
  ], [
    machine('<task-notification>\n<task-id>b1</task-id>\n<summary>The build is over</summary>\n</task-notification>', { isMeta: undefined,
      origin: { kind: 'task-notification' } }),
    machine('<system-reminder>\n\n  A notice.\nMore.\n</system-reminder>'),
    queued('<cross-session-message from="S2">\nHello.', 'peer'),
    { type: 'system', subtype: 'compact_boundary', timestamp: stamp(20), content: 'Conversation compacted' },
    machine('This session is being continued.\nSummary.', { isMeta: undefined, origin: undefined, isCompactSummary: true }),
    { type: 'system', subtype: 'informational', timestamp: stamp(20), content: 'left out' },
    said([text('Look:'), { type: 'image', source: {} }], {}, 21),
    said([{ type: 'image', source: {} }], {}, 22),
    claude([use('t5', 'Bash', { command: 'rm x' })], {}, 23),
    result('t5', 'refused', { row: { userFeedback: 'Not that file.', permissionDecision: { source: 'user_reject' } } }),
    claude([use('t6', 'Bash', { command: 'ls' })], {}, 24),
    result('t6', 'ok', { row: { permissionDecision: { source: 'user_temporary' } } }, [text('Yes, and keep the list.')]),
    result('t7', 'The tool was refused, the user said: stop here', { block: { is_error: true } }),
    said('<bash-input>ls</bash-input>', { origin: undefined }, 25),
    said('<bash-stdout>a.txt</bash-stdout><bash-stderr></bash-stderr>', { origin: undefined }),
    said('<local-command-stdout>bye</local-command-stdout>', { origin: undefined }),
    said('<command-name>/clear</command-name>', { origin: undefined, timestamp: 'never' }),
    said('A branch that a rewind has left.', {}, 26),
    said('The branch that goes on.', {}, 26),
    machine('<local-command-caveat>Caveat.</local-command-caveat>', { isMeta: true }),
    machine('<a>\n</a>'),
    said('<local-command-stdout>typed by you</local-command-stdout>', {}, 27),
    claude([use('t8', 'Bash', { command: 'w' })], {}, 28),
    result('t8', 'ok', { row: { permissionDecision: { source: 'hook' } } }, [text('From where?')]),
  ]]);
  seed(made.registry, (tx) => tx.run('INSERT INTO sent_prompt (session, fingerprint) VALUES (?, ?)', 'S7', fingerprint(PROMPT)));
  const at = (who, minute) => `${who}, 2026-03-10 09:${minute}`;
  assert.equal(await made.read('S7'), lines(HEAD,
    '', 'conversation 1 of 2',
    '', at('jorch', 11), '  Follow the plan.', '  Then report.',
    '', at('you', 12), '  Should late borrowers get the email too?', '    Now.',
    '', at('Claude', 13), '  I look at how the loans are stored.', '  - Bash: List the loan files', '  - Agent: Review the reminder',
    '  - Read: a/b.mjs', '  - Empty', '  ', '  Done.', '  ', '  Really.',
    '', at('you', 15), '  And the fines?',
    '', at('Claude', 13), '  - AskUserQuestion:', '    Should late borrowers get it?', '      * Yes', '      * No',
    '', at('you', 14), '  Yes', '  note: Only once.',
    '', at('Claude', 13), '  - AskUserQuestion:', '    1. Which branch?', '      * main', '      * dev', '    2. How many?', '      * one',
    '      * two', '      * three',
    '', at('you', 14), '  1. dev', '  2. one, two',
    '', at('Claude', 13), '  - AskUserQuestion:', '    Should late borrowers get it?', '      * Yes', '      * No',
    '', at('a hook', 14), '  No',
    '', at('Claude', 13), '  - AskUserQuestion:', '    Should late borrowers get it?', '      * Yes', '      * No',
    '', at('you', 18), '  Follow the plan.', '  Then report.',
    '', 'conversation 2 of 2',
    '  ', '  (The build is over)',
    '  ', '  (A notice.)',
    '  ', '  (Hello.)',
    '  ', '  (the conversation was summarized here)',
    '  ', '  (This session is being continued.)',
    '', at('you', 21), '  Look:', '  [image]',
    '', at('you', 22), '  [image]',
    '', at('Claude', 23), '  - Bash: rm x',
    '', at('you', 14), '  Not that file.',
    '', at('Claude', 24), '  - Bash: ls',
    '', at('you', 14), '  Yes, and keep the list.',
    '', at('unknown', 14), '  The tool was refused, the user said: stop here',
    '', at('you', 25), '  <bash-input>ls</bash-input>',
    '', 'unknown', '  <command-name>/clear</command-name>',
    '', at('you', 26), '  A branch that a rewind has left.',
    '', at('you', 26), '  The branch that goes on.',
    '  ', '  (<local-command-caveat>Caveat.</local-command-caveat>)',
    '  ', '  (<a>)',
    '', at('you', 27), '  <local-command-stdout>typed by you</local-command-stdout>',
    '', at('Claude', 28), '  - Bash: w',
    '', at('unknown', 14), '  From where?'));
});

test('--full adds the whole input of each call, and its result under it', async (t) => {
  const made = setUp(t, [[
    claude([use('a', 'Bash', { command: 'ls a\nls "b"', description: 'List', timeout: 5, flags: [], deep: { list: ['x', { y: true }] } }),
      use('b', 'Read', { file_path: 'c' })]),
    result('b', [text('second\nlines'), { type: 'image' }, { type: 'tool_reference', tool_name: 'Grep' }]),
    result('a', 'first', { block: { is_error: true } }),
    result('a', 'a second result'),
    claude([use('d', 'AskUserQuestion', { questions: [{ q: 1 }] })]),
    claude([use('c', 'Stop', 'bare')], {}, 15),
    result('gone', 'of no call here'),
    said('<bash-stdout>out</bash-stdout>', { origin: undefined }),
  ]]);
  const at = (who, minute) => `${who}, 2026-03-10 09:${minute}`;
  assert.equal(await made.read('S7', '--full'), lines(HEAD,
    '', at('Claude', 13), '  - Bash: List',
    '    input:',
    '      command:', '        ls a', '        ls "b"',
    '      description:', '        List',
    '      timeout:', '        5',
    '      flags:', '        []',
    '      deep.list[0]:', '        x',
    '      deep.list[1].y:', '        true',
    '    result (error):', '      first',
    '  - Read: c',
    '    input:', '      file_path:', '        c',
    '    result:', '      second', '      lines', '      [image]', '      [tool: Grep]',
    '  ', '  result:', '    a second result',
    '  - AskUserQuestion', '    input:', '      questions[0].q:', '        1',
    '  - Stop: bare',
    '    input:', '      bare',
    '  ', '  result:', '    of no call here',
    '  ', '  result:', '    <bash-stdout>out</bash-stdout>'));
  const short = await made.read('S7');
  assert.equal(short, lines(HEAD, '', at('Claude', 13), '  - Bash: List', '  - Read: c', '  - AskUserQuestion', '  - Stop: bare'));
});

test('the line of a call and that of a notice are cut at 150 characters', async (t) => {
  const made = setUp(t, [[
    claude([use('a', 'Bash', { description: 'x'.repeat(142) }), use('b', 'Bash', { description: `${'y'.repeat(142)}z\nmore` })]),
    machine('n'.repeat(148)),
    machine('m'.repeat(149)),
  ]]);
  assert.deepEqual((await made.read('S7')).split('\n').slice(3), [`  - Bash: ${'x'.repeat(142)}`, `  - Bash: ${'y'.repeat(141)}…`,
    '  ', `  (${'n'.repeat(148)})`, '  ', `  (${'m'.repeat(147)}…)`]);
});

test('a line that looks like a secret is hidden wherever it stands, before any cut, and a private key up to its end', async (t) => {
  const asks = [question(`Is ${SECRET} right?`, `use ${SECRET}`)];
  const far = `${'w '.repeat(66)}${SECRET}`; // past the cut of a line, which would leave a part that nothing recognizes
  const made = setUp(t, [[
    said(`before\n${SECRET}\nafter`),
    said(`${BEGIN}\nAAAA\n${END}\nafter the key`),
    said(`${BEGIN} AAAA ${END}\non one line`),
    said(`${BEGIN}\nAAAA`),
    said('the next entry is read'),
    claude([use('a', 'Bash', { command: `ls\nexport K=${SECRET}`, description: far, [SECRET]: 'v' })]),
    result('a', `${BEGIN}\nBBBB`),
    claude([use('b', SECRET, { command: `ls\n${SECRET}` })]),
    asked('q', asks),
    answered('q', asks, { [asks[0].question]: `use ${SECRET}` }, { [asks[0].question]: { notes: SECRET } }),
    machine(`<summary>${far}</summary>`),
  ]]);
  const whole = await made.read('S7', '--full');
  assert.doesNotMatch(whole, /AKIA|AAAA|BBBB/);
  const at = (who, minute) => `${who}, 2026-03-10 09:${minute}`;
  assert.equal(await made.read('S7'), lines(HEAD,
    '', at('you', 12), '  before', `  ${HIDDEN}`, '  after',
    '', at('you', 12), `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`, '  after the key',
    '', at('you', 12), `  ${KEY_HIDDEN}`, '  on one line',
    '', at('you', 12), `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`,
    '', at('you', 12), '  the next entry is read',
    '', at('Claude', 13), `  - Bash: ${HIDDEN}`, `  - ${HIDDEN}: ls ${HIDDEN}`, '  - AskUserQuestion:', `    ${HIDDEN}`, `      * ${HIDDEN}`,
    '', at('you', 14), `  ${HIDDEN}`, `  ${HIDDEN}`,
    '  ', `  (${HIDDEN})`));
  assert.ok(whole.includes(lines('      command:', '        ls', `        ${HIDDEN}`, '      description:', `        ${HIDDEN}`)));
  assert.ok(whole.includes(lines(`      ${HIDDEN}:`, '        v', '    result:', `      ${KEY_HIDDEN}`, `      ${KEY_HIDDEN}`)));
});

test('a secret next to or cut by a terminal sequence is hidden, and so is a key whose first or last line is coloured', async (t) => {
  const cut = (mark) => mark.replace('PRIVATE', 'PRIV\x1b[0mATE');
  const made = setUp(t, [[
    said(`key\x1b[31m${SECRET}\x1b[0m\n${SECRET.slice(0, 8)}\x1b[1m${SECRET.slice(8)}\n\x1b[32mok\x1b[0m`),
    said(`\x1b[31m${cut(BEGIN)}\x1b[0m\nAAAA\n${END}\nfirst`),
    said(`${BEGIN}\nBBBB\n\x1b[31m${cut(END)}\x1b[0m\nsecond`),
    said(`${BEGIN} CCCC ${cut(END)}\nthird`),
    said(`${END} ${cut(BEGIN)}\nDDDD`),
    said(`\x1b]0;${BEGIN}\x07\nEEEE`),
    claude([use('a', 'Bash', { command: `echo \x1b[31m${SECRET}` })]),
    result('a', `key\x1b[31m${SECRET}`),
  ]]);
  assert.doesNotMatch(await made.read('S7', '--full'), /AKIA|0{8}|AAAA|BBBB|CCCC|DDDD|EEEE/);
  const at = 'you, 2026-03-10 09:12';
  const shown = await made.read('S7');
  assert.equal(shown.split('\n\nClaude, ')[0], lines(HEAD,
    '', at, `  ${HIDDEN}`, `  ${HIDDEN}`, '  \uFFFD[32mok\uFFFD[0m',
    '', at, `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`, '  first',
    '', at, `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`, '  second',
    '', at, `  ${KEY_HIDDEN}`, '  third',
    '', at, `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`,
    '', at, `  ${KEY_HIDDEN}`, `  ${KEY_HIDDEN}`));
});

test('no control character reaches the reader, and no line of a conversation stands at the start of a line', async (t) => {
  const forged = 'ok\r\nyou, 2026-03-10 09:00\rS9 X, talk, y: closed\n\u001b[2J\u009b\u202eend\tof';
  const safe = ['  ok', '  you, 2026-03-10 09:00', '  S9 X, talk, y: closed', '  \uFFFD[2J\uFFFD\uFFFDend    of'];
  const made = setUp(t, [[said(forged), claude([use('a', 'Bash\u202e', { description: `a\nyou\u202e`, 'k\nyou': forged })]), result('a', forged)]]);
  made.sql("UPDATE session SET name = 'N\u001bM' WHERE address = 'S7'");
  const out = await made.read('S7', '--full');
  assert.doesNotMatch(out.replaceAll('\n', ''), /[\p{Cc}\p{Bidi_Control}]/u);
  assert.deepEqual(out.split('\n').filter((line) => line && !line.startsWith('  ')),
    ['S7 N\uFFFDM, talk, library: closed', 'you, 2026-03-10 09:12', 'Claude, 2026-03-10 09:13']);
  assert.ok(out.includes(lines('you, 2026-03-10 09:12', ...safe)));
  assert.ok(out.includes(lines('  - Bash\uFFFD: a you\uFFFD', '    input:')));
  assert.ok(out.includes(lines('      k you:', ...safe.map((line) => `      ${line}`))));
});

test('lines and rows that cannot be read are counted at the end of their conversation, other types of rows are not', async (t) => {
  const broken = [
    said('first'), '', '   ', 'not json', 'null', { type: 'unheard-of', message: 7 }, { type: 'user' }, said(7), said([{ type: 'text' }]),
    claude('words'), claude([null]), claude([use('a', 7, {})]), { type: 'attachment' },
    { type: 'attachment', attachment: { type: 'queued_command' } }, result('a', 7), '{"type":"assist',
  ];
  const made = setUp(t, [broken, [said('second'), 'half'], [{ type: 'mode' }], []], { state: 'reported' });
  const at = 'you, 2026-03-10 09:12';
  assert.equal(await made.read('S7'), lines('S7 LOAN-REMINDERS, talk, library: reported',
    '', 'conversation 1 of 4', '', at, '  first', '', 'Claude, 2026-03-10 09:13', '  words', '', '10 lines of this conversation could not be read',
    '', 'conversation 2 of 4', '', at, '  second', '', '1 line of this conversation could not be read',
    '', 'conversation 3 of 4', '', 'this conversation holds no entry',
    '', 'conversation 4 of 4', '', 'this conversation holds no entry'));
});

test('a file that is gone or is no file is named in its place, and when none can be read the command refuses', async (t) => {
  const made = setUp(t, [[said('first')], [said('second')]]);
  const [gone, kept] = made.paths;
  const folder = join(made.folder, 'folder');
  const fifo = join(made.folder, 'fifo');
  mkdirSync(folder);
  execFileSync('mkfifo', [fifo]);
  made.conversation(null, folder);
  made.conversation(null, fifo);
  rmSync(gone);
  const no = (path) => `the file of this conversation cannot be read (not a regular file): ${path}`;
  assert.equal(await made.read('S7'), lines(HEAD,
    '', 'conversation 1 of 4', '', `the file of this conversation is gone: ${gone}`,
    '', 'conversation 2 of 4', '', 'you, 2026-03-10 09:12', '  second',
    '', 'conversation 3 of 4', '', no(folder),
    '', 'conversation 4 of 4', '', no(fifo)));
  rmSync(kept);
  assert.equal(await made.refused('read', 'S7'), `refused: no-conversation: S7: the file of this conversation is gone: ${gone}; `
    + `the file of this conversation is gone: ${kept}; ${no(folder)}; ${no(fifo)}. Claude Code deletes old conversations by itself `
    + 'after the days of its setting cleanupPeriodDays');
  made.sql('DELETE FROM transcript WHERE path IN (?, ?)', gone, kept);
  assert.equal(await made.refused('read', 'S7'), `refused: no-conversation: S7: ${no(folder)}; ${no(fifo)}`);
});

test('an unknown address, a session without conversation, and a closed one that show sends to read', async (t) => {
  const made = setUp(t);
  made.session('S8', 'OPEN', 'run', 'launched');
  assert.equal(await made.refused('read', 'S9'), 'refused: unknown-session: there is no session S9');
  assert.equal(await made.refused('read', 'S7'), 'refused: no-conversation: S7 has no conversation: its start may have failed');
  assert.equal(await made.refused('show', 'S7'),
    'refused: unknown-session: there is no open session S7: it is closed, and its conversation is read with: jorch read S7');
  assert.equal(await made.refused('show', 'S9'), 'refused: unknown-session: there is no open session S9: jorch status');
  assert.equal((await made.jorch(['read'])).stderr, 'usage: jorch read <session> [--full]\n');
});

test('it only reads: the registry, the files and the archived mark stay, and a refusal is not recorded', async (t) => {
  const made = setUp(t, [[said('first')]]);
  const mark = join(made.folder, 'z', 'archived.json');
  mkdirSync(join(made.folder, 'z'));
  writeFileSync(mark, '{"archived":true}');
  const state = () => [made.registry.dump(), readdirSync(made.folder, { recursive: true }).sort(), readFileSync(mark, 'utf8'),
    readFileSync(made.paths[0], 'utf8'), readdirSync(made.state).filter((name) => !/-(wal|shm)$/.test(name)).sort(),
    made.git('worktree', 'list'), made.git('for-each-ref')];
  const before = state();
  await made.read('S7', '--full');
  await made.refused('read', 'S9');
  assert.deepEqual(state(), before);

  const empty = join(tempDir(t), 'state');
  const { code, stderr } = await made.jorch(['read', 'S7'], { env: { JORCH_STATE_DIR: empty } });
  assert.deepEqual([code, stderr.startsWith('refused: no-registry: '), existsSync(empty)], [3, true, false]);
});

test('piped into a command that stops early, it ends without an error', async (t) => {
  const made = setUp(t, [[said('a line\n'.repeat(100_000))]]);
  const command = `set -o pipefail; ${[process.execPath, CLI, 'read', 'S7'].map(shellQuote).join(' ')} | head -n 1`;
  const { code, stdout, stderr } = await run('bash', ['-c', command], { env: { JORCH_STATE_DIR: made.state } });
  assert.deepEqual([code, stdout, stderr], [0, `${HEAD}\n`, '']);
});

// `jorch read` in a terminal of 30 columns made by `script`, with a `less` of its own that runs `body` in its folder.
async function terminal(t, made, body, { env = '', redirect = '' } = {}) {
  const bin = tempDir(t);
  if (body) writeFileSync(join(bin, 'less'), `#!/bin/sh\nPATH=/usr/bin:/bin\ncd '${bin}'\n${body}\n`, { mode: 0o700 });
  const command = [process.execPath, CLI, 'read', 'S7'].map(shellQuote).join(' ');
  const all = { JORCH_STATE_DIR: made.state, TZ };
  const path = body ? `${bin}:/usr/bin:/bin` : bin;
  const options = { env: all };
  const { code, stdout } = await run('timeout', ['60', 'script', '-qec', `stty cols 30; ${env} PATH=${path} ${command}${redirect}`, '/dev/null'], options);
  const file = (name) => (existsSync(join(bin, name)) ? readFileSync(join(bin, name), 'utf8') : null);
  return { code, said: stdout.replaceAll('\r\n', '\n'), file };
}
const WORDS = 'one two three four five six seven eight';
const PLAIN = `${HEAD}\n\nyou, 2026-03-10 09:12\n  ${WORDS}\n`;
const KEEP = 'echo "$@" > args; echo "$LESSHISTFILE" > history; cat > input';

test('in a terminal the text goes to less, wrapped to its width and with no history of searches', async (t) => {
  const made = setUp(t, [[said(WORDS)]]);
  const seen = await terminal(t, made, KEEP);
  assert.deepEqual([seen.code, seen.said, seen.file('args'), seen.file('history')], [0, '', '-F -S\n', '-\n']);
  assert.equal(seen.file('input'),
    'S7 LOAN-REMINDERS, talk,\nlibrary: closed\n\nyou, 2026-03-10 09:12\n  one two three four five six\n  seven eight\n');
});

test('for a session, into a pipe, and without less, the text is printed as it is', async (t) => {
  const made = setUp(t, [[said(WORDS)]]);
  const agent = await terminal(t, made, KEEP, { env: 'JORCH_SESSION=S7' });
  assert.deepEqual([agent.code, agent.said, agent.file('input')], [0, PLAIN, null]);
  const piped = await terminal(t, made, KEEP, { redirect: ' | /bin/cat' });
  assert.deepEqual([piped.code, piped.said, piped.file('input')], [0, PLAIN, null]);
  const bare = await terminal(t, made, null);
  assert.deepEqual([bare.code, bare.said], [0, PLAIN]);
});

test('Ctrl-C leaves less to the human, leaving it early is no failure, and a less that fails gives the text', async (t) => {
  const made = setUp(t, [[said(WORDS)]]);
  const interrupted = await terminal(t, made, `kill -INT $PPID; sleep 0.5; ${KEEP}`);
  assert.deepEqual([interrupted.code, interrupted.said, interrupted.file('input')?.endsWith('seven eight\n')], [0, '', true]);
  const failed = await terminal(t, made, 'cat > /dev/null; exit 1');
  assert.deepEqual([failed.code, failed.said], [0, `warning: less has failed (status 1), the text is printed\n${PLAIN}`]);
  writeFileSync(made.paths[0], `${JSON.stringify(said('a line\n'.repeat(100_000)))}\n`);
  const left = await terminal(t, made, 'exit 0');
  assert.deepEqual([left.code, left.said], [0, '']);
});

test('a line is wrapped between words when it can be, by the columns that its characters take', () => {
  assert.deepEqual(wrap('one two three', 7), ['one two', 'three']);
  assert.deepEqual(wrap('one two three', 6), ['one', 'two', 'three']);
  assert.deepEqual(wrap('abcdefgh ij', 3), ['abc', 'def', 'gh', 'ij']);
  assert.deepEqual(wrap('    indented', 6), ['    in', 'dented']);
  assert.deepEqual(wrap('漢字漢字ab', 4), ['漢字', '漢字', 'ab']);
  assert.deepEqual(wrap('e\u0301e\u0301e\u0301', 2), ['e\u0301e\u0301', 'e\u0301']);
  assert.deepEqual(wrap('', 5), ['']);
  assert.deepEqual(wrap('漢', 1), ['漢']);
});
