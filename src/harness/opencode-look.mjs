// The tool `look` of OpenCode, an MCP server of jorch in the first box: JSON-RPC, one message a line. It reads no file there: as the shell of
// jorch does, it asks by the socket for a command, which jorch plays in the second box, and it shows what comes back if that is a picture.
import { connect } from 'node:net';

const LARGEST = 5 * 2 ** 20; // of a picture, in bytes: OpenCode cuts a server that writes more than 16 MiB, and base64 adds a third
const LIMIT = 10_000; // for one read, in ms: nobody may ever fill a pipe

// For each kind, how its file starts, and whether it is whole: one that is still being written could be refused by the provider, and it would
// stay in the conversation.
const has = (bytes, at, text) => bytes.subarray(at, at + text.length).equals(Buffer.from(text, 'latin1'));
const KINDS = [
  { mimeType: 'image/png', is: (bytes) => has(bytes, 0, '\x89PNG\r\n\x1a\n'), isWhole: (bytes) => bytes.includes('\0\0\0\0IEND\xae\x42\x60\x82', 'latin1') },
  { mimeType: 'image/jpeg', is: (bytes) => has(bytes, 0, '\xff\xd8\xff'), isWhole: endsItsScan },
  { mimeType: 'image/gif', is: (bytes) => has(bytes, 0, 'GIF87a') || has(bytes, 0, 'GIF89a'), isWhole: (bytes) => bytes.at(-1) === 0x3b },
  { mimeType: 'image/webp', is: (bytes) => has(bytes, 0, 'RIFF') && has(bytes, 8, 'WEBP'), isWhole: (bytes) => bytes.length >= bytes.readUInt32LE(4) + 8 },
];

// Whether a JPEG has the end of its image after the start of its scan. The segments before that are skipped by their length: the small picture
// that a camera puts in one of them has an end of its own. What follows the end does not matter.
function endsItsScan(bytes) {
  let at = 2;
  // A byte 0xff before a marker only fills.
  while (at + 4 <= bytes.length && bytes[at + 1] !== 0xda) at += bytes[at + 1] === 0xff ? 1 : 2 + bytes.readUInt16BE(at + 2);
  return bytes[at + 1] === 0xda && bytes.includes('\xff\xd9', at, 'latin1');
}

// What the command `args` of the second box gives: { code, out, errors }, or { why } when it is not over.
const played = (args) => new Promise((resolve) => {
  const [out, errors] = [[], []];
  let [code, rest] = [null, ''];
  const socket = connect('/run/jorch/sock', () => socket.write(`${JSON.stringify({ args })}\n`));
  const end = (result) => {
    clearTimeout(late);
    socket.destroy(); // jorch kills what still runs
    resolve(result);
  };
  const late = setTimeout(end, LIMIT, { why: `it was not read after ${LIMIT / 1000} seconds: a pipe that nobody fills, for instance` });
  socket.setEncoding('utf8').on('data', (text) => {
    const lines = (rest + text).split('\n');
    rest = lines.pop();
    for (const [to, what] of lines.map((line) => JSON.parse(line))) {
      if (to) (to === 1 ? out : errors).push(Buffer.from(what, 'base64'));
      else code = what;
    }
  });
  socket.on('error', (error) => end({ why: `jorch does not answer: ${error.message}` }));
  socket.on('close', () => end(code === null ? { why: 'jorch does not answer' }
    : { code, out: Buffer.concat(out), errors: Buffer.concat(errors).toString().trim() }));
});

const failed = (text) => ({ isError: true, content: [{ type: 'text', text }] });

async function look(path) {
  if (typeof path !== 'string') return failed('look takes a "path", a string');
  const { why, code, out, errors } = await played(['-c', `/usr/bin/head -c ${LARGEST + 1} -- "$1"`, '-', path]);
  const not = (reason) => failed(`${path} is not shown: ${reason}`);
  if (why) return not(why);
  if (code !== 0) return not(errors || `it cannot be read (${code})`);
  if (out.length > LARGEST) return not('it holds more than 5 MiB: make a smaller picture');
  const kind = KINDS.find(({ is }) => is(out));
  if (!kind) return not('it is no PNG, JPEG, WebP nor GIF picture');
  if (!kind.isWhole(out)) return not('this picture is cut short: it may still be being written');
  return { content: [{ type: 'image', mimeType: kind.mimeType, data: out.toString('base64') }] };
}

const TOOL = {
  name: 'look',
  description: 'Shows you a picture of the box of your shell: a PNG, JPEG, WebP or GIF file of 5 MiB at most.',
  inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'From the root of the copy, or absolute' } }, required: ['path'] },
};

async function answerTo(method, params) {
  if (method === 'initialize') {
    return { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'jorch', version: '1' } };
  }
  if (method === 'tools/list') return { tools: [TOOL] };
  if (method !== 'tools/call') return {};
  return params?.name === TOOL.name ? look(params.arguments?.path) : failed(`jorch has no tool ${params?.name}`);
}

async function answer(line) {
  let message;
  try {
    message = Object(JSON.parse(line));
  } catch {
    return;
  }
  const { id, method, params } = message;
  if (id === undefined || method === undefined) return; // a notification, or the answer to a request that was not made
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result: await answerTo(method, params) })}\n`);
}

// A line ends at `\n` alone: `readline` also ends one at U+2028 and U+2029, which JSON leaves as they are in a path.
let rest = '';
process.stdin.setEncoding('utf8').on('data', (text) => {
  const lines = (rest + text).split('\n');
  rest = lines.pop();
  lines.forEach(answer);
}).on('end', () => process.exit()); // OpenCode is gone: a read in flight is of no use
