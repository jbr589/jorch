// The task of the calling session. A red criterion is an answer, not a refusal: exit code 0, and the first word says `red`.
import { caller, openRegistry } from '../registry.mjs';
import { check, failed, start } from '../task.mjs';
import { writeTask } from '../writer.mjs';

const ACTS = { start, check, failed };
export const usage = 'jorch task <start|check> | task failed <reason> | task write [--file <text>] | task write --over';
export const options = { file: { type: 'string' }, over: { type: 'boolean' } };
export const valid = ([name, ...reason], { file, over }) => {
  if (name === 'write') return !reason.length && !(over && file !== undefined);
  const plain = file === undefined && !over;
  return plain && Object.hasOwn(ACTS, name ?? '') && Boolean(reason.join(' ').trim()) === (name === 'failed');
};
export const run = ([name, ...reason], values) => (name === 'write' ? writeTask(openRegistry(), caller(), values)
  : ACTS[name](openRegistry(), caller(), reason.join(' ').trim()));
