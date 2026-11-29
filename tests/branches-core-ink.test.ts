import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { runResultSchema, type FixResult, type GateResult, type RunResult } from '../packages/protocol/src/index.js';
import { startUi } from '../packages/ink-ui/src/index.js';
import { initialState, rowView } from '../packages/ink-ui/src/model.js';
import { Session, type Controller } from '../packages/ink-ui/src/session.js';

const gate = (id: string): GateResult => ({ id, command: 'x', execution: 'completed', decision: 'PASS', exitCode: 0, durationMs: 12, outputTail: '', errors: [], findings: [], artifacts: [] });
const runOf = (gates: GateResult[]): RunResult => runResultSchema.parse({ schemaVersion: 1, runId: 'r', startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
  execution: 'completed', decision: 'PASS', results: [], gates, errors: [], findings: [], steps: [] });
const gates = [{ id: 'lint', command: 'eslint .', fixable: true, withheld: false }];
const never = <T>(signal: AbortSignal) => new Promise<T>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted by signal'))));
const controller = (patch: Partial<Controller> = {}): Controller => ({ root: '/project', gates, last: async () => undefined,
  run: async (_ids, signal) => never<RunResult>(signal), fix: async (_ids, signal) => never<FixResult>(signal), trends: async () => undefined, ...patch });

test('a run or fix that fails because it was cancelled reports "Cancelled." instead of the abort error', async () => {
  for (const input of ['r', 'f']) {
    const session = new Session(controller({ last: async () => runOf([{ ...gate('lint'), decision: 'BLOCK', exitCode: 1 }]) })); await session.load();
    session.key({ input }); if (input === 'f') session.key({ input: 'y' });
    await delay(10);
    assert.ok(session.getState().busy, `${input} started a job`);
    session.key({ input: 'c', ctrlC: true });
    assert.equal(await session.finished, 130);
    assert.equal(session.getState().notice, 'Cancelled.');
  }
});

test('a running row that has no start time shows no elapsed seconds', () => {
  const row = { ...initialState(gates).rows[0]!, state: 'running' as const, line: 'working' };
  assert.match(rowView(row, 1000, 80).text, /^\* [|/\\-]\s+lint \[fix\] working$/);
});

test('the Ink screen falls back to 80 columns when the terminal does not report a width', async () => {
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() { return stdin; }, ref() {}, unref() {} });
  let out = '';
  const stdout = Object.assign(new Writable({ write(chunk, _enc, done) { out += chunk; done(); } }), { isTTY: true, columns: 0, rows: 30 });
  const code = startUi('unused', new AbortController().signal, { stdin: stdin as never, stdout: stdout as never }, controller({ last: async () => runOf([gate('lint')]) }));
  for (let i = 0; i < 200 && !out.includes('Overall: PASS'); i++) await delay(25);
  assert.ok(out.includes('Overall: PASS'));
  stdin.write('q'); await delay(40);
  assert.equal(await code, 0);
});
