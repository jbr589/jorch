// A red CI of the trunk is told, and holds nothing back: a run is launched, merged, reported and closed under it, and its merge leaves.
import { ok, planText, startProject } from '../helpers/e2e.mjs';
import { tempDir } from '../helpers/repo.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ANSWERS, falseForge } from '../helpers/forge.mjs';
import { SSH } from '../helpers/push.mjs';
import { OWN, falseScanner } from '../helpers/scanner.mjs';

test('under a red trunk, a run is launched, merged, reported and closed, its merge leaves, and the red stays open', async (t) => {
  // Whatever process pushes here, the harnesses included, finds the false forge, and the settings of git of nobody.
  const [former, home] = [{ PATH: process.env.PATH, HOME: process.env.HOME }, join(tempDir(t), 'home')];
  mkdirSync(home);
  t.after(() => Object.assign(process.env, former));
  const forge = falseForge(join(home, '..'));
  const { env } = falseScanner(t);
  Object.assign(process.env, { PATH: `${forge.bin}:${env.PATH}`, HOME: home });

  const project = await startProject(t, { 'p.md': planText(), '.gitleaks.toml': OWN });
  const { H, O, git, state } = project;
  git('remote', 'add', 'origin', SSH.gitlab);
  writeFileSync(join(state, 'config.json'), JSON.stringify({ push: { repo: { remote: 'origin', address: SSH.gitlab, forge: 'gitlab' } } }));
  const first = git('rev-parse', 'dev');
  const red = { ...ANSWERS.gitlab['gl-green'].stdout[0], id: 7, sha: first, status: 'failed', web_url: 'https://gitlab.example.com/acme/widget/-/pipelines/7' };
  forge.runs({ exit: 0, stderr: '', stdout: [red] });
  ok(await H('push', 'repo', '--first'));
  const reds = async () => (await project.rows('notice')).filter(({ kind }) => kind === 'trunk-red').map(({ object, handled }) => [object, handled]);
  const open = [[`repo:${first}`, 0]];
  assert.deepEqual(await reds(), open);

  await project.launch();
  assert.deepEqual([(await project.session()).state, await reds()], ['active', open], 'launched');
  await project.ready();
  ok(await project.integrate());
  const merge = git('rev-parse', 'dev');
  assert.deepEqual([project.merges(), await reds()], [1, open], 'merged');
  ok(await project.report());
  await project.S.endTurn();
  assert.deepEqual([(await project.session()).state, await reds()], ['reported', open], 'reported');
  ok(await O.jorch('close', 'S2'));
  assert.deepEqual([(await project.session()).state, (await project.plan()).state, await reds()], ['closed', 'done', open], 'closed');
  ok(await O.jorch('push', 'repo'));
  assert.deepEqual([forge.tip(), await reds()], [merge, open], 'pushed');
  assert.match(ok(await H('status')).stdout, new RegExp(`^push repo: CI red on ${first.slice(0, 8)} since `, 'm'));
});
