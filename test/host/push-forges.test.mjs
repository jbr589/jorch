// The push towards a real GitLab and a real GitHub, on a workstation only: `node --test test/host/push-forges.test.mjs`. It opens no
// session. HOST_CHECK_REMOTES names a private throwaway project on each forge, `gitlab=<ssh address>,github=<ssh address>`; one of
// the two may be missing, and the other is then played alone. Without it, nothing is sent. The logins are those of `gh` and `glab` of
// whoever runs this, and the key is the one that ssh finds by their account. The projects must have a branch already.
import { REMOTES, SKIP, askForge, forgeRepo, timed, within } from '../helpers/forges.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startDue } from '../../src/push.mjs';
import { scan } from '../../src/scan.mjs';
import { ok } from '../helpers/e2e.mjs';
import { sliceAtEnd } from '../helpers/slice.mjs';

// A home of their own, without the settings of git of whoever runs this; the two folders of the forges are linked, no login is copied.
if (REMOTES.length) {
  const real = homedir();
  const home = mkdtempSync(join(tmpdir(), 'jorch-home-'));
  writeFileSync(join(home, '.gitconfig'), '');
  mkdirSync(join(home, '.config'));
  for (const name of ['gh', 'glab-cli']) {
    if (existsSync(join(real, '.config', name))) symlinkSync(join(real, '.config', name), join(home, '.config', name));
  }
  process.env.HOME = home;
  process.on('exit', () => rmSync(home, { recursive: true, force: true })); // a link goes, not what it leads to
}

if (SKIP) test('the push towards a real forge', { skip: SKIP }, () => {});

for (const remote of REMOTES) {
  test(`the trunk reaches the private project of ${remote.forge}: shown, sent by the human, then by a look of wait`, async (t) => {
    // Before anything is sent.
    const [{ visibility, page }, asking] = await timed(() => askForge(remote));
    assert.equal(visibility, 'private', `${page} is not private: nothing is sent`);

    const made = forgeRepo(t, remote, remote.forge);
    sliceAtEnd(t, made.registry);
    const { repo, state, trunk, registry, file, jorch } = made;
    try {
      const [there, listing] = await timed(made.ls);
      assert.ok(there.main, 'a project without any branch would keep ours, as its main one');
      const merge = made.merge();

      const shown = ok(await jorch(['push', 'repo'])).stdout;
      assert.equal(shown.split('\n')[0], `project: ${page}`);
      assert.match(shown, new RegExp(`\\nwould leave, to ${trunk}, which would be made: \\d+ commits, up to ${merge}\\n`));
      assert.deepEqual([made.ls().branches.has(trunk), file.read()], [false, {}], 'the call that shows has sent something');

      const [sent, first] = await timed(() => jorch(['push', 'repo', '--first']));
      assert.match(ok(sent).stdout, new RegExp(`^repo: the remote holds ${merge}, \\d+ commits were sent\\n$`));
      assert.equal(made.ls().branches.get(trunk), merge);
      assert.deepEqual([file.read().commit, file.read().page], [merge, page]);

      const next = made.merge();
      utimesSync(join(state, 'push'), 0, 0); // the last look is old
      const [, following] = await timed(async () => {
        assert.deepEqual(startDue(registry), ['repo']);
        await within(600, 'the push that the look has started', () => file.read().commit === next && !file.read().began);
      });
      assert.equal(made.ls().branches.get(trunk), next);
      assert.equal(file.read().page, page);
      const acts = registry.all("SELECT actor, act FROM event WHERE act LIKE 'push%' ORDER BY id");
      assert.deepEqual(acts.map(({ actor, act }) => `${actor} ${act}`), ['H push', 'T pushed', 'T push', 'T pushed']);
      assert.deepEqual(registry.all("SELECT text FROM notice WHERE kind = 'push-blocked'"), []);

      const base = there.branches.get(there.main);
      const [, whole] = await timed(() => scan(repo, base, merge, base));
      const [, short] = await timed(() => scan(repo, merge, next, merge));
      console.log(`${remote.forge}: first push ${first}, next push ${following}, scan ${whole} then ${short}, ls-remote ${listing}, \
question to the forge ${asking}`);
    } finally {
      made.remove();
    }
  });
}
