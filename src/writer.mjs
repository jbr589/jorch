// `jorch task write`: OpenCode does the task of a run, or corrects it, and what it writes comes back as one commit on its branch. The
// go that named the model is the yes of the human to what leaves. What jorch decides is in `task.writer`, never in the events.
import { randomBytes } from 'node:crypto';
import { CHECK_DELAY, WRITE_DELAY, git, oneLine, quoted, readProject, refuse, shown, tryOr } from './config.mjs';
import { modelFor, programsFor } from './delegate.mjs';
import { headOf } from './git.mjs';
import { LOOKS, commandsOf, programLine, withOpencode } from './harness/opencode.mjs';
import { finish } from './hold.mjs';
import { locate, planAt } from './plan.mjs';
import { ownRun } from './registry.mjs';
import { take } from './reserve.mjs';
import { hidden, textIn } from './secrets.mjs';
import { write } from './write.mjs';
import { storedOf, writerOf } from './writer-of.mjs';

const LONGEST = 120_000; // of a prompt, in bytes: it is one argument of a program, of which Linux takes 128 KiB
// What a call that has made its commit, and cannot merge it, is refused with.
const KEPT = ['head-moved', 'dirty-worktree', 'merge-failed'];

// Before the question of a go with a writer: the repository may leave, its programs are on this machine, and OpenCode has the model.
// Returns the line of the question on those programs, undefined without any.
export async function checkWriter(registry, { session }, file, model) {
  if (!session) refuse('no-session', 'a gate is asked by a session, where the human answers it');
  const { label } = locate(registry, file);
  modelFor(registry.dir, label);
  const line = programLine(programsFor(registry.dir, label));
  const name = model.split('#')[0]; // a variant is listed nowhere: a wrong one is seen at the first call, as a cut
  const listed = await withOpencode(async (ask, open, say) => {
    const { code, signal, stdout, stderr } = await say('models', '--standalone');
    if (code !== 0) refuse('opencode-failed', `opencode models ended with ${signal ?? code}: ${oneLine(stderr).slice(-500)}`);
    return stdout.split('\n').map((line) => line.trim()).filter(Boolean);
  });
  if (listed.includes(name)) return line;
  const provider = name.slice(0, name.indexOf('/') + 1);
  const near = listed.filter((one) => one.startsWith(provider));
  const known = near.length ? `it has, of ${provider.slice(0, -1)}: ${near.join(', ')}` : `it has none of ${provider.slice(0, -1)}`;
  refuse('unknown-model', `OpenCode has no model ${shown(name)}: ${shown(known)}`);
}

// What holds in the box of the rules of the agent of each role, in .claude/agents/.
const RULES = {
  implement: 'Read the task and the code around it before you write, and do what is asked in the smallest way that works. A change of \
behaviour comes with a test that fails without it.',
  test: 'You write tests: each one must be able to fail. A defect that a test shows is reported, and repaired only if the task asks \
for it.',
  edit: 'Write for a reader who has never seen the project, in plain words, and check each statement against the code. Change no code.',
};

const preface = (label, role, programs) => `You write the work of one task of the repository ${label}, in a throwaway copy of it. Only your shell \
and your tool jorch_look see the copy.${LOOKS} Each command starts at its root, without network: to work in a folder below, use cd in \
the command, not a parameter of the tool.${commandsOf(programs)} What you change in the copy comes back as one commit: commit nothing yourself. Read CLAUDE.md and AGENTS.md at the root, if \
they are there. ${RULES[role]} Do only the task, and change only files of its scope. Never weaken a test or the criterion. Play the \
tests close to your change, not the whole suite: jorch plays the criterion. Say in your last message what you did and what you did not \
check.\n\nThe task, as authorized:`;

// What the last red of the task says, without the file of its whole output, which the box cannot open.
function redOf(results) {
  const red = Object.values(JSON.parse(results)).filter(({ green }) => !green).at(-1);
  if (!red) return null;
  const why = red.why.split('\n').filter((line) => !line.startsWith('Whole output: ')).join('\n');
  return `A first try was judged red:\n${quoted(hidden(why))}`;
}

// What the call asks: all of it in a new conversation, else only the point of the call.
function promptOf({ goesOn, cut, text, label, role, programs, plan, red }) {
  if (!goesOn) return [preface(label, role, programs), plan, red, text].filter(Boolean).join('\n\n');
  const fresh = 'This follows what you were asked before, on a fresh copy at the head of the run: what is not in it was not kept.';
  // A program may have come since the conversation began.
  return [`${fresh}${commandsOf(programs)}`, cut && 'Your last call was cut: go on with the task.', text].filter(Boolean).join('\n\n');
}

const taskOf = (tx, run) => tx.get('SELECT * FROM task WHERE run = ?', run.id);
const keep = (tx, run, value) => tx.run('UPDATE task SET writer = ? WHERE run = ?', value && JSON.stringify(value), run.id);

// The task and its writer, or a refusal: `running`, or `done` for a correction, and a go that names a writer.
function writable(tx, run) {
  const task = taskOf(tx, run);
  if (!['running', 'done'].includes(task.state)) refuse('task-not-running', `it is "${task.state}": jorch task start first`);
  const found = writerOf(tx, run);
  if (!found.writer) {
    refuse('no-writer', 'no go of this plan names a writer, or the human has had Claude finish: a fresh agent writes');
  }
  return { task, ...found };
}

// The human has chosen that Claude finishes: nothing is called, and nothing is sent.
function giveOver(registry, actor, run) {
  const head = headOf(run.worktree);
  registry.write(actor, 'task-written', (tx, event) => {
    const { task, go, writer } = writable(tx, run);
    // Taken for an instant: no call is at work.
    finish(tx, 'task', take(tx, 'task', run.id, CHECK_DELAY));
    keep(tx, run, { ...storedOf(tx, run), over: go });
    Object.assign(event, { object: head, detail: { writer, try: task.failures + 1, outcome: 'over' } });
  });
  return `Claude finishes: OpenCode is called no more, until a later go. Next: a fresh agent goes on from ${head}.`;
}

// What the call is, decided under the reservation of the task, which it then holds.
function begin(registry, actor, run, { text, label, role, plan, programs }) {
  return registry.write(actor, 'task-write', (tx, event) => {
    const { task, writer } = writable(tx, run);
    const stored = storedOf(tx, run);
    const turn = task.failures + 1;
    const prior = stored.conversation;
    const sameTry = prior?.try === turn;
    // An empty outcome is the one of a call that was killed. It has not ended to count its cut: the next one counts it.
    const killed = sameTry && !stored.last;
    const cut = killed || (sameTry && stored.last === 'cut');
    const before = stored.cuts?.try === turn ? stored.cuts.n : 0;
    const cuts = killed ? { try: turn, n: before + 1 } : stored.cuts;
    // The text of --file is kept until a call ends as `written` or `nothing`: after a cut, a call without one sends it again.
    const said = text ?? stored.text;
    if (sameTry && !cut && text === undefined) {
      refuse('nothing-to-say', 'nothing to ask: give what to correct with --file <text>');
    }
    const goesOn = sameTry && prior.model === writer && prior.begun;
    const conversation = goesOn ? prior : { id: `ses_${randomBytes(12).toString('hex')}`, model: writer, try: turn, begun: false };
    const red = turn > 1 ? redOf(task.results) : null;
    const prompt = promptOf({ goesOn, cut, text: said, label, role, programs, plan, red });
    const size = Buffer.byteLength(prompt);
    if (size > LONGEST) refuse('prompt-too-long', `the prompt would hold ${size} bytes, ${LONGEST} at most: shorten the text of --file`);
    const taken = take(tx, 'task', run.id, WRITE_DELAY);
    const next = { ...stored, cuts, text: said };
    keep(tx, run, { ...next, conversation, last: null });
    event.object = headOf(run.worktree);
    const kind = cut ? 'after-cut' : goesOn ? 'correction' : 'first';
    return { taken, former: stored, stored: next, conversation, writer, prompt, turn, kind, text: said, head: event.object };
  });
}

// What the call has come to, in the task and in the event. `sent`: when OpenCode was called, null when nothing has left.
function end(registry, actor, run, call, { result, error, sent }) {
  const { taken, former, stored, conversation, writer, turn, kind, head } = call;
  return registry.write(actor, 'task-written', (tx, event) => {
    finish(tx, 'task', taken);
    const said = { writer, try: turn, call: kind };
    if (!sent) {
      keep(tx, run, Object.keys(former).length ? former : null); // as before the call
      Object.assign(event, { object: head, detail: { ...said, outcome: 'refused', reason: error.code ?? oneLine(error.message) } });
      return {};
    }
    const found = result ?? error;
    const commit = found.commit ?? head;
    const files = found.files ?? [];
    const merged = !result && KEPT.includes(error.code);
    const outcome = result?.outcome ?? (merged ? 'written' : 'cut');
    const why = result ? result.why : error.code ?? error.message;
    const begun = conversation.begun || merged || Boolean(result && (result.outcome !== 'cut' || files.length || result.left.length));
    const before = stored.cuts?.try === turn ? stored.cuts.n : 0;
    const cuts = outcome === 'cut' ? { try: turn, n: before + 1 } : stored.cuts;
    const commits = (stored.commits ?? 0) + (commit !== head ? 1 : 0);
    const text = outcome === 'cut' ? stored.text : undefined;
    keep(tx, run, { ...stored, conversation: { ...conversation, begun }, last: outcome, cuts, commits, text });
    const minutes = Math.round((Date.now() - sent) / 6000) / 10;
    const reason = why === undefined ? null : oneLine(hidden(why)).slice(0, 500);
    Object.assign(event, { object: commit, detail: { ...said, conversation: conversation.id, minutes, outcome, reason,
      commit: commit === head ? null : commit, files: files.length,
      ...(found.used ?? { read: null, written: null, cached: null, usd: null }) } });
    return { cuts: cuts?.n };
  });
}

const counted = (files) => `${files.length} file${files.length === 1 ? '' : 's'}`;

// The first word of the answer is `written`, `cut` or `nothing`, and its last line says what is next.
function answerOf(registry, run, { commit, files, left, answer, why, outcome }, { head, kind, cuts, text }) {
  const out = left.length ? `left out, not brought back: ${left.map((one) => shown(one)).join(', ')}` : null;
  const told = answer ? `OpenCode answers:\n${quoted(answer)}` : null;
  if (outcome === 'written') return [`written: ${commit}`, counted(files), out, told, 'Next: jorch task check.'];
  if (outcome === 'cut') {
    const written = commit === head ? `Nothing was written: ${head} is the head as it was.`
      : `What it had written is in that commit: ${counted(files)}.`;
    const next = cuts > 1 ? 'Next: ask the human: Claude finishes, wait for OpenCode, or stop.'
      : 'Next: jorch task write, once more, in the background.';
    return [`cut: ${commit}: ${oneLine(hidden(why))}`, written, out, told, next];
  }
  const { state, results, start_commit: start } = taskOf(registry, run);
  const unjudged = !JSON.parse(results)[head] && git(run.repo, ['rev-list', '-1', head, `^${start}`]) !== '';
  const none = state === 'running' ? 'jorch task failed <reason>' : 'no commit is to be checked';
  const next = unjudged ? 'Next: jorch task check.'
    : text !== undefined && kind !== 'first' ? `Next: read why: give it to the next reviewer, or ask again, once. Else ${none}.`
      : `Next: ${none}.`;
  return [`nothing: ${head}`, out, told, next];
}

export async function writeTask(registry, actor, { file, over }) {
  const run = ownRun(registry, actor);
  if (over) return giveOver(registry, actor, run);
  const text = file === undefined ? undefined : textIn(file);
  const { label } = registry.get('SELECT label FROM repo WHERE path = ?', run.repo);
  const { role } = planAt(run.repo, run.revision);
  const plan = git(run.repo, ['cat-file', 'blob', run.revision]);
  const { prepare } = readProject(run.repo, run.worktree.base);
  // All of this before the transaction: the box of the programs is tried, and one that hangs must not hold the registry. What no box
  // can change is judged first, and again in it.
  writable(registry, run);
  modelFor(registry.dir, label); // the list may have changed since the go
  const programs = programsFor(registry.dir, label);
  const call = begin(registry, actor, run, { text, label, role, plan, programs });
  const { conversation, writer, prompt, turn, stored, head } = call;

  const title = tryOr(() => /^# +(.+)$/m.exec(plan)[1].trim(), run.name);
  const nth = stored.commits ? `: correction ${stored.commits}` : '';
  const message = `${title}${nth}\n\nWritten by ${writer} with OpenCode, for ${run.session}.`;
  let [result, error, sent] = [null, null, null];
  try {
    result = await write(registry.dir, { repo: run.repo, worktree: run.worktree, prepare, model: writer, programs, id: conversation.id,
      title: `jorch ${label} ${run.name} try ${turn}`, prompt, message, asking: () => (sent = Date.now()) });
  } catch (thrown) {
    error = thrown;
  }
  const { cuts } = end(registry, actor, run, call, { result, error, sent });
  if (error) throw error;
  return answerOf(registry, run, result, { ...call, head, cuts }).filter(Boolean).join('\n');
}
