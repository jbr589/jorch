// The typed agents as Claude Code reads them, in `.claude/agents/`, against the policy of the tiers.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { modelOf } from '../src/policy.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
// A field of the header alone: the text of an agent gives nothing.
const field = (path, key) => new RegExp(`^${key}: (.*)$`, 'm').exec(read(path).split(/^---$/m)[1])?.[1];

test('each agent has a tier of the policy, and the model that the policy gives to it', () => {
  const files = readdirSync(new URL('../.claude/agents/', import.meta.url));
  assert.ok(files.length, 'no agent found');
  const wrong = [];
  for (const file of files) {
    const path = `.claude/agents/${file}`;
    const tier = field(path, 'tier');
    assert.ok(tier, `${path} has no tier`);
    const model = modelOf({ tier }); // refuses a tier that the policy lacks
    if (field(path, 'model') !== model) wrong.push(`${path}: set "model: ${model}", the model of the tier ${tier} in setup/model-policy.toml`);
  }
  assert.ok(!wrong.length, wrong.join('\n'));
});

// Without this line, an agent gets every tool.
test('the agents that only read have the tools to read, and no other', () => {
  for (const name of ['reviewer', 'scout']) {
    assert.equal(field(`.claude/agents/${name}.md`, 'tools'), 'Read, Grep, Glob, Bash', name);
  }
});

// Each agent reads only its own text, so the list is written in three of them.
test('the agents that write, test and review have the same list of serious parts, whole', () => {
  const list = 'Serious parts: secrets, backup, deletion, merge, sending, money, rights, and any part that the task names as serious.';
  for (const name of ['implement', 'test', 'reviewer']) {
    const text = read(`.claude/agents/${name}.md`).replace(/\s+/g, ' ');
    assert.deepEqual(text.match(/Serious parts:[^.]*\./g), [list], name);
  }
});
