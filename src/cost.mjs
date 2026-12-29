// What a closed session has used, in time and in dollars, beside the estimate of its plan. It is shown and decides nothing: only the
// end of a closure and `jorch cost` come here, and nothing here fails a closure.
import { loadAdapters, tryOr } from './config.mjs';
import { heard } from './decide.mjs';
import { planOf } from './gates.mjs';
import { estimateText, planAt } from './plan.mjs';
import { LINE, TOOL, openRegistry } from './registry.mjs';

const CLOSED = "SELECT * FROM session WHERE state = 'closed'";
// One whose start failed has no conversation, and nothing to read.
const TALKED = 'EXISTS (SELECT 1 FROM transcript WHERE session = address)';
// A run that was handed over is one, at its last session.
export const LAST = "NOT (type = 'run' AND address IN (SELECT outgoing FROM handover WHERE state = 'transferred'))";
const NEWEST = 'ORDER BY closed_at DESC, rowid DESC';
export const CONVERSATIONS = `SELECT path, EXISTS (SELECT 1 FROM event WHERE act = 'SessionStart' AND object = session
  AND detail ->> 'source' = 'clear' AND detail ->> 'conversation' = harness_id) AS cleared
  FROM transcript WHERE session = ? ORDER BY rowid`;

// The result of `act`, whose failure is only told.
async function orWarn(what, act, otherwise) {
  try {
    return await act();
  } catch (error) {
    console.error(`warning: ${what}: ${error.message}`);
    return otherwise;
  }
}

// Keeps what each closed session has cost, once, when a look has seen its process group gone. It reads outside of any transaction:
// whoever has reopened the session meanwhile, or has read it too, wins. `again`: the address of a session whose closure is run,
// which is also read when nothing could be before.
const settleCosts = (registry, again = null) => orWarn('what closed sessions have cost is not kept', async () => {
  const unread = "(cost IS NULL OR cost = '{}' AND address = ?)";
  const rows = registry.all(`${CLOSED} AND ${unread} AND ${TALKED} ${NEWEST}`, again);
  if (!rows.length) return;
  const { costOf, living } = await loadAdapters();
  const left = living(registry);
  for (const { address, attempt, cost: former } of rows.filter((row) => left && !left.includes(row.address))) {
    const starts = registry.all("SELECT at FROM event WHERE act = 'claim' AND actor = ?", address).map(({ at }) => at);
    const read = () => costOf(registry.all(CONVERSATIONS, address), heard(registry, address)[1], starts) ?? {};
    const cost = await orWarn(`what ${address} has cost cannot be read`, read);
    if (!cost || JSON.stringify(cost) === former) continue;
    registry.write(TOOL, 'cost', (tx, event) => {
      const sql = 'UPDATE session SET cost = ? WHERE address = ? AND attempt = ? AND cost IS ?';
      const kept = tx.run(sql, JSON.stringify(cost), address, attempt, former).changes > 0;
      Object.assign(event, { object: address, detail: { kept } });
    });
  }
});

// The cost of several sessions as one: undefined when none has a conversation, null as long as none is read, `{}` when none can be. The
// tokens are there when each has them.
function sum(rows) {
  const costs = rows.filter(({ talked }) => talked).map(({ cost }) => JSON.parse(cost));
  if (!costs.length) return undefined;
  const known = costs.filter((cost) => cost?.models);
  if (!known.length) return costs.includes(null) ? null : {};
  const add = (key) => known.reduce((all, cost) => all + (cost[key] ?? 0), 0);
  const models = {};
  for (const [model, usd] of known.flatMap((cost) => Object.entries(cost.models))) models[model] = (models[model] ?? 0) + usd;
  const usd = known.some((cost) => cost.usd !== null) ? add('usd') : null;
  const whole = known.length === costs.length && known.every((cost) => cost.whole);
  return { usd, models, whole, ...(known.every((cost) => 'read' in cost) && { read: add('read'), written: add('written') }) };
}

// What there is to say of a closed session, or of the run that ends with it, as docs/registry.md gives it.
function factsOf(tx, { address, name, type, repo, closed_at: closedAt }) {
  const run = type === 'run' ? tx.get('SELECT * FROM run WHERE session = ?', address) : undefined; // one that never took over has none
  const lineOf = (last, among = LINE) =>
    tx.all(`SELECT address, cost, ${TALKED} AS talked FROM session WHERE address IN (${among}) ORDER BY rowid`, last);
  const line = lineOf(address, run ? LINE : '?');
  const sessions = line.map((row) => row.address);
  const among = `IN (SELECT value FROM json_each('${JSON.stringify(sessions)}'))`;
  // A resume, or a reopening, counts once its window has run. A claim has no object.
  const acts = tx.all(`SELECT act FROM event WHERE act IN ('resume', 'reopen', 'claim') AND ifnull(object, actor) ${among}
    ORDER BY ifnull(object, actor), id`).map(({ act }) => act).join(' ');
  const reopened = acts.includes('reopen claim');
  const { since, done } = tx.get(`SELECT (SELECT min(at) FROM event WHERE object ${among}) AS since,
    (SELECT max(at) FROM report WHERE verdict = 'done' AND session ${among}) AS done`);
  const end = done ?? closedAt;
  const found = {
    ...{ address, name, type, repo: tx.get('SELECT label FROM repo WHERE path = ?', repo).label, sessions, closedAt },
    minutes: reopened || !since || !end ? null : Math.round((end - since) / 60_000),
    ...{ resumed: acts.split('resume claim').length - 1, reopened, cost: sum(line) },
  };
  if (!run) return found;
  const others = tx.all('SELECT session FROM run WHERE plan = ? AND id <> ?', run.plan, run.id)
    .map(({ session }) => lineOf(session)).filter((one) => one.some(({ talked }) => talked));
  const total = others.length ? { runs: others.length + 1, cost: sum([line, ...others].flat()) } : null;
  // The estimate of the text that ran, whatever the trunk says since; undefined when that text is lost.
  return { ...found, plan: planOf(tx, run.plan).ref, estimate: tryOr(() => planAt(repo, run.revision).estimate), total,
    writer: writerFacts(tx, among) };
}

// Who wrote with OpenCode, from the calls of these sessions: undefined when it was never called. It is shown and decides nothing, so it
// is read in the events. The totals of a conversation grow with each call: its last ones count. `whole`: each conversation has its own.
function writerFacts(tx, among) {
  const details = tx.all(`SELECT detail FROM event WHERE act = 'task-written' AND actor ${among} ORDER BY id`)
    .map(({ detail }) => JSON.parse(detail));
  const calls = details.filter(({ outcome }) => ['written', 'cut', 'nothing'].includes(outcome));
  if (!calls.length) return undefined;
  const last = new Map(calls.map(({ conversation }) => [conversation, null]));
  for (const call of calls) if (call.read !== null) last.set(call.conversation, call);
  const known = [...last.values()].filter(Boolean);
  const add = (key) => (known.length ? known.reduce((all, one) => all + (one[key] ?? 0), 0) : null);
  return {
    models: [...new Set(calls.map(({ writer }) => writer))], calls: calls.length,
    minutes: Math.round(calls.reduce((all, { minutes }) => all + minutes, 0) * 10) / 10,
    read: add('read'), written: add('written'), cached: add('cached'), usd: add('usd'), whole: known.length === last.size,
    over: details.some(({ outcome }) => outcome === 'over'),
  };
}

const short = (n) => (n < 1000 ? `${n}` : n < 999_500 ? `${Math.round(n / 1000)}k` : `${(n / 1e6).toFixed(1)}M`);
function amount(cost) {
  if (!cost?.models) return cost === undefined ? 'no conversation' : `amount ${cost ? 'unknown' : 'not read yet'}`;
  const { usd, whole, read, written } = cost;
  const tokens = read === undefined ? '' : `${short(read)} tokens read, ${short(written)} written`;
  if (usd === null) return `at least ${tokens}`;
  return `${whole ? '' : 'at least '}${usd.toFixed(2)} $${tokens && ` (${tokens})`}`;
}

function writerText({ models, calls, minutes, read, written, cached, usd, whole, over }) {
  const tokens = read === null ? 'tokens unknown'
    : `${whole ? '' : 'at least '}${short(read)} tokens read, ${short(written)} written, ${short(cached)} from the cache`;
  const paid = usd > 0 ? `, ${usd.toFixed(2)} $` : '';
  return `written by OpenCode with ${models.join(' and ')}: ${calls} call${calls > 1 ? 's' : ''}, ${minutes} min, ${tokens}${paid}\
${over ? ', then by Claude' : ''}`;
}

function textOf({ minutes, resumed, reopened, cost, plan, estimate, total, writer }) {
  const times = resumed > 1 ? `resumed ${resumed} times` : resumed && 'resumed once';
  const used = [minutes !== null && `${minutes} min`, amount(cost), times].filter(Boolean).join(', ');
  const read = () => `${typeof estimate === 'string' ? 'estimate' : 'estimated'} ${estimateText(estimate)}`;
  const said = estimate === undefined ? 'estimate unknown' : estimate === null ? 'no estimate' : read();
  const all = total && `${amount(total.cost)} with the ${total.runs - 1} other run${total.runs > 2 ? 's' : ''} of this plan`;
  return [`used: ${used}`, reopened ? 'reopened' : plan && said, all, writer && writerText(writer)].filter(Boolean).join('; ');
}

// The line that ends a closure, in a list: none for a session whose run goes on in another one, or that was reopened meanwhile.
export async function costLine(registry, address) {
  await settleCosts(registry, address);
  const rows = () => registry.all(`${CLOSED} AND address = ? AND ${LAST}`, address);
  return orWarn(`what ${address} has used cannot be told`, () => rows().map((row) => textOf(factsOf(registry, row))), []);
}

// The ten sessions closed last, of every repository.
export async function costs(words, { json }) {
  const registry = openRegistry();
  await settleCosts(registry);
  const found = registry.all(`${CLOSED} AND ${LAST} AND ${TALKED} ${NEWEST} LIMIT 10`).map((row) => factsOf(registry, row));
  if (json) return JSON.stringify(found);
  const several = registry.get('SELECT count(*) AS n FROM repo').n > 1;
  const line = (it) => `${it.address} ${it.name}${several ? ` (${it.repo})` : ''}: ${textOf(it)}`;
  return found.map(line).join('\n') || 'no session is closed';
}
