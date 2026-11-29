import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '../packages/mcp/src/index.js';
import { visualView } from '../packages/service/src/index.js';
import { tidyMessage } from '../packages/protocol/src/index.js';
import { RUN_ID } from './support/visual.js';

async function inTmp(body: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'qg-branches-mcp-'));
  try { await body(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
async function connect(configPath: string) {
  const server = createServer(configPath);
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(b);
  const client = new Client({ name: 'branches-test', version: '1' }); await client.connect(a);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

test('list_gates reports an unreadable configuration as a tool error', async () => inTmp(async dir => {
  const mcp = await connect(join(dir, 'missing.yml'));
  try {
    const response = await mcp.client.callTool({ name: 'list_gates', arguments: {} });
    assert.equal(response.isError, true);
    assert.match(JSON.stringify(response.content), /error/);
  } finally { await mcp.close(); }
}));

test('get_review_methodology on a project without review sources rejects the source id', async () => inTmp(async dir => {
  const config = join(dir, '.qualitygate.yml');
  await writeFile(config, JSON.stringify({ schemaVersion: 1, gates: [{ id: 'lint', run: 'true' }] }));
  const mcp = await connect(config);
  try {
    const response = await mcp.client.callTool({ name: 'get_review_methodology', arguments: { sourceId: 'anything' } });
    assert.equal(response.isError, true);
  } finally { await mcp.close(); }
}));

test('serve returns once the signal is already aborted when the transport connects, and when it aborts later', async () => inTmp(async dir => {
  const config = join(dir, '.qualitygate.yml');
  await writeFile(config, JSON.stringify({ schemaVersion: 1, gates: [{ id: 'lint', run: 'true' }] }));
  const [serverSide] = InMemoryTransport.createLinkedPair();
  const fake = mock.module('@modelcontextprotocol/sdk/server/stdio.js', { namedExports: { StdioServerTransport: class { constructor() { return serverSide; } } } });
  try {
    const specifier = '../packages/mcp/src/index.js?branches-serve';
    const { serve } = await import(specifier) as typeof import('../packages/mcp/src/index.js');
    const early = new AbortController(); early.abort();
    await serve(config, early.signal);
    const [lateServer, lateClient] = InMemoryTransport.createLinkedPair();
    Object.assign(serverSide, lateServer);
    const late = new AbortController();
    const finished = serve(config, late.signal);
    const client = new Client({ name: 'serve-test', version: '1' });
    await client.connect(lateClient);
    late.abort(); await finished;
    await client.close();
  } finally { fake.restore(); }
}));

test('visualView rethrows a failure to read the latest run other than "no runs"', async () => inTmp(async dir => {
  const config = join(dir, 'config.json');
  await writeFile(config, JSON.stringify({ schemaVersion: 1, outputDir: 'out', gates: [{ id: 'check', run: 'true' }] }));
  await mkdir(join(dir, 'out', RUN_ID), { recursive: true });
  await writeFile(join(dir, 'out', RUN_ID, 'report.json'), '{ not json');
  await assert.rejects(visualView(config), SyntaxError);
}));

test('tidyMessage keeps an escape-only message as it was and a stack that starts with its first frame', () => {
  assert.equal(tidyMessage('\u001b[31m'), '\u001b[31m');
  assert.equal(tidyMessage('at file:///x.mjs:1:2'), 'at file:///x.mjs:1:2');
});

test('connectTools passes the tsx loader only for TypeScript entries and tolerates a text part without text', async () => {
  const transports: { options: { args: string[] } }[] = [];
  const calls: unknown[] = [];
  const stdio = mock.module('@modelcontextprotocol/sdk/client/stdio.js', { namedExports: { StdioClientTransport: class {
    stderr = new PassThrough();
    constructor(public options: { args: string[] }) { transports.push(this); }
    async close() { /* nothing to stop */ }
  } } });
  const clientModule = mock.module('@modelcontextprotocol/sdk/client/index.js', { namedExports: { Client: class {
    async connect() { /* connected */ }
    async close() { /* closed */ }
    async listTools() { return { tools: [] }; }
    async callTool(request: unknown) { calls.push(request); return { content: [{ type: 'image' }, { type: 'text' }, { type: 'text', text: '{"ok":true}' }] }; }
  } } });
  try {
    const specifier = '../packages/model-client/src/mcp-host.js?branches-host';
    const { connectTools } = await import(specifier) as typeof import('../packages/model-client/src/mcp-host.js');
    const ts = await connectTools('/entry.ts', '/config.yml');
    const js = await connectTools('/entry.js', '/config.yml');
    assert.deepEqual(transports[0]!.options.args.slice(0, 1), ['--import']);
    assert.deepEqual(transports[1]!.options.args, ['/entry.js', 'mcp', '--config', '/config.yml']);
    assert.deepEqual(await js.host.callTool('get_run', { runId: 'x' }, new AbortController().signal), { ok: true });
    assert.equal(calls.length, 1);
    await ts.close(); await js.close();
  } finally { stdio.restore(); clientModule.restore(); }
});
