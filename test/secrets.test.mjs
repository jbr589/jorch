// Guard 2: a secret of each known form is refused in every kind of text, and nothing of it is repeated or kept. The fake ones are
// built by concatenation, so that no scanner takes them for real ones.
import { makeRepo, seed } from './helpers/repo.mjs';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { VERSION } from '../src/config.mjs';
import { identity } from '../src/hold.mjs';
import { hidden, hider, screened } from '../src/secrets.mjs';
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

// One of each family of terminal sequences, by the CSI, the other escapes, the string ones, and their 8-bit forms.
const SEQUENCES = ['\x1b[31m', '\x1b[0K', '\x1b[?25l', '\x1b[38:2::1:2:3m', '\x1b[1 q', '\x1b[3~', '\x9b31m', '\x1b7', '\x1bM',
  '\x1b(B', '\x1b]0;a title\x07', '\x1b]8;;https://example.com\x1b\\', '\x1bP1$r\x1b\\', '\x1bXs\x1b\\', '\x1b^p\x1b\\',
  '\x1b_a\x1b\\', '\x9d0;t\x9c', '\x900\x9c', '\x98s\x07', '\x9ep\x9c', '\x9fa\x9c', '\x85'];

const found = (text, form, message) => assert.throws(() => screened(text, 'the text'),
  { code: 'secret', message: `line 1 of the text looks like ${form}: jorch records no secret, take it out` }, message);

test('a secret that follows a terminal sequence, or that one cuts, is refused', () => {
  for (const sequence of SEQUENCES) {
    const name = JSON.stringify(sequence);
    found(`key${sequence}${TOKEN}`, 'a GitLab token', `after ${name}`);
    found(`key ${TOKEN.slice(0, 3)}${sequence}${TOKEN.slice(3)}`, 'a GitLab token', `cut by ${name}`);
  }
  for (const [form, samples] of Object.entries(FORMS)) {
    for (const secret of samples) {
      found(`key\x1b[31m${secret}\x1b[0m`, form);
      found(`${secret.slice(0, 3)}\x1b[1m${secret.slice(3)}`, form);
    }
  }
});

test('a secret that one sequence glues to the word before or after it, and another cuts, is refused', () => {
  const [t1, t2] = [TOKEN.slice(0, 10), TOKEN.slice(10)];
  const key = 'AKIA' + upper;
  const [a1, a2] = [key.slice(0, 10), key.slice(10)];
  found(`key\x1b[31m${t1}\x1b[0m${t2}`, 'a GitLab token');
  found(`token\x1b[1C\x1b[7mg\x1b[27m${TOKEN.slice(1)}`, 'a GitLab token');
  // No end is asked of a GitLab token: more letters may follow it.
  found(`key\x1b[31m${t1}\x1b[0m${t2}foo`, 'a GitLab token');
  // Glued at its end, then at its start and followed by nothing, then by a blank.
  found(`${a1}\x1b[1m${a2}\x1b[0mfoo`, 'an AWS access key id');
  found(`key\x1b[31m${a1}\x1b[1m${a2}`, 'an AWS access key id');
  found(`key\x1b[31m${a1}\x1b[1m${a2} foo`, 'an AWS access key id');
});

test('a match that no sequence bounds hides neither a later one nor one that overlaps it', () => {
  const cut = `\x1b[31m${TOKEN.slice(0, 2)}\x1b[0m${TOKEN.slice(2)}`;
  found(`x${TOKEN} key${cut}`, 'a GitLab token', 'a later one');
  found(`xglpat-abc${cut}`, 'a GitLab token', 'one that overlaps it');
});

test('a sequence elsewhere in a word bounds no form', () => {
  const key = 'AKIA' + upper;
  const text = [`x${TOKEN.slice(0, 3)}\x1b[1m${TOKEN.slice(3)}`, `${key.slice(0, 10)}\x1b[1m${key.slice(10)}foo`,
    `x\x1b[1my${key}`].join('\n');
  assert.equal(screened(text, 'the text'), text);
});

test('a secret in the text of a string sequence is refused, even just after its introducer, with or without its end', () => {
  for (const introducer of ['\x1b]', '\x1bP', '\x1bX', '\x1b^', '\x1b_', '\x9d']) {
    for (const end of ['\x07', '\x1b\\', '']) {
      found(`key ${introducer}${TOKEN}${end}`, 'a GitLab token', JSON.stringify(introducer + end));
    }
  }
  found(`\x1b]8;;${url('hunter2')}\x07the link\x1b]8;;\x07`, 'a password in a URL');
});

test('a string sequence without its end takes nothing of what follows it', () => {
  const cut = (sequence) => `${TOKEN.slice(0, 3)}${sequence}${TOKEN.slice(3)}`;
  for (const [open, sequence, end] of [['\x1b]', '\x1b[1m', '\x07'], ['\x9d', '\x9b1m', '\x9c']]) {
    found(`${open}title ${cut(sequence)}${end}`, 'a GitLab token');
  }
  found(`${cut('\x1b]0;t\x07')} and a bell\x07`, 'a GitLab token');
});

test('a long line of sequences without their end is read in a time that grows with its length alone', () => {
  // The last one matches a form at each repeat, never at a bound.
  for (const open of ['\x1b]', '\x9d', '\x1b[1;', '\x9b', '\x1b ', `xglpat-${body(20)}\x1b[m`]) {
    const line = open.repeat(100_000);
    const start = performance.now();
    assert.equal(screened(line, 'the text'), line);
    assert.ok(performance.now() - start < 2000, JSON.stringify(open));
  }
});

test('a token whose first letter reads as the end of a sequence is still refused', () => {
  for (const open of ['\x1b', '\x1b[', '\x1b ', '\x9b']) found(`${open}${TOKEN}`, 'a GitLab token', JSON.stringify(open));
});

test('a text with colours and no secret is accepted', () => {
  const text = ['\x1b[32mok\x1b[0m 12 tests', '\x1b[1mthe task-runner\x1b[22m, ghp_ and \x1b[38:5:1mAKIA\x1b[m are prefixes',
    '\x1b]8;;https://example.com/a\x1b\\a link\x1b]8;;\x1b\\', '\x1b7\x1b(B\x9b2Kdone'].join('\n');
  assert.equal(screened(text, 'the text'), text);
});

const [GITLAB, KEY] = ['<hidden: looks like a GitLab token>', '<hidden: looks like a private key>'];
const [BEGIN, END] = ['BEGIN', 'END'].map((mark) => `-----${mark} ` + 'PRIVATE KEY-----');

test('the output of a command: each line with a form is named, its ends and all the rest kept to the byte', () => {
  const plain = 'one\r\ntwo\rthree\n\n\x1b[32mgreen\x1b[0m\r\n-----BEGIN CERTIFICATE-----\nAKIA is a prefix';
  assert.equal(hidden(plain), plain);
  assert.equal(hidden(''), '');
  assert.equal(hidden(`a\r\nuse ${TOKEN} here\rb ${TOKEN}\n\nc\r\n`), `a\r\n${GITLAB}\r${GITLAB}\n\nc\r\n`);
  assert.equal(hidden(TOKEN), GITLAB);
  assert.equal(hidden(`plain\rkept\ruse ${TOKEN}`), `plain\rkept\r${GITLAB}`, 'a return alone ends a line');
  // A key: each line from its first to its last, an empty one too, and one that no form would have.
  assert.equal(hidden(`a\r\nx ${BEGIN}\r\nMIIE\r\n\r\nq+/=\r${END} y\r\nb\n`),
    `a\r\n${KEY}\r\n${KEY}\r\n${KEY}\r\n${KEY}\r${KEY}\r\nb\n`);
  assert.equal(hidden(`${BEGIN}\nMIIE\n`), `${KEY}\n${KEY}\n`, 'without its end, and no line added');
  // The end that a sequence cuts, and a line that ends one key and opens the next.
  assert.equal(hidden(`${BEGIN}\n--\x1b[1m${END.slice(2)}\nb`), `${KEY}\n${KEY}\nb`);
  assert.equal(hidden(`${BEGIN}\n${END} ${BEGIN}\nMIIE\n${END}\nb`), `${KEY}\n${KEY}\n${KEY}\n${KEY}\nb`);
  // Terminal sequences, which cut a token, or glue it to a word and cut it.
  assert.equal(hidden(`ok\nkey\x1b[31m${TOKEN.slice(0, 2)}\x1b[0m${TOKEN.slice(2)}\nb`), `ok\n${GITLAB}\nb`);
  assert.equal(hidden(`\x1b]0;${TOKEN}\x07title`), GITLAB, 'in the text of a sequence');
  assert.equal(hidden(`\x1b]0;${BEGIN.slice(0, 11)}\x07${BEGIN.slice(11)}`), KEY, 'seen only with a space for each sequence');
  assert.equal(hidden(`\x1b[1m\n${url('hunter2')}`), '\x1b[1m\n<hidden: looks like a password in a URL>');
});

test('what is read has the same names, and `\\n` for every line end', () => {
  const hide = hider();
  assert.equal(hide(`a\r\nb\rc ${TOKEN}\r\n`), `a\nb\n${GITLAB}\n`);
  assert.equal(hide(`${BEGIN}\r\nMIIE`), `${KEY}\n${KEY}`);
  assert.equal(hide('more'), KEY, 'one for all the texts of an entry');
  assert.equal(hide('\n'), `${KEY}\n`, 'an empty line of a key');
  assert.equal(hider()('more'), 'more');
});

test('a very long line with sequences is read in pieces: a secret is seen across two of them, and a key opened and ended', () => {
  const line = (length, at, secret) => `\x1b[m${'.'.repeat(at - 3)} ${secret} ${'.'.repeat(length - at)}`;
  // Around the end of the first piece, of 2^20 characters, and of the second.
  for (const at of [2 ** 20 - 12, 2 ** 20, 2 ** 21 - 2 ** 12 - 12]) assert.equal(hidden(line(2 ** 21, at, TOKEN)), GITLAB, `${at}`);
  assert.equal(hidden(line(2 ** 22, 3 * 2 ** 20, TOKEN)), GITLAB);
  assert.equal(hidden(line(2 ** 21, 2 ** 21 - 100, TOKEN)), GITLAB, 'at the end of the line');
  const long = line(2 ** 22, 2 ** 21, 'nothing');
  assert.equal(hidden(long), long);
  assert.equal(hidden(`${line(2 ** 21, 100, BEGIN)}\nMIIE`), `${KEY}\n${KEY}`);
  assert.equal(hidden(`${line(2 ** 21, 100, `${BEGIN} ${END}`)}\nb`), `${KEY}\nb`);
  assert.equal(hidden(`${BEGIN}\n${line(2 ** 21, 100, END)}\nb`), `${KEY}\n${KEY}\nb`);
});

test('a line of tens of millions of sequences is read all the same, within the memory of the process', () => {
  assert.equal(hidden(`${'\x1b7'.repeat(2 ** 25)}${TOKEN}`), GITLAB);
});

test('the start of a line with a form is found from it in a time that grows with the text alone, whatever ends the lines', () => {
  for (const end of ['\r', '\n', '\r\n']) {
    const before = `x${end}`.repeat(200_000);
    const start = performance.now();
    assert.equal(hidden(`${before}${TOKEN}`), `${before}${GITLAB}`);
    assert.ok(performance.now() - start < 2000, JSON.stringify(end));
  }
});

test('millions of hidden lines give a text that stays within its bound: past it, a line of a key goes, with its end', () => {
  const lines = 600_000;
  const hide = hider();
  const out = hide(`${BEGIN}\n${'a\n'.repeat(lines)}`);
  const named = Math.ceil(2 ** 24 / KEY.length);
  assert.equal(out, `${KEY}\n`.repeat(named));
  // The next text of the same entry: nothing of it is given, though no name stands for it.
  assert.equal(hide('MIIEbody'), '');
  assert.equal(hide(`MIIEbody\n${END}\nafter`), 'after');
});

test('a text that cannot be read for secrets is not given, and nothing is thrown', () => {
  assert.match(hidden(undefined), /^<hidden: not read for secrets, .+>$/);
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

test('a coloured token is refused in a note, a report, a request and an argument', async (t) => {
  const made = setUp(t);
  const { O, K, H, file } = made;
  const text = () => file(`\x1b[1mthe key\x1b[0m\nkey\x1b[31m${TOKEN}\x1b[0m\n`);
  const cases = [
    [() => K('request', 'JORCH', 'question', '--file', text()), /line 2 of .*text-\d+ looks like a GitLab token/],
    [() => H('note', 'hello', '--file', text()), /line 2/],
    [() => K('report', text()), /line 2/],
    [() => O('brief', '--file', text()), /line 2 of .*text-\d+/],
    [() => O('decide', '--about', 'S1', '--subject', 'key', '--words', `\x1b[31m${TOKEN}`), /--words/],
  ];
  for (const [command, where] of cases) await kept(made, command(), TOKEN, where);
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
