// The Library: saved answers and notes in one sheet, one entry in ⋯, and one
// export that holds both. Settings: the prompts a review asks, and Labs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, wait } from './harness.mjs';

test('saved answers and notes are one Library with two tabs, exported together', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html', { height: 700 });
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const shown = (el) => !el.classList.contains('hidden');
      const pause = (ms) => new Promise(x => setTimeout(x, ms));
      await p.addHistoryEntry({ id: 'h1', ts: Date.now(), platform: 'ChatGPT', url: '', prompt: 'What is a closure?', answer: 'A function with its scope.' });
      document.getElementById('app-more').click();
      const menu = [...document.querySelectorAll('#tool-menu-list .lens-item')].map(x => x.dataset.tool);
      document.querySelector('#tool-menu-list [data-tool="library"]').click();
      await pause(200);
      const opened = shown(p.historyPanel) ? 'answers' : 'notes';
      document.querySelector('#history-panel [data-lib="notes"]').click();
      await pause(200);
      const onNotes = [shown(p.historyPanel), shown(p.notesPanel)];
      p.cmEditor.setValue('Closures keep scope.');
      await pause(600);
      document.querySelector('#notes-panel [data-lib="answers"]').click();
      await pause(200);
      let file = '';
      p.downloadText = (name, text) => { file = `${name}\n${text}`; };
      await p.exportHistory();
      return { menu, opened, onNotes, back: [shown(p.historyPanel), shown(p.notesPanel)], file };
    });
    assert.ok(r.menu.includes('library') && !r.menu.includes('history') && !r.menu.includes('notes'), r.menu.join(', '));
    assert.equal(r.opened, 'answers');
    assert.deepEqual(r.onNotes, [false, true]);
    assert.deepEqual(r.back, [true, false]);
    assert.match(r.file, /^yavar-library-[\d-]+\.md\n# Yavar Library/);
    assert.match(r.file, /\*\*Prompt:\*\*\n\nWhat is a closure\?/);
    assert.match(r.file, /# Notes\n\nClosures keep scope\.\n$/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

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
      await add('once open');
      const open = await stored();
      // Closed and opened at once: nothing half-read is saved
      p.toggleNotes(); p.toggleNotes(); p.toggleNotes();
      await new Promise(x => setTimeout(x, 300));
      return { closed, opening, open, after: await stored() };
    });
    for (const t of ['My old notes', 'closed one', 'closed two']) assert.ok(r.closed?.includes(t), t);
    for (const t of ['My old notes', 'closed two', 'while opening']) assert.ok(r.opening?.includes(t), t);
    for (const t of ['My old notes', 'while opening', 'typed', 'once open']) assert.ok(r.open?.includes(t), t);
    assert.equal(r.after, r.open);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('notes that cannot be read or saved say so, and are not reported as added', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const area = chrome.storage.local;
      await area.set({ yavarNotes: 'My old notes' });
      await p.addHistoryEntry({ id: 'h1', ts: 1, platform: 'ChatGPT', answer: 'new' });
      const said = async () => { await p.insertHistoryToNotes('h1'); return p.notificationText.textContent; };
      const { get, set } = area;
      area.get = async () => { throw new Error('broken'); };
      const unread = await said();
      area.get = get;
      area.set = async () => { throw new Error('quota'); };
      const unsaved = await said();
      area.set = set;
      const kept = (await area.get('yavarNotes')).yavarNotes;
      return { unread, unsaved, kept, added: await said() };
    });
    assert.match(r.unread, /couldn't be read, so nothing was added/);
    assert.match(r.unsaved, /weren't saved: quota/);
    assert.equal(r.kept, 'My old notes');
    assert.match(r.added, /Added to notes/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a review prompt edited in Settings is kept alone, and can be reset', async () => {
  const b = await launch();
  try {
    const page = await b.open('options.html#prompts', { width: 900, height: 800 });
    await wait(page, 800);
    const names = await page.locator('#review-steps .coach-step-name').allInnerTexts();
    assert.deepEqual(names, ['Explain', 'Overview', 'Syntax', 'Syntax across the project', 'Line by line', 'Find bugs', 'Improve it', 'How to test it']);
    await page.locator('[data-review="bugs"]').fill('Only security problems, please.');
    await wait(page, 700);
    const saved = await page.evaluate(async () => (await chrome.storage.sync.get('review')).review);
    assert.deepEqual(saved, { bugs: 'Only security problems, please.' });
    await page.locator('[data-reset-review="bugs"]').click();
    await wait(page, 700);
    assert.deepEqual(await page.evaluate(async () => (await chrome.storage.sync.get('review')).review), {});
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('an Ideas round edited in Settings is kept alone, can be reset, and keeps {{text}} when you answer it', async () => {
  const b = await launch();
  try {
    const page = await b.open('options.html#prompts', { width: 900, height: 800 });
    await wait(page, 800);
    const names = (await page.locator('#ideas-steps .coach-step-name').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
    assert.deepEqual(names, ['1. Scan', '2. Diverge runs on its own', '3. Critique', '4. Deepen runs on its own']);
    const stored = () => page.evaluate(async () => (await chrome.storage.sync.get('ideas')).ideas);
    // A round you answer without {{text}} is refused, and nothing is saved
    await page.locator('[data-idea="critique"]').fill('Develop these, whatever they are.');
    await wait(page, 700);
    assert.equal(await page.locator('#ideas-steps .coach-step-error').nth(2).isVisible(), true);
    assert.equal(await stored(), undefined);
    await page.locator('[data-idea="critique"]').fill('Develop these: {{text}}. Be brief.');
    // A round that runs on its own needs no {{text}}
    await page.locator('[data-idea="diverge"]').fill('Two ideas.');
    await wait(page, 700);
    assert.deepEqual(await stored(), { prompts: { critique: 'Develop these: {{text}}. Be brief.', diverge: 'Two ideas.' }, second: 'auto' });
    await page.locator('[data-reset-idea="diverge"]').click();
    await wait(page, 700);
    assert.deepEqual(await stored(), { prompts: { critique: 'Develop these: {{text}}. Be brief.' }, second: 'auto' });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the extras live on the Labs page, off until turned on', async () => {
  const b = await launch();
  try {
    const page = await b.open('options.html#labs', { width: 900, height: 800 });
    await wait(page, 600);
    assert.deepEqual(await page.locator('#page-labs h2').allInnerTexts(), ['IELTS coach', 'Morfia']);
    assert.equal(await page.locator('#setting-ielts-coach').isChecked(), false);
    assert.equal(await page.locator('#setting-morfia').isChecked(), false);
    const general = await page.evaluate(() => [...document.querySelectorAll('#page-general h2')].map(h => h.textContent));
    assert.ok(!general.includes('Morfia') && !general.includes('IELTS coach'), general.join(', '));
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a backup brings answers, notes and settings back, beside what is here', async () => {
  const b = await launch();
  try {
    const page = await b.open('options.html#data', { width: 800, height: 700 });
    await page.evaluate(() => chrome.storage.local.set({ yavarHistory: [{ id: 'a', ts: 1, answer: 'kept' }], yavarNotes: 'my notes', githubToken: 'secret-token' }));
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Back up everything' }).click()]);
    const text = readFileSync(await file.path(), 'utf8');
    assert.match(file.suggestedFilename(), /^yavar-backup-/);
    assert.ok(!text.includes('secret-token'));

    const panel = await b.open('sidepanel.html');
    await panel.evaluate(async () => {
      const p = window.__panel;
      await p.setHistory([{ id: 'n', ts: 2, answer: 'newer' }]);
      p.openLibrary('notes');
      await new Promise(r => setTimeout(r, 300));
      p.cmEditor.setValue('written since');
      await p.saveNotes();
    });
    const restore = () => page.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    // The page is behind the panel's tab, where Chrome slows timers: wait for the words
    const says = (words) => page.waitForFunction((w) => document.getElementById('toast').textContent.includes(w), words, { polling: 100, timeout: 8000 });
    await restore();
    await says('Restored 1 answer and your notes');
    await wait(panel, 100);
    const r = await panel.evaluate(async () => ({ ids: (await window.__panel.getHistory()).map(e => e.id), notes: window.__panel.cmEditor.getValue() }));
    assert.deepEqual(r, { ids: ['n', 'a'], notes: 'written since\n\n---\n\nmy notes' });
    await restore();
    await says('already here');
    await page.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
    await says("isn't a Yavar backup");
    b.errors.length = 0;   // the bad file is logged, as it should be
  } finally { await b.close(); }
});
