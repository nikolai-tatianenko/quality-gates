import { publishDecision } from '../packages/plugins/evidence/src/index.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { publishEvidence } from '../packages/cli/src/evidence.js';

test('explicit evidence SDK only, preserves decisions and hides failures', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gate-'));
  const logs: string[] = [];
  const log = (value: string) => logs.push(value);
  try {
    await publishEvidence(dir, 'PASS', '', log);
    assert.equal(logs.length, 0);
    const sdk = join(dir, 'sdk.mjs');
    await writeFile(sdk, 'export function publishGate({decision}){return {state:"local",key:decision}}');
    await publishEvidence(dir, 'BLOCK', sdk, log);
    assert.equal(logs[0], 'Evidence local BLOCK');
    await publishEvidence(dir, 'PASS', './sdk.mjs', log);
    assert.match(logs[1]!, /unavailable/);
    await publishEvidence(dir, 'PASS', join(dir, 'secret.mjs'), log);
    assert.doesNotMatch(logs[2]!, /secret/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('standalone publisher receives only allowlisted fields and returns a minimal receipt', async () => {
  const input = { decision: 'PASS' as const, cwd: '/fixture', runId: 'r1', rawLog: 'private' };
  const result = await publishDecision({ async publishGate(fields) {
    assert.deepEqual(fields, { decision: 'PASS', cwd: '/fixture', runId: 'r1' });
    return { state: 'uploaded', key: 'repo/r1', extra: 'private' };
  } }, input);
  assert.deepEqual(result, { state: 'uploaded', key: 'repo/r1' });
  assert.equal(await publishDecision(undefined, input), undefined);
  await assert.rejects(publishDecision({ async publishGate() {
    return { state: 'local', key: 'fake\nlog' };
  } }, input), /Invalid receipt/);
});
