import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import * as childProcess from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const locked = 'a'.repeat(40); const other = 'b'.repeat(40);
const source = { id: 'fixture', repository: 'https://github.com/example/skills', path: 'skills/audit', ref: 'main' };
let fetched = other;
// A fake Git that always resolves FETCH_HEAD to `fetched`, whatever revision was requested.
mock.module('node:child_process', { namedExports: { ...childProcess,
  execFile: Object.assign(() => { throw new Error('Use promisified Git execution'); }, {
    [promisify.custom]: async (_command: string, args: string[]) => ({ stdout: args.includes('rev-parse') ? `${fetched}\n` : '', stderr: '' }),
  }),
} });
const { restoreSources } = await import('../packages/review-sources/src/index.js');

test('restoring a locked source fails when the fetched revision is not the locked commit, and succeeds when it is', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qg-branches-sources-'));
  try {
    await writeFile(join(dir, 'qualitygate.sources.lock.json'), JSON.stringify({ schemaVersion: 1, sources: [{ ...source, commit: locked }] }));
    await assert.rejects(restoreSources(dir, [source]), /Restored review source fixture does not match the lock/);
    fetched = locked;
    assert.deepEqual((await restoreSources(dir, [source])).map(entry => entry.commit), [locked]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
