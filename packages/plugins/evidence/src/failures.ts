import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, dirname, extname, resolve } from 'node:path';
import type { RunResult } from '../../../protocol/src/index.js';

export type EvidenceKind = 'report' | 'screenshot' | 'video';
export type FailureRun = Pick<RunResult, 'decision' | 'runId' | 'reportPath' | 'gates'>;
export interface FailurePolicy {
  gates: string[];
  types: EvidenceKind[];
  maxFiles: number;
  maxBytes: number;
}
export interface FailureFile {
  name: string;
  kind: EvidenceKind;
  bytes: Buffer;
  sha256: string;
}
export interface FailureSink {
  targetFor?(kind: EvidenceKind): string | undefined;
  write(runId: string, file: FailureFile): Promise<void>;
}
const media = { '.png': 'screenshot', '.mp4': 'video', '.webm': 'video' } as const;
const segment = /^[A-Za-z0-9_-]{1,96}$/;
const types = new Set(['report', 'screenshot', 'video']);

function valid(bytes: Buffer, ext: string) {
  if (ext === '.png') return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  if (ext === '.mp4') return bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp';
  return ext === '.webm' && bytes.subarray(0, 4).toString('hex') === '1a45dfa3';
}

// Only read copies made by executeGate. Never open paths from a test report.
async function readCopy(dir: string, path: string, gate: string, index: number, remaining: number) {
  const match = /^gate-\d+-([a-z0-9_-]+?)-artifact-(\d+)-/i.exec(basename(path));
  if (!match || match[1] !== gate || Number(match[2]) !== index + 1 || dirname(resolve(path)) !== dir) return;
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > remaining) return;
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (stat.ino !== info.ino || stat.dev !== info.dev || stat.size !== info.size || !stat.isFile()) return;
    const data = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
      if (!bytesRead) return;
      offset += bytesRead;
    }
    return data;
  } finally { await file.close(); }
}

export async function publishFailures(run: FailureRun, sink: FailureSink, policy: FailurePolicy) {
  const stats = { sent: 0, skipped: 0, failed: 0, bytes: 0 };
  if (run.decision !== 'BLOCK') return stats;
  if (!segment.test(run.runId) || !policy.types.length || policy.types.some(k => !types.has(k)) ||
    !Number.isSafeInteger(policy.maxFiles) || policy.maxFiles < 1 || policy.maxFiles > 100 ||
    !Number.isSafeInteger(policy.maxBytes) || policy.maxBytes < 1 || policy.maxBytes > 100 * 1024 * 1024)
    throw Error('Invalid evidence policy');
  const blocked = run.gates.filter(g => g.decision === 'BLOCK' && !g.cached && !g.skipped &&
    ['completed', 'timeout', 'error'].includes(g.execution) && segment.test(g.id) && policy.gates.includes(g.id));
  if (!blocked.length) return stats;
  const dir = run.reportPath && dirname(resolve(run.reportPath));
  const safe = dir && basename(dir) === run.runId && !(await lstat(dir)).isSymbolicLink() &&
    basename(await realpath(dir)) === run.runId;
  const files: { target: string | undefined; name: string; kind: EvidenceKind; sha256: string; size: number }[] = [];
  const send = async (name: string, kind: EvidenceKind, bytes: Buffer) => {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    await sink.write(run.runId, { name, kind, bytes, sha256 });
    files.push({ target: sink.targetFor?.(kind), name, kind, sha256, size: bytes.length });
    stats.sent++; stats.bytes += bytes.length;
  };
  const report = policy.types.includes('report');
  const summary = () => Buffer.from(JSON.stringify({ version: 1, runId: run.runId, decision: run.decision,
    gates: blocked.map(g => ({ id: g.id, execution: g.execution, exitCode: g.exitCode, durationMs: g.durationMs,
      counts: g.counts, findings: g.findings.length, errors: g.errors.length })),
    files, skipped: stats.skipped, failed: stats.failed }));
  for (const gate of blocked) {
    for (const i of new Set(gate.failureMedia ?? [])) {
      const path = gate.artifacts[i];
      if (!path || !safe || !dir) { stats.skipped++; continue; }
      const ext = extname(path).toLowerCase() as keyof typeof media;
      if (!Object.hasOwn(media, ext) || !policy.types.includes(media[ext]) ||
          stats.sent + stats.failed >= policy.maxFiles - Number(report)) { stats.skipped++; continue; }
      try {
        // Keep enough room for the normalized report and the next digest.
        const reserved = report ? summary().length + 320 : 0;
        const bytes = await readCopy(dir, path, gate.id, i, policy.maxBytes - stats.bytes - reserved);
        if (!bytes || !valid(bytes, ext)) { stats.skipped++; continue; }
        await send(gate.id + '-' + i + ext, media[ext], bytes);
      } catch { stats.failed++; }
    }
  }
  if (report) {
    // No command, stack, raw XML, source paths, stdout or environment.
    const bytes = summary();
    if (bytes.length + stats.bytes > policy.maxBytes) stats.skipped++;
    else try { await send('failure.json', 'report', bytes); } catch { stats.failed++; }
  }
  return stats;
}
