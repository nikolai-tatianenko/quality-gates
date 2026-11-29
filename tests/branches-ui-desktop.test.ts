import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHost } from '../packages/desktop/src/host-main.js';

test('a failure that is not an Error while answering is reported to the shell as text under the same id', async () => {
  const data = await mkdtemp(join(tmpdir(), 'qg-desktop-branches-'));
  try {
    const input = new PassThrough(); const lines: Record<string, unknown>[] = []; let first = true;
    const done = runHost({ input, args: ['--cli', 'unused.js', '--data-dir', data, '--assets', data], write: line => {
      if (first) { first = false; throw 'plain failure'; }
      lines.push(JSON.parse(line));
    } });
    input.end(`${JSON.stringify({ id: 5, method: 'state' })}\n`);
    await done;
    assert.deepEqual(lines, [{ id: 5, ok: false, error: 'plain failure' }]);
  } finally { await rm(data, { recursive: true, force: true }); }
});
