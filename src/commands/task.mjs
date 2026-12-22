// The task of the calling session. A red criterion is an answer, not a refusal: exit code 0, and the first word says `red`.
import { caller, openRegistry } from '../registry.mjs';
import { check, failed, start } from '../task.mjs';

const ACTS = { start, check, failed };
export const usage = 'jorch task <start|check> | task failed <reason>';
export const valid = ([name, ...reason]) =>
  Object.hasOwn(ACTS, name ?? '') && Boolean(reason.join(' ').trim()) === (name === 'failed');
export const run = ([name, ...reason]) => ACTS[name](openRegistry(), caller(), reason.join(' ').trim());
