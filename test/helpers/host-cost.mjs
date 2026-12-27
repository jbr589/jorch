// What the conversations of a home have cost, at the list prices of the API: all that a host check can say, since the harness gives an
// amount of its own only when a session ends well. `node test/helpers/host-cost.mjs <home>` says it for a file that was killed.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Dollars for a million tokens: read as input, read from the cache, written. A text put in the cache costs 1.25 times the input, or
// twice for an hour. Haiku 5.5 costs five times more when the prompt is over 100,000 tokens. https://platform.claude.com/docs/en/about-claude/pricing
const PRICES = {
  'claude-haiku-5-5': [0.1, 0.01, 0.5],
  'claude-haiku-4-5': [1, 0.1, 5],
  'claude-sonnet-5-6': [2, 0.1, 10],
  'claude-sonnet-5-5': [2, 0.1, 10],
  'claude-sonnet-5': [2, 0.2, 10],
  'claude-opus-5-6': [4, 0.2, 20],
};
const LONG = 100_000;

function priceOf(model, usage) {
  const { input_tokens: input = 0, cache_read_input_tokens: read = 0, cache_creation_input_tokens: cached = 0, output_tokens: output = 0 } = usage;
  const known = Object.keys(PRICES).find((name) => model === name || model.startsWith(`${name}-2`)); // with its date
  if (!known) return { tokens: [input, cached, read, output] };
  const [perInput, perRead, perOutput] = PRICES[known];
  const hour = Math.min(usage.cache_creation?.ephemeral_1h_input_tokens ?? 0, cached);
  const times = known === 'claude-haiku-5-5' && input + read + cached > LONG ? 5 : 1;
  const usd = times * ((input + 1.25 * (cached - hour) + 2 * hour) * perInput + read * perRead + output * perOutput) / 1e6;
  return { tokens: [input, cached, read, output], usd };
}

// One line for each model, then the total. An answer takes several rows, and a branched conversation holds those of its origin: each
// counts once, by its last row.
export function costOfHome(home) {
  const folder = join(home, '.claude/projects');
  const files = existsSync(folder) ? readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.jsonl')) : [];
  const answers = new Map();
  for (const file of files) {
    for (const line of readFileSync(join(folder, file), 'utf8').split('\n')) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {} // the last one of a harness that was killed may be cut
      const { id, model, usage } = row?.type === 'assistant' ? row.message ?? {} : {};
      if (id && usage && model !== '<synthetic>') answers.set(id, { model: String(model), usage });
    }
  }
  const models = {};
  for (const { model, usage } of answers.values()) {
    const { tokens, usd } = priceOf(model, usage);
    const sum = models[model] ??= { answers: 0, tokens: [0, 0, 0, 0], usd: 0 };
    sum.answers++;
    sum.tokens = sum.tokens.map((count, index) => count + tokens[index]);
    sum.usd = usd === undefined ? undefined : sum.usd + usd;
  }
  const usd = Object.values(models).reduce((total, one) => total + (one.usd ?? 0), 0);
  const names = ['input', 'cache written', 'cache read', 'output'];
  const lines = Object.entries(models).map(([model, one]) => `  ${model}: ${one.answers} answers, \
${one.tokens.map((count, index) => `${names[index]} ${count}`).join(', ')}: ${one.usd === undefined ? 'NO PRICE KNOWN' : `${one.usd.toFixed(4)} $`}`);
  return { usd, models, text: [`cost of this file at list prices: ${usd.toFixed(4)} $, ${files.length} conversations`, ...lines].join('\n') };
}

if (import.meta.main) console.log(costOfHome(process.argv[2]).text);
