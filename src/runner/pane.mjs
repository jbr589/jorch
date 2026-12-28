// What the window runs, inside the process group: `node pane.mjs <launch file>`. It claims the start, then runs the harness as
// its only child and ends with it: this process, recorded by the claim, stands for the harness.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { MISSING_DELAY, tryOr } from '../config.mjs';
import { claim, holds } from '../hold.mjs';
import { TOOL, caller, openRegistry } from '../registry.mjs';
import { oomKills } from './scope.mjs';
import { leaveFailure, leaveKilled } from './tmux.mjs';

const file = process.argv[2];
const { cwd, command, env } = JSON.parse(readFileSync(file, 'utf8'));
rmSync(file);

const registry = openRegistry({ dir: env.JORCH_STATE_DIR });
claim(registry, caller(env)); // refused, it throws: nothing below runs
registry.close();

// The terminal is the one of the window, whatever the launcher had.
if (process.env.TERM) env.TERM = process.env.TERM;
// A tmux server that a command of a session has started passes the mark of the commands to its windows: the harness takes back its
// own, which a process may always do. See `shellEnv`.
tryOr(() => Number(readFileSync('/proc/self/oom_score_adj', 'utf8')) > 200 && writeFileSync('/proc/self/oom_score_adj', '200'));
// Ctrl-C reaches the whole foreground group: it is for the harness to decide what it means.
process.on('SIGINT', () => {});

// While the launcher waits for the start, it is told why that fails. After it, what the window shows is the conversation: it goes
// nowhere.
function end(code, why) {
  tryOr(() => {
    const own = openRegistry({ dir: env.JORCH_STATE_DIR, readOnly: true });
    const { session, attempt } = caller(env);
    if (holds(own.get('SELECT holder, deadline FROM session WHERE address = ? AND attempt = ?', session, attempt))) leaveFailure(env, why());
  });
  process.exit(code);
}

// The command was missing, so nothing was tried: the go of a run gets its attempt back. Said by the window, whose launcher may be
// dead. False when there is none to give back.
function uncount() {
  const { session, attempt } = caller(env);
  return openRegistry({ dir: env.JORCH_STATE_DIR }).write(TOOL, 'released', (tx, event) => {
    const sql = `UPDATE plan SET attempts = attempts - 1 WHERE state = 'running' AND attempts > 0 AND id =
      (SELECT plan FROM run JOIN session ON address = session WHERE address = ? AND attempt = ? AND live = 1)`;
    const uncounted = tx.run(sql, session, attempt).changes > 0;
    Object.assign(event, { object: session, detail: { uncounted } });
    return uncounted;
  });
}

// The count of the kills for lack of memory in the group is looked at all along, to know when it last grew: the harness that ends by
// SIGKILL less than this after that was most likely taken by one.
const KILL_DELAY = 5000;
let [kills, grew] = [oomKills(env), -Infinity];
function look() {
  const now = oomKills(env);
  if (kills !== null && now > kills) grew = performance.now();
  kills = now ?? kills;
}
setInterval(look, 1000);
function ended(code, signal) {
  look();
  if (signal === 'SIGKILL' && performance.now() - grew <= KILL_DELAY) leaveKilled(env);
  end(code ?? 1, () => signal ?? `exit code ${code}`);
}

const until = performance.now() + MISSING_DELAY;
function failed(error) {
  const missing = error.code === 'ENOENT' && existsSync(cwd); // without its folder, the error is the same
  if (missing && performance.now() < until) return void setTimeout(start, 250);
  const said = `${error.message}, tried for ${MISSING_DELAY / 1000} seconds`;
  end(1, () => (missing ? `${said}${tryOr(uncount) ? '. No attempt of the go is used' : ''}` : error.message));
}
function start() {
  try {
    const child = spawn(command[0], command.slice(1), { cwd, env, stdio: 'inherit' });
    child.on('error', failed).on('exit', ended);
  } catch (error) {
    failed(error); // some are thrown
  }
}
start();
