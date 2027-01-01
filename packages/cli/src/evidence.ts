import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

// Explicit trusted host SDK only. Project YAML cannot enable external publishing.
export async function publishEvidence(cwd: string, decision: string, sdk = process.env.STUDIO_EVIDENCE_CLIENT,
  log: (message: string) => void = console.error, runId?: string): Promise<void> {
  if (!sdk) return;
  try {
    if (!isAbsolute(sdk) || !['PASS', 'BLOCK'].includes(decision)) throw Error('Invalid evidence settings');
    const client = await import(pathToFileURL(sdk).href);
    const receipt = await client.publishGate({ cwd, decision, runId });
    log('Evidence ' + receipt.state + ' ' + receipt.key);
  } catch {
    log('Evidence unavailable. Check STUDIO_EVIDENCE_CLIENT and Studio real mode. Local report retained.');
  }
}
