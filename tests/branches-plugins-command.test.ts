import { test } from 'node:test';
import assert from 'node:assert/strict';
import { globToRegExp } from '../packages/plugins/command/src/artifacts.js';
import { commandPlugin } from '../packages/plugins/command/src/index.js';
import { builtinParsers } from '../packages/plugins/parsers/src/index.js';
const context = { signal: new AbortController().signal, defer() {} };
test('a trailing ** matches across directories without needing a slash after it', () => {
  const pattern = globToRegExp('reports/**');
  assert.ok(pattern.test('reports/a/b/c.xml')); assert.ok(pattern.test('reports/a.xml'));
  assert.ok(!pattern.test('other/a.xml'));
  assert.ok(globToRegExp('a/**b').test('a/x/yb'));
  assert.ok(globToRegExp('a/**/b').test('a/b')); assert.ok(globToRegExp('a/**/b').test('a/x/y/b'));
});
test('a timeout with a long output that never has a newline shows an empty tail', async () => {
  const script = `process.stdout.write('x'.repeat(1.2e6))`;
  const data = await commandPlugin(process.cwd(), builtinParsers).run({ id: 'g', type: 'command', run: `'${process.execPath}' -e "${script}"; sleep 30`, timeoutMs: 3000 } as never, context);
  assert.equal(data.timedOut, true);
  assert.match(data.output, /the last 0 bytes before the timeout follow\]\n$/);
});
