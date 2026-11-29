import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markers, older } from '../packages/ci/src/description.js';
import { renderHtml } from '../packages/ci/src/html.js';
import { publishDescription } from '../packages/ci/src/index.js';
import { renderSarif } from '../packages/ci/src/sarif.js';
import { runResultSchema } from '../packages/protocol/src/index.js';

const base = { schemaVersion: 1, runId: '11111111-1111-4111-8111-111111111111', startedAt: '2026-11-05T10:00:00.000Z', finishedAt: '2026-11-05T10:00:01.000Z',
  execution: 'completed', decision: 'BLOCK', results: [], gates: [], errors: [], findings: [] };
const gate = (id: string, extra = {}) => ({ id, command: 'x', execution: 'completed', decision: 'PASS', exitCode: 0, durationMs: 1, outputTail: '', errors: [], ...extra });
const audit = (url: string, extra = {}) => ({ url, execution: 'completed', decision: 'PASS', scores: {}, violations: [], errors: [], ...extra });

test('two metadata comments in one section are refused instead of picking one', () => {
  const metadata = { head: 'a'.repeat(40), finishedAt: '2026-11-05T10:00:01.000Z', runId: base.runId };
  const comment = `<!-- qualitygate:metadata ${JSON.stringify(metadata)} -->`;
  assert.throws(() => older(`${markers.autoStart}\n${comment}\n${comment}\n${markers.autoEnd}`, metadata), /Duplicate QualityGate metadata/);
  assert.equal(older(`${markers.autoStart}\n${markers.autoEnd}`, metadata), false);
});

test('the HTML report lists the evidence file of an audited URL and of a gate', () => {
  const html = renderHtml(runResultSchema.parse({ ...base,
    results: [audit('https://example.com/a', { evidencePath: '/reports/a-lighthouse.json' }), audit('https://example.com/b')],
    gates: [gate('lint', { reportPath: '/reports/lint.json' }), gate('unit', { evidencePath: '/reports/unit.txt' }), gate('plain')] }));
  assert.match(html, /Evidence \(https:\/\/example\.com\/a\): \/reports\/a-lighthouse\.json/);
  assert.doesNotMatch(html, /Evidence \(https:\/\/example\.com\/b\)/);
  assert.match(html, /Evidence \(lint\): \/reports\/lint\.json/); assert.match(html, /Evidence \(unit\): \/reports\/unit\.txt/);
  assert.doesNotMatch(html, /Evidence \(plain\)/);
});

test('publishing a description without tokenEnv reads the provider default variable and names it when missing', async () => {
  const saved = process.env.GITHUB_TOKEN; delete process.env.GITHUB_TOKEN;
  try {
    await assert.rejects(publishDescription({ provider: 'github', repository: 'owner/repo', number: 1, head: 'a'.repeat(40), headRepository: 'owner/repo' }, '/nonexistent/report.json', new AbortController().signal),
      /Missing PR API token environment variable: GITHUB_TOKEN/);
  } finally { if (saved !== undefined) process.env.GITHUB_TOKEN = saved; }
});

test('SARIF omits the start column when the finding has a line only, and reports only audits that did not pass', () => {
  const sarif = JSON.parse(renderSarif(runResultSchema.parse({ ...base,
    findings: [{ gateId: 'lint', severity: 'warning', ruleId: 'no-var', message: 'Use let', file: 'src/a.ts', line: 7 }],
    results: [audit('https://example.com/ok'), audit('https://example.com/blocked', { decision: 'BLOCK', violations: ['seo 10 < 50'] }),
      audit('https://example.com/errored', { execution: 'error', errors: ['crashed'] }), audit('https://example.com/silent', { decision: 'BLOCK' })] })));
  const [only] = sarif.runs;
  assert.deepEqual(only.results[0].locations[0].physicalLocation.region, { startLine: 7 });
  const messages = only.results.map((result: { message: { text: string } }) => result.message.text);
  assert.equal(messages.length, 4);
  assert.ok(!messages.some((text: string) => text.includes('example.com/ok')));
  assert.ok(messages.some((text: string) => /blocked.*seo 10 < 50/.test(text)));
  assert.ok(messages.some((text: string) => /errored.*execution error.*crashed/.test(text)));
  assert.ok(messages.some((text: string) => /silent.*no detail/.test(text)));
});
