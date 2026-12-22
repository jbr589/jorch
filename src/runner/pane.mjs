// What the window runs, inside the process group: `node pane.mjs <launch file>`. It claims the start, then runs the harness as
// its only child and ends with it: this process, recorded by the claim, stands for the harness.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { claim } from '../hold.mjs';
import { caller, openRegistry } from '../registry.mjs';

const file = process.argv[2];
const { cwd, command, env } = JSON.parse(readFileSync(file, 'utf8'));
rmSync(file);

const registry = openRegistry({ dir: env.JORCH_STATE_DIR });
claim(registry, caller(env)); // refused, it throws: nothing below runs
registry.close();

// The terminal is the one of the window, whatever the launcher had.
if (process.env.TERM) env.TERM = process.env.TERM;
// Ctrl-C reaches the whole foreground group: it is for the harness to decide what it means.
process.on('SIGINT', () => {});
const child = spawn(command[0], command.slice(1), { cwd, env, stdio: 'inherit' });
child.on('error', (error) => { console.error(error.message); process.exit(1); });
child.on('exit', (code) => process.exit(code ?? 1));
