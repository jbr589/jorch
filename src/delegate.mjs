// A brief about a repository, handed to OpenCode, which works in a throwaway copy: what would leave, the yes of the human to it, and the
// answer, a text that gives no right. The gate of that yes is the only trace of it in the registry.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { git, loadAdapters, orRefuse, quoted, readProject, refuse, runGit, settingsOf, shellQuote, tryOr } from './config.mjs';
import { consult } from './decide.mjs';
import { atCommit, changedFiles, commitOf, list } from './git.mjs';
import { isModel, withOpencode } from './harness/opencode.mjs';
import { checkTrunk, projectOf, repoFor } from './repo.mjs';
import { textIn } from './secrets.mjs';

const LONGEST = 3000; // of a brief, in characters: the human reads it whole in a question
// As `jorch gate ask` records them, with the mark that it gives to the first one.
const OPTIONS = [
  ['Send it (Recommended)', null, 'The brief leaves, and what OpenCode reads of this commit, for the provider of the model.'],
  ['Do not send it', null, 'Nothing leaves, and a yes given before to this very question is over.'],
];

// The model by default, for a repository that the human lets leave.
function modelFor(dir, label) {
  const { opencode } = settingsOf(dir);
  const { model, repos } = Object(opencode);
  const isRight = isModel(model) && Array.isArray(repos) && repos.every((name) => typeof name === 'string');
  const form = '{ "model": "<provider/model#variant>", "repos": ["<name>"] }';
  if (opencode !== undefined && !isRight) refuse('bad-config', `opencode in ${join(dir, 'config.json')} must be ${form}`);
  return repos?.includes(label) ? model : refuse('not-listed', `config.json does not list ${label} under "opencode": nothing of it leaves`);
}

// All that would leave, read once, with the question about it. `base`: where the diff starts, if one is asked.
function leaving(registry, actor, { commit: name, file, since, model: asked, repo: named }) {
  const row = repoFor(registry, actor, named);
  const { path: repo, trunk, label } = row;
  const model = modelFor(registry.dir, label);
  checkTrunk(row);
  const brief = textIn(file);
  const { length } = [...brief];
  if (length > LONGEST) refuse('brief-too-long', `${file} holds ${length} characters, ${LONGEST} at most`);
  // One full id and nothing else: for a range or `^a`, git gives several, or one to leave out.
  const known = (one) => commitOf(repo, one)?.match(/^[0-9a-f]{40,64}$/)?.[0] ?? refuse('unknown-commit', `${one} is no commit of ${label}`);
  const commit = known(name ?? `refs/heads/${trunk}`);
  const from = since && known(since);
  const base = from && (runGit(repo, ['merge-base', from, commit], [0, 1]).stdout.trim()
    || refuse('no-merge-base', `${since} and ${commit} have no common commit`));

  const what = { label, commit, base, model: asked ?? model, brief };
  const files = list(repo, ['ls-tree', '-r', '-z', '--name-only', commit]);
  const range = base && `Range: ${base}..${commit}, as a diff; files changed: ${changedFiles(repo, base, commit).length}`;
  const text = [`Repository: ${label}`, `Commit: ${commit}; files: ${files.length}`, range, `Model: ${what.model}`,
    `The brief, which follows a preface of jorch on the copy and its limits:\n${quoted(brief)}`].filter(Boolean).join('\n');
  const digest = createHash('sha256').update(JSON.stringify(Object.values(what))).digest('hex');
  return { ...what, repo, trunk, files, text, subject: `delegate-${digest.slice(0, 12)}`, question: `Send this to OpenCode?\n${text}` };
}

// The latest gate about this very thing counts, whatever came of it. Its question is made again, with what `consult` would add now.
function checkYes(tx, { session }, { subject, question }, way) {
  const sql = "SELECT * FROM gate WHERE session = ? AND type = 'arbitration' AND subject = ? ORDER BY id DESC";
  const gate = tx.get(sql, session, subject);
  const added = () => consult(tx, { target: session, subject, plan: null, revision: null }, null, true);
  const isYes = gate?.state === 'decided' && gate.source === 'question' && gate.answer === OPTIONS[0][0] && gate.target === session
    && gate.options === JSON.stringify(OPTIONS) && gate.question === question + added()
    && !tx.get("SELECT 1 FROM notice WHERE kind = 'gate-unproven' AND object = ?", `G${gate.id}`);
  if (!isYes) refuse('no-yes', `the last word of the human in ${session} is no yes to this very question${gate ? ` (G${gate.id})` : ''}: ${way}`);
}

// The checkout becomes a repository of its own, of one commit, which says nothing of the true one, whatever git is told on this machine.
// Returns the name of the file that holds the diff, one that nothing has at the root.
function makeCopy(path, { repo, commit, base, files }) {
  // Its link to the true one, without which git would work there, and those of submodules that the preparation has filled.
  const { status, stderr } = spawnSync('find', [path, '-name', '.git', '-type', 'f', '-delete'], { encoding: 'utf8' });
  if (status !== 0 || existsSync(join(path, '.git'))) refuse('no-copy', `the checkout keeps its link to ${repo}: ${stderr}`);
  const own = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_LITERAL_PATHSPECS: '1' };
  for (const who of ['AUTHOR', 'COMMITTER']) Object.assign(own, { [`GIT_${who}_NAME`]: 'jorch', [`GIT_${who}_EMAIL`]: 'jorch' });
  const isThere = (file) => tryOr(() => lstatSync(join(path, file)), null); // the preparation may take one away
  const roots = new Set([...readdirSync(path), ...files.map((file) => file.split('/')[0])]);
  git(path, ['init', '-q', '-b', 'copy', '--template='], '', own);
  git(path, ['add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], files.filter(isThere).join('\0'), own);
  // No upkeep in the background: it would still work there with the commands of OpenCode.
  git(path, ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', 'commit', '-q', '--allow-empty', '-m', 'A copy made by jorch'], '', own);
  if (!base) return null;

  let name = 'jorch.diff';
  while (roots.has(name)) name = `_${name}`;
  const args = ['diff-tree', '-r', '-p', '-M', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', base, commit];
  writeFileSync(join(path, name), runGit(repo, args, [0], '', {}, 'latin1').stdout, { encoding: 'latin1', flag: 'wx' }); // byte for byte
  mkdirSync(join(path, '.git/info'), { recursive: true });
  writeFileSync(join(path, '.git/info/exclude'), `/${name}\n`);
  return name;
}

const preface = ({ label, commit, base }, diff) => `You are given a throwaway copy of the repository ${label} at the commit ${commit}. \
Only your shell sees it. Each command starts at its root, without network: to work in a folder below, use cd in the command, not a parameter of \
the tool. You may change the copy; nothing comes back from it but your answer.${diff ? ` The file ${diff}, at the root, holds the diff to read, \
from ${base}.` : ''} Give your whole answer in your last message, in the language of the brief, and say what you did not check.`;

// No line of it may pass for the verdict that `jorch integrate` reads in a review: with `m`, a line starts after U+2028 too.
export const harmless = (answer) => stripVTControlCharacters(answer).replace(/\r\n?/g, '\n').trim().replace(/^(?=`?Verdict:)/gm, '> ');

export async function delegate(registry, actor, asked) {
  const what = leaving(registry, actor, asked);
  const { label, commit, base, model, repo, trunk, text, subject, question } = what;
  const words = ['jorch delegate', commit, '--file', shellQuote(resolve(asked.file)), ...(base ? ['--since', base] : []),
    '--model', shellQuote(model), '--repo', label];
  if (!asked.send) {
    const shown = `Nothing is sent. This would leave:\n${text}\n\n`;
    if (!actor.session) return `${shown}To send it: ${words.join(' ')} --send`;
    const file = join(process.env.JORCH_OUT ?? refuse('no-folder', 'JORCH_OUT is not set: the question has no place'), `${subject}.json`);
    const options = OPTIONS.map(([marked, , description]) => ({ label: marked.replace(' (Recommended)', ''), description }));
    const choice = JSON.stringify({ about: actor.session, subject, question, options }, null, 2);
    orRefuse('no-folder', `cannot write ${file}`, () => writeFileSync(file, choice, { mode: 0o600 }));
    return `${shown}Ask the human: jorch gate ask arbitration --file ${shellQuote(file)}
Once they have chosen to send it: ${words.join(' ')} --send`;
  }

  if (actor.session) checkYes(registry, actor, what, `${words.join(' ')} gives the question`);
  else if ((await loadAdapters()).callerConversation()) {
    refuse('no-session', 'the human sends it from a terminal, or a session that jorch has started on their yes');
  }
  const { prepare } = readProject(repo, `refs/heads/${trunk}`, projectOf(registry, repo));
  const answer = await withOpencode((ask) => atCommit({ repo, dir: registry.dir, commit, prepare }, (checkout) => {
    const diff = makeCopy(checkout.path, what);
    return ask(checkout, model, `jorch ${label} ${commit.slice(0, 12)}`, `${preface(what, diff)}\n\n${what.brief}`);
  }));
  return `Answer of ${model} on ${label} at ${commit}:\n${harmless(answer)}`;
}
