// What the two host files of the push towards real forges share: the projects that HOST_CHECK_REMOTES names, and a repository made
// for one of them, whose trunk has another name at each pass. Nothing here touches the home of whoever runs them.
import { makeRepo, seed } from './repo.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { cleanEnv } from '../../src/config.mjs';
import { identity } from '../../src/hold.mjs';
import { rootOf } from '../../src/repo.mjs';
import { pushFile } from './forge.mjs';
import { OWN } from './scanner.mjs';

const FORM = 'gitlab=<ssh address>,github=<ssh address>';
export const REMOTES = (process.env.HOST_CHECK_REMOTES ?? '').split(',').filter(Boolean).map((one) => {
  const [, forge, address] = /^(gitlab|github)=(\S+)$/.exec(one.trim()) ?? [];
  assert.ok(address, `HOST_CHECK_REMOTES must be ${FORM}, one of the two at least`);
  return { forge, address };
});
export const SKIP = !REMOTES.length && `HOST_CHECK_REMOTES does not name a private throwaway project on a forge (${FORM}): nothing is sent`;

const call = (command, args, env = {}) => {
  const done = spawnSync(command, args, { env: cleanEnv(env), encoding: 'utf8', timeout: 120_000 });
  assert.equal(done.status, 0, `${command} ${args.join(' ')}: ${done.error?.message ?? done.stderr}`);
  return done.stdout;
};

// The result of `act()`, and the seconds that it has taken.
export async function timed(act) {
  const began = performance.now();
  const result = await act();
  return [result, `${((performance.now() - began) / 1000).toFixed(1)} s`];
}

// A push goes to another machine: waited for by the time, and for long.
export async function within(seconds, what, check) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(200)) if (await check()) return;
  assert.fail(`never seen: ${what}`);
}

// What the forge says of the project, asked by the test itself.
export function askForge({ forge, address }) {
  const [, host, path] = /^(?:ssh:\/\/)?[^@/]+@([^:/]+)(?::\d+\/|[:/])(.+?)(?:\.git)?\/?$/.exec(address) ?? [];
  assert.ok(path, `not an ssh address of a project: ${address}`);
  const [command, place] = forge === 'gitlab' ? ['glab', `projects/${encodeURIComponent(path)}`] : ['gh', `repos/${path}`];
  const answer = JSON.parse(call(command, ['api', '--hostname', host.toLowerCase(), place]));
  return { visibility: answer.visibility, page: answer.web_url ?? answer.html_url };
}

// The live groups of the pushes of this registry.
export const pushGroups = ({ id }) => call('systemctl', ['--user', 'list-units', '--type=scope', '--all', '--plain', '--no-legend',
  `jorch-${id}-push-*`]).split('\n').filter(Boolean).map((line) => line.trim().split(/\s+/)[0]);

// A repository with its setting, whose trunk goes to `address`, the forge being `kind`. S1 is its orchestrator, which lands the merges.
export function forgeRepo(t, { address }, kind) {
  const trunk = `check-${randomBytes(6).toString('hex')}`;
  const made = makeRepo(t, { '.gitleaks.toml': OWN }, trunk);
  const { repo, state, git } = made;
  const registry = made.registry();
  seed(registry, (tx) => {
    tx.run("INSERT INTO repo (path, trunk, label, root) VALUES (?, ?, 'repo', ?)", repo, trunk, rootOf(repo, trunk));
    tx.run(`INSERT INTO session (address, name, repo, type, state, attempt, process, turn, permission_mode)
      VALUES ('S1', 'MAIN', ?, 'orchestrator', 'active', 1, ?, 0, 'manual')`, repo, identity());
    tx.run("INSERT INTO lease (session) VALUES ('S1')");
  });
  // What a harness keeps in the folder, the path of its key file among it, is in no commit that leaves.
  writeFileSync(join(repo, '.git/info/exclude'), '.claude/\n', { flag: 'a' });
  git('remote', 'add', 'origin', address);
  writeFileSync(join(state, 'config.json'), JSON.stringify({ push: { repo: { remote: 'origin', address, forge: kind } } }));

  // The branches of the remote and its main one, read by git.
  const ls = () => {
    const quiet = { GIT_ASKPASS: 'true', GIT_TERMINAL_PROMPT: '0' };
    const out = call('git', ['-C', repo, 'ls-remote', '--symref', address, 'HEAD', 'refs/heads/*'], quiet);
    const found = out.matchAll(/^([0-9a-f]+)\trefs\/heads\/(.*)$/gm);
    return { branches: new Map([...found].map(([, id, name]) => [name, id])), main: /^ref: refs\/heads\/(.*)\tHEAD$/m.exec(out)?.[1] };
  };
  let count = 0;
  return {
    ...made, trunk, registry, ls, file: pushFile(state),
    // Every file that a commit of the trunk has ever had.
    committed: () => [...new Set(git('log', '--format=', '--name-only', trunk).split('\n').filter(Boolean))].sort(),
    // The merge of a run, landed on the trunk as `integrate` does.
    merge() {
      const on = git('rev-parse', trunk);
      const head = made.commit({ [`work-${++count}.txt`]: `${count}\n` }, `work ${count}`);
      const merge = git('commit-tree', `${head}^{tree}`, '-p', on, '-p', head, '-m', `Merge run ${count}`);
      git('branch', '-f', trunk, merge);
      seed(registry, (tx) => void tx.run(`INSERT INTO integration (session, state, head, expected, "merge")
        VALUES ('S1', 'integrated', ?, ?, ?)`, head, on, merge));
      return merge;
    },
    // Whatever has happened: no push of this pass still runs, and the branch that it has made is gone. No other one is touched.
    remove() {
      const left = pushGroups(registry);
      if (left.length) call('systemctl', ['--user', 'stop', ...left]);
      if (!ls().branches.has(trunk)) return;
      // Without the hooks, one of which a test sets to be slow.
      call('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', 'push', '--delete', address, `refs/heads/${trunk}`]);
      assert.ok(!ls().branches.has(trunk), `the branch ${trunk} is left on ${address}`);
    },
  };
}
