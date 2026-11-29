import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { analyze } from '../packages/code-analysis/src/index.js';

async function inTmp(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'qg-branches-analysis-'));
  try { await run(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

test('TypeScript analysis without patterns scans packages/**/*.{ts,tsx} by default', async () => {
  await inTmp(async cwd => {
    await mkdir(join(cwd, 'packages', 'a'), { recursive: true });
    await writeFile(join(cwd, 'packages', 'a', 'ok.ts'), 'export const value = 1;\n');
    const result = await analyze({ cwd });
    assert.equal(result.decision, 'PASS');
    assert.deepEqual(result.results.map(file => file.filePath.endsWith('ok.ts')), [true]);
  });
});

test('Python analysis reports the failing tool stderr when Ruff exits with a non-lint failure', async () => {
  await inTmp(async cwd => {
    const ruff = join(cwd, 'fake-ruff.sh');
    await writeFile(ruff, '#!/bin/sh\necho "ruff exploded" >&2\nexit 2\n');
    await chmod(ruff, 0o755);
    await assert.rejects(analyze({ cwd, language: 'python', ruffPath: ruff }), /Ruff execution failed.*ruff exploded/s);
  });
});

test('Python analysis falls back to the error text when the failure carries no stderr', async () => {
  const childProcess = await import('node:child_process');
  const fake = mock.module('node:child_process', { namedExports: { ...childProcess,
    execFile: (_file: string, _args: string[], _options: unknown, callback: (error: Error | null) => void) => { callback(new Error('spawn blew up')); } } });
  try {
    const specifier = '../packages/code-analysis/src/python.js?branches-no-stderr';
    const { analyzePython } = await import(specifier) as typeof import('../packages/code-analysis/src/python.js');
    await assert.rejects(analyzePython({ cwd: process.cwd(), patterns: ['x.py'] }), /Ruff execution failed.*Error: spawn blew up/s);
  } finally { fake.restore(); }
});

function cli(cwd: string, args: string[]) {
  const entry = resolve('packages/code-analysis/src/cli.ts');
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((done, reject) => {
    const child = spawn(process.execPath, ['--import', resolve('node_modules/tsx/dist/loader.mjs'), entry, ...args], { cwd });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject); child.once('close', code => done({ code, stdout, stderr }));
  });
}

test('analysis CLI without patterns scans the default TypeScript folders and exits 0 on PASS', async () => {
  await inTmp(async cwd => {
    await mkdir(join(cwd, 'packages', 'a'), { recursive: true });
    await writeFile(join(cwd, 'packages', 'a', 'ok.ts'), 'export const value = 1;\n');
    const plain = await cli(cwd, []);
    assert.equal(plain.code, 0); assert.match(plain.stdout, /PASS: 0 code analysis findings/);
    const json = await cli(cwd, ['--json']);
    assert.equal(json.code, 0); assert.deepEqual(JSON.parse(json.stdout).map((file: { filePath: string }) => file.filePath.endsWith('ok.ts')), [true]);
  });
});

test('analysis CLI prints a finding without a rule id as "parse" and exits 1 on BLOCK', async () => {
  await inTmp(async cwd => {
    await writeFile(join(cwd, 'broken.py'), 'def broken(\n');
    const result = await cli(cwd, ['--language', 'python', 'broken.py']);
    assert.equal(result.code, 1);
    assert.match(result.stdout, /^broken\.py:\d+:\d+ parse /m);
    assert.match(result.stdout, /BLOCK: 1 code analysis findings/);
  });
});
