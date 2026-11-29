import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createConnection } from 'node:net';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../packages/dashboard/src/App.js';
import { VisualSection, type Visual, type VisualItem } from '../packages/dashboard/src/Visual.js';
import { createDashboard } from '../packages/dashboard/src/server.js';

async function dashboardWith(gates: unknown[]) {
  const cwd = await mkdtemp(join(tmpdir(), 'qg-dashboard-branches-'));
  const config = join(cwd, 'config.json');
  await writeFile(config, JSON.stringify({ schemaVersion: 1, gates }));
  const dashboard = createDashboard(config, cwd);
  return { dashboard, cwd, cleanup: () => rm(cwd, { recursive: true, force: true }) };
}
const listen = async (dashboard: ReturnType<typeof createDashboard>) => {
  await new Promise<void>(resolve => dashboard.server.listen(0, '127.0.0.1', resolve));
  const address = dashboard.server.address(); assert.ok(address && typeof address !== 'string');
  return address.port;
};

test('a POST without any length header is a bodyless request and runs normally', async () => {
  const { dashboard, cleanup } = await dashboardWith([{ id: 'check', run: 'true' }]);
  try {
    const port = await listen(dashboard);
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = createConnection(port, '127.0.0.1');
      let text = ''; socket.on('data', chunk => { text += chunk; }); socket.on('close', () => resolve(text)); socket.on('error', reject);
      socket.write(`POST /api/run HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nX-QualityGate-Request: 1\r\nConnection: close\r\n\r\n`);
    });
    assert.match(reply, /^HTTP\/1\.1 200/); assert.match(reply, /"decision":"PASS"/);
  } finally { await dashboard.close(); await cleanup(); }
});

test('closing the dashboard aborts the active run; closing one that is not listening reports the server error', async () => {
  const { dashboard, cleanup } = await dashboardWith([{ id: 'slow', run: 'sleep 30' }]);
  try {
    const port = await listen(dashboard);
    const base = `http://127.0.0.1:${port}`;
    const started = fetch(`${base}/api/run`, { method: 'POST', headers: { Origin: base, 'X-QualityGate-Request': '1' } }).catch(() => undefined);
    await delay(500);
    const began = Date.now();
    await dashboard.close();
    assert.ok(Date.now() - began < 10_000, 'the 30 second gate was aborted, not waited for');
    await started;
    await assert.rejects(dashboard.close(), /not running/i);
  } finally { await cleanup(); }
});

test('a request that reaches a dashboard which is no longer listening gets a 500 instead of a crash', async () => {
  const { dashboard, cleanup } = await dashboardWith([{ id: 'check', run: 'true' }]);
  try {
    const sent: { status?: number; body?: string } = {};
    const res = { headersSent: false, writeHead: (status: number) => { sent.status = status; }, setHeader: () => undefined, end: (body: string) => { sent.body = body; } };
    dashboard.server.emit('request', { headers: { host: '127.0.0.1' }, url: '/', method: 'GET' }, res);
    await delay(50);
    assert.equal(sent.status, 500); assert.match(sent.body!, /Dashboard is not listening/);
  } finally { await cleanup(); }
});

function environment() {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://127.0.0.1:4173', pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  return { dom, container, root, cleanup: async () => { await act(async () => root.unmount()); dom.window.close(); } };
}

test('a team view that fails with a non-Error value shows the value as text', async () => {
  const ui = environment();
  const fetch = mock.method(globalThis, 'fetch', async (path: string) => {
    if (path === '/api/team') throw 'team backend offline';
    if (path === '/api/project') return new Response(JSON.stringify({ configPath: '/p/.qualitygate.yml', gates: [], urls: [] }));
    return new Response('null');
  });
  try {
    await act(async () => { ui.root.render(createElement(App)); });
    assert.match(ui.container.querySelector('[data-test-id="team-error"]')!.textContent!, /Team view unavailable: team backend offline/);
  } finally { await ui.cleanup(); fetch.mock.restore(); }
});

const item = (name: string, over: Partial<VisualItem> = {}): VisualItem => ({ name, status: 'new', width: 800, height: 600, diffPixels: 0, diffRatio: 0, threshold: 0.1,
  images: { approved: false, current: true, diff: false }, ...over });
const visual = (items: VisualItem[]): Visual => ({ enabled: true, runId: '44444444-4444-4444-8444-444444444444', gateId: 'visual', baselineDir: 'qualitygate-visual/approved', items });

test('a screenshot with no image at all renders no picture, and real size gives a single image its own width', async () => {
  const ui = environment();
  const click = async (testId: string) => act(async () => { ui.container.querySelector(`[data-test-id="${testId}"]`)!.dispatchEvent(new ui.dom.window.MouseEvent('click', { bubbles: true })); });
  try {
    await act(async () => { ui.root.render(createElement(VisualSection, { visual: visual([item('empty', { images: { approved: false, current: false, diff: false } })]) })); });
    assert.equal(ui.container.querySelectorAll('img').length, 0);
    await act(async () => { ui.root.render(createElement(VisualSection, { visual: visual([item('fresh')]) })); });
    assert.equal(ui.container.querySelectorAll('img').length, 1); assert.equal(ui.container.querySelector('img')!.style.width, '');
    await click('visual-zoom-fit');
    assert.equal(ui.container.querySelector('img')!.style.width, '800px');
  } finally { await ui.cleanup(); }
});

test('pressing the slider captures the pointer when the browser supports it', async () => {
  const ui = environment();
  const captured: number[] = [];
  Object.assign(ui.dom.window.Element.prototype, { setPointerCapture(id: number) { captured.push(id); } });
  try {
    await act(async () => { ui.root.render(createElement(VisualSection, { visual: visual([item('home', { status: 'changed', images: { approved: true, current: true, diff: true } })]) })); });
    const stage = ui.container.querySelector('[data-test-id="visual-slider-stage"]')!;
    const event = new ui.dom.window.Event('pointerdown', { bubbles: true }); Object.assign(event, { clientX: 10, pointerId: 7 });
    await act(async () => { stage.dispatchEvent(event); });
    assert.deepEqual(captured, [7]);
  } finally { await ui.cleanup(); }
});
