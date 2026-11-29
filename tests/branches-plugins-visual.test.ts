import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { configSchema, gateSchema, type Config } from '../packages/protocol/src/index.js';
import { visualCommand } from '../packages/plugins/visual-regression/src/approve.js';
import { settingsOf } from '../packages/plugins/visual-regression/src/gate.js';
import { visualGate } from '../packages/plugins/visual-regression/src/gate.js';
import { BLACK, context, runGate, shot, spec, withProject, type Project } from './visual-helpers.js';
const config = (project: Project, gate: Record<string, unknown> = {}): Config =>
  configSchema.parse({ schemaVersion: 1, outputDir: join(project.dir, '.qualitygate'), gates: [{ id: 'shots', type: 'visual', run: 'true', current: 'shots', baseline: 'base', ...gate }] });
const approve = (project: Project, args: string[], cfg = config(project)) => visualCommand({ args, config: cfg, directory: project.dir, signal: new AbortController().signal });
test('a visual.json that holds JSON null is not a version 1 report', () => withProject(async project => {
  await shot(project.dir, 'shots/a.png');
  const run = await runGate(project);
  await writeFile(join(run.evidence, 'visual', 'visual.json'), 'null');
  await assert.rejects(approve(project, ['approve', 'a']), /visual\.json is not a version 1 visual report/);
}));
test('approve refuses to replace a baseline entry that is a folder', () => withProject(async project => {
  await shot(project.dir, 'shots/a.png');
  await runGate(project);
  await mkdir(join(project.dir, 'base', 'a.png'), { recursive: true });
  await assert.rejects(approve(project, ['approve', 'a']), /Cannot approve a: base\/a\.png is not a file/);
}));
test('approve falls back to the first visual gate when the report names a gate that is no longer configured', () => withProject(async project => {
  await shot(project.dir, 'shots/a.png', BLACK);
  const run = await runGate(project);
  const file = join(run.evidence, 'visual', 'visual.json');
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), gateId: 'removed-gate' }));
  const result = await approve(project, ['approve', 'a']);
  assert.deepEqual(result.approved, [{ name: 'a', path: 'base/a.png', change: 'new' }]);
}));
test('settingsOf applies the defaults and keeps explicit values', () => {
  const bare = settingsOf(gateSchema.parse({ id: 'v', type: 'visual', run: 'true', current: 'shots' }));
  assert.equal(bare.current, 'shots'); assert.equal(typeof bare.baseline, 'string'); assert.ok(bare.baseline.length > 0);
  assert.equal(bare.maxDiffRatio, 0); assert.ok(bare.maxPixels > 0); assert.ok(bare.threshold >= 0); assert.equal(bare.ignore.size, 0);
  const explicit = settingsOf({ id: 'v', type: 'visual', run: 'true', current: 'c', baseline: 'b', threshold: 0.3, maxDiffRatio: 0.2, maxPixels: 99, ignore: ['x'] } as never);
  assert.deepEqual([explicit.baseline, explicit.threshold, explicit.maxDiffRatio, explicit.maxPixels, [...explicit.ignore]], ['b', 0.3, 0.2, 99, ['x']]);
  assert.throws(() => settingsOf({ id: 'v', type: 'visual', run: 'true' } as never), /needs a "current" folder/);
});
test('the visual gate resolves the project from the working directory when the context has no projectDir', () => withProject(async project => {
  await shot(project.dir, 'shots/a.png');
  const before = process.cwd();
  process.chdir(project.dir);
  try {
    const data = await visualGate.run(spec(), { ...context(project), projectDir: undefined });
    assert.match(data.output, /1 screenshots: 0 match, 0 changed, 1 new, 0 missing/);
  } finally { process.chdir(before); }
}));
