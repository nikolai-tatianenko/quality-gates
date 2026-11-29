import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadUi } from '../packages/cli/src/ui.js';

test('loadUi rethrows an Ink screen that exists but fails to load', async () => {
  const failure = Object.assign(new SyntaxError('The requested module does not provide an export named App'), { code: 'ERR_MODULE_SYNTAX' });
  await assert.rejects(loadUi(async () => { throw failure; }), (error: Error) => error === failure);
});

test('loadUi explains a build that ships without the Ink screen', async () => {
  const missing = Object.assign(new Error('Cannot find module'), { code: 'ERR_MODULE_NOT_FOUND' });
  await assert.rejects(loadUi(async () => { throw missing; }), /not part of this installation/);
});
