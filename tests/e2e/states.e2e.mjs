// Nothing to show is never a dead end: a list that failed, or matched
// nothing, says so and carries the way on. Settings opens where it was meant.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, wait } from './harness.mjs';

test('files that fail to load can be tried again, or a token added', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await page.evaluate(async () => {
      const p = window.__panel;
      let n = 0;
      p.ensureRepoTree = async () => {
        if (++n === 1) throw new Error('GitHub rate limit hit (60/hr without a token), add a free token in Settings → Data & access');
        p.repoTree = { source: 'github', owner: 'o', repo: 'r', ref: 'HEAD', root: { children: { 'a.js': { name: 'a.js', path: 'a.js', type: 'blob' } } }, fileSet: new Set(['a.js']), sizes: new Map([['a.js', 40]]), searchIndex: [['a.js', 'a.js', 'a.js']] };
        return true;
      };
      await p.openPicker('repo');
    });
    const buttons = () => page.locator('#picker-list .state-btn').allInnerTexts();
    assert.deepEqual(await buttons(), ['Try again', 'Add a GitHub token']);
    await page.getByRole('button', { name: 'Try again' }).click();
    await wait(page, 200);
    assert.ok(await page.locator('#picker-list .pk-file').count() > 0);
    await page.fill('#picker-search', 'zzz');
    await wait(page, 200);
    assert.deepEqual(await buttons(), ['Search inside the files', 'Clear the search']);
    await page.getByRole('button', { name: 'Clear the search' }).click();
    assert.ok(await page.locator('#picker-list .pk-file').count() > 0);
    assert.equal(await page.inputValue('#picker-search'), '');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a search of saved answers with no match can be cleared', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await page.evaluate(async () => {
      await window.__panel.setHistory([{ id: 'a', ts: 1, answer: 'router' }]);
      window.__panel.openLibrary('answers');
    });
    await page.fill('#history-search', '<b>zzz');
    assert.match(await page.locator('#history-list .state').innerText(), /No saved answers match “<b>zzz”/);
    await page.getByRole('button', { name: 'Clear the search' }).click();
    await wait(page, 100);
    assert.equal(await page.locator('.history-item').count(), 1);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('"Models and APIs" opens Settings at Models, in one tab', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const settings = () => b.ctx.pages().filter(p => p.url().includes('options.html'));
    await page.evaluate(() => window.__panel.runTool('manage_models'));
    await wait(page, 800);
    assert.match(settings()[0].url(), /#models$/);
    assert.equal(await settings()[0].locator('#page-models').isVisible(), true);
    assert.equal(await settings()[0].locator('#page-general').isVisible(), false);
    await page.evaluate(() => window.__panel.openSettings('data'));
    await wait(page, 800);
    assert.equal(settings().length, 1);
    assert.equal(await settings()[0].locator('#github-token').isVisible(), true);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
