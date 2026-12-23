// A need heard in passing: one file added to the trunk, by one commit made without a checkout. It takes no slot and no turn.
import { refuse } from './config.mjs';
import { addFile, commitOf, land, list } from './git.mjs';
import { lastHolder } from './launch.mjs';
import { textIn } from './secrets.mjs';

const FOLDER = 'docs/ideas';
const ROUNDS = 10; // how many times it is made again, when the trunk moves meanwhile

const slug = (title) => title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  .slice(0, 60).replace(/^-|-$/g, '') || 'idea';

// Of the repository of the session, or for the human, of the last orchestrator.
export function capture(registry, actor, title, file) {
  const body = file ? `\n${textIn(file)}\n` : '';
  const [heading, source] = [title.trim().replace(/\s+/g, ' '), actor.session ? 'session' : 'human'];
  const text = `---\ntitle: ${heading}\nsource: ${source}\nstate: open\n---\n${body}`;
  const own = actor.session && registry.get('SELECT repo FROM session WHERE address = ?', actor.session);
  const { repo } = own || lastHolder(registry);
  const { trunk } = registry.get('SELECT trunk FROM repo WHERE path = ?', repo);
  const message = `Idea: ${heading}\n\nJorch-Idea: ${actor.session ?? actor.name}\n`;
  for (let round = 1; ; round++) {
    const expected = commitOf(repo, `refs/heads/${trunk}`) ?? refuse('no-trunk', `there is no branch ${trunk} in ${repo}`);
    const taken = new Set(list(repo, ['ls-tree', '--name-only', '-z', expected, `${FOLDER}/`]));
    let path = `${FOLDER}/${slug(heading)}.md`;
    for (let n = 2; taken.has(path); n++) path = `${FOLDER}/${slug(heading)}-${n}.md`;
    const commit = addFile({ repo, expected, path, text, message });
    try {
      registry.write(actor, 'idea', (tx, event) => {
        Object.assign(event, { object: path, detail: { commit } });
        land({ repo, trunk, commit, expected });
      }, { target: { repo } });
      return `${path} is on ${trunk} of ${repo}, commit ${commit}`;
    } catch (error) {
      if (error.code !== 'trunk-moved' || round === ROUNDS) throw error;
    }
  }
}
