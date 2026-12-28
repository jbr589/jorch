// What the files of the written closure share: talks that have reported, ready to close, and what a keep leaves of a yes. It
// registers no test.
import { ok, planText, refused, startProject, until } from './e2e.mjs';
import { PROJECT, seed } from './repo.mjs';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

export const DOCUMENTS = { 'jorch.json': JSON.stringify({ ...PROJECT, documents: ['docs/**'] }), 'p.md': planText() };

// Talks that have reported `done`, their turn over: S2, S3, and as many as named.
export async function start(t, names = ['ONE', 'TWO'], files) {
  const project = await startProject(t, files);
  const { H, O, harness } = project;
  const logs = join(project.repo, '.git/logs/refs/heads/dev');
  // The trunk has had its files for an hour: a go by name reads what it had when the human wrote.
  writeFileSync(logs, readFileSync(logs, 'utf8').replace(/> (\d+) /g, (_, seconds) => `> ${seconds - 3600} `));
  const jorch = (by, ...args) => harness(by).jorch(...args);
  const makes = {
    async finished(address, changes = {}) {
      const framing = (await project.session(address)).type === 'framing';
      const fields = {
        ...{ Verdict: 'done', Integration: 'n/a', SHA: 'n/a', 'Open points': 'none', Detail: 'what was done', Frictions: 'none' },
        ...{ Review: 'n/a', Tests: 'n/a', ...(framing && { Plan: 'n/a' }), ...changes },
      };
      const file = project.out('report.md', address);
      writeFileSync(file, Object.entries(fields).map(([label, text]) => `${label}: ${text}\n`).join(''));
      ok(await harness(address).jorch('report', file));
      await harness(address).endTurn();
      await pause(5);
    },
    // A framing that has landed its plan, and reported it.
    async framed(address, name) {
      ok(await H('frame', name.toUpperCase(), `say ${name}`));
      await until(`the framing ${address}`, async () => (await project.session(address)).turn === 1);
      project.review(project.commit({ [`docs/${name}.md`]: planText(name) }, address), address);
      ok(await project.integrate(address));
      await makes.finished(address, { Plan: `docs/${name}.md`, Review: 'no finding' });
    },
    async talk(address, name) {
      ok(await H('talk', name));
      await until(`the turn of ${address}`, async () => (await project.session(address)).turn === 1);
      await makes.finished(address);
    },
    // The human reads it, then types: never in the same millisecond, as the fake harness could.
    async say(text, by = O) {
      await by.say(text);
      await pause(5);
    },
    async type(text, options = {}) {
      await O.type(text, options);
      await pause(5);
    },
    announce: async (...args) => ok(await jorch('S1', 'gate', 'ask', 'closure', ...args, '--announce')).stdout,
    yes: (name, words, ...more) => jorch('S1', 'gate', 'yes', name, '--words', words, ...more),
    ahead: (words, ...more) => jorch('S1', 'gate', 'yes', 'closure', '--ahead', '--words', words, ...more),
    keep: (name, words) => jorch('S1', 'gate', 'keep', name, '--words', words),
    close: (address, by = 'S1') => jorch(by, 'close', address),
    ask: async (...args) => JSON.parse(ok(await jorch('S1', 'gate', 'ask', 'closure', ...args)).stdout),
    stateOf: async (address) => (await project.session(address)).state,
    status: async () => ok(await H('status')).stdout,
    announced: async () => JSON.parse(ok(await H('status', '--json')).stdout).announced,
    gates: async () => (await project.rows('gate')).map(({ id, state, decision }) => `G${id} ${state} ${decision}`),
    async closureLine(address) {
      return new RegExp(`^${address} [^]*?\\n  closure: (.*)$`, 'm').exec(await makes.status())?.[1];
    },
    notices: async (kind) => (await project.rows('notice')).filter((row) => row.kind === kind),
    // What a refusal leaves: the registry as it was.
    async refuses(act, code, words) {
      const read = async () => [await project.rows('gate'),
        (await project.rows('session')).map(({ address, state, attempt }) => [address, state, attempt]),
        (await project.rows('notice')).map(({ id, handled }) => [id, handled])];
      const before = await read();
      refused(await act(), code, words);
      assert.deepEqual(await read(), before);
    },
    async relieve(from, to, during = () => {}) {
      ok(await jorch(from, 'handover', '--note', project.text('Look at the parser.')));
      await during();
      await harness(from).endTurn();
      return ok(await jorch(to, 'takeover')).stdout;
    },
    ends: (gate, ms) => seed(project.registry(), (tx) =>
      tx.run('UPDATE gate SET subject = ? WHERE id = ?', new Date(Date.now() + ms).toISOString(), gate)),
  };
  for (const [index, name] of names.entries()) await makes.talk(`S${index + 2}`, name);
  return { ...project, ...makes };
}

// What a keep leaves of a yes to G1 about S2 and S3: the list, the notice, and what may be closed.
export async function keptS3(project) {
  const { rows, notices, close, stateOf, refuses, closureLine } = project;
  assert.partialDeepStrictEqual((await rows('gate'))[0], { state: 'decided', decision: 'close', target: 'S2' });
  assert.partialDeepStrictEqual((await notices('gate-decided')).find(({ object }) => object === 'G1'),
    { object: 'G1', handled: 0, text: 'G1 (closure, S1): "yes"\nNext: run jorch close S2' });
  assert.match(await closureLine('S3'), /the human keeps S3 open/);
  await refuses(() => close('S3'), 'closure-needed');
  ok(await close('S2'));
  assert.equal((await notices('gate-decided')).find(({ object }) => object === 'G1').handled, 1);
  assert.equal(await stateOf('S3'), 'reported');
}
