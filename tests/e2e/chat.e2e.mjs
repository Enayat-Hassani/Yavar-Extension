// Asking through the chat site, end to end: the panel, the frame and Yavar's
// script in it, against a stand-in page (fakechat.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './harness.mjs';
import { fakeChat } from './fakechat.mjs';

// `model`: the site to begin on. (Set before the panel opens: the test
// browser can let a request through to the real site when a frame changes site.)
const start = async (how, model = null) => {
  const b = await launch();
  const chat = await fakeChat(b.ctx, how);
  if (model) await b.ctx.serviceWorkers()[0].evaluate((id) =>
    // (Gemini's private chat needs a button the stand-in has not got)
    chrome.storage.sync.set({ currentModelId: id, settings: { tempChats: id !== 'gemini' } }), model);
  return { b, chat, page: await b.open('sidepanel.html') };
};
const ask = (page, q) => page.evaluate((q) => { window.__ask = window.__panel.askInThread({ title: 'Yavar', label: q, prompt: q }); }, q);
const asked = (page) => page.evaluate(async () => {
  await window.__ask;
  const card = [...document.querySelectorAll('.answer-card')].pop();
  return { status: card.querySelector('.answer-status').textContent, body: card.querySelector('.answer-body').textContent.trim(),
    failed: card.classList.contains('is-failed'), acts: [...card.querySelectorAll('.answer-chip')].map(x => x.textContent) };
});

test('a question goes through the chat page, says what is happening, and its answer comes back once', async () => {
  const { b, chat, page } = await start({ think: 1500 });
  try {
    await page.evaluate(() => {
      window.__said = [];
      new MutationObserver(() => {
        const t = document.querySelector('.answer-status')?.textContent;
        if (t && window.__said.at(-1) !== t) window.__said.push(t);
      }).observe(document.getElementById('app-view'), { childList: true, subtree: true, characterData: true });
    });
    await ask(page, 'one');
    assert.deepEqual(await asked(page), { status: '', body: 'It works like this.', failed: false, acts: ['Open in chat'] });
    assert.deepEqual(await page.evaluate(() => window.__said), ['Opening ChatGPT…', 'Sending…', 'Thinking…']);
    await ask(page, 'two');
    assert.equal((await asked(page)).body, 'It works like this.');
    assert.deepEqual(chat.got, ['one', 'two']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a long think is waited for, even when the stop button is not one Yavar knows', async () => {
  const { b, page } = await start({ mode: 'quiet', think: 25000 });
  try {
    await ask(page, 'hard one');
    assert.equal((await asked(page)).body, 'It works like this.');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a usage limit is told in the site\'s words, not asked again, and another AI can take over', async () => {
  const { b, chat, page } = await start({ mode: 'limit' });
  try {
    await ask(page, 'why?');
    const r = await asked(page);
    assert.equal(r.failed, true);
    assert.match(r.status, /ChatGPT says: "You've hit your limit/);
    assert.deepEqual(r.acts, ['Show ChatGPT', 'Ask Gemini instead']);
    // A walk's request doesn't repeat itself to a chat that has said no
    const why = await page.evaluate(async () => {
      const p = window.__panel;
      p.maySendElsewhere = async () => false;
      try { await p.askForJson('json please', { parse: () => null, topic: 'read:o/r' }); } catch (e) { return e.message; }
    });
    assert.match(why, /You've hit your limit/);
    assert.deepEqual(chat.got, ['why?', 'json please']);
    await page.evaluate(() => document.querySelector('[data-ans="elsewhere"]').click());
    assert.equal(await page.evaluate(() => window.__panel.currentModelId), 'gemini');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('Stop keeps what was written and stops the site too', async () => {
  const { b, chat, page } = await start({ reply: 'word '.repeat(200).trim() });
  try {
    await ask(page, 'long one');
    await page.waitForFunction(() => /word word/.test(document.querySelector('.answer-body')?.textContent || ''), null, { polling: 100 });
    await page.evaluate(() => window.__panel.stopThread());
    const r = await asked(page);
    assert.equal(r.status, 'Stopped');
    assert.equal(r.failed, false);
    assert.match(r.body, /^word word/);
    for (let t = 0; t < 30 && !chat.stopped; t++) await page.waitForTimeout(100);
    assert.equal(chat.stopped, 1);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a signed-out chat says so, and a message left unsent does not run into the next', async () => {
  const { b, chat, page } = await start({ mode: 'signin' });
  try {
    await ask(page, 'first');
    assert.match((await asked(page)).status, /asks you to sign in/);
    // Signed in, but the button stays off; then all is well
    chat.mode = 'stuck';
    await ask(page, 'second');
    await page.waitForFunction(() => [...document.querySelectorAll('.answer-status')].pop().textContent === 'Sending…', null, { polling: 100 });
    await page.waitForTimeout(3000);
    await page.evaluate(() => window.__panel.stopThread());
    await asked(page);
    chat.mode = 'ok';
    await ask(page, 'third');
    assert.equal((await asked(page)).body, 'It works like this.');
    assert.deepEqual(chat.got, ['third']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

for (const id of ['claude', 'gemini']) {
  test(`${id}: a question goes and its answer comes back, and Stop stops it`, async () => {
    const { b, chat, page } = await start({ think: 2500 }, id);
    try {
      assert.equal(await page.evaluate(() => window.__panel.currentModelId), id);
      await ask(page, 'one');
      const r = await asked(page);
      assert.deepEqual([r.status, r.body], ['', 'It works like this.']);
      chat.reply = 'word '.repeat(200).trim();
      await ask(page, 'two');
      await page.waitForFunction(() => /word word/.test([...document.querySelectorAll('.answer-body')].pop()?.textContent || ''), null, { polling: 100 });
      await page.evaluate(() => window.__panel.stopThread());
      assert.equal((await asked(page)).status, 'Stopped');
      for (let t = 0; t < 30 && !chat.stopped; t++) await page.waitForTimeout(100);
      assert.equal(chat.stopped, 1);
      assert.deepEqual(chat.got, ['one', 'two']);
      assert.deepEqual(b.errors, []);
    } finally { await b.close(); }
  });
}

test('a file the chat does not take is said on the answer, and one it takes is not', async () => {
  const { b, chat, page } = await start({ refuse: true });
  try {
    const send = () => page.evaluate(async () => {
      const p = window.__panel;
      await p.askInThread({ title: 'Yavar', label: 'q', prompt: 'q', attachments: [{ filename: 'notes.md', content: 'hello' }] });
      return { warn: [...document.querySelectorAll('.answer-card')].pop().querySelector('.answer-warn')?.textContent || '', lost: p._chatSession.lost };
    });
    const r = await send();
    assert.match(r.warn, /ChatGPT doesn't seem to have taken notes\.md/);
    assert.deepEqual(r.lost, ['notes.md']);
    chat.refuse = false;
    assert.deepEqual(await send(), { warn: '', lost: [] });
    assert.deepEqual(chat.files, [[], ['notes.md']]);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

for (const model of ['chatgpt', 'claude', 'gemini']) {
  test(`text left in ${model}'s box is not sent with a question, and comes back`, async () => {
    const { b, chat, page } = await start({ draft: 'my half written note' }, model);
    try {
      await ask(page, 'one');
      assert.equal((await asked(page)).failed, false);
      assert.deepEqual(chat.got, ['one']);
      const frame = page.frames().find(f => /chatgpt|claude\.ai|gemini/.test(f.url()));
      const box = () => frame.evaluate(() => document.querySelector('[contenteditable]').textContent);
      assert.equal(await box(), '');
      await frame.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
      assert.equal(await box(), 'my half written note');
      assert.deepEqual(b.errors, []);
    } finally { await b.close(); }
  });
}

test('a limit in another language, and an answer Yavar cannot read, are said soon and plainly', async () => {
  const { b, chat, page } = await start({ mode: 'limit', limit: 'Du hast dein Limit für heute erreicht.' });
  try {
    let t = Date.now();
    await ask(page, 'one');
    const limit = await asked(page);
    assert.match(limit.status, /Du hast dein Limit/);
    assert.ok(Date.now() - t < 20000, `${Date.now() - t} ms`);
    // The answer itself is about limits: still not taken for one
    Object.assign(chat, { mode: 'changed', reply: 'The rate limit is set in config.js. '.repeat(20) });
    t = Date.now();
    await ask(page, 'two');
    const unread = await asked(page);
    assert.match(unread.status, /wrote something Yavar couldn't read/);
    assert.ok(Date.now() - t < 20000, `${Date.now() - t} ms`);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a question the panel closed on is asked again with one click', async () => {
  const { b, chat, page } = await start({ think: 60000 });
  try {
    await page.evaluate(() => { window.__panel.askInThread({ title: 'Yavar', label: 'Why?', prompt: 'Why, in full?', attachments: [{ filename: 'a.md', content: 'x' }] }); });
    for (let i = 0; i < 100 && !chat.got.length; i++) await new Promise(r => setTimeout(r, 100));
    chat.think = 300;
    await page.reload();
    await page.waitForFunction(() => window.__panel?._threadRestored);
    await page.click('.thread-note button');
    await page.waitForFunction(() => /works like this/.test(document.querySelector('.answer-card .answer-body')?.textContent) && !window.__panel.threadBusy(), null, { timeout: 30000 });
    assert.deepEqual(chat.got, ['Why, in full?', 'Why, in full?']);
    assert.deepEqual(chat.files[1], ['a.md']);
    assert.equal(await page.evaluate(() => document.querySelectorAll('.thread-q, .thread-note').length), 1);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('what a GitHub token fixes comes with a button to add one', async () => {
  const { b, page } = await start({});
  try {
    const r = await page.evaluate(() => {
      const p = window.__panel, u = document.getElementById('notification-undo');
      p.openSettings = (x) => { window.__opened = x; };
      p.showProblem('GitHub rate limit hit (60/hr without a token), add a free token in Settings → Data & access');
      const out = [u.hidden, u.textContent];
      u.click();
      p.showProblem('something else');
      return [...out, window.__opened, u.hidden];
    });
    assert.deepEqual(r, [false, 'Add token', 'data', true]);
  } finally { await b.close(); }
});
