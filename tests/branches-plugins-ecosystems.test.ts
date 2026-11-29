import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { node } from '../packages/plugins/ecosystems/src/node.js';
import { readJson } from '../packages/plugins/ecosystems/src/shared.js';
async function withDir(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'qg-eco-branch-'));
  try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
test('a large test run only lengthens the tests gate, other gates keep their timeout', async () => withDir(async dir => {
  await writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'x', lint: 'y' } }));
  await mkdir(join(dir, 'src'));
  for (let i = 0; i < 310; i++) await writeFile(join(dir, 'src', `f${i}.test.ts`), '');
  const gates = (await node.detect(dir))!;
  const tests = gates.find(gate => gate.id === 'tests')!; const lint = gates.find(gate => gate.id === 'lint')!;
  assert.equal(tests.timeoutMs, 1800000); assert.match(tests.note!, /test files will probably not finish/);
  assert.equal(lint.timeoutMs, undefined); assert.equal(lint.note, undefined);
}));
test('readJson returns undefined for a missing file but rethrows other read errors', async () => withDir(async dir => {
  assert.equal(await readJson(join(dir, 'absent.json')), undefined);
  await assert.rejects(readJson(dir), (error: NodeJS.ErrnoException) => error.code === 'EISDIR');
  await writeFile(join(dir, 'ok.json'), '{"a":1}');
  assert.deepEqual(await readJson(join(dir, 'ok.json')), { a: 1 });
}));
