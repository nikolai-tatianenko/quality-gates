import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as realFs from 'node:fs/promises';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let unlinkError: NodeJS.ErrnoException | undefined;
mock.module('node:fs/promises', { namedExports: { ...realFs, unlink: async (path: string) => { if (unlinkError) throw unlinkError; return realFs.unlink(path); } } });
const { filesystemPlugin } = await import('../packages/plugins/storage-fs/src/index.js');

test('temporary file cleanup tolerates a missing file but surfaces any other failure', async () => {
  const base = await mkdtemp(join(tmpdir(), 'qg-storage-branch-'));
  try {
    const storage = filesystemPlugin(base);
    const dir = await storage.createRun('run-1');
    const source = join(base, 'source.txt');
    await writeFile(source, 'payload');
    unlinkError = Object.assign(new Error('gone'), { code: 'ENOENT' });
    assert.equal(await realFs.readFile(await storage.write!(dir, 'a.txt', 'x'), 'utf8'), 'x');
    assert.equal(await realFs.readFile(await storage.copy!(dir, 'b.txt', source), 'utf8'), 'payload');
    unlinkError = Object.assign(new Error('denied'), { code: 'EACCES' });
    await assert.rejects(storage.write!(dir, 'c.txt', 'x'), /denied/);
    await assert.rejects(storage.copy!(dir, 'd.txt', source), /denied/);
  } finally { unlinkError = undefined; await rm(base, { recursive: true, force: true }); }
});
test('run ids and evidence filenames cannot contain a path', async () => {
  const base = await mkdtemp(join(tmpdir(), 'qg-storage-names-'));
  try {
    const storage = filesystemPlugin(base);
    await assert.rejects(storage.createRun('../escape'), /Invalid run ID/);
    const dir = await storage.createRun('ok');
    await assert.rejects(storage.write!(dir, '../x', 'x'), /Invalid evidence filename/);
    await assert.rejects(storage.copy!(dir, '../x', join(base, 'nothing')), /Invalid evidence filename/);
  } finally { await rm(base, { recursive: true, force: true }); }
});
