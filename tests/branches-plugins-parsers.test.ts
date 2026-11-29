import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtinParsers } from '../packages/plugins/parsers/src/index.js';
import { collect, parseXml } from '../packages/plugins/parsers/src/xml.js';
const ctx = { gateId: 'g', cwd: '/proj' };
const parse = (format: string, raw: string) => builtinParsers[format]!.parse(raw, ctx);
const junitFailure = (testcaseAttrs: string, body: string) => `<testsuite><testcase name="t" ${testcaseAttrs}><failure message="${body}"/></testcase></testsuite>`;
test('gitleaks omits line and column when the report has none', () => {
  const [bare] = parse('gitleaks', JSON.stringify([{ RuleID: 'r', File: 'a.txt', StartLine: 0 }]));
  assert.deepEqual(bare, { gateId: 'g', severity: 'error', ruleId: 'r', file: 'a.txt', message: 'Possible secret (r)' });
  const [located] = parse('gitleaks', JSON.stringify([{ RuleID: 'r', File: 'a.txt', StartLine: 4, StartColumn: 2, Description: 'd' }]));
  assert.deepEqual(located, { gateId: 'g', severity: 'error', ruleId: 'r', file: 'a.txt', line: 4, column: 2, message: 'd' });
});
test('junit ignores a file URL it cannot convert and a relative path outside the project', () => {
  assert.deepEqual(parse('junit', junitFailure('', 'boom at file://remote-host/p/x.ts:3')), [{ gateId: 'g', severity: 'error', message: 't: boom at file://remote-host/p/x.ts:3' }]);
  assert.deepEqual(parse('junit', junitFailure('file="../outside.ts"', 'boom')), [{ gateId: 'g', severity: 'error', message: 't: boom' }]);
  assert.equal(parse('junit', junitFailure('file="src/in.ts"', 'boom'))[0]?.file, 'src/in.ts');
});
test('junit takes the line attribute only together with a file attribute', () => {
  const [both] = parse('junit', junitFailure('file="src/a.ts" line="9"', 'boom at /proj/src/a.ts:2'));
  assert.equal(both?.file, 'src/a.ts'); assert.equal(both?.line, 9);
  const [stackLine] = parse('junit', junitFailure('line="9"', 'boom at /proj/src/a.ts:2'));
  assert.equal(stackLine?.file, 'src/a.ts'); assert.equal(stackLine?.line, 2);
});
test('npm-audit falls back to the package severity and the plain title', () => {
  const raw = JSON.stringify({ auditReportVersion: 2, vulnerabilities: {
    a: { name: 'a', severity: 'high', range: '<2', via: [{ source: 1, range: '<1.5' }] },
    b: { name: 'b', severity: 'low', via: [{ source: 2, title: 'T', severity: 'critical', url: 'https://github.com/advisories/GHSA-abcd-efgh-ijkl' }] },
  } });
  const [fallback, explicit] = parse('npm-audit', raw);
  assert.deepEqual(fallback, { gateId: 'g', severity: 'error', message: 'a: vulnerable (<1.5)', ruleId: '1' });
  assert.equal(explicit?.severity, 'error'); assert.equal(explicit?.message, 'b: T'); assert.equal(explicit?.ruleId, 'GHSA-abcd-efgh-ijkl');
});
test('playwright-json counts suites that have no specs', () => {
  const raw = JSON.stringify({ suites: [{ title: 'only-children', suites: [{ specs: [{ title: 's', tests: [{ results: [{ status: 'passed' }] }] }] }] }] });
  assert.deepEqual(builtinParsers['playwright-json']!.count!(raw), { passed: 1, failed: 0, skipped: 0 });
});
test('parseXml says truncated only for truncation errors; collect copes with scalars and single nodes', () => {
  assert.throws(() => parseXml('<a><b></a>'), (error: Error) => /^Invalid XML:/.test(error.message) && !/truncated/.test(error.message));
  assert.throws(() => parseXml('<a'), /looks truncated/);
  assert.deepEqual(collect(parseXml('<r><item k="1"/></r>'), 'item'), [{ '@_k': '1' }]);
  assert.deepEqual(collect(parseXml('<r><item>text</item></r>'), 'item'), [{}]);
  assert.deepEqual(collect(parseXml('<r><item>a</item><item>b</item></r>'), 'item'), [{}, {}]);
});
