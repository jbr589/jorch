// Pictures for the tests of the tool `look`.
import { crc32, deflateSync } from 'node:zlib';

const chunk = (type, data) => {
  const [length, sum, body] = [Buffer.alloc(4), Buffer.alloc(4), Buffer.concat([Buffer.from(type), data])];
  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, sum]);
};

// A PNG of one colour, [red, green, blue], of `side` pixels each way.
export function png(colour, side = 64) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2], 8); // 8 bits, true colour
  const row = [0, ...Array.from({ length: side }, () => colour).flat()];
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from(Array.from({ length: side }, () => row).flat()))), chunk('IEND', Buffer.alloc(0))]);
}
