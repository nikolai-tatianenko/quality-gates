import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { ChromeApi, FetchLike, StorageArea } from '../packages/chrome-extension/src/types.js';

// React DOM decides at import time whether `input` events exist, so a DOM must exist before it is loaded.
const bootstrap = new JSDOM('<div id="root"></div>');
Object.assign(globalThis, { window: bootstrap.window, document: bootstrap.window.document, IS_REACT_ACT_ENVIRONMENT: true });
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { default: Popup } = await import('../packages/chrome-extension/src/Popup.js');

const bridge: FetchLike = async (url, init) => {
  const key = `${init?.method ?? 'GET'} ${new URL(url).pathname}`;
  const routes: Record<string, [number, unknown]> = {
    'GET /v1/ping': [200, { name: 'qualitygate-bridge', apiVersion: 1 }],
    'POST /v1/pair': [200, { token: 'tok-1' }],
    'GET /v1/gates': [200, { gates: [], scan: { available: true, thresholds: { accessibility: 90 } } }],
  };
  calls.push(key);
  const [status, body] = routes[key] ?? [404, { error: 'Unknown' }];
  return { status, text: async () => JSON.stringify(body) };
};
const calls: string[] = [];
const storage = (initial: Record<string, unknown> = {}, failSet?: unknown): StorageArea => {
  const data = { ...initial };
  return { get: async key => (key in data ? { [key]: data[key] } : {}), set: async items => { if (failSet !== undefined) throw failSet; Object.assign(data, items); } };
};
const chromeWith = (area: StorageArea): ChromeApi => ({ storage: { local: area }, tabs: { query: async () => [{ url: 'https://example.com/' }] } });

async function open(chromeApi: ChromeApi) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/popup.html', pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const container = dom.window.document.getElementById('root')!, root = createRoot(container);
  await act(async () => { root.render(createElement(Popup, { chromeApi, fetchImpl: bridge, intervalMs: 1 })); });
  const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise(r => setTimeout(r, 5)); }); };
  await settle();
  return {
    container, settle,
    el: (id: string) => container.querySelector<HTMLElement>(`[data-test-id="${id}"]`),
    type: async (id: string, value: string) => { const e = container.querySelector<HTMLInputElement>(`[data-test-id="${id}"]`)!;
      await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(e, value); e.dispatchEvent(new dom.window.Event('input', { bubbles: true })); }); },
    submit: async () => { await act(async () => { container.querySelector('form')!.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })); }); await settle(); },
    close: async () => { await act(async () => root.unmount()); dom.window.close(); },
  };
}

test('a non-Error failure while saving the pairing is shown as text on the pairing screen', async () => {
  const ui = await open(chromeWith(storage({}, 'storage quota exceeded')));
  try {
    await ui.type('code', 'K7QM-4TXD'); await ui.submit();
    assert.match(ui.el('notice')!.textContent!, /storage quota exceeded/); assert.ok(ui.el('code'));
  } finally { await ui.close(); }
});

test('the scan action does nothing without consent, even when it is invoked despite the disabled button', async () => {
  calls.length = 0;
  const ui = await open(chromeWith(storage({ qualitygate: { port: 4180, token: 'tok-0' } })));
  try {
    const button = ui.el('scan') as HTMLButtonElement; assert.ok(button); assert.equal(button.disabled, true);
    const propsKey = Object.keys(button).find(key => key.startsWith('__reactProps$'))!;
    const props = (button as unknown as Record<string, { onClick: () => void }>)[propsKey]!;
    props.onClick(); await ui.settle();
    assert.ok(!calls.includes('POST /v1/scans'), 'no scan is started'); assert.ok(ui.el('scan'), 'the ready screen is unchanged');
  } finally { await ui.close(); }
});
