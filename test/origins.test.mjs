// Who wrote in a session, on synthetic transcripts: same form of rows as the harness, none of its lines.
import './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fingerprint, whoWrote } from '../src/harness/claude-code.mjs';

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
  'new-origin': 'unknown',
  typed: 'human',
  'same-text-twice': 'human',
  'broken-line': 'unknown',
  'broken-then-human': 'human',
  dated: 'human',
};

for (const [name, expected] of Object.entries(EXPECTED)) {
  test(`${name}: ${expected}`, () => assert.equal(whoWrote([file(name)], [PROMPT], []), expected));
}

test('every fixture is read', () => {
  assert.deepEqual(readdirSync(folder).sort(), Object.keys(EXPECTED).map((name) => `${name}.jsonl`).sort());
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
