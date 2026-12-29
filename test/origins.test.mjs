// Who wrote in a session, on synthetic transcripts: same form of rows as the harness, none of its lines.
import { tempDir } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { callerConversation, fingerprint, hasWords, humanSaid, refusalIn, typedSince, whoWrote } from '../src/harness/claude-code.mjs';

const folder = new URL('./fixtures/transcripts/', import.meta.url);
const file = (name) => fileURLToPath(new URL(`${name}.jsonl`, folder));
const PROMPT = fingerprint('Follow the plan.'); // every fixture begins with it, signed as typed by the human

// Without any gate answer.
const EXPECTED = {
  started: 'machine-only',
  'human-during-turn': 'human',
  'machine-during-turn': 'machine-only',
  'unsigned-during-turn': 'unknown',
  'machine-prompts': 'machine-only',
  compacted: 'machine-only',
  'left-in-queue': 'unknown',
  'killed-in-queue': 'machine-only', // stopped with a command in the background: the message is never given to the session
  'quoted-in-queue': 'unknown',
  'no-content-in-queue': 'unknown',
  'resumed-with-queue': 'machine-only',
  'handed-back-user': 'machine-only', // a line queued without its text, that a row signed as the machine's accounts for
  'handed-back-attachment': 'machine-only',
  'prompt-in-queue': 'machine-only',
  'taken-back': 'unknown',
  question: 'human',
  'question-unanswered': 'machine-only',
  'question-note-only': 'human',
  'free-text': 'human',
  'refusal-with-words': 'human',
  'refusal-words-elsewhere': 'unknown',
  'automatic-refusal': 'machine-only',
  'approval-with-words': 'human',
  'text-beside-result': 'unknown',
  interrupted: 'human',
  'session-ended': 'unknown',
  'shell-command': 'human',
  'slash-command': 'unknown',
  'local-command': 'machine-only', // the command that shows its text without a turn: `/jorch:status`
  'new-origin': 'unknown',
  typed: 'human',
  'same-text-twice': 'human',
  'broken-line': 'unknown',
  'broken-then-human': 'human',
  dated: 'human',
  'context-answered': 'machine-only', // these four are for the size of a context: test/context.test.mjs
  'context-compacted': 'machine-only',
  'context-after-compaction': 'machine-only',
  'context-cut': 'unknown',
};

for (const [name, expected] of Object.entries(EXPECTED)) {
  test(`${name}: ${expected}`, () => assert.equal(whoWrote([file(name)], [PROMPT], []), expected));
}

test('every fixture is read', () => {
  assert.deepEqual(readdirSync(folder).sort(), Object.keys(EXPECTED).map((name) => `${name}.jsonl`).sort());
});

test('a line queued without its text is the machine only when a row that is signed so, and has no line of its own, accounts for it', (t) => {
  const path = join(tempDir(t), 'c.jsonl');
  const line = (ms, content) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: `2000-01-01T10:00:05.${ms}Z`, content });
  const sent = (kind, ms) => ({
    type: 'user', timestamp: '2000-01-01T10:00:09.000Z', message: { role: 'user', content: 'Handed back.' }, origin: { kind },
    sentAtMs: Date.parse(`2000-01-01T10:00:05.${ms}Z`),
  });
  const queued = (kind, ms, type = 'queued_command') => ({
    type: 'attachment', timestamp: `2000-01-01T10:00:05.${ms}Z`,
    attachment: { type, prompt: [{ type: 'text', text: 'Handed back.' }], origin: { kind } },
  });
  const prompt = user(0, 'Follow the plan.');
  const who = (...rows) => {
    writeFileSync(path, [prompt, line('100'), ...rows].map((row) => JSON.stringify(row)).join('\n'));
    return whoWrote([path], [PROMPT], []);
  };
  for (const row of [sent, queued]) {
    for (const kind of ['peer', 'task-notification', 'auto-continuation']) assert.equal(who(row(kind, '100')), 'machine-only', kind);
    assert.deepEqual(['001', '199', '000', '200'].map((ms) => who(row('peer', ms))), ['machine-only', 'machine-only', 'unknown', 'unknown']);
    assert.equal(who(row('new-kind', '100')), 'unknown');
    // A line queued with this text is the one that the row accounts for, whenever it was queued. Another text takes nothing from it.
    assert.equal(who(row('task-notification', '100'), line('900', 'Handed back.')), 'unknown');
    assert.equal(who(row('peer', '100'), line('900', '<agent-message>other</agent-message>')), 'machine-only');
  }
  // The queued line with the text of the row reads as the machine's by itself: only the rule on the same text holds the other one back.
  const marked = '<agent-message>Handed back.</agent-message>';
  const signed = (prompt) => ({ ...queued('peer', '100'), attachment: { type: 'queued_command', prompt, origin: { kind: 'peer' } } });
  assert.equal(who(signed(marked), line('900', marked)), 'unknown');
  assert.equal(who({ ...sent('peer', '100'), message: { role: 'user', content: marked } }, line('900', marked)), 'unknown');
  // The text of a row in blocks is that of its text blocks, one line each.
  const blocks = [{ type: 'text', text: marked }, { type: 'image' }, { type: 'text', text: 'More.' }];
  assert.equal(who(signed(blocks), line('900', `${marked}\nMore.`)), 'unknown');
  // Only an `enqueue` of the queue takes a row: neither another operation that holds its text, nor another row.
  const remove = { ...line('900', marked), operation: 'remove' };
  assert.equal(who(signed(marked), remove), 'machine-only');
  assert.equal(who(signed(marked), { ...line('900', marked), type: 'system', isMeta: true }), 'machine-only');
  // A signed row without a text has no line of its own.
  assert.equal(who(signed(undefined)), 'machine-only');
  // A human sent then, another attachment, and a row of a type that is neither: none of them accounts for it.
  assert.equal(who(sent('human', '100')), 'human');
  assert.equal(who(queued('peer', '100', 'edited_file')), 'unknown');
  assert.equal(who({ ...sent('peer', '100'), type: 'summary' }), 'unknown');
  // A reminder of the harness is the machine by itself, and is not signed: it accounts for nothing.
  assert.equal(who({ ...sent('peer', '100'), origin: undefined, isMeta: true }), 'unknown');
});

test('the answer that decided a gate is not the human, another answer is', () => {
  assert.equal(whoWrote([file('question')], [PROMPT], ['toolu_q']), 'machine-only');
  assert.equal(whoWrote([file('question')], [PROMPT], ['toolu_other']), 'human');
});

test('a prompt that jorch did not send is the human; one sent twice is recognized twice', () => {
  assert.equal(whoWrote([file('started')], [], []), 'human');
  assert.equal(whoWrote([file('same-text-twice')], [PROMPT, PROMPT], []), 'machine-only');
});

test('every conversation counts, and a missing one is unknown', () => {
  assert.equal(whoWrote([file('typed'), file('machine-prompts')], [PROMPT, PROMPT], []), 'human');
  assert.equal(whoWrote([file('machine-prompts'), file('typed')], [PROMPT, PROMPT], []), 'human');
  assert.equal(whoWrote([file('started'), file('absent')], [PROMPT], []), 'unknown');
  assert.equal(whoWrote([file('typed'), file('absent')], [PROMPT], []), 'human');
  assert.equal(whoWrote([], [], []), 'unknown');
});

test('the rows of a command answered without a turn are no word of the human, and alone prove nothing', (t) => {
  const rows = readFileSync(file('local-command'), 'utf8').split('\n').filter((line) => line.includes('"local_command"'));
  assert.equal(rows.length, 2);
  const alone = join(tempDir(t), 'alone');
  writeFileSync(alone, rows.join('\n'));
  assert.equal(whoWrote([alone], [], []), 'unknown');
  assert.equal(whoWrote([file('local-command')], [], []), 'human', 'the prompt of the fixture, unsigned');
});

test('a conversation without any input proves nothing, alone or beside others, whatever the time given', (t) => {
  const dir = tempDir(t);
  const made = (name, ...rows) => {
    writeFileSync(join(dir, name), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    return join(dir, name);
  };
  const silent = [made('empty'), made('no-row-that-counts', { type: 'summary', summary: 'x' }, { type: 'assistant', message: {} })];
  for (const path of silent) {
    assert.equal(whoWrote([path], [PROMPT], []), 'unknown');
    assert.equal(whoWrote([file('started'), path], [PROMPT], []), 'unknown');
    assert.equal(whoWrote([path, file('typed')], [PROMPT], []), 'human');
    assert.equal(whoWrote([path], [PROMPT], [], Date.now()), 'unknown');
  }
});

test('nothing written since a yes, in conversations that hold an input, whoever wrote it: the machine only', (t) => {
  const late = Date.parse('2001-01-01T00:00:00Z');
  assert.equal(whoWrote([file('dated')], [PROMPT, PROMPT], ['toolu_q'], late), 'machine-only');
  assert.equal(whoWrote([file('dated'), file('machine-prompts')], [PROMPT, PROMPT, PROMPT], ['toolu_q'], late), 'machine-only');
  const cleared = join(tempDir(t), 'cleared'); // twice in a row: nothing else is in the conversation between the two
  writeFileSync(cleared, JSON.stringify(user(1, '<command-name>/clear</command-name>', {})));
  assert.equal(whoWrote([file('dated'), cleared], [PROMPT, PROMPT], ['toolu_q'], late), 'machine-only');
  assert.equal(whoWrote([cleared], [], []), 'unknown');
});

// `dated`: the prompt at 10:00, words of the human and a message without content at 10:01, the answer to a gate at 10:02, a message
// left in the queue at 10:03, the prompt again at 10:04.
const since = (time, sent = [PROMPT, PROMPT], answers = ['toolu_q']) =>
  whoWrote([file('dated')], sent, answers, Date.parse(`2000-01-01T${time}Z`));

test('only what was written since the time given counts', () => {
  assert.equal(since('10:01:00'), 'human');
  assert.equal(since('10:01:01'), 'unknown');
  assert.equal(since('10:03:00'), 'unknown');
  assert.equal(since('10:03:01'), 'machine-only');
  assert.equal(since('10:02:00', [PROMPT, PROMPT], []), 'human', 'an answer that is not known to have decided a gate');
  assert.equal(since('10:03:01', [PROMPT]), 'human', 'the first prompt has used the fingerprint');
});

test('what has no readable time counts, whatever the time given', () => {
  const late = (name) => whoWrote([file(name)], [PROMPT], [], Date.now());
  const names = ['started', 'typed', 'left-in-queue', 'broken-line', 'absent'];
  assert.deepEqual(names.map(late), ['machine-only', 'human', 'unknown', 'unknown', 'unknown']);
});

const at = (minute) => `2000-01-01T10:0${minute}:00.000Z`;
const user = (minute, content, rest = { origin: { kind: 'human' } }) =>
  ({ type: 'user', timestamp: at(minute), message: { role: 'user', content }, ...rest });
const answer = (minute, value, source = 'user_temporary', question = 'Shall I drop it?') => ({
  ...user(minute, [{ type: 'tool_result', tool_use_id: 'toolu_q', content: `answered: ${question}` }], {}),
  toolUseResult: { questions: [{ question, options: [{ label: 'drop it' }] }], answers: { [question]: value }, annotations: {} },
  permissionDecision: { decision: 'accept', source },
});

function said(t, rows, words = 'drop it') {
  const path = join(tempDir(t), 'c.jsonl');
  writeFileSync(path, rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n'));
  return humanSaid([path, '/absent'], [fingerprint('Follow the plan: drop it.')], words);
}

test('nothing but the words of the human: no machine, no prompt of jorch, no question, no answer of a hook', (t) => {
  const rows = [
    user(0, 'Follow the plan: drop it.'), // signed as the human, sent by jorch
    user(1, 'drop it', { origin: { kind: 'task-notification' } }),
    user(2, 'drop it', {}),
    user(3, 'drop it', { isCompactSummary: true, origin: { kind: 'human' } }),
    { type: 'queue-operation', operation: 'enqueue', timestamp: at(4), content: 'drop it' },
    answer(5, 'No'),
    answer(6, 'drop it', 'hook'),
    answer(7, 'drop it', null),
    '{ broken "drop it"',
    { type: 'assistant', timestamp: at(8), message: { content: 'drop it' } },
  ];
  assert.equal(said(t, rows), null);
  assert.equal(said(t, [user(0, 'anything')], ''), null);
});

test('a question that a hook has answered is the machine writing, not the human', (t) => {
  const who = (source) => {
    const path = join(tempDir(t), 'c.jsonl');
    writeFileSync(path, JSON.stringify(answer(1, 'drop it', source)));
    return whoWrote([path], [], []);
  };
  assert.deepEqual(['hook', 'user_temporary', 'unheard-of'].map(who), ['machine-only', 'human', 'human']);
});

test('the whole latest entry that holds the words comes back, with its time', (t) => {
  const time = (minute) => Date.parse(at(minute));
  assert.deepEqual(said(t, [user(1, 'do not drop it')]), { text: 'do not drop it', at: time(1) });
  assert.deepEqual(said(t, [user(1, 'drop it'), user(2, 'no, do not drop it'), user(3, 'fine')]).text, 'no, do not drop it');
  assert.deepEqual(said(t, [user(1, 'drop it'), answer(2, 'yes, drop it')]), { text: 'yes, drop it', at: time(2) });
  const queued = { type: 'attachment', timestamp: at(3) };
  queued.attachment = { type: 'queued_command', prompt: 'drop it now', origin: { kind: 'human' } };
  assert.equal(said(t, [queued]).text, 'drop it now');
  // The same prompt typed again is the human.
  assert.equal(said(t, [user(1, 'Follow the plan: drop it.'), user(2, 'Follow the plan: drop it.')]).at, time(2));
});

test('the conversation of the caller is the one that the harness gives to its commands', (t) => {
  const former = process.env.CLAUDE_CODE_SESSION_ID;
  t.after(() => (former === undefined ? delete process.env.CLAUDE_CODE_SESSION_ID : (process.env.CLAUDE_CODE_SESSION_ID = former)));
  process.env.CLAUDE_CODE_SESSION_ID = 'abc';
  assert.equal(callerConversation(), 'abc');
  delete process.env.CLAUDE_CODE_SESSION_ID;
  assert.equal(callerConversation(), null);
});

test('words are found whole, in capitals or not, and a name inside another name is not that name', () => {
  const found = (words, text) => hasWords(text, words);
  for (const [words, text] of [['G1', 'G1 and G2.'], ['yes', 'Yes, go'], ['schema-6', 'schema-6: go'], ['a+b (c)', 'go a+b (c)'],
    ['schema-6', 'Go schema-6.'], ['web:schema-6', '`web:schema-6`'], ['Tidy the docs.', 'I propose:\nTidy  the\ndocs. Then']]) {
    assert.equal(found(words, text), true, `${words} in ${text}`);
  }
  for (const [words, text] of [['G1', 'G12'], ['yes', 'yesterday'], ['yes', 'oyes'], ['schema-6', 'schema-60'], [' ', 'a b'],
    ['schema', 'schema-6'], ['web:schema', 'web:schema-6'], ['schema-6', 'web:schema-6'], ['schema-6', 'schema-6:x'], ['schema-62', 'schema-6²'], ['', 'a']]) {
    assert.equal(found(words, text), false, `${words} in ${text}`);
  }
});

const assistant = (minute, text, rest) =>
  ({ type: 'assistant', timestamp: at(minute), message: { content: [{ type: 'text', text }] }, ...rest });
function typed(t, rows, asked = ['G1', 'hello'], since = Date.parse(at(1))) {
  const path = join(tempDir(t), 'c.jsonl');
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n'));
  return typedSince([path, '/absent'], [fingerprint('yes, sent by jorch')], 'yes', asked, since);
}

test('a yes is a message that the human typed: not an answer of a dialog, a prompt of jorch, a task, or an unsigned row', (t) => {
  const rows = [
    assistant(1, 'G1 hello'),
    user(2, 'yes, sent by jorch'),
    user(3, 'yes', { origin: { kind: 'task-notification' } }),
    user(4, 'yes', {}),
    answer(5, 'yes'),
    user(6, 'yesterday'),
  ];
  assert.equal(typed(t, rows), null);
  assert.deepEqual(typed(t, [...rows, user(7, 'yes')]), { text: 'yes', at: Date.parse(at(7)), shown: true });
});

test('a yes counts after a text that holds all that is asked: the first since the announcement, at the time of typing', (t) => {
  const shown = (rows, ...more) => typed(t, rows, ...more).shown;
  assert.equal(shown([user(2, 'yes'), assistant(3, 'G1 hello')]), false, 'typed before the text');
  assert.equal(shown([assistant(2, 'G1 alone'), assistant(2, 'hello alone'), user(3, 'yes')]), false, 'no one text holds all');
  assert.equal(shown([assistant(0, 'G1 hello'), user(3, 'yes')]), false, 'said before the announcement');
  assert.equal(shown([assistant(2, 'G1 hello', { isSidechain: true }), user(3, 'yes')]), false, 'said by a subagent');
  assert.equal(shown([assistant(2, 'G1 hello'), user(3, 'yes'), assistant(4, 'G1 hello')]), true, 'said again after the yes');
  // Typed during the turn that announces: its row is dated after the text, the time of its sending before it.
  const late = user(4, 'yes', { origin: { kind: 'human' }, sentAtMs: Date.parse(at(2)) });
  assert.deepEqual(typed(t, [assistant(3, 'G1 hello'), late]), { text: 'yes', at: Date.parse(at(2)), shown: false });
  const attachment = { type: 'queued_command', prompt: 'yes', origin: { kind: 'human' } };
  const queued = { type: 'attachment', timestamp: at(5), attachment };
  assert.equal(shown([assistant(3, 'G1 hello'), queued]), true);
});

test('an announcement says each number with its own text, in the first piece that holds the plan or the need', (t) => {
  const shown = (text, ...asked) => typed(t, [assistant(2, text), user(3, 'yes')], asked).shown;
  const said = (expected, text, ...asked) => assert.equal(shown(text, ...asked), expected, `${asked[0]} in ${text}`);
  const hello = ['G1', 'hello'];
  const more = ['G2', 'more'];
  for (const text of ['G1 hello, G2 more.', '- G1: hello\n- G2: more', '| G1 | hello |\n| G2 | more |',
    'G1 and G2 are ready: G1 hello, G2 more.',
    'G1-G2 are ready: hello, then more. G1: hello. G2: more.']) {
    said(true, text, ...hello);
    said(true, text, ...more);
  }
  for (const text of ['G1 more, G2 hello.', '- G1: more\n- G2: hello', '| G1 | more |\n| G2 | hello |',
    'G1 more, G2 hello. So G1: hello, and G2: more.']) {
    said(false, text, ...hello);
    said(false, text, ...more);
  }
  said(true, 'G1-G2 are ready: G1: hello, then more.', ...hello);
  // Named again under another number; `G12` is not `G1`.
  said(false, 'G1 hello, which more needs. G2 more.', ...more);
  said(false, 'G12 hello.', ...hello);
  said(true, 'G1 hello, G12 more.', 'G12', 'more');
  said(false, 'G1 hello, standard. G2 more, deep.', ...hello, 'deep');
  // The name and the level, before the need or after it; a number of a gate inside the need does not cut.
  const need = 'Close what G7 left.';
  const first = ['G1', need, 'READ-A', 'high'];
  const second = ['G2', 'Sweep the code.', 'READ-B', 'deep'];
  for (const text of [`G1 READ-A, high: ${need} G2 READ-B, deep: Sweep the code.`,
    `G1: ${need} (READ-A, high) G2: Sweep the code. (READ-B, deep)`,
    'G1, READ-A, high:\nClose what\nG7 left.\nG2, READ-B, deep:\nSweep the code.']) {
    said(true, text, ...first);
    said(true, text, ...second);
  }
  for (const text of [`G1 READ-A, high: Sweep the code. G2 READ-B, deep: ${need}`,
    `G1: Sweep the code. (READ-A, high) G2: ${need} (READ-B, deep)`,
    `G1 READ-B, high: ${need} G2 READ-A, deep: Sweep the code.`,
    `G1: ${need} (READ-B, high) G2: Sweep the code. (READ-A, deep)`]) {
    said(false, text, ...first);
    said(false, text, ...second);
  }
});

// ---- What is theirs, and the words of refusal ----

const pasted = (text, id = '82bf') => `<pasted_content id="${id}">\n${text}\n</pasted_content id="${id}">`;

// What both readers of a message find of `words` in it: the whole message, or null.
function found(t, message, words = 'start hello', sent = []) {
  const path = join(tempDir(t), 'c.jsonl');
  writeFileSync(path, JSON.stringify(user(1, message)));
  const [said, typed] = [humanSaid([path], sent, words), typedSince([path], [...sent], words)];
  assert.equal(said?.text ?? null, typed?.text ?? null, message);
  return said?.text ?? null;
}

test('what the human pastes or quotes holds no words of theirs', (t) => {
  for (const message of [
    pasted('start hello'),
    `Look:\n${pasted('start hello')}\nthanks`,
    pasted('a </pasted_content id="aaaa">\nstart hello'), // only the tag of the same id ends it
    pasted('a </pasted_content>\nstart hello'),
    '<pasted_content id="82bf">\nnever ends\nstart hello',
    '<!-- start hello -->',
    'a reply\n<!-- from another screen\nstart hello\n-->',
    '> start hello',
    'thanks\n>start hello',
    'start hello -> fine',
    'one -> two\nstart hello -> fine', // each line by itself
    'a -> start hello -> fine', // up to the last arrow
    `${pasted('a')}\n> start hello`, // every one of them
    `<!--\n\n${pasted('a -->\nstart hello')}\n`, // a comment that opens before a block does not take its tag
    `> ${pasted('start hello')}`, // nor does a quoted line
  ]) {
    assert.equal(found(t, message), null, message);
  }
});

test('what they type beside it counts, and the whole message comes back', (t) => {
  for (const message of [
    `${pasted('a')}\nstart hello\n${pasted('b')}`,
    `${pasted('a', '1111')} start hello ${pasted('b', '2222')}`,
    '<!-- a --> start hello <!-- b -->',
    '> what they quote\nstart hello',
    'a > start hello', // no line that begins with it
    'do you agree? -> start hello',
    'one -> two\nstart hello',
    '<pasted_content> start hello', // no block of the harness
    'start hello <!-- never ends',
    `<!--\n${pasted('a -->')}\nstart hello`,
    `> ${pasted('a')}\nstart hello`,
  ]) {
    assert.equal(found(t, message), message, message);
  }
});

test('no word of refusal is read in a block that a comment or a quoted line opens before', () => {
  for (const message of [`<!--\n\n${pasted('a -->\nNo, do not start hello')}\n`, `> ${pasted('No, do not start hello')}`]) {
    assert.equal(refusalIn(message), undefined, message);
  }
});

test('what is taken out never joins what stands on both sides', (t) => {
  for (const message of [`start ${pasted('a')} hello`, 'start <!-- a --> hello', 'start\n> a\nhello', 'start\nwhich one? -> hello']) {
    assert.equal(found(t, message), null, message);
  }
});

test('a choice in a dialog is left as it is; a prompt of jorch is known by its whole text', (t) => {
  for (const value of ['> drop it', 'drop it -> later', '<!-- drop it -->']) assert.equal(said(t, [answer(1, value)]).text, value);
  const prompt = '> the plan\ndrop it';
  assert.equal(found(t, prompt, 'drop it'), prompt);
  assert.equal(found(t, prompt, 'drop it', [fingerprint(prompt)]), null);
});

test('who wrote is judged on the whole message: a pasted or quoted text is the human writing', (t) => {
  for (const message of [pasted('start hello'), '> start hello', '<!-- start hello -->']) {
    const path = join(tempDir(t), 'c.jsonl');
    writeFileSync(path, JSON.stringify(user(1, message)));
    assert.equal(whoWrote([path], [], []), 'human', message);
  }
});

test('the words of refusal, in French and in English, read whole', () => {
  const words = ['no', 'not', 'nope', 'never', 'cannot', 'stop', 'wait', 'hold', 'cancel', 'later', 'pause', 'non', 'pas', 'ne', 'jamais',
    'rien', 'aucun', 'aucune', 'attends', 'attend', 'attendre', 'arrête', 'arrêtes', 'annule', 'annules', 'plus tard', "don't", "can't",
    "won't", "shouldn't", "isn't"];
  for (const word of words) {
    assert.equal(refusalIn(`yes, ${word}.`), word, word);
    assert.equal(refusalIn(word.toUpperCase()), word.toUpperCase(), word);
  }
  for (const pronoun of ['le', 'la', 'les', 'moi', 'toi', 'nous', 'vous', 'lui', 'leur', 'y', 'en', 'tout']) {
    assert.equal(refusalIn(`annule-${pronoun}`), 'annule', pronoun);
  }
  for (const [message, word] of [['annule-le-moi', 'annule'], ['annule‑le', 'annule'], ['arrête-la!', 'arrête'], ['attends-moi', 'attends'],
    ['G145:no', 'no'], ['no: G145', 'no'], ["n'y va", "n'"], ['N’est', "N'"], ['don’t', "don't"], ['arre\u0302te', 'arrête'],
    ['plus\n  tard', 'plus tard'], ['yes, but no', 'no'], ['not no', 'not']]) {
    assert.equal(refusalIn(message), word, message);
  }
  for (const message of ['yes', 'dont', 'but', 'mais', 'if', 'si', 'no-sheet-compiler', 'know-to-stop', 'G145-no', 'stop-gap', 'pas‑de',
    'annule-lex', 'note', 'casino', 'passe', 'attendu', 'arrêté', 'G1no', 'no2', "rock n' roll", "lovin'it", 'plus', 'tard']) {
    assert.equal(refusalIn(message), undefined, message);
  }
});

test('a word of refusal is looked for in what is theirs, after the first arrow of a line only', () => {
  for (const message of [`yes ${pasted('no')}`, 'yes\n> no', 'yes <!-- no -->', 'no thanks? -> yes', 'G1 not G2, G3 -> oui', 'ok -> yes\nno? -> yes']) {
    assert.equal(refusalIn(message), undefined, message);
  }
  for (const message of ['G145 -> non, G146 -> oui', 'ok?\nG145 -> non, G146 -> oui', `no ${pasted('yes')}`, '> yes\nno']) {
    assert.equal(refusalIn(message)?.slice(0, 2), 'no', message);
  }
});
