import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { gateSchema } from '../packages/protocol/src/index.js';
import { captureCommand } from '../packages/plugins/command/src/index.js';

test('a command whose process group cannot be signalled is still killed through its own handle', async () => {
  const real = process.kill.bind(process);
  // Fails for the process-group signal (negative pid), as when the group is already gone; other signals pass through.
  const kill = mock.method(process, 'kill', (pid: number, signal?: string | number) => {
    if (pid < 0) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
    return real(pid, signal);
  });
  try {
    const controller = new AbortController();
    const pending = captureCommand(process.cwd(), gateSchema.parse({ id: 'hang', run: 'sleep 30' }), { signal: controller.signal, defer() {} });
    setTimeout(() => controller.abort(), 300);
    const result = await pending;
    assert.equal(result.error, 'Interrupted');
    assert.ok(kill.mock.calls.some(call => (call.arguments[0] as number) < 0), 'the group signal was attempted');
    assert.equal(result.exitCode, null, 'the shell was killed by a signal, not left to finish');
  } finally { kill.mock.restore(); }
});
