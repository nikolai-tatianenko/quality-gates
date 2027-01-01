import type { ProgressEvent } from '../../core/src/index.js';
import { stepStatus, type GateResult, type RunResult } from '../../protocol/src/index.js';

// Never serialize command output, environment, or findings into the progress stream.
function summary(gate: GateResult) {
  return { id: gate.id, status: stepStatus(gate), durationMs: gate.durationMs, exitCode: gate.exitCode };
}

export function progress(event: ProgressEvent) {
  if (event.kind === 'log') return;
  emit(event.kind === 'end' ? { kind: 'end', ...summary(event.gate) } : event);
}

export function finish(run: RunResult) {
  const { runId, execution, decision, reportPath } = run;
  emit({ kind: 'result', runId, execution, decision, reportPath, gates: run.gates.map(summary) });
}

function emit(data: object) {
  process.stdout.write(JSON.stringify({ schemaVersion: 1, ...data }) + '\n');
}
