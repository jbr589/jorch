// The gates seen from the command line. Only the hook of the question tool records an answer; a go in writing comes this way.
import { loadAdapters } from '../config.mjs';
import { list } from '../decide.mjs';
import { keep as keepOpen, yes } from '../gates-answer.mjs';
import { ask } from '../gates-ask.mjs';
import { withdraw } from '../gates-withdraw.mjs';
import { isModel } from '../harness/opencode.mjs';
import { checkChrome, lastHolder } from '../launch.mjs';
import { caller, openRegistry } from '../registry.mjs';
import { proposal } from '../update.mjs';
import { checkWriter } from '../writer.mjs';
import { named } from './talk.mjs';

export const usage = `jorch gate ask go <plan file> [--tier <tier>] [--effort <effort>] [--trial <before|after|none>] [--announce]
  | gate ask go <plan file> --writer <provider/model[#variant]> [--trial <before|after|none>] [--announce]
  | gate ask go --type <talk|framing> --name <NAME> --need <text> [--repo <name>] [--tier <tier>] [--effort <effort>]
      [--chrome] [--announce]
  | gate yes <G<n> [--keep <addresses>]|plan id|address> --words <their exact words>
  | gate yes closure --ahead [--until <date>] --words <their exact words>
  | gate keep <G<n>|addresses> --words <their exact words>
  | gate ask acceptance [--words <their exact words>]   (a run)
  | gate ask acceptance --later --words <their exact words>   (a run)
  | gate ask acceptance --file <text> [--review <file>] [--test <file>]...   (a talk)
  | gate ask secret <finding>... [--repo <name>]
  | gate ask update <commit>
  | gate ask usage [--day <date> --to <percent>]
  | gate ask closure [--all [--keep <addresses>] [--announce] | --session <addresses> [--announce] | --ahead [--until <date>]]
  | gate ask arbitration [--file <json> [--review <file>] [--again <reason>]]
  | gate withdraw <plan|G<n>> | gate withdraw G<n> <--plan|--gate> | gate list [--about <target>]`;
const TEXTS = ['type', 'name', 'need', 'repo', 'file', 'again', 'review', 'about', 'session', 'until', 'tier', 'effort', 'writer', 'words', 'keep', 'day', 'to', 'trial'];
export const options = Object.fromEntries([...TEXTS.map((name) => [name, { type: 'string' }]),
  ...['ahead', 'all', 'announce', 'chrome', 'gate', 'later', 'plan'].map((name) => [name, { type: 'boolean' }]),
  ['test', { type: 'string', multiple: true }]]);
export function valid([act, what, ...rest], values) {
  const given = Object.keys(values);
  const only = (...names) => given.every((name) => names.includes(name));
  if (act === 'list') return !what && only('about');
  const either = /^G[1-9]\d*$/.test(what) ? ['plan', 'gate'] : [];
  if (act === 'yes' || act === 'keep') {
    const blank = Object.values(values).some((value) => value !== true && !value.trim());
    const more = values.ahead && what === 'closure' ? ['ahead', 'until'] : either.length ? ['keep'] : [];
    return Boolean(what && values.words) && !rest.length && !blank && only('words', ...(act === 'yes' ? more : []));
  }
  if (act === 'withdraw') return Boolean(what) && !rest.length && given.length < 2 && only(...either);
  if (!what || act !== 'ask') return false;
  const { type, name, need, file, again, review, session, ahead, all, keep, until } = values;
  if (what === 'closure' && ahead) return !rest.length && only('ahead', 'until') && until?.trim() !== '';
  if (what === 'closure' && all) return !rest.length && only('all', 'keep', 'announce') && keep?.trim() !== '';
  if (what === 'closure' && session !== undefined) return !rest.length && only('session', 'announce') && Boolean(session.trim());
  if (what === 'go' && (type ?? need) !== undefined) {
    const known = only('type', 'name', 'need', 'repo', 'tier', 'effort', 'chrome', 'announce') && ['talk', 'framing'].includes(type);
    return !rest.length && known && named([name]) && Boolean(need?.trim());
  }
  if (what === 'secret') return rest.length > 0 && only('repo');
  if (what === 'update') return rest.length === 1 && !given.length;
  if (what === 'usage' && given.length) return !rest.length && only('day', 'to') && given.length === 2;
  if (what === 'acceptance' && values.later) return !rest.length && only('later', 'words') && Boolean(values.words?.trim());
  if (what === 'acceptance') return !rest.length && only('file', 'review', 'test', 'words') && file !== '' && review !== '';
  const reasoned = again === undefined || Boolean(file && again.trim());
  const reviewed = review === undefined || Boolean(file);
  if (what === 'arbitration') return !rest.length && only('file', 'again', 'review') && reasoned && reviewed;
  if (what === 'go' && ![undefined, 'before', 'after', 'none'].includes(values.trial)) return false;
  if (what === 'go' && values.writer !== undefined) {
    return only('writer', 'trial', 'announce') && rest.length === 1 && isModel(values.writer);
  }
  if (what === 'go') return only('tier', 'effort', 'trial', 'announce') && rest.length === 1;
  return !given.length && !rest.length;
}
export async function run([act, what, ...rest], values) {
  const { type, name, need, repo, file, again, review, about, session, ahead, until, tier, effort, writer, chrome, announce, words, all, keep, day, to, test: tests, trial: moment, later, ...either } = values;
  if (act === 'list') return list(openRegistry(), about);
  if (act === 'withdraw') return withdraw(openRegistry(), caller(), what, Object.keys(either)[0]);
  const { effortRival: rival, QUESTION_LIMIT: limit } = await loadAdapters();
  // The end of a yes given ahead: empty when it has none, undefined for any other gate.
  const end = ahead ? until?.trim() ?? '' : undefined;
  if (act === 'yes') return yes(openRegistry(), caller(), what, words.trim(), { rival, until: end, keep });
  if (act === 'keep') return keepOpen(openRegistry(), caller(), what, words.trim());
  const asked = { kind: name && `${type} ${name}`, need: need?.trim(), repo, again: again?.trim(), review, tests, words: words?.trim(), tier,
    effort, writer, moment, later, chrome, rival, announce };
  const checkPayer = (tx) => checkChrome(lastHolder(tx).keyFile);
  const given = { ...asked, limit, checkPayer, of: session?.trim(), until: end, all, keep, left: [], day, to };
  // Whether a finding is a secret, an update of jorch and the ceiling of the day are arbitrations, which jorch words.
  const registry = openRegistry();
  const [kind, findings] = what === 'secret' ? ['arbitration', rest] : [['update', 'usage'].includes(what) ? 'arbitration' : what];
  const update = what === 'update' ? await proposal(registry, caller(), rest[0]) : undefined;
  // Before the transaction too: OpenCode is asked for its models.
  const programs = writer === undefined ? undefined : await checkWriter(registry, caller(), rest[0], writer);
  const gate = ask(registry, caller(), kind, findings || update ? undefined : rest[0] ?? file,
    { ...given, programs, findings, update, usage: what === 'usage' });
  if (given.left.length) console.error(given.left.join('\n'));
  return announce ? gate : JSON.stringify(gate, null, 2);
}
