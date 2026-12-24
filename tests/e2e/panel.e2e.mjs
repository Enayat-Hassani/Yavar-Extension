// What reaches the panel and what it keeps: notes and answers saved, items
// handed over from a page, and files the AI asks for in the conversation.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, stubChat, wait } from './harness.mjs';

test('an answer added to notes keeps the notes already there, with the notes closed, opening or open', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const stored = async () => (await chrome.storage.local.get('yavarNotes')).yavarNotes;
      const add = (answer) => p.appendToNotes({ ts: Date.now(), platform: 'ChatGPT', prompt: '', answer });
      await chrome.storage.local.set({ yavarNotes: 'My old notes' });
      await Promise.all([add('closed one'), add('closed two')]);
      const closed = await stored();
      p.toggleNotes();
      await add('while opening');
      const opening = await stored();
      p.cmEditor.setValue(p.cmEditor.getValue() + '\ntyped');
      await add('open');
      const open = await stored();
      // Opened and closed at once: nothing half-read is saved
      p.toggleNotes(); p.toggleNotes(); p.toggleNotes();
      await new Promise(x => setTimeout(x, 300));
      return { closed, opening, open, after: await stored() };
    });
    for (const t of ['My old notes', 'closed one', 'closed two']) assert.ok(r.closed.includes(t), t);
    for (const t of ['My old notes', 'closed two', 'while opening']) assert.ok(r.opening.includes(t), t);
    for (const t of ['My old notes', 'while opening', 'typed', 'open']) assert.ok(r.open.includes(t), t);
    assert.equal(r.after, r.open);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('an answer that does not fit in storage says so and is not listed', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      await chrome.storage.local.set({ filler: 'x'.repeat(10 * 1024 * 1024 - 60000) });
      const small = await p.addHistoryEntry({ id: 'a', ts: 1, answer: 'fits' });
      const big = await p.addHistoryEntry({ id: 'b', ts: 2, answer: 'y'.repeat(100000) });
      const said = p.notificationText.textContent;
      return { small, big, said, listed: (await p.getHistory()).map(e => e.id),
        stored: (await chrome.storage.local.get('yavarHistory')).yavarHistory.map(e => e.id) };
    });
    assert.deepEqual([r.small, r.big], [true, false]);
    assert.match(r.said, /Not saved: .*storage is full/);
    assert.deepEqual(r.listed, ['a']);
    assert.deepEqual(r.stored, ['a']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('with a panel open in two windows, an item goes to the window it came from, once', async () => {
  const b = await launch();
  try {
    const one = await b.open('sidepanel.html');
    const twin = await b.open('sidepanel.html');   // same window as the first
    const opened = b.ctx.waitForEvent('page');
    await one.evaluate(() => chrome.windows.create({ url: chrome.runtime.getURL('sidepanel.html') }));
    const two = await opened;
    await two.waitForFunction(() => window.__panel?.walkBody);
    const id = (page) => page.evaluate(async () => (await chrome.windows.getCurrent()).id);
    const [w1, w2] = [await id(one), await id(two)];
    assert.notEqual(w1, w2);
    const send = async (win, text) => {
      await one.evaluate(async ([win, text]) => {
        const { handToPanel } = await import(chrome.runtime.getURL('src/utils/panel.js'));
        await handToPanel(win, { pendingSelection: { text, title: 't', url: 'u' } });
      }, [win, text]);
      await wait(one, 300);
    };
    await send(w1, 'for one');
    await send(w2, 'for two');
    const got = (page) => page.evaluate(() => window.__panel.composerItems.map(i => i.content));
    assert.deepEqual([...await got(one), ...await got(twin)], ['for one']);
    assert.deepEqual(await got(two), ['for two']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the floating menu stays off on a site and under it, not on names that merely contain it', async () => {
  const b = await launch();
  try {
    const page = await b.open('options.html');
    await page.evaluate(() => chrome.storage.sync.set({ settings: { enableFloatingMenu: true, disabledSites: ['x.com', 'intranet'] } }));
    await b.ctx.route(/^https:/, (r) => r.fulfill({ contentType: 'text/html', body: '<p id="a" style="margin:200px">some words</p>' }));
    const shows = async (url) => {
      const tab = await b.ctx.newPage();
      await tab.goto(url);
      await wait(tab, 300);
      await tab.locator('#a').click({ clickCount: 3 });
      await wait(tab, 200);
      const on = await tab.evaluate(() => document.getElementById('yavar-floating-menu')?.style.display === 'block');
      await tab.close();
      return on;
    };
    assert.deepEqual([await shows('https://x.com/'), await shows('https://mobile.x.com/'), await shows('https://wiki.intranet/')], [false, false, false]);
    assert.deepEqual([await shows('https://www.netflix.com/'), await shows('https://example.org/?from=x.com')], [true, true]);
  } finally { await b.close(); }
});

test('an answer about files added to the message may ask for more of the project, once each', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await stubChat(page, (label) => (/ with /.test(label) ? 'The full answer.' : 'Partly.\nNEED: src/tax.js\nNEED: src/cart.js'));
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const stub = p.showAnswerIn;
      p.showAnswerIn = (el, label, prompt, opts) => { p.claimChat(opts.topic); return stub(el, label, prompt, opts); };
      const tree = { source: 'local', owner: '', repo: 'shop', ref: '', items: ['src/cart.js', 'src/tax.js'].map(path => ({ path, type: 'blob', size: 9 })) };
      p.repoTree = { ...tree, ...p.deriveTree(tree) };
      p.readRepoFile = async (path) => `// ${path}\n`;
      await p.sendRepoFiles(['src/cart.js'], 'add');
      p.threadInput.value = 'What does this do?';
      p.sendComposer();
      await new Promise(x => setTimeout(x, 500));
      const composer = window.__asks.splice(0);
      // Through the API there is no chat to send them to
      p.answerWith = 'api';
      await p.sendRepoFiles(['src/cart.js'], 'add');
      p.threadInput.value = 'And now?';
      p.sendComposer();
      await new Promise(x => setTimeout(x, 500));
      return { composer, api: window.__asks, busy: p.threadBusy() };
    });
    assert.equal(r.composer.length, 2);
    assert.match(r.composer[0].prompt, /NEED: path\/to\/file/);
    assert.match(r.composer[1].attachments[0].content, /src\/tax\.js/);
    assert.deepEqual(r.composer[1].attached, ['tax.js.md']);   // cart.js was there already
    assert.equal(r.api.length, 1);
    assert.doesNotMatch(r.api[0].prompt, /NEED:/);
    assert.equal(r.busy, false);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
