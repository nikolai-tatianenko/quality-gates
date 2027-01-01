import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('jsonl streams independent gates, preserves BLOCK and omits output', t => {
  const dir = mkdtempSync(join(tmpdir(), 'qg-stream-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'gates.yml');
  writeFileSync(path, JSON.stringify({ schemaVersion: 1, concurrency: 2, gates: [
    { id: 'lint', run: 'node -e "console.log(123456789); process.exit(1)"' },
    { id: 'types', run: 'node -v' },
    { id: 'build', run: 'node -v', dependsOn: ['lint'] },
  ] }));
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'packages/cli/src/index.ts', 'run', '--config', path, '--jsonl'], { encoding: 'utf8' });
  assert.equal(child.status, 1, child.stderr + child.stdout);
  assert.doesNotMatch(child.stdout, /123456789/);
  const events = child.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.slice(0, 3).map(e => e.kind), ['plan', 'start', 'start']);
  assert.equal(events.at(-1).decision, 'BLOCK');
  assert.deepEqual(events.at(-1).gates.map((g: { status: string }) => g.status), ['failed', 'passed', 'skipped']);
});
