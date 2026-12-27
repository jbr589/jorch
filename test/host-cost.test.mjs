// What a host check says of its cost, on made-up conversations: the check itself needs a key and real sessions.
import { tempDir } from './helpers/repo.mjs';
import { costOfHome } from './helpers/host-cost.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const answer = (id, model, usage) => JSON.stringify({ type: 'assistant', message: { id, model, usage } });
function homeWith(t, files) {
  const home = tempDir(t);
  for (const [name, lines] of Object.entries(files)) {
    const file = join(home, '.claude/projects', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, lines.join('\n'));
  }
  return home;
}

test('each answer counts once, by its last row, at the price of its own model, agents included', (t) => {
  const million = { input_tokens: 1e6 };
  const home = homeWith(t, {
    '-tmp-a/one.jsonl': [
      answer('a', 'claude-haiku-4-5-20251001', { output_tokens: 1 }),
      answer('a', 'claude-haiku-4-5-20251001', { ...million, output_tokens: 1e6 }), // 1 + 5
      answer('b', 'claude-sonnet-5-6', { cache_read_input_tokens: 1e6 }), // 0.1
      answer('c', '<synthetic>', million),
      JSON.stringify({ type: 'user', message: { id: 'd', model: 'claude-sonnet-5-6', usage: million } }),
      '{"type":"assistant","mess',
    ],
    // A branch holds the answers of its origin.
    '-tmp-a/two.jsonl': [answer('b', 'claude-sonnet-5-6', { cache_read_input_tokens: 1e6 })],
    // 1.25 times the input for 5 minutes, twice for an hour: 2 * (1.25 * 0.6 + 2 * 0.4)
    '-tmp-a/one/subagents/agent.jsonl': [answer('e', 'claude-sonnet-5-6',
      { cache_creation_input_tokens: 1e6, cache_creation: { ephemeral_1h_input_tokens: 4e5, ephemeral_5m_input_tokens: 6e5 } })],
    '-tmp-a/notes.txt': [answer('f', 'claude-sonnet-5-6', million)],
  });
  const { usd, text } = costOfHome(home);
  assert.equal(usd.toFixed(6), '9.200000');
  assert.equal(text, `cost of this file at list prices: 9.2000 $, 3 conversations
  claude-haiku-4-5-20251001: 1 answers, input 1000000, cache written 0, cache read 0, output 1000000: 6.0000 $
  claude-sonnet-5-6: 2 answers, input 0, cache written 1000000, cache read 1000000, output 0: 3.2000 $`);
});

test('a long prompt of Haiku 5.5 costs five times more, all that it holds counted', (t) => {
  const usage = (input) => ({ input_tokens: input, cache_read_input_tokens: 5e4, cache_creation_input_tokens: 4e4, output_tokens: 1e4 });
  const at = (input) => costOfHome(homeWith(t, { 'p/a.jsonl': [answer('a', 'claude-haiku-5-5', usage(input))] })).usd.toFixed(6);
  // (10,000 + 1.25 * 40,000) * 0.1 + 50,000 * 0.01 + 10,000 * 0.5, for a million
  assert.deepEqual([at(10_000), at(10_002)], ['0.011500', '0.057501']);
});

test('a model without a known price is said, and a home without a conversation costs nothing', (t) => {
  const home = homeWith(t, { 'p/a.jsonl': [answer('a', 'claude-other-9', { input_tokens: 7 }), answer('b', 'claude-other-9', { input_tokens: 5 })] });
  assert.match(costOfHome(home).text, /\n  claude-other-9: 2 answers, input 12, .*: NO PRICE KNOWN$/);
  assert.equal(costOfHome(tempDir(t)).text, 'cost of this file at list prices: 0.0000 $, 0 conversations');
});
