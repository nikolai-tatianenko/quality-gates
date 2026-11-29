import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { recordRun } from '../packages/core/src/history.js';
import type { GateResult, RunResult } from '../packages/protocol/src/index.js';
import { dirtyFiles, describeFix } from '../packages/cli/src/fix.js';
import { readGatesFile } from '../packages/cli/src/gates-file.js';
import { pruneCommand } from '../packages/cli/src/history.js';
import { liveView } from '../packages/cli/src/live.js';
import { printRun } from '../packages/cli/src/output.js';
import { setupProject } from '../packages/cli/src/setup.js';
import { loadUi } from '../packages/cli/src/ui.js';
import { compareVersions } from '../packages/cli/src/doctor.js';

async function tmp<T>(body: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'qg-branches-cli-'));
  try { return await body(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
async function configIn(dir: string, config: Record<string, unknown>) {
  const path = join(dir, '.qualitygate.yml');
  await writeFile(path, JSON.stringify({ schemaVersion: 1, outputDir: 'out', ...config }));
  return path;
}

test('compareVersions treats missing trailing parts as zero on either side', () => {
  assert.ok(compareVersions('1.2', '1.2.3') < 0);
  assert.ok(compareVersions('1.2.3', '1.2') > 0);
  assert.equal(compareVersions('v1.2', '1.2.0'), 0);
});

test('doctor: no PATH, non-command gate types, a single run and Chrome discovery without CHROME_PATH', async () => {
  const found = { path: '' as string | undefined };
  mock.module('chrome-launcher', { namedExports: { getChromePath: () => { if (!found.path) throw new Error('no chrome here'); return found.path; } } });
  const specifier = '../packages/cli/src/doctor.js?branches-cli';
  const { runDoctor } = await import(specifier) as typeof import('../packages/cli/src/doctor.js');
  await tmp(async dir => {
    const config = await configIn(dir, {
      urls: ['https://example.com'], thresholds: { performance: 1, accessibility: 1, seo: 1, 'best-practices': 1 },
      gates: [{ id: 'lint', run: 'qg-no-such-tool' }, { id: 'custom', type: 'qg-third-party', run: 'qg-other-tool' }],
    });
    const failing = await runDoctor(config, {}, 'v22.30.0');
    const byId = (id: string) => failing.checks.find(check => check.id === id)!;
    assert.equal(byId('chrome').status, 'fail'); assert.match(byId('chrome').detail, /not found \(no chrome here\)/);
    assert.equal(byId('tool:qg-no-such-tool').status, 'fail'); assert.match(byId('tool:qg-no-such-tool').detail, /not found on PATH/);
    assert.equal(byId('tool:qg-other-tool'), undefined, 'gates of other types are not inspected');

    const bin = join(dir, 'bin'); await mkdir(bin);
    await writeFile(join(bin, 'chrome'), '#!/bin/sh\n'); await chmod(join(bin, 'chrome'), 0o755);
    found.path = join(bin, 'chrome');
    assert.deepEqual(
      (await runDoctor(config, {}, 'v22.30.0')).checks.find(check => check.id === 'chrome'), { id: 'chrome', status: 'ok', detail: join(bin, 'chrome') });

    await recordRun(join(dir, 'out'), { id: 'run-1', startedAt: '2026-11-01T10:00:00.000Z', finishedAt: '2026-11-01T10:00:01.000Z', execution: 'completed', decision: 'PASS', durationMs: 1000, gates: [] });
    assert.equal((await runDoctor(config, {}, 'v22.30.0')).checks.find(check => check.id === 'history')!.detail, '1 run readable');
    await recordRun(join(dir, 'out'), { id: 'run-2', startedAt: '2026-11-02T10:00:00.000Z', finishedAt: '2026-11-02T10:00:01.000Z', execution: 'completed', decision: 'PASS', durationMs: 1000, gates: [] });
    assert.equal((await runDoctor(config, {}, 'v22.30.0')).checks.find(check => check.id === 'history')!.detail, '2 runs readable');
  });
  mock.reset();
});

test('describeFix labels gates that were not run before or after', () => {
  const lines = describeFix({ schemaVersion: 1, warnings: [], run: {} as RunResult, gates: [{ id: 'lint', fix: 'x --fix', fixExitCode: 0 }] });
  assert.equal(lines[0], 'lint: not run before -> not run  (fix: x --fix)');
});

test('dirtyFiles keeps every change when the output directory is the project itself or lies outside it', async () => {
  await tmp(async dir => {
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd: dir, stdio: 'ignore' });
    git('init', '-q'); await writeFile(join(dir, 'a.txt'), 'x\n');
    assert.deepEqual(await dirtyFiles(dir, dir), ['a.txt']);
    assert.deepEqual(await dirtyFiles(dir, join(dir, '..', 'elsewhere')), ['a.txt']);
  });
});

test('readGatesFile reports a ledger with a non-object entry and accepts a module with a default export', async () => {
  await tmp(async dir => {
    await writeFile(join(dir, 'bad.json'), JSON.stringify({ gates: { lint: null } }));
    await assert.rejects(readGatesFile(join(dir, 'bad.json')), /expected a list of gates/);
    await writeFile(join(dir, 'ledger.json'), JSON.stringify({ gates: { lint: { command: 'eslint .' }, tests: { command: ['node', 'test.js'] } } }));
    assert.deepEqual(await readGatesFile(join(dir, 'ledger.json')), [{ id: 'lint', run: 'eslint .' }, { id: 'tests', run: 'node test.js' }]);
    await writeFile(join(dir, 'gates.mjs'), "export default [{ id: 'fmt', run: 'prettier --check .' }];\n");
    assert.deepEqual(await readGatesFile(join(dir, 'gates.mjs')), [{ id: 'fmt', run: 'prettier --check .' }]);
    await writeFile(join(dir, 'named.mjs'), "export const gates = [{ id: 'types', run: 'tsc --noEmit' }];\nexport default [{ id: 'ignored', run: 'x' }];\n");
    assert.deepEqual(await readGatesFile(join(dir, 'named.mjs')), [{ id: 'types', run: 'tsc --noEmit' }]);
    await writeFile(join(dir, 'broken.mjs'), "throw new Error('module failed');\n");
    await assert.rejects(readGatesFile(join(dir, 'broken.mjs')), /Cannot read gates from .*broken\.mjs: module failed/);
    await assert.rejects(readGatesFile(join(dir, 'missing.mjs')), /Cannot read gates from .*missing\.mjs: .*Cannot find module/);
  });
});

test('pruneCommand uses the singular for one removed run', async () => {
  await tmp(async dir => {
    const config = await configIn(dir, { gates: [{ id: 'lint', run: 'true' }] });
    for (const id of ['run-1', 'run-2']) await recordRun(join(dir, 'out'), { id, startedAt: `2026-11-0${id.slice(-1)}T10:00:00.000Z`, finishedAt: `2026-11-0${id.slice(-1)}T10:00:01.000Z`, execution: 'completed', decision: 'PASS', durationMs: 1, gates: [] });
    assert.equal(await pruneCommand(config, 1, false), 'Removed 1 run from the history; kept the newest 1.');
    assert.equal(await pruneCommand(config, 1, false), 'Removed 0 runs from the history; kept the newest 1.');
  });
});

test('loadUi without a loader imports the Ink screen', async () => {
  assert.equal(typeof (await loadUi()).startUi, 'function');
});

test('the live view falls back to an 80x24 terminal when the stream reports no size', () => {
  const stream = new PassThrough() as PassThrough & { isTTY: boolean; columns?: number; rows?: number };
  stream.isTTY = true; let text = ''; stream.on('data', chunk => { text += chunk; });
  const view = liveView(stream as unknown as NodeJS.WriteStream, { interval: 0 });
  const ids = Array.from({ length: 30 }, (_, i) => `gate-${i}`);
  view.onProgress({ kind: 'plan', ids });
  view.stop();
  assert.match(text, /\+\d+ more/, 'rows default to 24, so 30 gates do not fit');
  assert.doesNotMatch(text, /gate-29/);
});

const gate = (id: string, patch: Partial<GateResult> = {}): GateResult => ({ id, command: 'x', execution: 'completed', decision: 'PASS', exitCode: 0, durationMs: 5, outputTail: '', errors: [], findings: [], artifacts: [], ...patch });

test('printRun lists at most eight steps that did not run and distinguishes skipped, cached and executed gates', () => {
  const steps = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, kind: 'gate' as const, status: 'not-run' as const }));
  const result = { schemaVersion: 1, runId: 'r', startedAt: '', finishedAt: '', execution: 'completed', decision: 'BLOCK', steps, results: [], errors: [], findings: [],
    gates: [gate('a', { decision: 'BLOCK', skipped: 'dependency failed' }), gate('b', { cached: true }), gate('c')] } as unknown as RunResult;
  const log = mock.method(console, 'log', () => {});
  try { printRun(result); } finally { log.mock.restore(); }
  const out = log.mock.calls.map(call => call.arguments.join(' ')).join('\n');
  assert.match(out, /BLOCK gate a \(skipped: dependency failed\)/);
  assert.doesNotMatch(out, / {2}\| /, 'a skipped gate shows no output tail');
  assert.match(out, /PASS gate b \(cached\)/);
  assert.match(out, /PASS gate c \(completed, exit 0, 5ms\)/);
  assert.match(out, /Steps: 0 of 10 steps ran \(not run: s0, s1, s2, s3, s4, s5, s6, s7, \+2 more\)/);
});

test('setup surfaces a write error that is not "already exists"', async () => {
  await tmp(async dir => {
    await writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: { lint: 'x' } }));
    await chmod(dir, 0o555);
    try {
      await assert.rejects(setupProject(join(dir, '.qualitygate.yml')), (error: Error) => /EACCES|EPERM|permission/i.test(error.message) && !/already exists/.test(error.message));
    } finally { await chmod(dir, 0o755); }
  });
});
