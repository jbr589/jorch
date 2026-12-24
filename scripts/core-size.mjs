// Physical lines of the core, comments included. Above the ceiling it warns, and fails nothing. Only the human moves it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const CEILING = 4883;
const files = existsSync('src') ? readdirSync('src', { recursive: true }).filter((file) => file.endsWith('.mjs')).sort() : [];
let total = 0;
for (const file of files) {
  const lines = readFileSync(`src/${file}`, 'utf8').split('\n');
  const count = lines.length - (lines.at(-1) === '' ? 1 : 0);
  total += count;
  console.log(`${String(count).padStart(5)} src/${file}`);
}
console.log(`${String(total).padStart(5)} total, ceiling ${CEILING}`);
if (total > CEILING) console.warn(`core-size: warning: ${total - CEILING} lines above the ceiling`);
