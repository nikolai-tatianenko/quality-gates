import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { EvidenceKind, FailurePolicy, FailureSink } from './failures.js';

export function policyFrom(env: NodeJS.ProcessEnv): FailurePolicy {
  const list = (value: string) => value.split(',').map(s => s.trim()).filter(Boolean);
  const gates = list(env.QG_EVIDENCE_GATES ?? '');
  if (!gates.length) throw Error('Explicit gate list required');
  return { gates, types: list(env.QG_EVIDENCE_TYPES ?? 'report,screenshot,video') as EvidenceKind[],
    maxFiles: Number(env.QG_EVIDENCE_MAX_FILES ?? 20), maxBytes: Number(env.QG_EVIDENCE_MAX_BYTES ?? 52428800) };
}

function sdk(path?: string) {
  if (!path || !isAbsolute(path)) throw Error('Expected a trusted absolute module path');
  return import(pathToFileURL(path).href);
}

export async function destination(cwd: string, env: NodeJS.ProcessEnv): Promise<FailureSink> {
  const outputs = new Map<string, Promise<FailureSink>>();
  const targetFor = (kind: EvidenceKind) => (kind === 'video' && env.QG_EVIDENCE_VIDEO_TARGET) || env.QG_EVIDENCE_TARGET;
  return {
    targetFor,
    async write(id, file) {
      const target = targetFor(file.kind);
      if (!target) throw Error('Missing destination');
      if (!outputs.has(target)) outputs.set(target, connect(cwd, env, target));
      const sink = await outputs.get(target)!;
      return sink.write(id, file);
    },
  };
}

async function connect(cwd: string, env: NodeJS.ProcessEnv, target: string): Promise<FailureSink> {
  if (target === 'folder') {
    const root = env.QG_EVIDENCE_DIR;
    if (!root || !isAbsolute(root)) throw Error('Expected an absolute export root');
    let created: string | undefined;
    return { async write(id, file) {
      const dir = join(root, id);
      if (created !== id) {
        await mkdir(root, { recursive: true, mode: 0o700 });
        await mkdir(dir, { mode: 0o700 }); // never reuse an existing run or symlink
        created = id;
      }
      await writeFile(join(dir, file.name), file.bytes, { flag: 'wx', mode: 0o600 });
    } };
  }
  if (target === 'studio') {
    const client = await sdk(env.STUDIO_EVIDENCE_CLIENT);
    const meta = client.source(cwd);
    return { async write(id, file) {
      if (file.kind === 'video' || file.bytes.length > 5242880) throw Error('Use a binary storage destination');
      const receipt = await client.request({ ...meta, op: 'upload', scenario: id, agent: 'quality-gates',
        lane: 'failed', name: file.name, data: file.bytes.toString('base64') });
      if (!['local', 'uploaded'].includes(receipt.state)) throw Error('Pending upload');
    } };
  }
  if (target === 'r2' || target === 's3' || target === 'gdrive') {
    const { storage } = await sdk(env.QG_EVIDENCE_STORAGE);
    const store = storage(env, { defaultProvider: target });
    if (!store.status().ready.includes(target)) throw Error('Provider unavailable');
    return { async write(id, file) {
      await store.save(target, 'evidence/failed/quality-gates/' + id,
        [{ name: file.name, encoding: 'base64', data: file.bytes.toString('base64') }]);
    } };
  }
  throw Error('Unknown destination');
}
