// The typed agents as Claude Code reads them, in `.claude/agents/`, against their sources and the policy of the tiers.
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
  for (const file of files) {
    const tier = field(`setup/agents/${file}`, 'tier');
    assert.ok(tier, `${file} has no tier`);
    assert.equal(field(`.claude/agents/${file}`, 'model'), modelOf({ tier }), file); // refuses a tier that the policy lacks
  }
});

// Without this line, an agent gets every tool.
test('the agents that only read have the tools to read, and no other', () => {
  for (const name of ['reviewer', 'scout']) {
    assert.equal(field(`.claude/agents/${name}.md`, 'tools'), 'Read, Grep, Glob, Bash', name);
  }
});
