// Checks the concept pages in docs/concepts against docs/spec/model.md.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DOCS = fileURLToPath(new URL('../docs/', import.meta.url));
const DIR = join(DOCS, 'concepts');

// Where the arrows of a model section do not give the states of the concept: state and reason.
const EXCEPTIONS = {
  plan: { add: { abandoned: 'named without an arrow' } },
  session: { add: { waiting: 'observed, no arrow', interrupted: 'observed, no arrow' } },
  integration: { drop: { done: 'state of Plan', queued: 'state of Plan' } },
};

// Only headings, paragraphs, flat lists, bold, code and plain links: no table, image, HTML, rule or other link form.
const BLOCKS = /^#{4,} |^[ \t]*[|>]|^[ \t]+([-*+]|\d+\.) |^(---|\*\*\*|___|===)|^(?=.*-)(?=.*\|)[ \t|:-]+$/m;
const INLINE = /!\[|<[A-Za-z!/]|\]\((?![^)\s]+\))|^ {0,3}\[[^\]]+\]:/m;

const read = (path) => readFileSync(path, 'utf8');
const slug = (title) => title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').trim().replaceAll(' ', '-');
const anchors = (text) => [...text.matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1]));
const lineCount = (text) => text.replace(/\n$/, '').split('\n').length;
const noCode = (text) => text.replace(/`[^`\n]*`/g, '');
const sentences = (text) => text.match(/[.?!]"?(?=\s|$)/g)?.length ?? 0;
const quoted = (words) => words.map((word) => `\`${word}\``).join(', ') || 'none';

// Model sections by concept id: "## Plan (and single task)" is "plan".
const sections = new Map(read(join(DOCS, 'spec/model.md')).split(/^## /m).slice(1).map((part) => {
  const title = part.slice(0, part.indexOf('\n'));
  return [slug(title.replace(/ \(.*\)$/, '')), { title, body: part.slice(title.length) }];
}));

const concepts = new Map([...sections.get('concepts').body.matchAll(/^\| ([^|]+?) \|/gm)]
  .map((m) => m[1]).filter((name) => name !== 'Concept' && !/^-+$/.test(name))
  .map((name) => [slug(name), name]));

// States: backticked words chained by arrows or bars, in chains that hold at least one arrow.
function extracted(id) {
  const chains = sections.get(id).body.replace(/\s+/g, ' ').match(/`[^`]*`(?: ?[→|] ?`[^`]*`)*/g) ?? [];
  const words = chains.filter((chain) => chain.includes('→'))
    .flatMap((chain) => chain.replaceAll('`', '').split(/[→|]/));
  return new Set(words.map((word) => word.trim()).filter(Boolean));
}

function states(id) {
  const { add = {}, drop = {} } = EXCEPTIONS[id] ?? {};
  return [...new Set([...extracted(id), ...Object.keys(add)])].filter((state) => !(state in drop));
}

// The backticked words of one list of the model, remarks in parentheses left out.
function listed(id, list) {
  const text = sections.get(id).body.replace(/\s+/g, ' ').replace(/` \([^()]*\)/g, '`');
  const words = [...(list.exec(text)?.[1] ?? '').matchAll(/`([^`]*)`/g)];
  return words.flatMap((m) => m[1].split('|')).map((word) => word.trim());
}

// Kinds are read in the sentence of the model that lists them, so are the session states checked below.
// Not seen: a word without backticks, in a remark in parentheses or outside that sentence (for other states, outside
// the arrow chains). The `abandoned` of Plan is only searched anywhere in its section.
const KINDS = {
  session: listed('session', /\*\*Types\.\*\* ([^.]*)\./),
  gate: listed('gate', /\*\*Closed list\.\*\* ([^.]*)\./),
  message: listed('message', /type \(([^)]*)\)/),
  report: listed('session', /\*\*verdict\*\* \(([^)]*)\)/),
};

const written = readdirSync(DIR).filter((f) => f.endsWith('.md') && f !== 'README.md').map((f) => basename(f, '.md'));

test('the Concepts table of the model and the pages match', () => {
  const missing = [...concepts.keys()].filter((id) => !written.includes(id));
  const extra = written.filter((id) => !concepts.has(id));
  assert.ok(!missing.length && !extra.length, `pages missing: ${quoted(missing)}; without a concept: ${quoted(extra)}`);
});

test('the README lists every concept once', () => {
  const listed = [...read(join(DIR, 'README.md')).matchAll(/^\d+\. \[[^\]]+\]\(([a-z-]+)\.md\)/gm)].map((m) => m[1]);
  assert.deepEqual(listed.sort(), [...concepts.keys()].sort(), 'README: ordered list of pages');
});

test('exceptions are still needed and the session states are those the model lists', () => {
  for (const [id, { add = {}, drop = {} }] of Object.entries(EXCEPTIONS)) {
    const found = extracted(id);
    for (const [state, why] of Object.entries(add)) {
      assert.ok(!found.has(state), `${id}: useless exception for \`${state}\` (${why}): the arrows give it`);
      assert.ok(sections.get(id).body.includes(`\`${state}\``), `${id}: \`${state}\` is not in the model`);
    }
    for (const [state, why] of Object.entries(drop)) {
      assert.ok(found.has(state), `${id}: useless exception for \`${state}\` (${why}): the arrows do not give it`);
    }
  }
  const model = (label) => listed('session', new RegExp(`\\*\\*${label} states\\*\\*[^:]*: ([^.]*)\\.`)).sort();
  assert.deepEqual(model('Stored'), [...extracted('session')].sort(), 'session: stored states differ from the arrows');
  assert.deepEqual(model('Observed'), Object.keys(EXCEPTIONS.session.add).sort(), 'session: observed states differ');
});

test('sizes, form, anchors, links and arrows', () => {
  let total = 0;
  for (const name of readdirSync(DIR)) {
    const text = read(join(DIR, name));
    total += lineCount(text);
    assert.ok(lineCount(text) <= 90, `${name}: ${lineCount(text)} lines, 90 allowed`);
    assert.ok(!text.includes('→'), `${name}: contains an arrow`);
    assert.ok(!BLOCKS.test(noCode(text)) && !INLINE.test(noCode(text)),
      `${name}: only headings, paragraphs, flat lists, bold, code and links`);
    const own = anchors(text);
    assert.equal(new Set(own).size, own.length, `${name}: two equal anchors in ${own.join(', ')}`);
    for (const [, link] of noCode(text).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(link)) continue;
      const [target, anchor] = link.split('#');
      const path = target ? resolve(DIR, target) : join(DIR, name);
      assert.ok(existsSync(path), `${name}: broken link ${link}`);
      if (anchor !== undefined) assert.ok(anchors(read(path)).includes(anchor), `${name}: broken anchor ${link}`);
    }
  }
  assert.ok(total <= 900, `docs/concepts: ${total} lines, 900 allowed`);
});

for (const id of written.filter((page) => concepts.has(page))) {
  test(`page ${id} has the fixed form, the states and the kinds`, () => {
    const text = read(join(DIR, `${id}.md`));
    const [head, ...parts] = text.split(/^## /m);
    const titles = parts.map((part) => part.slice(0, part.indexOf('\n')));
    const [h1, ...summary] = head.trim().split('\n\n');
    assert.equal(h1, `# ${concepts.get(id)}`, `${id}: first line`);
    assert.ok(summary.length === 1 && sentences(summary[0]) === 1, `${id}: the summary is one sentence`);
    assert.deepEqual(titles, [
      'What it is for', 'Example', ...(states(id).length ? ['States'] : []), ...(KINDS[id] ? ['Kinds'] : []),
      'In the model',
    ], `${id}: sections`);

    for (const [index, title] of titles.entries()) {
      const [, ...entries] = parts[index].split(/^### /m);
      const want = title === 'States' ? states(id) : title === 'Kinds' ? KINDS[id] : [];
      const got = entries.map((entry) => entry.slice(0, entry.indexOf('\n')));
      const missing = want.filter((word) => !got.includes(`\`${word}\``));
      const extra = got.filter((heading) => !want.some((word) => heading === `\`${word}\``));
      const diff = `missing: ${quoted(missing)}; unexpected: ${extra.join(', ') || 'none'}`;
      assert.ok(!missing.length && !extra.length, `${id}: ## ${title} differs from the model; ${diff}`);
      for (const [i, entry] of entries.entries()) {
        const count = sentences(entry.slice(got[i].length).trim());
        assert.ok(count === 1 || count === 2, `${id}: ${got[i]} needs one or two sentences, has ${count}`);
      }
    }
    const link = `](../spec/model.md#${slug(sections.get(id).title)})`;
    assert.ok(parts.at(-1).includes(link), `${id}: In the model must link to ${link}`);
  });
}
