// Image and text jobs for Claude Code run in a chat of their own, so they
// never touch the conversation you are having. The chat sites are stood in
// for by a page the real bridge (src/ai-bridge.js) runs in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './harness.mjs';

// Both sites: a message box, a send button, and an answer that counts the
// messages this chat has had. A prompt about a picture is answered with one.
const CHAT = `<!doctype html><body>
<main></main><div contenteditable="true" id="prompt-textarea" class="ql-editor" style="min-height:20px"></div>
<button data-testid="send-button" aria-label="Send message">Send</button>
<script>
const gemini = location.host.startsWith('gemini');
const box = document.getElementById('prompt-textarea');
let asked = 0, files = 0;
// Like the real sites, a pasted picture takes a moment to be taken in
box.addEventListener('paste', (e) => { const n = e.clipboardData.files.length; setTimeout(() => { files += n; }, 300); });
document.querySelector('button').onclick = () => {
  const text = box.innerText.trim();
  if (!text) return;
  box.innerText = '';
  const n = ++asked, had = files;
  setTimeout(() => {
    const el = document.createElement(gemini ? 'message-content' : 'div');
    if (!gemini) el.dataset.messageAuthorRole = 'assistant';
    if (/picture/.test(text)) {
      const c = document.createElement('canvas');
      c.width = c.height = 512;
      c.getContext('2d').fillRect(0, 0, 99 * n, 99);   // a new picture each time
      el.innerHTML = '<generated-image><img src="' + c.toDataURL() + '"></generated-image>';
    } else el.innerHTML = '<div class="markdown"><p>' + location.host + ' answer ' + n + ' to: ' + text + (had ? ' with ' + had + ' files' : '') + '</p></div>';
    document.querySelector('main').append(el);
  }, 3000);
};
</script>`;

// The panel with ChatGPT open, and Claude Code's local server stood in for:
// what a job reports lands in window.__reports
async function openPanel(b) {
  await b.ctx.route(/^https:\/\/(chatgpt|gemini\.google)\.com\//, (r) => r.fulfill({ contentType: 'text/html', body: CHAT }));
  const page = await b.open('sidepanel.html');
  await page.evaluate(() => {
    window.__reports = [];
    const real = window.fetch;
    window.fetch = async (url, opts) => {
      if (!String(url).startsWith('http://127.0.0.1:47615')) return real(url, opts);
      if (String(url).endsWith('/jobs/next')) throw new TypeError('no server');
      if (String(url).includes('/attach/')) return new Response(new Blob(['x'], { type: 'image/png' }), { status: 200 });
      const body = opts?.body;
      window.__reports.push({ what: String(url).split('/').slice(-2).join('/'), type: body?.type || '', text: typeof body === 'string' ? body : '' });
      return new Response('{}', { status: 200 });
    };
    window.__send = (text) => { const p = window.__panel; p.threadInput.value = text; p.sendComposer(); };
    window.__answers = () => [...document.querySelectorAll('#thread-body .answer-card')]
      .map(c => (c.classList.contains('is-failed') ? 'FAILED ' + c.querySelector('.answer-status').textContent : c.querySelector('.answer-body').textContent.trim()));
    window.__idle = async () => { while (window.__panel.threadBusy()) await new Promise(r => setTimeout(r, 100)); };
  });
  return page;
}

test('an image job leaves the question being answered, and the conversation after it, alone', async () => {
  const b = await launch();
  try {
    const page = await openPanel(b);
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      window.__send('first question');
      while (!p._chatRequests?.size || !p._chatIsTemp) await new Promise(x => setTimeout(x, 50));   // in the chat, unanswered
      const job = p.runImageJob({ id: 'j1', kind: 'image', site: 'gemini', prompt: 'a picture of a cat', attach: 0 });
      await window.__idle();
      window.__send('second question');   // while the picture is still being made
      await Promise.all([window.__idle(), job]);
      return { answers: window.__answers(), reports: window.__reports, main: new URL(p.aiFrame.src).host, frames: document.querySelectorAll('iframe.side-chat').length };
    });
    // Both answered by ChatGPT, the second in the same chat as the first
    assert.deepEqual(r.answers, ['chatgpt.com answer 1 to: first question', 'chatgpt.com answer 2 to: second question']);
    assert.deepEqual(r.reports, [{ what: 'j1/image', type: 'image/png', text: '' }]);
    assert.equal(r.main, 'chatgpt.com');
    assert.equal(r.frames, 0, 'the job closed its chat');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('what you type while a job runs stays in your message box', async () => {
  const b = await launch();
  try {
    const page = await openPanel(b);
    await page.locator('#thread-input').click();
    await page.evaluate(() => { window.__job = window.__panel.runImageJob({ id: 'j1', kind: 'text', site: 'chatgpt', prompt: 'ideas', attach: 0 }); });
    const typed = 'typing right through the whole job, from its start to its end';
    await page.keyboard.type(typed, { delay: 120 });
    await page.evaluate(() => window.__job);
    const r = await page.evaluate(() => ({ typed: window.__panel.threadInput.value, reports: window.__reports.map(x => x.text) }));
    assert.equal(r.typed, typed);
    assert.deepEqual(r.reports, ['chatgpt.com answer 1 to: ideas']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('jobs of one thread go on in the same chat; a text job gets a new one, with its pictures', async () => {
  const b = await launch();
  try {
    const page = await openPanel(b);
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const frames = () => [...document.querySelectorAll('iframe.side-chat')];
      const image = { kind: 'image', site: 'gemini', prompt: 'a picture', attach: 0, thread: 'round-1' };
      await p.runImageJob({ ...image, id: 'j1' });
      const [first] = frames();
      await p.runImageJob({ ...image, id: 'j2' });
      const same = frames().length === 1 && frames()[0] === first;
      await p.runImageJob({ id: 'j3', kind: 'text', site: 'chatgpt', prompt: 'critique', attach: 2 });
      return { same, left: frames().length, reports: window.__reports };
    });
    assert.equal(r.same, true);
    assert.equal(r.left, 0);
    assert.deepEqual(r.reports.map(x => x.what), ['j1/image', 'j2/image', 'j3/text']);
    assert.equal(r.reports[2].text, 'chatgpt.com answer 1 to: critique with 2 files');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

// Chrome keeps a framed site from taking focus until you click, unless the panel
// allows it. A panel opened by itself for a job is never clicked.
test('a job runs in a panel nobody has clicked', async () => {
  const b = await launch();
  try {
    const page = await openPanel(b);
    const reports = await page.evaluate(async () => {
      await window.__panel.runImageJob({ id: 'j1', kind: 'text', site: 'chatgpt', prompt: 'hello', attach: 0 });
      return window.__reports;
    });
    assert.deepEqual(reports, [{ what: 'j1/text', type: '', text: 'chatgpt.com answer 1 to: hello' }]);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
