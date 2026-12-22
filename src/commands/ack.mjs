// Accepts the current report of a session, or sends it back.
import { caller, openRegistry } from '../registry.mjs';
import { ack } from '../report.mjs';

export const usage = 'jorch ack <session> [--send-back <reason>]';
export const options = { 'send-back': { type: 'string' } };
export const valid = (words, { 'send-back': reason }) => words.length === 1 && reason?.trim() !== '';
export const run = ([session], { 'send-back': reason }) => ack(openRegistry(), caller(), session, reason?.trim());
