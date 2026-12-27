// What you keep stays kept, and what you send goes where you chose: saved
// answers, notes in two windows, the conversation, folders with one name,
// stopping, a chat that doesn't open, and a second AI.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openFolder, wait } from './harness.mjs';

test('saved answers have no silent limit, and a deleted one can come back', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      await p.setHistory(Array.from({ length: 200 }, (_, k) => ({ id: `h${k}`, ts: 1000 - k, answer: `a${k}` })));
      await p.addHistoryEntry({ id: 'new', ts: 2000, answer: 'new' });
      const ids = async () => (await chrome.storage.local.get('yavarHistory')).yavarHistory.map(e => e.id);
      const all = await ids();
      await p.deleteHistoryEntry('h3');
      const undo = document.getElementById('notification-undo');
      const without = await ids();
      const shown = !undo.hidden;
      undo.click();
      await new Promise(x => setTimeout(x, 200));
      const back = await ids();
      await p.clearHistory();
      const none = (await ids()).length;
      undo.click();
      await new Promise(x => setTimeout(x, 200));
      p.showNotification('Something else');
      return { n: all.length, last: all.at(-1), without: without.includes('h3'), shown, same: back.join() === all.join(), none, again: (await ids()).length, hidden: undo.hidden };
    });
    assert.deepEqual(r, { n: 201, last: 'h199', without: false, shown: true, same: true, none: 0, again: 201, hidden: true });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('notes open in two windows keep what each wrote', async () => {
  const b = await launch();
  try {
    const one = await b.open('sidepanel.html');
    const two = await b.open('sidepanel.html');
    for (const pg of [one, two]) await pg.evaluate(() => { const p = window.__panel; if (!p.notesOpen) p.toggleNotes(); });
    await wait(one, 300);
    const type = (pg, text) => pg.evaluate((t) => { const cm = window.__panel.cmEditor; for (const c of t) cm.replaceRange(c, { line: cm.lastLine() }); }, text);
    await type(one, 'first ');
    await wait(one, 300);
    await type(two, 'second ');
    await wait(two, 300);
    await type(one, 'third');
    await wait(one, 300);
    const read = (pg) => pg.evaluate(() => window.__panel.cmEditor.getValue());
    const stored = await one.evaluate(async () => (await chrome.storage.local.get('yavarNotes')).yavarNotes);
    assert.deepEqual([stored, await read(one), await read(two)], Array(3).fill('first second third'));
    // Cleared, then undone
    await one.evaluate(() => { const p = window.__panel; p.handleClearNotesClick(); p.handleClearNotesClick(); });
    await wait(one, 200);
    assert.equal(await read(two), '');
    await one.evaluate(() => document.getElementById('notification-undo').click());
    await wait(one, 200);
    assert.equal(await read(two), 'first second third');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the conversation and the message being written survive the panel closing', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await page.evaluate(async () => {
      const p = window.__panel;
      p.askInPanel = async (prompt) => `**Answer** to ${prompt}`;
      await p.askInThread({ title: 'Yavar', label: 'What is it?', prompt: 'What is it?' });
      p.addComposerItem({ kind: 'file', label: 'a.txt', filename: 'a.txt', content: 'hello', what: 'a file' });
      p.fillComposer('half a thought');
    });
    await wait(page, 700);
    await page.reload();
    await page.waitForFunction(() => window.__panel?._threadRestored);
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const seen = { q: document.querySelector('.thread-q').textContent, a: document.querySelector('.answer-body').innerHTML.includes('<strong>Answer</strong>'),
        draft: p.threadInput.value, items: p.composerItems.map(i => i.label) };
      // The next question carries the conversation to the new chat
      p.askInPanel = async (prompt, o) => { window.__sent = o.attachments.map(a => a.filename); return 'ok'; };
      await p.askInThread({ title: 'Yavar', label: 'And then?', prompt: 'And then?' });
      return { ...seen, sent: window.__sent };
    });
    assert.deepEqual(r, { q: 'What is it?', a: true, draft: 'half a thought', items: ['a.txt'], sent: ['conversation-so-far.md'] });
    // A question still waiting is kept too; a new conversation leaves nothing behind
    await page.evaluate(() => { const p = window.__panel; p.askInPanel = () => new Promise(() => {}); p.askInThread({ label: 'Slow one', prompt: 'x' }); });
    await wait(page, 200);
    await page.reload();
    await page.waitForFunction(() => window.__panel?._threadRestored);
    assert.match(await page.evaluate(() => document.getElementById('thread-body').textContent), /Slow one.*closed before this answer/s);
    await page.evaluate(async () => { const p = window.__panel; p.composerItems = []; p.threadInput.value = ''; await p.newConversation(); });
    await wait(page, 600);
    assert.deepEqual(await page.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter(k => k.startsWith('thread:'))), []);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('two folders with the same name keep their own progress, and Edit finds the right one', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const b64 = (t) => Buffer.from(t).toString('base64');
    // Two folders called "app", inside different ones
    const r = await page.evaluate(async (text) => {
      const p = window.__panel;
      const root = await navigator.storage.getDirectory();
      const make = async (parent) => {
        const dir = await (await root.getDirectoryHandle(parent, { create: true })).getDirectoryHandle('app', { create: true });
        const w = await (await dir.getFileHandle('a.js', { create: true })).createWritable();
        await w.write(`// ${parent}`); await w.close();
        return dir;
      };
      const [x, y] = [await make('x'), await make('y')];
      await p.openLocalFolder({ handle: x });
      const first = p.repoTree.repo;
      await p.markRead(['a.js']);
      await p.openLocalFolder({ handle: y });
      const second = { name: p.repoTree.repo, read: [...p.readMarks] };
      await p.openLocalFolder({ handle: x });
      const { folderById } = await import(chrome.runtime.getURL('src/utils/folders.js'));
      const at = async (id) => (await (await (await folderById(id)).getFileHandle('a.js')).getFile()).text();
      return { first, second, back: [p.repoTree.repo, ...p.readMarks], files: [await at('app'), await at('app (2)')] };
    }, b64(''));
    assert.deepEqual(r, { first: 'app', second: { name: 'app (2)', read: [] }, back: ['app', 'a.js'], files: ['// x', '// y'] });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('stopped before the chat is ready, a question is never sent', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      window.__posted = [];
      p.chatNavigating();   // the chat is still loading
      p.aiFrame.contentWindow.postMessage = () => {};
      const asked = p.askInThread({ title: 'Yavar', label: 'secret', prompt: 'secret' });
      await new Promise(x => setTimeout(x, 200));
      p.stopThread();
      const t = Date.now();
      await asked;
      const took = Date.now() - t;
      const real = p.postToChat.bind(p);
      p.postToChat = (m) => { window.__posted.push(m.action); real(m); };
      p.onBridgeReady();
      await new Promise(x => setTimeout(x, 1500));
      return { took: took < 500, busy: p.threadBusy(), status: document.querySelector('.answer-status').textContent,
        sent: window.__posted.filter(a => /SUBMIT|WATCH_FOR/.test(a)), queued: (p._chatQueue || []).length };
    });
    assert.deepEqual(r, { took: true, busy: false, status: 'Stopped', sent: [], queued: 0 });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test("a chat that doesn't open says so within seconds", async () => {
  const b = await launch();
  try {
    await b.ctx.route(/^https:/, (r) => r.abort());   // offline, so the real site can't answer first
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      p.chatNavigating();
      p._frameLoadedAt = Date.now();   // its page loaded, without Yavar's script
      const t = Date.now();
      await p.askInThread({ title: 'Yavar', label: 'q', prompt: 'q' });
      return { s: (Date.now() - t) / 1000, status: document.querySelector('.answer-status').textContent };
    });
    assert.ok(r.s < 10, `took ${r.s} s`);
    assert.match(r.status, /didn't open here/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test("a project's files go to another AI only after a yes, asked once", async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', [['a.js', Buffer.from('let a;').toString('base64')]]);
    const run = (answer) => page.evaluate(async (answer) => {
      const p = window.__panel;
      const asked = [];
      p.captureLastAnswerText = async () => '';
      p.loadCurrentAI = () => {};
      p.askInPanel = async () => { asked.push(p.getCurrentModel().name); return 'not json'; };
      p.walkPanel.classList.remove('hidden');
      p.walkBody.innerHTML = '<div class="sheet-live"></div>';
      const done = p.askForJson('x', { parse: () => null, live: p.walkBody, topic: 'read:local/shop' });
      let text = '';
      for (let t = 0; t < 60; t++) {
        const btn = p.walkBody.querySelector(`[data-elsewhere="${answer}"]`);
        if (btn) { text = p.walkBody.textContent; btn.click(); break; }
        await new Promise(x => setTimeout(x, 100));
      }
      await done.catch(() => {});
      return { asked, text };
    }, answer);
    const home = await page.evaluate(() => window.__panel.getCurrentModel().name);
    const no = await run('no');
    assert.deepEqual(no.asked, [home, home]);
    assert.match(no.text, /project files in this request would go there too/);
    const yes = await run('yes');
    assert.equal(yes.asked.length, 3);
    assert.notEqual(yes.asked[2], home);
    const later = await run('yes');
    assert.equal(later.text, '');   // not asked again for this project
    assert.equal(later.asked.length, 3);
    assert.equal(await page.evaluate(() => window.__panel.sendsElsewhere('local/other')), false);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
