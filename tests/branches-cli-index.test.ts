import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { RunResult } from '../packages/protocol/src/index.js';

const entry = resolve('packages/cli/src/index.ts');
const loader = resolve('node_modules/tsx/dist/loader.mjs');
interface Options { cwd?: string; env?: Record<string, string>; preload?: string; stdin?: 'ignore' | 'pipe' }
function cli(args: string[], { cwd = process.cwd(), env = {}, preload, stdin = 'ignore' }: Options = {}) {
  const child = spawn(process.execPath, ['--import', loader, ...(preload ? ['--import', `data:text/javascript,${encodeURIComponent(preload)}`] : []), entry, ...args], {
    cwd, env: { ...process.env, CHROME_PATH: '/no-such-chrome', ...env }, stdio: [stdin, 'pipe', 'pipe'],
  });
  let stdout = ''; let stderr = '';
  child.stdout!.on('data', chunk => { stdout += chunk; }); child.stderr!.on('data', chunk => { stderr += chunk; });
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((res, reject) => {
    child.once('error', reject); child.once('close', code => res({ code, stdout, stderr }));
  });
  return { child, done, output: () => stdout };
}
async function tmp<T>(body: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'qg-branches-index-'));
  try { return await body(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
const head = 'a'.repeat(40);
const blocked: RunResult = { schemaVersion: 1, runId: '12345678-1234-4123-8123-123456789012', startedAt: '2026-10-30T20:00:00.000Z', finishedAt: '2026-10-30T20:01:00.000Z', execution: 'completed', decision: 'BLOCK', steps: [],
  gates: [{ id: 'lint', command: 'lint', execution: 'completed', decision: 'BLOCK', exitCode: 1, durationMs: 1, outputTail: '', errors: [], findings: [], artifacts: [] }], results: [], errors: [], findings: [] };

test('options without a command name no command', async () => {
  const result = await cli(['--json']).done;
  assert.equal(result.code, 2);
  assert.match(JSON.parse(result.stdout).errors[0], /Unknown command: undefined/);
});

test('fix outside a git repository prints the warning on stderr in text mode', async () => {
  await tmp(async dir => {
    const config = join(dir, '.qualitygate.yml');
    await writeFile(config, JSON.stringify({ schemaVersion: 1, gates: [{ id: 'lint', run: 'true', fix: 'true' }] }));
    const result = await cli(['fix', '--config', config], { cwd: dir, env: { GIT_CEILING_DIRECTORIES: tmpdir() } }).done;
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stderr, /QualityGate: warning: Not a git repository/);
    assert.match(result.stdout, /lint: not run before -> PASS/);
  });
});

test('status --write reports a posted status and notify --write reports a sent message', async () => {
  await tmp(async dir => {
    const input = join(dir, 'run.json'); await writeFile(input, JSON.stringify(blocked));
    const seen: string[] = [];
    const server = createServer(async (request, response) => {
      for await (const chunk of request) void chunk;
      seen.push(`${request.method} ${request.url}`); response.setHeader('Content-Type', 'application/json'); response.end('{}');
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    try {
      const status = await cli(['status', '--repository', 'owner/repo', '--head', head, '--input', input, '--head-repository', 'owner/repo', '--write',
        '--api-url', `http://127.0.0.1:${address.port}`, '--token-env', 'QG_BRANCH_TOKEN'], { env: { QG_BRANCH_TOKEN: 'fixture' } }).done;
      assert.equal(status.code, 0, status.stderr); assert.match(status.stdout, /QualityGate BLOCK.*\(posted\)/);
      assert.deepEqual(seen, [`POST /repos/owner/repo/statuses/${head}`]);

      const preload = "globalThis.fetch = async () => new Response('ok', { status: 200 });";
      const notify = await cli(['notify', '--input', input, '--webhook-env', 'QG_BRANCH_HOOK', '--write'], { preload, env: { QG_BRANCH_HOOK: 'https://hooks.slack.com/services/x' } }).done;
      assert.equal(notify.code, 0, notify.stderr); assert.match(notify.stdout, /QualityGate BLOCK.*\(sent\)/);
    } finally { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
  });
});

/**
 * A preload that makes the dynamic import of `specifier` fail, as in an installation that lacks the optional module.
 * It uses a synchronous in-thread hook: tsx 4.23.15 resolves relative `.js` specifiers before an
 * asynchronous `register()` hook can see them (the old hook worked with 4.20.6). Hooks registered last run first.
 */
const failImport = (specifier: string) => `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) { if (specifier === ${JSON.stringify(specifier)}) throw new Error('qg-test: cannot load ' + specifier); return next(specifier, context); } });`;

test('a lazily loaded command whose module cannot be imported fails with exit code 2', async () => {
  await tmp(async dir => {
    const config = join(dir, '.qualitygate.yml');
    await writeFile(config, JSON.stringify({ schemaVersion: 1, gates: [{ id: 'lint', run: 'true' }] }));
    for (const [command, specifier] of [['ui', './ui.js'], ['mcp', '../../mcp/src/index.js']] as const) {
      const result = await cli([command, '--config', config], { cwd: dir, preload: failImport(specifier) }).done;
      assert.equal(result.code, 2, `${command}: ${result.stderr}`);
      assert.match(result.stderr, new RegExp(`QualityGate: qg-test: cannot load ${specifier.replaceAll('.', '\\.')}`));
    }
  });
});

test('ui refuses to start without a terminal', async () => {
  await tmp(async dir => {
    const config = join(dir, '.qualitygate.yml');
    await writeFile(config, JSON.stringify({ schemaVersion: 1, gates: [{ id: 'lint', run: 'true' }] }));
    const result = await cli(['ui', '--config', config], { cwd: dir }).done;
    assert.equal(result.code, 2); assert.match(result.stderr, /ui needs an interactive terminal/);
  });
});

test('mcp stops with exit code 130 when it is interrupted', async () => {
  await tmp(async dir => {
    const config = join(dir, '.qualitygate.yml');
    await writeFile(config, JSON.stringify({ schemaVersion: 1, gates: [{ id: 'lint', run: 'true' }] }));
    const server = cli(['mcp', '--config', config], { cwd: dir, stdin: 'pipe' });
    server.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'branches', version: '0' } } })}\n`);
    for (let i = 0; i < 200 && !server.output().includes('"id":1'); i++) await new Promise(res => setTimeout(res, 50));
    assert.match(server.output(), /"id":1/, 'the server answered the handshake');
    server.child.kill('SIGTERM');
    const result = await server.done;
    assert.equal(result.code, 130);
  });
});

test('ask reports that the run was not saved when the report cannot be written', async () => {
  await tmp(async dir => {
    await writeFile(join(dir, 'blocker'), 'a file, not a directory');
    const config = join(dir, 'project.json');
    await writeFile(config, JSON.stringify({ schemaVersion: 1, outputDir: 'blocker/out', gates: [{ id: 'test', run: 'true' }] }));
    let request = 0;
    const server = createServer(async (req, res) => {
      for await (const chunk of req) void chunk;
      request++;
      res.end(JSON.stringify(request % 2 ? { message: { tool_calls: [{ function: { name: 'run_gates', arguments: {} } }] } } : { message: { content: 'done' } }));
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    try {
      const result = await cli(['ask', '--provider', 'ollama', '--model', 'test', '--prompt', 'check', '--base-url', `http://127.0.0.1:${address.port}`, '--config', config], { cwd: dir }).done;
      assert.match(result.stdout, /Report: not saved/, result.stderr);
    } finally { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
  });
});

test('ask forwards the API key from the environment and works without timeout and turn options', async () => {
  await tmp(async dir => {
    const config = join(dir, 'project.json');
    await writeFile(config, JSON.stringify({ schemaVersion: 1, gates: [{ id: 'test', run: 'echo failing; exit 1' }] }));
    let request = 0; const authorization: (string | undefined)[] = [];
    const server = createServer(async (req, res) => {
      for await (const chunk of req) void chunk;
      authorization.push(req.headers.authorization); request++;
      res.end(JSON.stringify(request % 2 ? { message: { tool_calls: [{ function: { name: 'run_gates', arguments: {} } }] } } : { message: { content: 'Looks good!' } }));
    });
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    const address = server.address(); assert.ok(address && typeof address !== 'string');
    try {
      const result = await cli(['ask', '--provider', 'ollama', '--model', 'test', '--prompt', 'check', '--base-url', `http://127.0.0.1:${address.port}`,
        '--config', config, '--api-key-env', 'QG_BRANCH_KEY'], { cwd: dir, env: { QG_BRANCH_KEY: 'secret-key' } }).done;
      assert.equal(result.code, 1, result.stderr);
      assert.match(result.stdout, /Verified decision: BLOCK\nReport: \S+/);
      assert.ok(authorization.length >= 2 && authorization.every(value => value === 'Bearer secret-key'));
    } finally { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
  });
});
