// Physical lines of the core, comments included. Only the human raises the ceiling.
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const CEILING = 2100;
const files = existsSync('src') ? readdirSync('src', { recursive: true }).filter((file) => file.endsWith('.mjs')).sort() : [];
let total = 0;
for (const file of files) {
  const lines = readFileSync(`src/${file}`, 'utf8').split('\n');
  const count = lines.length - (lines.at(-1) === '' ? 1 : 0);
  total += count;
  console.log(`${String(count).padStart(5)} src/${file}`);
}
console.log(`${String(total).padStart(5)} total, ceiling ${CEILING}`);
if (total > CEILING) {
  console.error(`core-size: ${total - CEILING} lines above the ceiling`);
  process.exitCode = 1;
}
