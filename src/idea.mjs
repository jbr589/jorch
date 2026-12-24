// A need heard in passing: one file added to the trunk, by one commit made without a checkout. It takes no slot and no turn.
// The ideas are listed and read on the trunk, and the human sets several aside by one commit.
import { refuse, shellQuote } from './config.mjs';
import { addFile, blobs, commitOf, land, list } from './git.mjs';
import { lastHolder } from './launch.mjs';
import { textIn } from './secrets.mjs';

const FOLDER = 'docs/ideas';
const ROUNDS = 10; // how many times it is made again, when the trunk moves meanwhile
// The head that the capture writes. Read there alone: a text further down may hold `state: abandoned`.
const HEAD = /^(---\ntitle: ([^\n]*)\nsource: ([a-z]+)\nstate: )(open|abandoned)(?=\n|$)/;

const slug = (title) => title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  .slice(0, 60).replace(/^-|-$/g, '') || 'idea';
const utf8 = (bytes) => Buffer.from(bytes, 'latin1').toString();
// A session may have written a title or a file name: no control character of it reaches a terminal, nor one that reverses a line.
const shown = (text) => text.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '\uFFFD');
// A name of the list is typed again after `--drop`.
const typed = (name) => (/^[\p{L}\d._/-]+$/u.test(name) ? name : shellQuote(name));

// Of the repository of the session, or for the human, of the last orchestrator.
function placeOf(registry, actor) {
  const own = actor.session && registry.get('SELECT repo FROM session WHERE address = ?', actor.session);
  const { repo } = own || lastHolder(registry);
  return { repo, ...registry.get('SELECT trunk FROM repo WHERE path = ?', repo) };
}
const tipOf = ({ repo, trunk }) =>
  commitOf(repo, `refs/heads/${trunk}`) ?? refuse('no-trunk', `there is no branch ${trunk} in ${repo}`);

// Lands, under the act `act`, what `make` gives for the tip of the trunk: made again when it has moved. Returns the commit.
function onTrunk(registry, actor, act, place, make) {
  const { repo, trunk } = place;
  for (let round = 1; ; round++) {
    const expected = tipOf(place);
    const { object, detail, ...change } = make(expected);
    const commit = addFile({ repo, expected, ...change });
    try {
      registry.write(actor, act, (tx, event) => {
        Object.assign(event, { object, detail: { commit, ...detail } });
        land({ repo, trunk, commit, expected });
      }, { target: { repo } });
      return commit;
    } catch (error) {
      if (error.code !== 'trunk-moved' || round === ROUNDS) throw error;
    }
  }
}

export function capture(registry, actor, title, file) {
  const body = file ? `\n${textIn(file)}\n` : '';
  const [heading, source] = [title.trim().replace(/\s+/g, ' '), actor.session ? 'session' : 'human'];
  const text = `---\ntitle: ${heading}\nsource: ${source}\nstate: open\n---\n${body}`;
  const place = placeOf(registry, actor);
  const message = `Idea: ${heading}\n\nJorch-Idea: ${actor.session ?? actor.name}\n`;
  let path;
  const commit = onTrunk(registry, actor, 'idea', place, (expected) => {
    const taken = new Set(list(place.repo, ['ls-tree', '--name-only', '-z', expected, `${FOLDER}/`]));
    path = `${FOLDER}/${slug(heading)}.md`;
    for (let n = 2; taken.has(path); n++) path = `${FOLDER}/${slug(heading)}-${n}.md`;
    return { path, text, message, object: path };
  });
  return `${path} is on ${place.trunk} of ${place.repo}, commit ${commit}`;
}

// The ideas at `commit`, by path: the files in `.md`, since an image beside one is none. `bytes`: one character for each byte of
// the file. One of another form is open, and says no more.
function ideasAt(repo, commit) {
  const found = list(repo, ['ls-tree', '-r', '-z', commit, '--', `${FOLDER}/`])
    .map((line) => /^(\d+) blob (\w+)\t(.*\.md)$/s.exec(line)).filter(Boolean);
  const texts = blobs(repo, found.map(([, , id]) => id));
  return found.map(([, mode, , path], i) => {
    const [, , title, source = null, state = 'open'] = HEAD.exec(texts[i]) ?? [];
    const name = path.slice(FOLDER.length + 1).replace(/\.md$/, '');
    return { name, path, mode, title: source && utf8(title), source, state, bytes: texts[i] };
  });
}

// When each file came to the trunk, in ms: read along its own line, so that a merge gives the day when it brought the file.
function broughtAt(repo, commit) {
  const log = ['log', '--first-parent', '--diff-merges=first-parent', '--root', '--no-renames', '--no-show-signature'];
  const words = list(repo, [...log, '--diff-filter=A', '--name-only', '--format=%ct', '-z', commit, '--', FOLDER]);
  const at = new Map();
  let time;
  for (const word of words.map((one) => one.replace(/^\n/, ''))) {
    if (/^\d+$/.test(word)) time = word * 1000;
    else if (!at.has(word)) at.set(word, time); // the latest: a file may have been removed, then added again
  }
  return at;
}

export function listed(registry, actor, { all, json }) {
  const place = placeOf(registry, actor);
  const tip = tipOf(place);
  const at = broughtAt(place.repo, tip);
  const ideas = ideasAt(place.repo, tip).filter(({ state }) => all || state === 'open')
    .map(({ name, path, title, source, state }) => ({ name, title, source, state, at: at.get(path) }))
    .sort((one, other) => one.at - other.at);
  if (json) return JSON.stringify(ideas);
  const line = ({ name, title, source, state, at: time }) => [new Date(time).toLocaleDateString('sv'), typed(name),
    all && state, title, source === 'human' && 'by the human'].filter(Boolean).map(shown).join('  ');
  return ideas.map(line).join('\n') || `no ${all ? '' : 'open '}idea on ${place.trunk} of ${place.repo}`;
}

// Only ever looked for among the files of the folder: no path is made of it. A name of the list wins over the one of a file.
function named(ideas, given, { repo, trunk }) {
  const at = (path) => ideas.find((idea) => idea.path === path);
  return at(given) ?? ideas.find(({ name }) => name === given) ?? at(`${FOLDER}/${given}`)
    ?? refuse('unknown-idea', `there is no idea ${given} on ${trunk} of ${repo}: jorch idea --list --all names them`);
}

export function show(registry, actor, given) {
  const place = placeOf(registry, actor);
  const { bytes } = named(ideasAt(place.repo, tipOf(place)), given, place);
  return utf8(bytes).replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
    .map((one) => one.split('\t').map(shown).join('\t')).join('\n');
}

// All or none, read on the commit that it starts from. Only the state of the head changes, not one other byte.
export function drop(registry, actor, names) {
  const place = placeOf(registry, actor);
  let aside;
  const commit = onTrunk(registry, actor, 'idea-drop', place, (expected) => {
    const ideas = ideasAt(place.repo, expected);
    const chosen = new Set(names.map((given) => {
      const idea = named(ideas, given, place);
      // A path that is not UTF-8 was read with loss: written back, it would add another file.
      const own = idea.source && !idea.path.includes('\uFFFD');
      if (!own) refuse('not-an-idea', `${idea.path} is not a file that jorch wrote: give the others, and change it by hand`);
      if (idea.state !== 'open') refuse('not-open', `${idea.name} is set aside already: give the others`);
      return idea;
    }));
    aside = [...chosen].map(({ name }) => shown(name));
    const files = [...chosen].map(({ path, mode, bytes }) =>
      ({ path, mode, text: Buffer.from(bytes.replace(HEAD, '$1abandoned'), 'latin1') }));
    const message = `Ideas set aside: ${files.length}\n\n${aside.map((name) => `- ${name}\n`).join('')}\n\
Jorch-Idea: ${actor.session ?? actor.name}\n`;
    return { files, message, object: FOLDER, detail: { ideas: files.map(({ path }) => path) } };
  });
  return `set aside on ${place.trunk} of ${place.repo}, commit ${commit}: ${aside.join(', ')}`;
}
