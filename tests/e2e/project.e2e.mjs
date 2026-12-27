// One way into a project: its reading map and its changes are two sides of it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, wait, makeRepo, filesOf, openFolder, stubChat } from './harness.mjs';

const FILES = { 'README.md': '# Shop\n', 'src/cart.js': 'export const total = 1;\n' };
const REPLY = '```json\n{"summary":"A shop.","parts":[],"path":[{"file":"src/cart.js","why":"the total"},{"file":"README.md","why":"the aim"}]}\n```';

const showing = (page) => page.evaluate(() => ({
  tab: document.querySelector('#walk-tabs:not([hidden]) [aria-selected="true"]')?.textContent || null,
  sub: document.getElementById('walk-sub').textContent
}));

test('a project opens without asking anything, says what it would send, and keeps both sides one click apart', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    assert.equal(await page.evaluate(() => document.querySelectorAll('[data-home="read_folder"]').length), 1);
    await openFolder(page, 'shop', filesOf(makeRepo(FILES, { 'src/cart.js': 'export const total = 2;\n' })));
    await stubChat(page, () => 'ok');
    await page.evaluate(async (reply) => {
      const p = window.__panel;
      window.__asked = 0;
      p.askForJson = async (prompt, o) => { window.__asked++; return { value: o.parse(reply), text: reply, tried: 'ChatGPT' }; };
      p.walkPanel.classList.remove('hidden');
      await p.showProject('map');
    }, REPLY);
    assert.deepEqual(await showing(page), { tab: 'Reading', sub: 'shop' });
    assert.equal(await page.evaluate(() => window.__asked), 0);
    assert.match(await page.textContent('.jr-sends'), /Sends 2 files to ChatGPT.*README\.md.*src\/cart\.js/);
    // The keyboard goes along the tabs
    await page.focus('#walk-tabs [aria-selected="true"]');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[data-wk="review"][data-base="head"]');
    assert.equal((await showing(page)).tab, 'Changes');
    await page.click('[data-project="map"]');
    await page.click('[data-wk="journey-create"]');
    await page.waitForSelector('.jr-path');
    assert.equal(await page.evaluate(() => window.__asked), 1);
    // The folder list isn't one of the project's sides
    await page.click('[data-wk="folders"]');
    await wait(page, 200);
    assert.equal((await showing(page)).tab, null);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('an overview that arrives after another project was opened stays with its own', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(FILES, {})));
    await page.evaluate(() => {
      const p = window.__panel;
      p.askForJson = (prompt, o) => new Promise(r => { window.__reply = (text) => r({ value: o.parse(text), text, tried: 'ChatGPT' }); });
      p.walkPanel.classList.remove('hidden');
      p.createJourney();
    });
    await page.waitForFunction(() => window.__reply);
    await openFolder(page, 'blog', filesOf(makeRepo({ 'README.md': '# Blog\n' }, {})));
    const r = await page.evaluate(async (reply) => {
      const p = window.__panel;
      await p.showProject('map');
      window.__reply(reply);
      for (let t = 0; t < 40 && p._journeyPending; t++) await new Promise(x => setTimeout(x, 50));
      const all = await chrome.storage.local.get(null);
      return { shop: all['journey:local/shop']?.summary, blog: all['journey:local/blog'] || null, begin: !!document.querySelector('.jr-begin') };
    }, REPLY);
    assert.deepEqual(r, { shop: 'A shop.', blog: null, begin: true });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test("a folder's git-ignored files stay out, and one git follows all the same opens from Changes", async () => {
  const dir = makeRepo({ '.gitignore': 'generated/\n*.log\n', 'src/app.js': 'export const pay = 1;\n' },
    { 'generated/client.js': 'paymentToken\n', 'debug.log': 'paymentToken\n' });
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'app', filesOf(dir));
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const { searchFiles } = await import('/src/utils/search.js');
      return { tree: [...p.repoTree.fileSet].sort(), hits: searchFiles(await p.projectText(), 'where is paymentToken').map(h => h.path),
        followed: !!await p.fileOutsideTree('generated/client.js'), secret: !!await p.fileOutsideTree('.npmrc') };
    });
    assert.deepEqual(r, { tree: ['.gitignore', 'src/app.js'], hits: [], followed: true, secret: false });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('opening another file while a walk is being made stops that one and walks the new file', async () => {
  const dir = makeRepo({ 'src/app.js': 'export const a = 1;\n', 'src/b.js': 'export const b = 2;\n' }, {});
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'app', filesOf(dir));
    const r = await page.evaluate(async () => {
      const p = window.__panel, asked = [];
      p.showReaderTab = async () => {};
      p.askInPanel = async (prompt) => {
        const first = /src\/app\.js/.test(prompt);
        asked.push(first ? 'app' : 'b');
        p.armStop();
        if (first) return p.untilStopped(new Promise(() => {}));
        return '{"summary":"S","blocks":[{"start":1,"end":1,"title":"T","explain":"E"}]}';
      };
      p.startWalk('src/app.js');
      await new Promise(r => setTimeout(r, 400));
      await p.startWalk('src/b.js');
      return { asked: [...new Set(asked)], path: p.walk.path, blocks: p.walk.blocks?.length, title: p.walkPanel.textContent.includes('b.js'), note: p.notificationText.textContent, pending: p._walkPending };
    });
    assert.deepEqual(r, { asked: ['app', 'b'], path: 'src/b.js', blocks: 1, title: true, note: 'Stopped working on app.js. Open it again when you want it', pending: false });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
