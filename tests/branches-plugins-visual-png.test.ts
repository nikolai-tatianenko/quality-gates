import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { decodePng } from '../packages/plugins/visual-regression/src/png.js';
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}
const ihdr = (width: number, height: number) => {
  const data = Buffer.alloc(13); data.writeUInt32BE(width, 0); data.writeUInt32BE(height, 4); data[8] = 8; data[9] = 6;
  return chunk('IHDR', data);
};
test('a PNG that ends inside a chunk header is truncated', () => {
  assert.throws(() => decodePng(Buffer.concat([SIGNATURE, Buffer.alloc(5)]), 100), /Truncated PNG/);
});
test('Paeth filtering picks the left, upper and upper-left neighbour as the predictor', () => {
  const reference = (left: number, up: number, upLeft: number) => {
    const estimate = left + up - upLeft;
    const a = Math.abs(estimate - left); const b = Math.abs(estimate - up); const c = Math.abs(estimate - upLeft);
    return a <= b && a <= c ? 'left' : b <= c ? 'up' : 'upLeft';
  };
  const width = 6; const height = 6; const stride = width * 4;
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8 & 255;
  const pixels = Uint8Array.from({ length: stride * height }, next);
  const chosen = new Set<string>();
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    rows.push(4);
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? pixels[y * stride + x - 4]! : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const upLeft = y > 0 && x >= 4 ? pixels[(y - 1) * stride + x - 4]! : 0;
      const which = reference(left, up, upLeft); chosen.add(which);
      const predicted = { left, up, upLeft }[which];
      rows.push((pixels[y * stride + x]! - predicted) & 255);
    }
  }
  assert.deepEqual([...chosen].sort(), ['left', 'up', 'upLeft']);
  const file = Buffer.concat([SIGNATURE, ihdr(width, height), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
  assert.deepEqual([...decodePng(file, 1000).data], [...pixels]);
});
