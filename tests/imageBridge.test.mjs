import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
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
  assert.deepEqual(await next.json(), { id, kind: 'image', site: 'gemini', prompt: 'a cat', attach: 0 });
  assert.equal((await post('/jobs/next', '')).status, 204, 'one job at a time');

  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  assert.equal((await post(`/jobs/${id}/image`, png, { 'Content-Type': 'image/png' })).status, 200);
  const done = await (await fetch(`${base}/jobs/${id}`)).json();
  assert.equal(done.status, 'done');
  assert.equal(done.file, join(root, 'cat.png'));
  assert.deepEqual(new Uint8Array(readFileSync(done.file)), png);
});

test('a text job saves the answer as name.md, and takes no picture', async () => {
  const { id } = await (await post('/jobs', { kind: 'text', site: 'chatgpt', prompt: 'ideas', out_dir: root, name: 'ideas' })).json();
  assert.equal((await (await post('/jobs/next', '')).json()).kind, 'text');
  assert.equal((await post(`/jobs/${id}/image`, new Uint8Array([1]), { 'Content-Type': 'image/png' })).status, 404);
  assert.equal((await post(`/jobs/${id}/text`, '1. prism × river', { 'Content-Type': 'text/markdown' })).status, 200);
  const done = await (await fetch(`${base}/jobs/${id}`)).json();
  assert.equal(done.file, join(root, 'ideas.md'));
  assert.equal(readFileSync(done.file, 'utf8'), '1. prism × river');
});

test('the thread is passed to the panel, and must be a plain name', async () => {
  const { id } = await (await post('/jobs', { site: 'chatgpt', prompt: 'grid', out_dir: root, name: 'g1', thread: 'round-1' })).json();
  assert.equal((await (await post('/jobs/next', '')).json()).thread, 'round-1');
  await post(`/jobs/${id}/error`, { message: 'x' });
  assert.equal((await post('/jobs', { site: 'chatgpt', prompt: 'x', out_dir: root, name: 'y', thread: '../r' })).status, 400);
});

test('attached pictures are served to the panel only while the job runs, and only from the root', async () => {
  const png = new Uint8Array([137, 80, 78, 71, 9, 9]);
  writeFileSync(join(root, 'sheet.png'), png);
  const { id } = await (await post('/jobs', { kind: 'text', site: 'chatgpt', prompt: 'critique', out_dir: root, name: 'c', attach: [join(root, 'sheet.png')] })).json();
  assert.equal((await fetch(`${base}/jobs/${id}/attach/0`)).status, 404, 'not before the job runs');
  assert.equal((await (await post('/jobs/next', '')).json()).attach, 1);
  const got = await fetch(`${base}/jobs/${id}/attach/0`);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), png);
  assert.equal((await fetch(`${base}/jobs/${id}/attach/1`)).status, 404);
  await post(`/jobs/${id}/error`, { message: 'x' });
  for (const attach of [['/etc/hosts'], [join(root, 'nope.png')], [join(root, 'c.md')], Array(5).fill(join(root, 'sheet.png'))])
    assert.equal((await post('/jobs', { site: 'chatgpt', prompt: 'x', out_dir: root, name: 'y', attach })).status, 400, String(attach));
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
  assert.equal((await post('/jobs', { kind: 'video', site: 'chatgpt', prompt: 'x', out_dir: root, name: 'y' })).status, 400);
});

test('the extension is told to open the panel only when a job waits and nobody is polling', async () => {
  await post('/jobs/next', ''); // the panel just looked
  await post('/jobs', { kind: 'text', site: 'chatgpt', prompt: 'p', out_dir: root, name: 'wake' });
  assert.equal((await fetch(`${base}/panel-wanted`)).status, 204, 'the panel looked a moment ago');
  mock.timers.enable({ apis: ['Date'], now: Date.now() + 11000 });
  try {
    assert.equal((await fetch(`${base}/panel-wanted`)).status, 200, 'a job waits and nobody has looked for 11 s');
  } finally { mock.timers.reset(); }
});

const startJob = async extra => {
  const { id } = await (await post('/jobs', { site: 'chatgpt', prompt: 'grid', out_dir: root, name: 'ask', ...extra })).json();
  return runNext(id);
};
// Earlier tests leave jobs queued: take and end them until it is this job's turn
const runNext = async id => {
  for (;;) {
    const next = await post('/jobs/next', '');
    assert.equal(next.status, 200, 'the job should be next in line');
    const { id: got } = await next.json();
    if (got === id) return id;
    await post(`/jobs/${got}/error`, { message: 'left over' });
  }
};
const state = async id => (await fetch(`${base}/jobs/${id}`)).json();

test('a question from the chat is answered by the job\'s auto_reply, at most twice', async () => {
  const id = await startJob({ auto_reply: 'Draw direction 4.' });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await (await post(`/jobs/${id}/ask`, 'Which direction?', { 'Content-Type': 'text/plain' })).json(), { auto: true });
    assert.equal((await state(id)).status, 'replied');
    assert.deepEqual(await (await fetch(`${base}/jobs/${id}/reply`)).json(), { text: 'Draw direction 4.' });
    assert.equal((await state(id)).status, 'running');
  }
  assert.deepEqual(await (await post(`/jobs/${id}/ask`, 'Again?', { 'Content-Type': 'text/plain' })).json(), { auto: false });
  assert.equal((await state(id)).status, 'asking');
  await post(`/jobs/${id}/error`, { message: 'x' });
});

test('with no auto_reply the job waits in asking until Claude replies; nothing else runs meanwhile', async () => {
  const id = await startJob({ auto_reply: '' });
  await post(`/jobs/${id}/ask`, 'Which direction?', { 'Content-Type': 'text/plain' });
  assert.deepEqual(await state(id), { status: 'asking', question: 'Which direction?' });
  assert.equal((await fetch(`${base}/jobs/${id}/reply`)).status, 204, 'nothing to collect yet');
  assert.equal((await post('/jobs/next', '')).status, 204, 'the chat frame is still in use');
  assert.equal((await post(`/jobs/${id}/reply`, { text: '  ' })).status, 400);
  assert.equal((await post(`/jobs/${id}/reply`, { text: 'Direction 4, all six cells' })).status, 200);
  assert.deepEqual(await (await fetch(`${base}/jobs/${id}/reply`)).json(), { text: 'Direction 4, all six cells' });
  assert.equal((await post(`/jobs/${id}/reply`, { text: 'again' })).status, 409, 'only while asking');
  await post(`/jobs/${id}/error`, { message: 'x' });
});

test('text jobs have no auto reply, and a reply needs a question first', async () => {
  const { id } = await (await post('/jobs', { kind: 'text', site: 'chatgpt', prompt: 'p', out_dir: root, name: 't' })).json();
  await runNext(id);
  await post(`/jobs/${id}/ask`, 'Which?', { 'Content-Type': 'text/plain' });
  assert.equal((await state(id)).status, 'asking');
  await post(`/jobs/${id}/error`, { message: 'x' });
  assert.equal((await post('/jobs', { site: 'chatgpt', prompt: 'p', out_dir: root, name: 'u', auto_reply: 5 })).status, 400);
});

test("the panel keeps a thread's chat for ten minutes after its last job, then closes it", async (t) => {
  const { ImageBridgePart } = await import('../src/panel/imagebridge.js');
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('no server'); });
  let closed = 0;
  const panel = new ImageBridgePart();
  Object.assign(panel, { _jobChat: { close: () => { closed++; } }, _jobThread: 'round-1', _jobChatUsed: Date.now() });
  const pass = async (ms) => {
    for (let i = 0; i < ms; i += 30000) { t.mock.timers.tick(30000); await new Promise(r => setImmediate(r)); }
  };
  panel.startImageBridge();
  await new Promise(r => setImmediate(r));
  await pass(9.5 * 60000);
  assert.equal(closed, 0);
  await pass(60000);
  assert.equal(closed, 1);
  assert.equal(panel._jobThread, null, 'the next job of the thread opens a new chat');
});
