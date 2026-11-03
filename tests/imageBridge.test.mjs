import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'bridge-')));
process.env.IMAGE_BRIDGE_ROOT = root;
process.env.PORT = '47699';
const { server } = await import('../scripts/image-bridge.mjs');
const base = 'http://127.0.0.1:47699';
const post = (path, body, headers = { 'Content-Type': 'application/json' }) =>
  fetch(base + path, { method: 'POST', body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body), headers });

before(() => new Promise(r => server.listen(47699, '127.0.0.1', r)));
after(() => server.close());

test('a job goes from queued to a file in out_dir', async () => {
  const { id } = await (await post('/jobs', { site: 'gemini', prompt: 'a cat', out_dir: root, name: 'cat' })).json();
  assert.equal((await (await fetch(`${base}/jobs/${id}`)).json()).status, 'queued');

  const next = await post('/jobs/next', '', { Origin: 'chrome-extension://abc' });
  assert.deepEqual(await next.json(), { id, site: 'gemini', prompt: 'a cat' });
  assert.equal((await post('/jobs/next', '')).status, 204, 'one job at a time');

  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  assert.equal((await post(`/jobs/${id}/image`, png, { 'Content-Type': 'image/png' })).status, 200);
  const done = await (await fetch(`${base}/jobs/${id}`)).json();
  assert.equal(done.status, 'done');
  assert.equal(done.file, join(root, 'cat.png'));
  assert.deepEqual(new Uint8Array(readFileSync(done.file)), png);
});

test('a reported error ends the job', async () => {
  const { id } = await (await post('/jobs', { site: 'chatgpt', prompt: 'x', out_dir: root, name: 'x' })).json();
  await post('/jobs/next', '');
  await post(`/jobs/${id}/error`, { message: 'no picture appeared in the chat' });
  assert.deepEqual(await (await fetch(`${base}/jobs/${id}`)).json(), { status: 'error', error: 'no picture appeared in the chat' });
});

test('refuses web pages, paths outside the root and odd names', async () => {
  assert.equal((await post('/jobs', { site: 'chatgpt', prompt: 'x', out_dir: root, name: 'y' },
    { 'Content-Type': 'application/json', Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/jobs', { site: 'chatgpt', prompt: 'x', out_dir: tmpdir(), name: 'y' })).status, 400);
  assert.equal((await post('/jobs', { site: 'chatgpt', prompt: 'x', out_dir: root, name: '../y' })).status, 400);
  assert.equal((await post('/jobs', { site: 'claude', prompt: 'x', out_dir: root, name: 'y' })).status, 400);
});
