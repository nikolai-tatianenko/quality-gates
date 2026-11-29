import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// ESLint rejects with a bare string, a failure no real ESLint run produces, so the CLI's non-Error branch can be observed.
const eslint = await import('eslint');
mock.module('eslint', { namedExports: { ...eslint,ESLint: class { async lintFiles() { return Promise.reject('plain failure'); } } } });

test('analysis CLI reports a thrown non-Error value as text and exits 2', async () => {
  const errors: string[] = [];
  mock.method(console, 'error', (line: string) => { errors.push(line); });
  const argv = process.argv; const code = process.exitCode;
  process.argv = ['node', 'cli', 'src/a.ts']; process.exitCode = 0;
  try {
    await import('../packages/code-analysis/src/cli.js');
    assert.ok(errors.includes('plain failure'), errors.join('|'));
    assert.equal(process.exitCode, 2);
  } finally { process.argv = argv; process.exitCode = code; mock.restoreAll(); }
});
