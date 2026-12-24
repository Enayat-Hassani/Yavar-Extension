// Only what's used is loaded, and nothing typed is lost to a closing tab.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, wait } from './harness.mjs';

test('the code editor loads when the notes open, not with the panel', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const before = typeof window.CodeMirror;
      // An answer kept while the notes are closed needs no editor
      await p.appendToNotes({ ts: 1, platform: 'ChatGPT', answer: 'kept' });
      const added = typeof window.CodeMirror;
      p.toggleNotes();
      await p._notesTurn;
      return { before, added, open: typeof window.CodeMirror, text: p.cmEditor.getValue().includes('kept'), focus: !!document.activeElement.closest('#notes-panel') };
    });
    assert.deepEqual(r, { before: 'undefined', added: 'undefined', open: 'function', text: true, focus: true });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a prompt edited just before Settings closes is saved', async () => {
  const b = await launch();
  try {
    const page = await b.open('options.html#prompts');
    const panel = await b.open('sidepanel.html');
    await page.bringToFront();
    const id = await page.evaluate(() => {
      const box = document.querySelector('[data-review]');
      box.value = 'My own words';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      return box.dataset.review;
    });
    await page.close({ runBeforeUnload: true });
    await wait(panel, 300);
    assert.equal(await panel.evaluate(async (id) => (await chrome.storage.sync.get('review')).review?.[id], id), 'My own words');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
