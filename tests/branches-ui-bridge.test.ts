import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerResponse } from 'node:http';
import { createBridge, TokenStore } from '../packages/bridge/src/index.js';
import { send } from '../packages/bridge/src/http.js';
import { Jobs } from '../packages/bridge/src/jobs.js';
import { publicFinding, publicRun } from '../packages/bridge/src/view.js';
import { findingSchema, runResultSchema } from '../packages/protocol/src/index.js';

const EXT = `chrome-extension://${'a'.repeat(32)}`;

async function withBridge(body: (ctx: { base: string; call: (path: string, token?: string, init?: RequestInit) => Promise<Response>; pair: () => Promise<string>; out: string; errors: unknown[]; close: () => Promise<void> }) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'qg-bridge-branches-'));
  const config = join(dir, '.qualitygate.yml');
  await writeFile(config, JSON.stringify({ schemaVersion: 1, outputDir: 'out', gates: [{ id: 'ok', run: 'true' }] }));
  const errors: unknown[] = [];
  const bridge = await createBridge({ configPath: config, onError: error => errors.push(error) });
  await new Promise<void>(resolve => bridge.server.listen(0, '127.0.0.1', resolve));
  const address = bridge.server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const call = (path: string, token?: string, init: RequestInit = {}) =>
    fetch(base + path, { ...init, headers: { Origin: EXT, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } });
  const pair = async () => ((await (await call('/v1/pair', undefined, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: bridge.issuePairingCode() }) })).json()) as { token: string }).token;
  try { await body({ base, call, pair, out: join(dir, 'out'), errors, close: () => bridge.close() }); }
  finally { await bridge.close().catch(() => undefined); await rm(dir, { recursive: true, force: true }); }
}

test('send answers an undefined body with an empty JSON object', () => {
  const sent: { status?: number; body?: unknown } = {};
  const res = { writeHead: (status: number) => { sent.status = status; }, end: (body: unknown) => { sent.body = body; } } as unknown as ServerResponse;
  send(res, 200, undefined);
  assert.deepEqual(sent, { status: 200, body: '{}' });
});

test('a job that fails after it was cancelled reports cancelled without logging an error', async () => {
  const logged: unknown[] = [];
  const jobs = new Jobs(error => logged.push(error));
  const job = jobs.start('run', ['ok'], signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
  jobs.cancel(job.id);
  await job.done;
  const view = jobs.view(job);
  assert.equal(view.status, 'cancelled'); assert.equal(view.exitCode, 130); assert.equal(logged.length, 0);
});

test('an unreadable history is reported to the bridge log and answered with 503', async () => {
  await withBridge(async app => {
    const token = await app.pair();
    await mkdir(app.out, { recursive: true });
    await writeFile(join(app.out, 'history.sqlite'), 'not a database');
    assert.equal((await app.call('/v1/history', token)).status, 503);
    assert.equal(app.errors.length, 1);
  });
});

test('a visual image request without a run or an image kind is refused with a client error', async () => {
  await withBridge(async app => {
    const token = await app.pair();
    for (const query of ['name=home', 'name=home&run=11111111-1111-4111-8111-111111111111']) {
      const status = (await app.call(`/v1/visual?${query}`, token)).status;
      assert.ok(status >= 400 && status < 500, `${query}: ${status}`);
    }
  });
});

test('a request body without a content type is refused with 415', async () => {
  await withBridge(async app => {
    const response = await app.call('/v1/pair', undefined, { method: 'POST', body: new Uint8Array([123, 125]) });
    assert.equal(response.status, 415);
  });
});

test('closing a bridge that is not listening rejects with the server error', async () => {
  await withBridge(async app => {
    const dir = await mkdtemp(join(tmpdir(), 'qg-bridge-idle-'));
    try {
      const config = join(dir, '.qualitygate.yml');
      await writeFile(config, JSON.stringify({ schemaVersion: 1, gates: [{ id: 'ok', run: 'true' }] }));
      const idle = await createBridge({ configPath: config });
      await assert.rejects(idle.close(), /not running/i);
    } finally { await rm(dir, { recursive: true, force: true }); }
    await app.close();
  });
});

test('a token file that cannot be read for a reason other than absence fails to load', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qg-bridge-tokens-'));
  try {
    await mkdir(join(dir, 'tokens.json'));
    await assert.rejects(new TokenStore(join(dir, 'tokens.json')).load(), /EISDIR/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('publicRun shows skipped, cached and counted gates, and publicFinding names the evidence file', () => {
  const gate = (over: object) => ({ id: 'g', command: 'x', execution: 'completed', decision: 'PASS', exitCode: 0, durationMs: 1, outputTail: '', errors: [], ...over });
  const run = runResultSchema.parse({ schemaVersion: 1, runId: '11111111-1111-4111-8111-111111111111', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T00:00:01.000Z',
    execution: 'completed', decision: 'PASS', results: [], errors: [],
    gates: [gate({ id: 'plain' }), gate({ id: 'skipped', execution: 'skipped', skipped: 'dep failed' }), gate({ id: 'cached', cached: true }), gate({ id: 'counted', counts: { passed: 1, failed: 0, skipped: 0 } })] });
  const [plain, skipped, cached, counted] = publicRun(run).gates as Array<Record<string, unknown>>;
  assert.equal('skipped' in plain! || 'cached' in plain! || 'counts' in plain!, false);
  assert.equal(skipped!.skipped, 'dep failed'); assert.equal(cached!.cached, true); assert.deepEqual(counted!.counts, { passed: 1, failed: 0, skipped: 0 });
  const finding = findingSchema.parse({ gateId: 'g', severity: 'error', message: 'm', evidencePath: '/tmp/run/evidence.txt' });
  assert.equal(publicFinding(finding).evidence, 'evidence.txt');
  assert.equal('evidence' in publicFinding(findingSchema.parse({ gateId: 'g', severity: 'error', message: 'm' })), false);
});
