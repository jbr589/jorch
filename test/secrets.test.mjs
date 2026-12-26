// Guard 2: a secret of each known form is refused in every kind of text, and nothing of it is repeated or kept. The fake ones are
// built by concatenation, so that no scanner takes them for real ones.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { VERSION } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { screened } from '../src/secrets.mjs';
import { ok, planText, refused, startProject, WORK } from './helpers/e2e.mjs';

const body = (length) => 'a1B2c3D4'.repeat(16).slice(0, length);
const upper = 'Q7WX'.repeat(4);
const url = (password) => ['postgres', '//admin', `${password}@db.example.com/app`].join(':');
const TOKEN = 'glpat-' + body(20);
const FORMS = {
  'a private key': ['-----BEGIN ' + 'PRIVATE KEY-----', '-----BEGIN RSA ' + 'PRIVATE KEY-----',
    '-----BEGIN OPENSSH ' + 'PRIVATE KEY-----', '-----BEGIN PGP ' + 'PRIVATE KEY BLOCK-----'],
  'a GitHub token': ['ghp_' + body(36), 'ghs_' + body(36), 'github_pat_' + body(22) + '_' + body(59)],
  'a GitLab token': [TOKEN],
  'an AI provider key': ['sk-ant-api03-' + body(40), 'sk-proj-' + body(40), 'sk-' + body(48)],
  'a Stripe live key': ['sk_live_' + body(24), 'rk_live_' + body(24)],
  'a Slack token': ['xoxb-' + '1234567890-' + body(24)],
  'an AWS access key id': ['AKIA' + upper, 'ASIA' + upper],
  'a Google API key': ['AIza' + body(35)],
  'an npm token': ['npm_' + body(36)],
  'a password in a URL': [url('hunter2'), url('p$w0rd'), ['https', '//:s3cr3t@cache.example.com'].join(':')],
};

test('each known form is refused by its form and line, never by what it holds', () => {
  for (const [form, samples] of Object.entries(FORMS)) {
    for (const secret of samples) {
      assert.throws(() => screened(`first line\nuse ${secret} here`, 'the text'), (error) => {
        assert.equal(error.code, 'secret', secret);
        assert.equal(error.message, `line 2 of the text looks like ${form}: jorch records no secret, take it out`);
        return true;
      }, `${form} passes`);
    }
  }
});

test('ordinary prose, commits, plan revisions and placeholders are never refused', () => {
  const sha = '879820a8c1f3b5d7e9a0c2e4f6a8b0d2c4e6f8a0';
  const prose = [
    'The token is read from the environment; rotate the private key before the release.',
    `Merged ${sha}, range ${sha.slice(0, 12)}..${sha}, plan revision ${sha.slice(0, 12)}, sha256:${sha}${sha.slice(0, 24)}`,
    'The task-runner and the risk-assessment-of-the-deployment-pipeline-and-its-rollbacks are done.',
    'glpat- and ghp_ are prefixes, sk- too; AKIA is how an AWS key id starts.',
    'See https://example.com/a:b@c, http://localhost:3000/@scope/pkg and git@host.example:group/project.git',
    'ssh://git@host.example:22/repo, http://[::1]:8080/path, mail me: someone@example.com',
    ...['${DB_PASSWORD}', '$PASSWORD', '<password>', '***', 'xxxx', '...', 'password', '{}'].map(url),
    '-----BEGIN CERTIFICATE-----',
    'a PRIVATE KEY block starts with BEGIN and PRIVATE KEY',
  ].join('\n');
  assert.equal(screened(prose, 'the text'), prose);
});

test('a text with a NUL character is refused: the registry would keep its beginning alone', () => {
  const cut = Buffer.from('all of it', 'utf16le').toString();
  for (const text of ['a\0b', cut]) assert.throws(() => screened(text, 'the text'), { code: 'no-text' });
});

// `S1` is the orchestrator, whose transcript holds the words of the human, `S4` a talk with a worktree.
function setUp(t) {
  const made = makeRepo(t, { 'p.md': planText() });
  const registry = made.registry();
  const fixture = (sql, ...values) => seed(registry, (tx) => void tx.run(sql, ...values));
  fixture("INSERT INTO repo (path, trunk, label) VALUES (?, 'dev', 'repo')", made.repo);
  const session = `INSERT INTO session (address, name, repo, type, state, attempt, process, turn, turn_at, permission_mode)
    VALUES (?, ?, ?, ?, 'active', 1, ?, 0, ?, 'manual')`;
  for (const [address, type] of [['S1', 'orchestrator'], ['S4', 'talk']]) {
    fixture(session, address, address, made.repo, type, identity(), Date.now());
  }
  fixture("INSERT INTO lease (session) VALUES ('S1')");
  fixture("INSERT INTO worktree (session, path, branch, base, state) VALUES ('S4', ?, 'S4', 'x', 'owned')", join(made.root, 'S4'));
  fixture("INSERT INTO plan (repo, name, path, state) VALUES (?, 'hello', 'p.md', 'running')", made.repo);
  fixture("INSERT INTO run (plan, session, revision, version) VALUES (1, 'S4', 'r', ?)", VERSION);
  fixture('UPDATE run SET live = 0');
  const transcript = join(made.root, 'S1.jsonl');
  fixture("INSERT INTO transcript VALUES ('S1', 'a', ?)", transcript);
  const says = (text) => writeFileSync(transcript,
    JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), origin: { kind: 'human' }, message: { content: text } }));
  let files = 0;
  const file = (text) => {
    const path = join(made.root, `text-${++files}`);
    writeFileSync(path, text);
    return path;
  };
  const as = (address) => (...args) => {
    const env = address ? { JORCH_SESSION: address, JORCH_ATTEMPT: '1' } : {};
    return made.jorch(args, { env });
  };
  return { ...made, file, says, O: as('S1'), K: as('S4'), H: as(null) };
}

// Refused for the secret, of which neither the answer nor the registry holds any part.
async function kept(made, result, secret, where) {
  refused(await result, 'secret', where);
  const { stdout, stderr } = await result;
  const all = stdout + stderr + ok(await made.jorch(['export'])).stdout;
  for (const part of [secret, secret.slice(-12)]) assert.ok(!all.includes(part), `${where}: the secret is repeated or kept`);
}

test('refused in every kind of text, from a file or an option, and nothing of it is in the registry', async (t) => {
  const made = setUp(t);
  const { O, K, H, file, says } = made;
  const text = () => file(`\n\nthe key is\n${TOKEN}\n`);
  const question = (more) => file(JSON.stringify({ about: 'S1', subject: 's', question: 'q?',
    options: [{ label: 'a', description: 'a' }, { label: 'b', description: 'b' }], ...more }));
  const rule = (more) => file(JSON.stringify({ words: 'nothing starts', scope: 'all', blocks: 'all', ...more }));
  const escaped = file(`{"words": "use ${url('hunter2').replaceAll('/', '\\/')}", "scope": "all", "blocks": "all"}`);
  const cases = [
    [() => K('request', 'JORCH', 'question', '--file', text()), /line 4 of .*text-\d+ looks like a GitLab token/],
    [() => K('request', 'JORCH', 'question', '--file', file('q'), '--object', TOKEN), /line 1 of --object/],
    [() => O('request', '--lapse', '1', `too late ${TOKEN}`), /an argument/],
    [() => K('answer', '1', '--file', text()), /line 4/],
    [() => H('note', 'hello', '--file', text()), /line 4/],
    [() => K('report', text()), /line 4/],
    [() => O('ack', 'S4', '--send-back', TOKEN), /--send-back/],
    [() => K('task', 'failed', 'it wants', TOKEN), /an argument/],
    [() => O('gate', 'ask', 'go', '--type', 'talk', '--name', 'READ-CI', '--need', `use ${TOKEN}`), /--need/],
    [() => O('gate', 'ask', 'arbitration', '--file', question({ question: TOKEN })), /line 1/],
    [() => O('gate', 'ask', 'arbitration', '--file', file(`{"about": ${TOKEN}`)), /line 1/],
    [() => O('gate', 'ask', 'arbitration', '--file', question({}), '--again', TOKEN), /--again/],
    [() => O('decide', '--about', 'S1', '--subject', 'key', '--words', TOKEN), /--words/],
    [() => O('decide', '--about', 'S1', '--subject', TOKEN, '--words', 'yes'), /--subject/],
    [() => O('instruct', '--file', rule({ words: TOKEN })), /line 1/],
    [() => H('talk', 'KEYS', `use ${TOKEN}`), /an argument/],
    [() => H('frame', 'KEYS', `use\n${TOKEN}`), /line 2 of an argument/],
    [() => H('talk', 'AKIA' + upper), /an argument looks like an AWS access key id/],
    [() => H('idea', `drop ${TOKEN}`), /an argument/],
    [() => H('idea', 'keys', '--file', text()), /line 4/],
  ];
  for (const [command, where] of cases) await kept(made, command(), where.source.includes('AWS') ? upper : TOKEN, where);
  await kept(made, O('instruct', '--file', escaped), 'hunter2', /a text of .*password in a URL/);
  // The words are clean, the rest of the entry in which the human wrote them is not.
  says(`nothing starts tonight\nand the token is ${TOKEN}`);
  await kept(made, O('decide', '--about', 'S1', '--subject', 'k', '--words', 'nothing starts tonight'), TOKEN, /line 2 of your entry/);
  // An instruction keeps the words alone: the rest is neither refused nor kept.
  ok(await O('instruct', '--file', rule({ words: 'nothing starts tonight' })));
  assert.ok(!ok(await made.jorch(['export'])).stdout.includes(TOKEN));
  assert.equal(made.git('ls-tree', '--name-only', 'dev', 'docs/ideas/'), '');
});

test('the verdict of a review is a text too, and a secret in it lands nothing', async (t) => {
  const made = await startProject(t);
  await made.launch();
  const head = await made.ready(WORK);
  made.review(head, 'S2', `left ${TOKEN} in a log`);
  refused(await made.integrate(), 'secret', /line 1 of the verdict of .*review\.md looks like a GitLab token/);
  assert.equal(made.merges(), 0);
  assert.ok(!ok(await made.jorch(['export'])).stdout.includes(TOKEN));
});
