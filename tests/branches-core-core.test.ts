import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configSchema, type RunResult } from '../packages/protocol/src/index.js';
import { run } from '../packages/core/src/index.js';
import { buildSteps } from '../packages/core/src/execution.js';
import { pruneRuns, readRun, recordRun, type HistoryRun } from '../packages/core/src/history.js';
import { readVisual } from '../packages/core/src/visual.js';
import { RUN_ID } from './support/visual.js';
import type { StoragePlugin } from '../packages/plugin-sdk/src/index.js';

async function inTmp(body: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'qg-branches-core-'));
  try { await body(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
const storage: StoragePlugin = { id: 'memory', apiVersion: 1, kind: 'storage', async createRun(id) { return id; }, async write(dir, name) { return `${dir}/${name}`; } };
const reporter = { id: 'json', apiVersion: 1, kind: 'reporter', render: JSON.stringify } as const;
const scores = { performance: 90, accessibility: 100, seo: 90, 'best-practices': 100 };

test('buildSteps marks a configured URL that was never audited as not-run', () => {
  const result = { gates: [], results: [] } as unknown as RunResult;
  assert.deepEqual(buildSteps({ gates: [], urls: ['https://example.com'] }, result), [{ id: 'https://example.com', kind: 'url', status: 'not-run' }]);
});

test('a run needing audits or gates fails clearly when the default audit or gate plugin is not supplied', async () => {
  const withUrls = configSchema.parse({ schemaVersion: 1, urls: ['https://example.com'], thresholds: scores });
  await assert.rejects(run(withUrls, { storage, reporter }), /audit/);
  const withGates = configSchema.parse({ schemaVersion: 1, gates: [{ id: 'lint', run: 'true' }] });
  await assert.rejects(run(withGates, { storage, reporter }), /gate/);
});

test('history: readRun can narrow a run to the named gates', async () => inTmp(async dir => {
  const base: HistoryRun = { id: 'r1', startedAt: '2026-11-01T10:00:00.000Z', finishedAt: '2026-11-01T10:00:00.000Z', execution: 'completed', decision: 'PASS', durationMs: 5,
    gates: [{ id: 'lint', status: 'passed', durationMs: 1 }, { id: 'test', status: 'passed', durationMs: 2 }] };
  await recordRun(dir, base);
  assert.deepEqual((await readRun(dir, 'r1', ['lint']))!.gates.map(g => g.id), ['lint']);
  assert.equal((await readRun(dir, 'r1', []))!.gates.length, 2);
}));

test('history: pruneRuns rolls the transaction back and rethrows when the delete fails', async () => inTmp(async dir => {
  await recordRun(dir, { id: 'r1', startedAt: 'a', finishedAt: 'a', execution: 'completed', decision: 'PASS', durationMs: 0, gates: [] });
  await assert.rejects(pruneRuns(dir, 'not a number' as unknown as number));
  assert.equal(await pruneRuns(dir, 5), 0, 'the database is usable and unchanged afterwards');
}));

test('history: the sqlite load forwards unrelated warnings, swallows the SQLite one and restores the listeners', async () => inTmp(async dir => {
  await recordRun(dir, { id: 'r1', startedAt: 'a', finishedAt: 'a', execution: 'completed', decision: 'PASS', durationMs: 0, gates: [] });
  const specifier = '../packages/core/src/history.js?branches-sqlite-warning';
  const fresh = await import(specifier) as typeof import('../packages/core/src/history.js');
  const original = process.listeners('warning');
  const seen: string[] = [];
  const probe = (warning: Error) => { seen.push(warning.name); };
  process.removeAllListeners('warning'); process.on('warning', probe);
  try {
    const pending = fresh.readRuns(dir, 5);
    process.emitWarning('unrelated', 'CustomWarning');
    process.emitWarning('SQLite is an experimental feature', 'ExperimentalWarning');
    assert.equal((await pending).length, 1);
    assert.deepEqual(seen, ['CustomWarning']);
    assert.deepEqual(process.listeners('warning'), [probe]);
  } finally { process.removeAllListeners('warning'); for (const listener of original) process.on('warning', listener); }
}));

test('visual: a visual.json that is a folder, and a run folder that is a plain file, are warnings; a visual folder without visual.json is empty', async () => inTmp(async out => {
  await mkdir(join(out, RUN_ID, 'visual', 'visual.json'), { recursive: true });
  assert.match((await readVisual(out, RUN_ID)).warning ?? '', /visual\.json is not a regular file/);
  await rm(join(out, RUN_ID, 'visual', 'visual.json'), { recursive: true });
  assert.deepEqual(await readVisual(out, RUN_ID), { enabled: false, items: [] });
  await rm(join(out, RUN_ID), { recursive: true });
  await writeFile(join(out, RUN_ID), 'x');
  assert.match((await readVisual(out, RUN_ID)).warning ?? '', /run folder is not a folder/);
}));

test('visual: an open failure without an error code is reported as an unreadable file', async () => inTmp(async out => {
  const fsp = await import('node:fs/promises');
  const fake = mock.module('node:fs/promises', { namedExports: { ...fsp, open: async () => { throw new Error('no code on this one'); } } });
  try {
    await mkdir(join(out, RUN_ID, 'visual'), { recursive: true });
    const specifier = '../packages/core/src/visual.js?branches-open-failure';
    const fresh = await import(specifier) as typeof import('../packages/core/src/visual.js');
    assert.match((await fresh.readVisual(out, RUN_ID)).warning ?? '', /not a regular file or cannot be read/);
  } finally { fake.restore(); }
}));
