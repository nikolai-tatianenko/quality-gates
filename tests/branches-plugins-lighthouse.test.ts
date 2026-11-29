import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Mode = 'runtime-error' | 'abort-while-starting' | 'launch-no-profile' | 'launch-no-log';
let mode: Mode = 'runtime-error'; let controller = new AbortController();
let profile: string | undefined;
class Browser {
  userDataDir = profile;
  chromeProcess = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
  port = 1234;
  async launch() { if (mode.startsWith('launch-')) throw Error('cannot connect'); }
  kill() { this.chromeProcess.emit('close'); }
}
class TestWorker extends EventEmitter {
  stdout = { resume() {} }; stderr = { resume() {} };
  constructor() {
    super();
    if (mode === 'abort-while-starting') controller.abort();
    else queueMicrotask(() => this.emit('message', { raw: { categories: { performance: { score: 0.5 } }, runtimeError: { code: 'NO_FCP', message: 'The page did not paint' } } }));
  }
  async terminate() { return 0; }
}
mock.module('chrome-launcher', { namedExports: { Launcher: Browser, getChromePath: () => process.execPath } });
mock.module('node:worker_threads', { namedExports: { Worker: TestWorker } });
const { lighthousePlugin } = await import('../packages/plugins/lighthouse/src/index.js');
const audit = (scenario: Mode) => {
  mode = scenario; controller = new AbortController();
  const cleanups: (() => void | Promise<void>)[] = [];
  const promise = lighthousePlugin(1000, { noSandbox: false, launchTimeoutMs: 100 }).audit('http://fixture', { signal: controller.signal, defer: fn => cleanups.push(fn) });
  return { promise, cleanup: async () => { for (const fn of cleanups.reverse()) await fn(); } };
};
test('a Lighthouse runtime error is returned next to the scores it did produce', async () => {
  const run = audit('runtime-error');
  const result = await run.promise; await run.cleanup();
  assert.equal(result.error, 'NO_FCP: The page did not paint');
  assert.equal(result.scores.performance, 50);
});
test('an interrupt that lands while the worker is starting rejects the audit', async () => {
  const run = audit('abort-while-starting');
  await assert.rejects(run.promise, /Interrupted/); await run.cleanup();
});
test('a Chrome launch failure is reported without a log when there is no profile folder or no log in it', async () => {
  profile = undefined;
  const none = audit('launch-no-profile');
  await assert.rejects(none.promise, (error: Error) => error.message === 'Chrome startup failed: cannot connect'); await none.cleanup();
  profile = await mkdtemp(join(tmpdir(), 'qg-lighthouse-nolog-'));
  try {
    const empty = audit('launch-no-log');
    await assert.rejects(empty.promise, (error: Error) => error.message === 'Chrome startup failed: cannot connect'); await empty.cleanup();
  } finally { await rm(profile, { recursive: true, force: true }); profile = undefined; }
});
