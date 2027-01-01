import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { run } from '../packages/core/src/index.js';
import { configSchema } from '../packages/protocol/src/index.js';
import { filesystemPlugin } from '../packages/plugins/storage-fs/src/index.js';
import { commandPlugin } from '../packages/plugins/command/src/index.js';
import { jsonReporter } from '../packages/plugins/reporter-json/src/index.js';
import { builtinParsers } from '../packages/plugins/parsers/src/index.js';
import { publishFailureEvidence } from '../packages/cli/src/evidence.js';
import { publishFailures, policyFrom, type FailureFile } from '../packages/plugins/evidence/src/index.js';

const png = Buffer.from('89504e470d0a1a0a00112233', 'hex');
const mp4 = Buffer.from('000000186674797069736f6d', 'hex');
const webm = Buffer.from('1a45dfa301020304', 'hex');
const fail = '<testsuites><testsuite><testcase name="secret"><failure message="private"/></testcase></testsuite></testsuites>';
const policy = policyFrom({ QG_EVIDENCE_GATES: 'mobile,browser' });
async function fixture(t: test.TestContext) {
  const cwd = await mkdtemp(join(tmpdir(), 'failure-evidence-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const result = async (id: string, format: string, raw: string, status = 1) => {
    await writeFile(join(cwd, 'report'), raw);
    for (const [name, bytes] of [['a.png', png], ['b.webm', webm], ['c.mp4', mp4], ['d.png', Buffer.from('bad')]] as const)
      await writeFile(join(cwd, name), bytes);
    const gates = [{ id, run: 'exit ' + status, report: { format, path: 'report' }, artifacts: ['*.png', '*.mp4', '*.webm'] }];
    return run(configSchema.parse({ schemaVersion: 1, gates }), {
      gate: commandPlugin(cwd, builtinParsers), storage: filesystemPlugin(join(cwd, 'runs')), reporter: jsonReporter,
    });
  };
  const files: FailureFile[] = [];
  const sink = { async write(_id: string, file: FailureFile) { files.push(file); } };
  return { cwd, result, files, sink };
}
test('Playwright JSON selects final unexpected results, excludes retries, passing tests and outside paths', async t => {
  const { result, files, sink } = await fixture(t);
  const attempt = (status: string, path: string, contentType = 'image/png') => ({ status, attachments: [{ path, contentType }] });
  const tests = [{ results: [attempt('failed', 'c.mp4', 'video/mp4'), attempt('passed', 'a.png')] },
    { status: 'expected', results: [attempt('failed', 'c.mp4', 'video/mp4')] },
    { results: [attempt('failed', '../private.png')] }, { results: [attempt('failed', 'a.png')] },
    { results: [attempt('timedOut', 'b.webm', 'video/webm')] }];
  const data = await result('browser', 'playwright-json', JSON.stringify({ suites: [{ specs: [{ title: 'private', tests }] }] }));
  const stats = await publishFailures(data, sink, policy);
  assert.equal(stats.sent, 3);
  assert.deepEqual(files.map(f => f.kind), ['screenshot', 'video', 'report']);
  assert.deepEqual(files[1]!.bytes, webm);
  assert.ok(!files[2]!.bytes.toString().includes('private'));
});
test('Maestro JUnit failure exports media and sanitized report without Studio or network', async t => {
  const { cwd, result } = await fixture(t);
  const run = await result('mobile', 'junit', fail);
  const root = join(cwd, 'exports');
  const logs: string[] = [];
  await publishFailureEvidence(cwd, run, { QG_EVIDENCE_DIR: root, QG_EVIDENCE_TARGET: 'folder', QG_EVIDENCE_GATES: 'mobile' }, s => logs.push(s));
  const dir = join(root, run.runId);
  assert.equal((await readdir(dir)).length, 4);
  const report = await readFile(join(dir, 'failure.json'), 'utf8');
  assert.doesNotMatch(report, /private|secret|outputTail/);
  assert.equal(JSON.parse(report).gates[0].counts.failed, 1);
  assert.deepEqual(await readFile(join(dir, 'mobile-3.mp4')), mp4);
  assert.match(logs[0]!, /"skipped":1/);
});
test('PASS, disabled, cached, skipped and excluded gates never publish', async t => {
  const { cwd, result, files, sink } = await fixture(t);
  const pass = await result('mobile', 'junit', '<testsuite><testcase name="ok"/></testsuite>', 0);
  await publishFailures(pass, sink, policy);
  const data = await result('mobile', 'junit', fail);
  await publishFailureEvidence(cwd, data, {}, () => assert.fail('disabled'));
  await publishFailures(data, sink, { ...policy, gates: ['other'] });
  const gate = data.gates[0]!;
  await publishFailures({ ...data, gates: [{ ...gate, cached: true }, { ...gate, execution: 'skipped' }] }, sink, policy);
  assert.equal(files.length, 0);
});
test('caps, type filters and link rejection keep the summary', async t => {
  const { cwd, result, files, sink } = await fixture(t);
  const data = await result('mobile', 'junit', fail);
  const file = data.gates[0]!.artifacts[1]!;
  await rm(file);
  await symlink(join(cwd, 'a.png'), file);
  const stats = await publishFailures(data, sink, { ...policy, types: ['report', 'screenshot'] });
  assert.equal(stats.sent, 1);
  assert.equal(files[0]!.name, 'failure.json');
  assert.equal((await publishFailures(data, sink, { ...policy, maxFiles: 1 })).sent, 1);
  assert.equal((await publishFailures(data, sink, { ...policy, maxBytes: 1 })).sent, 0);
  await assert.rejects(publishFailures(data, sink, { ...policy, maxBytes: -1 }));
});
test('upload failures stay separate from gate status and never log the provider error', async t => {
  const { result, cwd } = await fixture(t);
  const data = await result('mobile', 'junit', fail);
  const logs: string[] = [];
  await publishFailureEvidence(cwd, data, { QG_EVIDENCE_TARGET: 'r2', QG_EVIDENCE_GATES: 'mobile',
    QG_EVIDENCE_STORAGE: join(cwd, 'sensitive.mjs') }, s => logs.push(s));
  assert.equal(data.decision, 'BLOCK');
  assert.doesNotMatch(logs.join(), /sensitive/);
  assert.match(logs.join(), /"failed":4/);
});

test('split routing sends only video to the selected binary provider', async t => {
  const { result, cwd } = await fixture(t);
  const data = await result('mobile', 'junit', fail);
  const adapter = join(cwd, 'storage.mjs');
  await writeFile(adapter, `import {writeFile} from 'node:fs/promises';
    export function storage(env){return {status:()=>({ready:['r2']}),async save(target,folder,[file]){
      if(target!=='r2'||!folder.startsWith('evidence/failed/quality-gates/'))throw Error();
      await writeFile(new URL(file.name,import.meta.url),Buffer.from(file.data,'base64'));
    }}}`);
  const root = join(cwd, 'local');
  await publishFailureEvidence(cwd, data, { QG_EVIDENCE_TARGET: 'folder', QG_EVIDENCE_DIR: root,
    QG_EVIDENCE_STORAGE: adapter, QG_EVIDENCE_GATES: 'mobile', QG_EVIDENCE_VIDEO_TARGET: 'r2' }, () => {});
  assert.deepEqual((await readdir(join(root, data.runId))).sort(), ['failure.json', 'mobile-1.png']);
  assert.deepEqual(await readFile(join(cwd, 'mobile-3.mp4')), mp4);
  assert.deepEqual(await readFile(join(cwd, 'mobile-2.webm')), webm);
});
