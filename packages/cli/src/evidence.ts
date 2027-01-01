import { hostPublisher, publishDecision } from '../../plugins/evidence/src/index.js';

export async function publishEvidence(cwd: string, decision: string, sdk = process.env.STUDIO_EVIDENCE_CLIENT,
  log: (message: string) => void = console.error, runId?: string): Promise<void> {
  if (!sdk) return;
  try {
    if (decision !== 'PASS' && decision !== 'BLOCK') throw Error('Invalid decision');
    const receipt = await publishDecision(hostPublisher(sdk), { cwd, decision, ...(runId ? { runId } : {}) });
    if (receipt) log('Evidence ' + receipt.state + ' ' + receipt.key);
  } catch {
    log('Evidence unavailable. Check STUDIO_EVIDENCE_CLIENT and Studio real mode. Local report retained.');
  }
}
