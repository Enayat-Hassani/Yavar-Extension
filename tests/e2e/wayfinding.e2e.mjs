// Finding your way: unfinished reading on the start page, the tab's actions
// during a conversation, sending attachments alone, messages that cover
// nothing, saved answers as they looked, and the first run.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openFolder, wait } from './harness.mjs';

test('a file left partway is on the start page, and opens where you were', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', [['cart.js', Buffer.from('let a;\nlet b;\nlet c;\n').toString('base64')]]);
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const blocks = [1, 2, 3].map(n => ({ start: n, end: n, title: `line ${n}`, explain: 'x' }));
      await p.saveWalk({ path: 'cart.js', range: { start: 1, end: 3 }, total: 3, summary: '', blocks, current: 0, typed: {} });
      p.walkView = 'file';
      await p.gotoWalk(1);
      p.walkPanel.classList.add('hidden');
      p.repoTree = null; p.walk = null;
      await new Promise(x => setTimeout(x, 200));
      const row = document.querySelector('[data-home^="resume:"]');
      const text = row.textContent;
      row.click();
      for (let t = 0; t < 30 && p.walkPanel.classList.contains('hidden'); t++) await new Promise(x => setTimeout(x, 100));
      const at = [p.walk.path, p.walk.current, p.repoTree?.repo];
      await p.gotoWalk(2);   // the last block: nothing left to continue
      await new Promise(x => setTimeout(x, 200));
      return { text, at, left: document.querySelectorAll('[data-home^="resume:"]').length };
    });
    assert.match(r.text, /cart\.js.*shop · Block 2 of 3/);
    assert.deepEqual(r.at, ['cart.js', 1, 'shop']);
    assert.equal(r.left, 0);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test("the page's actions stay in ⋯ and / during a conversation", async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(() => {
      const p = window.__panel;
      p.updateTabContext = async () => {};
      p.openThread({ title: 'Yavar' });
      p.addThreadQuestion('q');
      const names = (ctx) => { p._tabCtx = ctx; return p.toolMenuItems('more').map(t => t.name); };
      return { web: names({ usable: true, url: 'https://x.org' }), pr: names({ usable: true, gh: { owner: 'o', repo: 'r', kind: 'pull', number: 7, rest: [] } }), none: names({}) };
    });
    assert.equal(r.web[0], 'Summarize this page');
    assert.equal(r.pr[0], 'Read pull request #7');
    assert.ok(!r.none.some(n => /Summarize this/.test(n)));
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('Send with only an attachment asks the first action offered for it', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const label = await page.evaluate(async () => {
      const p = window.__panel;
      let asked = null;
      p.askInThread = async (q) => { asked = q.label; };
      p.addComposerItem({ kind: 'selection', label: 'x', filename: 's.txt', content: 'const a = 1;\nreturn a;', what: 'text' });
      document.getElementById('thread-send').click();
      return asked;
    });
    assert.equal(label, 'Explain');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a message on screen covers neither the header nor the message box', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html', { width: 320, height: 700 });
    await page.evaluate(() => window.__panel.showNotification('Something happened, said in a line long enough to wrap'));
    await wait(page, 500);
    const r = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const n = box('#notification-bar');
      return { head: n.top > box('.app-head').bottom, composer: n.bottom <= box('.composer').top };
    });
    assert.deepEqual(r, { head: true, composer: true });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('saved answers show as written, open in full from the keyboard, and come in pages', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const long = `**Bold** start. ${'word '.repeat(200)}\n\nThe end.`;
    await page.evaluate(async (long) => {
      const p = window.__panel;
      await p.setHistory(Array.from({ length: 70 }, (_, k) => ({ id: `h${k}`, ts: 1000 - k, answer: k ? `a${k}` : long })));
      p.openLibrary('answers');
    }, long);
    await wait(page, 200);
    const more = page.locator('.history-item').first().getByRole('button', { name: 'Read all' });
    assert.equal(await page.locator('.history-answer strong').first().textContent(), 'Bold');
    assert.equal(await page.locator('.history-item').count(), 60);
    await more.focus();
    await page.keyboard.press('Enter');
    await wait(page, 100);
    assert.match(await page.locator('.history-answer').first().textContent(), /The end\./);
    await page.getByRole('button', { name: 'Show older answers (10)' }).click();
    await wait(page, 100);
    assert.equal(await page.locator('.history-item').count(), 70);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a new install says where to sign in, until the first answer', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await page.evaluate(() => chrome.storage.local.set({ firstRun: true }));
    await page.waitForSelector('.home-first');
    assert.match(await page.locator('.home-first').textContent(), /asks through ChatGPT.*Sign in there once/);
    await page.getByRole('button', { name: "I'm signed in" }).click();
    await wait(page, 200);
    assert.equal(await page.locator('.home-first').count(), 0);
    assert.equal(await page.evaluate(async () => (await chrome.storage.local.get('firstRun')).firstRun), undefined);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('Explain on selected text is asked at once; a prompt waiting for a question is not', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const asked = [];
      p.askInThread = async (q) => { asked.push(q.label); };
      await p.handlePendingPrompt('Explain this:\n\nsome words', 'Explain');
      await p.handlePendingPrompt('Answer my question about it:', 'Ask about page');
      const { settings } = await chrome.storage.sync.get('settings');
      const waiting = p.threadInput.value;
      p.threadInput.value = '';
      await chrome.storage.sync.set({ settings: { ...settings, autoSubmit: false } });
      await p.handlePendingPrompt('Explain that', 'Explain');
      return { asked, waiting, off: p.threadInput.value };
    });
    assert.deepEqual(r, { asked: ['Explain'], waiting: 'Answer my question about it:', off: 'Explain that' });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
