import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

export type GateEvidence = { cwd: string; decision: 'PASS' | 'BLOCK'; runId?: string };
export type Receipt = { state: 'local' | 'pending' | 'uploaded'; key: string };
export interface EvidencePublisher {
  publishGate(input: GateEvidence): Promise<Receipt>;
}

// Select executable code only from the trusted host. Never load it from a project report.
export function hostPublisher(file: string): EvidencePublisher {
  return {
    async publishGate(input) {
      if (!isAbsolute(file)) throw Error('Expected absolute SDK path');
      const client = await import(pathToFileURL(file).href);
      return client.publishGate(input);
    },
  };
}

// This optional sink cannot change a gate decision or forward raw output.
export async function publishDecision(
  publisher: EvidencePublisher | undefined,
  input: GateEvidence,
): Promise<Receipt | undefined> {
  if (!publisher) return;
  if (!['PASS', 'BLOCK'].includes(input.decision)) throw Error('Invalid gate decision');
  const { cwd, decision, runId } = input;
  const { state, key } = await publisher.publishGate({ cwd, decision, ...(runId === undefined ? {} : { runId }) });
  if (!['local', 'pending', 'uploaded'].includes(state) || typeof key !== 'string' ||
      !/^[a-zA-Z0-9._/-]{1,512}$/.test(key)) throw Error('Invalid receipt');
  return { state, key };
}

export { publishFailures, type FailureSink, type FailurePolicy, type FailureRun, type FailureFile, type EvidenceKind } from './failures.js';
export { destination, policyFrom } from './destinations.js';
