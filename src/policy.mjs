// The level of an agent or of a session: a tier, whose model the human gives in the policy, and an effort. Read at each use: a change
// holds at the next start. No adapter is loaded here: the registry reaches this, and an adapter may wait for the registry.
import { readFileSync } from 'node:fs';
import { refuse } from './config.mjs';

const POLICY = 'setup/model-policy.toml';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const field = (path, key) => new RegExp(`^${key}: (.*)$`, 'm').exec(read(path))?.[1];

// The model of each tier, for the provider in use. Of TOML, only what this file holds is read: a table, one text per line.
function models() {
  const text = read(POLICY);
  const provider = /^default_provider *= *["'](.+?)["']/m.exec(text)?.[1];
  const table = text.split(/^\[/m).find((part) => part.startsWith(`tiers.${provider}]`)) ?? '';
  return new Map([...table.matchAll(/^([\w-]+) *= *["'](.+?)["']/gm)].map(([, tier, model]) => [tier, model]));
}

// The model of what is asked, null when no tier is. Refused: a tier to which the policy gives none, an effort that nobody knows.
export function modelOf({ tier, effort }) {
  const wrong = !EFFORTS.includes(effort ?? EFFORTS[0]);
  if (wrong) refuse('plan-effort', `effort must be one of ${EFFORTS.join(', ')}, not "${effort}"`);
  if (typeof tier !== 'string') return null;
  const all = models();
  const known = [...all.keys()].join(', ');
  const none = `no model for the tier "${tier}" in ${POLICY} of jorch: ask one of ${known}, or give it one there`;
  return all.get(tier) ?? refuse('plan-tier', none);
}

// A level as the human reads it. What is not asked of a role is what its definition gives; of a session, what the harness has.
export function levelText({ role, tier, effort }) {
  const model = tier ? models().get(tier) ?? 'no model' : role && field(`.claude/agents/${role}.md`, 'model');
  const name = tier ?? (role && field(`.claude/agents/${role}.md`, 'tier'));
  return `${name ? `tier ${name} (${model} today)` : 'usual model'}, ${effort ? `effort ${effort}` : 'usual effort'}`;
}
