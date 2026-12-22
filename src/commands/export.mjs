// The whole registry as text, for a trace or a comparison. It creates and changes nothing.
import { openRegistry } from '../registry.mjs';

export const usage = 'jorch export';
export const valid = (words) => !words.length;
export const run = () => openRegistry({ readOnly: true }).dump().map((row) => JSON.stringify(row)).join('\n');
