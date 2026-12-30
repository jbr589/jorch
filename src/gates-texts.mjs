// The texts of the gates: the questions, their options and the act that each one allows, and what they say of a plan.
import { git, quoted, refuse, shellQuote } from './config.mjs';
import { isChoice } from './decide.mjs';
import { liveRun, planOf } from './gates.mjs';
import { LARGE, estimateText, isBrief, levelOf, momentOf, planAt } from './plan.mjs';
import { levelText, modelOf } from './policy.mjs';
import { refOf } from './repo.mjs';

// The question, then the options: label, act that it allows, description. The recommended one comes first, with the mark that
// the question tool wants in its label: were the agent to add it, the answer would no longer match.
export const TYPES = {
  go: [
    ({ revision, level }, plan) => `Give the go to plan ${plan.ref} (${plan.path}, revision ${revision.slice(0, 12)})?${level}`,
    ['Give the go (Recommended)', 'go', 'It may be launched, then merged into the trunk once green, at this revision only.'],
    ['Not now', null, 'Nothing starts, and a go already given is withdrawn: nothing more is merged.'],
  ],
  arbitration: [
    ({ session }, plan) => `The task of plan ${plan.ref} failed twice in ${session}. What now?`,
    ['Rewrite the plan (Recommended)', 'withdraw', 'The go is withdrawn and the session closed; its branch is kept.'],
    ['Abandon the plan', 'abandon', 'The plan is given up for good and the session closed; its branch is kept.'],
  ],
  acceptance: [
    ({ session, subject, stray, tried }, plan) => `Accept the work of plan ${plan.ref}, commit ${subject.slice(0, 12)} of ${session}? \
Nothing is merged yet.\n${tried}${stray}`,
    // None is recommended: the human alone knows what they have seen.
    ['Accept it', 'accept', 'This commit, and no other, may be merged into the trunk once green there.'],
    ['Not as it is', null, 'Nothing is merged. Say in this window what is missing: it is corrected, and you are asked again.'],
    ['Not tried yet', 'not-yet', 'Nothing is merged. The trial stays in the list, and you are asked again once you have tried.'],
  ],
  closure: [
    ({ session }, plan) => `Close session ${session} (plan ${plan.ref})?`,
    ['Close it (Recommended)', 'close', 'Its merged work is removed. If the plan is not done, all is kept and the go withdrawn.'],
    ['Keep it open', null, 'The session goes on, and its report will have to be filed again.'],
  ],
};
// What of a trial that the human has put off. None is recommended: their words are not the choice.
export const LATER = [
  ['Keep it waiting', 'not-yet', 'Nothing is merged. Its slot is free for another work, and the plans that need it wait.'],
  ['Merge it, I try it later', 'merge-untried',
    'This commit, and no other, may be merged into the trunk once green there, without a trial. The trial stays in your list.'],
];
// The go of a need: of no plan, so its target is the need and its subject `<type> <NAME>`, of the session to start.
export const NEED = [
  ({ target, subject, label, level }) =>
    `Give the go to start a ${subject.replace(' ', ' named ')}${label ? ` in ${label}` : ''} for this need?${level}\n${target}`,
  ['Give the go (Recommended)', 'go', 'One session may be started for this need.'],
  ['Not now', null, 'Nothing starts, and a go already given for this need allows nothing.'],
];
// The restriction of several sessions, which `jorch instruct` words, or its end.
export const CONFIRM = [
  ['Confirm it (Recommended)', 'activate', 'jorch refuses what it blocks, until it ends or you lift it.'],
  ['Not now', null, 'Nothing is restricted.'],
];
export const LIFT = [
  ['Lift it (Recommended)', 'lift', 'Its refusals go; nothing else comes back.'],
  ['Keep it', null, 'It stays in force.'],
];
// Whether what the scanner has found is a secret: its target is the findings, one for each line, its subject `secret`. A session may
// give that subject to a choice of its own: only this one has the act `free`.
export const SECRET = [
  ({ target, label }) => `Is this a secret${label ? `, in ${label}` : ''}? The scanner names it by its commit, file, rule and line:\n${quoted(target)}`,
  ['It is a secret (Recommended)', null, 'Nothing is freed: it has to be taken out of the commits before they go further.'],
  ['It is none', 'free', 'These findings, and no other, are let through in this repository from now on.'],
];

// The update of jorch, asked by the orchestrator, which jorch words too: its target is the full id of a commit, its subject `update`.
export const UPDATE = [
  ['Update it (Recommended)', 'update', 'The registry is copied, then this commit is installed, and no other. No session is stopped.'],
  ['Not now', null, 'Nothing changes, and a yes given before to an update is over.'],
];

// Whether the launches may go on above the ceiling of the day, asked by the orchestrator, which jorch words too: its target is the
// day, its subject `usage`.
export const USAGE = [
  ['Launch until midnight (Recommended)', 'over', 'Every plan with its go may start until midnight.'],
  ['Wait until tomorrow', 'wait', 'Nothing starts, and what runs goes on.'],
];

// The closure of a session without a run.
export const END = [
  ({ session }) => `Close session ${session}?`,
  ['Close it (Recommended)', 'close', 'Its worktree goes, ignored files too; with work that is not merged, all is kept.'],
  TYPES.closure[2],
];

// The closure of finished talks and framings, one or several, asked by the orchestrator: its target is their addresses.
export const SEVERAL = [
  ['Close them (Recommended)', 'close', 'The worktree of each goes, ignored files too; all is kept where work is not merged.'],
  ['Keep them open', null, 'Nothing is closed, and you are not asked about them again before a new report.'],
];
// The closure of the former orchestrator, asked by the one who holds its job: its target is not the session that asks.
export const FORMER = [
  ({ target }) => `Close ${target}, the former orchestrator? Its conversation is kept. \
Look at its window first: jorch show ${target}`,
  ['Close it (Recommended)', 'close', 'Its harness, and what it left running, are stopped. Nothing is deleted.'],
  ['Keep it open', null, 'It stays relieved: it has no right left.'],
];
// The same, given ahead for each finished session: its target is the role, its subject its end, or nothing.
export const AHEAD = [
  ({ subject, held }) => `From now on, close each finished talk, framing or run, and each orchestrator that has handed its job \
over, without asking you? It holds until ${subject ? new Date(subject) : 'you take it back'}.${held}`,
  ['Close them (Recommended)', 'ahead', 'Talks, framings and runs only when all their work is on the trunk. Conversations are \
kept, and you are told of each. None is closed this way if you wrote there after its report or its note.'],
  ['Ask me each time', null, 'Nothing is closed without a question, and a yes given ahead before is over.'],
];

// Claude Code shows no question, label or description above `limit` characters, and the human would wait for nothing. `options`: as
// they are recorded. `way`: what shortens them.
export function checkShown(question, options, limit, way) {
  const parts = [['the question', question], ...options.flatMap(([label, , description], rank) =>
    [[`the label of option ${rank + 1}`, label], [`the description of option ${rank + 1}`, description]])];
  const over = parts.filter(([, text]) => text.length > limit)
    .map(([what, { length }]) => `${length - limit} character${length - limit > 1 ? 's' : ''} off ${what}`);
  if (over.length) refuse('question-too-long', `Claude Code shows ${limit} characters at most: take ${over.join(', and ')}. ${way}`);
}
// What jorch words itself cannot be rewritten by who asks: the way out is to ask about less.
export const shorter = ({ findings, all, of }) => (findings ? 'Ask about the findings in several questions'
  : all ? 'Leave sessions out with --keep' : of ? 'Name fewer sessions' : 'Shorten the text, then ask again');

// What the question of a go says of the level: who writes the work of a plan, and what this replaces; for a need, what is asked.
function levelLine(tx, { plan: id, revision, repo }, asked) {
  const text = revision ? planAt(repo, revision) : {}; // a need has no text
  const next = levelOf(tx, { id, revision }, text, asked);
  for (const level of [next, text]) modelOf(level); // refused before the human is asked, the text even when another one is given
  if (!revision) return next.tier ?? next.effort ? `\nThe session: ${levelText(next)}.` : '';
  const [what, was] = [next, levelOf(tx, { id, revision }, text)].map(levelText);
  const former = levelOf(tx, { id, revision }, text).writer;
  if (next.writer) {
    const run = next.writer !== former && liveRun(tx, id);
    const replaced = former && next.writer !== former ? ` It replaces OpenCode with ${former}.` : '';
    return `\nWrites the work: OpenCode, with ${next.writer}. The plan, all the files of ${tx.get('SELECT label FROM repo WHERE path = ?', repo).label} at its commit, what the run \
asks to correct and the output of a red check leave for this provider. Claude leads and reviews.${replaced}\
${run ? ` ${run.session} has it from its next call.` : ''}${asked.programs ? `\n${asked.programs}` : ''}`;
  }
  const run = (former || what !== was) && liveRun(tx, id);
  const instead = former ? `, instead of OpenCode, with ${former}` : what === was ? '' : `, instead of ${was}`;
  const from = run ? ` ${run.session} has it from its next ${former ? 'call' : 'resume'}.` : '';
  return `\nWrites the work: ${text.role}, ${what}${instead}.${from}`;
}

// When a go has the work tried: the line of its question, and how another one names it.
const TRIALS = {
  before: ['you try it before the merge', 'before the merge'],
  after: ['after the merge, when you want', 'after the merge'],
  none: ['none', 'none'],
};
// What an announcement holds of a moment that its go gives.
export const trialHeld = (moment) => `Trial: ${TRIALS[moment][0].split(',')[0]}`;
function trialLine(tx, { id }, revision, text, moment) {
  const was = id === undefined ? text.trial : momentOf(tx, { id, revision }, text); // a brief not landed has no row yet
  const now = moment ?? text.trial;
  return `\nTrial: ${TRIALS[now][0]}${now === was ? '' : `, instead of ${TRIALS[was][1]}`}.`;
}

// What it says under the level: the estimate, when the work is tried, that the plan is large when it is, then for a brief the whole
// file, which nobody else has shown to the human.
function textLines(tx, plan, revision, moment) {
  const { repo, path } = plan;
  const file = isBrief(path) ? `\n\n${git(repo, ['cat-file', 'blob', revision]).replace(/[\r\n]+$/, '')}` : '';
  const text = planAt(repo, revision);
  const { estimate, dod } = text;
  const large = dod.length >= LARGE ? `\nLarge plan: ${dod.length} points in its definition of done. From ${LARGE} on, \
it may be better cut into several plans.` : '';
  return `\nEstimate: ${estimateText(estimate)}.${trialLine(tx, plan, revision, text, moment)}${large}${file}`;
}

// What the question of a go holds under its first line: the level, what wins over its effort, Chrome, and what the text of a plan says.
export function goLines(tx, gate, plan, { tier, effort, writer, programs, moment, chrome, rival }) {
  const line = levelLine(tx, gate, { tier, effort, writer, programs });
  // The effort is the one of an agent of Claude: none writes with a writer.
  const wins = line && !writer && rival?.(gate.repo, tx.get('SELECT trunk FROM repo WHERE path = ?', gate.repo).trunk);
  const browser = chrome && '\nWith Claude in Chrome: this session can act in your browser, with the accounts signed in there.';
  return [line, wins && `\n${wins}`, browser, plan && textLines(tx, plan, gate.revision, moment)].filter(Boolean).join('');
}

// A brief whose go could not be shown is refused before it lands: by the whole question of this go, at the level of its text.
// `revision`: its blob, which the trunk need not have yet.
export function checkBrief(tx, { repo, path, name, revision }, { limit, rival }) {
  const plan = { repo, path, ref: refOf(tx, { repo, name }) };
  const [question, ...options] = TYPES.go;
  const level = goLines(tx, { repo, plan: null, revision }, plan, { rival });
  checkShown(question({ revision, level }, plan), options, limit, 'Shorten the brief, which it holds whole, and give it again');
}

export const listed = (texts) => texts.map((text) => JSON.stringify(text)).join(', ');
export const order = ({ type }) => `the number first, then the rest, before the number of another gate, and no \
${type === 'closure' ? 'session' : 'plan or need'} named earlier under another number`;

// A word of a command that a reason gives, quoted when a shell would read it otherwise.
const word = (text) => (/^[\w.:][\w.:-]*$/.test(text) ? text : shellQuote(text));
const flag = (name, value) => `--${name}${value.startsWith('-') ? '=' : ' '}${word(value)}`;

// The command by which the session of a choice records the words that answer it. To deliver a commit, the subject is not the one of
// the gate, which jorch has given. A text with a control character fits on no line: it is then not written out.
function recording(tx, { plan, target, subject, options }) {
  const delivers = JSON.parse(options).some(([, act]) => act === 'deliver');
  const about = plan ? planOf(tx, plan).ref : target;
  const key = delivers ? 'review-<n>' : subject;
  const written = /[\p{Cc}\p{Bidi_Control}]/u.test(about + key)
    ? '`jorch decide`, about and on what `jorch gate list` shows of it'
    : `\`jorch decide ${flag('about', about)} ${flag('subject', key)} --words "<their words>"\``;
  return `${written}${delivers ? ', which delivers nothing' : ''}`;
}

// The last decided go of a plan that is queued or running: any other one is over.
function inForce(tx, { id, plan }) {
  if (!['queued', 'running'].includes(planOf(tx, plan).state)) return false;
  const sql = "SELECT id, decision FROM gate WHERE type = 'go' AND state = 'decided' AND plan = ? ORDER BY decided_at DESC, id DESC";
  const last = tx.get(sql, plan);
  return last.id === id && last.decision === 'go';
}

function goEnds(tx, gate) {
  const { session, plan, state, asks, tool_use: call } = gate;
  const { ref, state: now } = planOf(tx, plan);
  // One named like the number of a question has to be told apart.
  const command = `\`jorch gate withdraw ${word(ref)}${/^G[1-9]\d*$/.test(ref) ? ' --plan' : ''}\``;
  const byHuman = `the human takes it back with ${command}, which stops the work`;
  if (state === 'decided') return `it is the go of plan ${ref}, in force: ${byHuman}`;
  if (asks && call === null) {
    return `it is the go of plan ${ref}, asked in ${session}: its answer ends it, and withdrawing the go of the plan leaves it open`;
  }
  const how = asks ? `answered in ${session} and not judged yet` : `announced in ${session}`;
  const stops = ['queued', 'running'].includes(now) ? ', which also takes back the go in force and stops the work' : '';
  return `it is the go of plan ${ref}, ${how}: the human ends it with ${command}${stops}`;
}

// What kind of question a gate is, and what ends it, or that it is over: for who is refused because of it. It never gives a command
// that jorch would refuse to who it names.
export function endsQuestion(tx, gate) {
  const { type, session, state, target, note, asks, tool_use: call } = gate;
  const go = type === 'go'; // of a plan: that of a need never comes here
  if (state !== 'asked' && !(go && inForce(tx, gate))) {
    return 'it is over already and waits for no answer any more';
  }
  if (go) return goEnds(tx, gate);
  const chosen = isChoice(gate);
  const own = type === 'closure' && target === session;
  const kind = chosen ? `a choice that ${session} has worded` : own ? `the question of ${session} about its own closure` : {
    arbitration: 'a question that jorch words', acceptance: 'the acceptance of a work', closure: 'a question about a closure',
    instruction: 'a question about an instruction or its end',
  }[type] ?? `a question of type ${type}`;
  // Answered and not judged yet: nothing but the reading of the conversation ends it.
  if (call !== null) return `it is ${kind}, which waits in ${session}`;
  const { type: job } = tx.get('SELECT type FROM session WHERE address = ?', session);
  const reports = job !== 'orchestrator'; // which files no report
  if (chosen && note !== null) {
    const done = reports ? `, or files its done report` : '';
    return `it is ${kind}, answered in words: it ends when ${session} records them with ${recording(tx, gate)}${done}`;
  }
  if (chosen) {
    const words = `words of the human there, which ${session} records with ${recording(tx, gate)}`;
    return `it is ${kind}: an option picked in its window ends it, or ${words}`;
  }
  if (type === 'acceptance' && job === 'talk') {
    if (note !== null) return `it is ${kind}, answered in words in ${session}: its done report ends it, or an option picked once it is asked again`;
    return `it is ${kind}, asked in ${session}: its answer ends it. When its window shows it no more, the human writes there, and ${session} asks it again`;
  }
  if (type === 'arbitration') return `it is ${kind}, in ${session}: one of its options ends it`;
  if (own) return `it is ${kind}: its answer ends it, or a new report of ${session}`;
  if (type === 'closure' && !asks) {
    return `it is a closure that ${session} has announced: the words of the human in the window of ${session} answer it`;
  }
  if (['acceptance', 'closure', 'instruction'].includes(type)) return `it is ${kind}, asked in ${session}: its answer ends it`;
  return `it is ${kind}, which waits in ${session}`;
}
