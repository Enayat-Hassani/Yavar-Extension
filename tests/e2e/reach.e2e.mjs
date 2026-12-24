// Yavar without a mouse and in both themes: menus by arrow keys, focus kept
// in an open sheet and given back, text that can be read, targets that can be hit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, wait } from './harness.mjs';

const focused = (page) => page.evaluate(() => document.activeElement.dataset?.tool || document.activeElement.id || document.activeElement.tagName);

test('a menu opens on its first item, is walked with the arrows, and Esc gives the focus back', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await page.focus('#app-model');
    await page.keyboard.press('Enter');
    const items = await page.$$eval('#tool-menu button', els => els.map(e => e.dataset.tool));
    assert.equal(await focused(page), items[0]);
    assert.equal(await page.getAttribute('#app-model', 'aria-expanded'), 'true');
    await page.keyboard.press('ArrowDown');
    assert.equal(await focused(page), items[1]);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    assert.equal(await focused(page), items.at(-1));
    await page.keyboard.press('Home');
    assert.equal(await focused(page), items[0]);
    await page.keyboard.press('Escape');
    assert.equal(await focused(page), 'app-model');
    assert.equal(await page.getAttribute('#app-model', 'aria-expanded'), 'false');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('an open sheet keeps the keyboard, and closing it gives it back', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await wait(page, 200);
    await page.focus('#app-more');
    await page.keyboard.press('Enter');
    await page.click('[data-tool="library"]');
    await wait(page, 400);
    for (let k = 0; k < 14; k++) {
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => !!document.activeElement.closest('#app-view')), false);
    }
    assert.equal(await page.evaluate(() => document.getElementById('app-view').inert), true);
    await page.focus('#history-search');
    await page.keyboard.press('Escape');
    await wait(page, 100);
    assert.equal(await page.evaluate(() => document.getElementById('app-view').inert), false);
    assert.notEqual(await focused(page), 'BODY');
    // A sheet with nothing focused in it takes the focus, so its keys work at once
    await page.evaluate(() => window.__panel.showFolderChoice());
    await wait(page, 100);
    assert.equal(await page.evaluate(() => !!document.activeElement.closest('#walk-panel')), true);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

// Text under 4.5:1 and controls under 24 px, among what shows
function measure() {
  const px = (c) => { const x = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 1, 1); const d = x.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, z) => [0, 1, 2].map(i => a[i] * a[3] + z[i] * (1 - a[3])).concat(1);
  const lum = (c) => { const f = c.slice(0, 3).map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const behind = (e) => {
    const layers = [];
    for (let n = e; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage.includes('gradient')) return null;   // no one colour to compare with
      const c = px(s.backgroundColor);
      if (c[3]) layers.push(c);
      if (c[3] === 1) break;
    }
    return layers.reverse().reduce((r, c) => over(c, r), [255, 255, 255, 1]);
  };
  const out = [];
  for (const e of document.querySelectorAll('body *')) {
    const r = e.getBoundingClientRect();
    if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || r.width < 2 || r.bottom < 0 || r.top > innerHeight || e.closest('[inert], [aria-hidden="true"], :disabled')) continue;
    const name = `${e.id || e.className?.baseVal || e.className || e.tagName} "${e.textContent.trim().slice(0, 24)}"`;
    if ([...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) {
      const bg = behind(e);
      if (bg) {
        const [a, z] = [lum(over(px(getComputedStyle(e).color), bg)), lum(bg)];
        const ratio = (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05);
        if (ratio < 4.5) out.push(`${name}: contrast ${ratio.toFixed(2)}`);
      }
    }
    if (e.matches('button') && (Math.round(r.height) < 24 || Math.round(r.width) < 24)) out.push(`${name}: ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  return [...new Set(out)];
}

for (const theme of ['light', 'dark']) {
  test(`text can be read and controls can be hit, ${theme}`, async () => {
    const b = await launch();
    try {
      const page = await b.open('sidepanel.html');
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const bad = {};
      const see = async (name) => { await wait(page, 250); const found = await page.evaluate(measure); if (found.length) bad[name] = found; };
      await see('start');
      for (const id of ['app-model', 'app-more', 'composer-add']) { await page.click(`#${id}`); await see(id); await page.keyboard.press('Escape'); }
      await page.evaluate(() => {
        const p = window.__panel;
        p.updateTabContext = async () => {};
        p.openThread({ title: 'Yavar' });
        p.addThreadQuestion('Why?', [{ label: 'a.js' }]);
        const card = p.answerCard(p.threadBody, { title: 'ChatGPT', saveAs: { prompt: 'q' }, onRetry() {} });
        card.done('See `a.js` and [a link](https://x.org).\n\n```js\n// a comment\nconst a = "b" + 1;\nfunction f() { return a; }\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |');
        p.answerCard(p.threadBody, { title: 'ChatGPT', onRetry() {} }).fail('no reply from the AI');
        p.addComposerItem({ kind: 'selection', label: 'code', filename: 's.txt', content: 'const a = 1;\nreturn a;', what: 'text' });
      });
      await see('conversation');
      await page.evaluate(async () => {
        const p = window.__panel;
        await p.setHistory([{ id: 'a', ts: 1, platform: 'ChatGPT', topic: 'o/r', prompt: 'q', answer: 'word '.repeat(200) }]);
        p.openLibrary('answers');
        p.showNotification('Answer deleted', { undo() {} });
      });
      await see('library');
      await page.evaluate(async () => {
        const p = window.__panel;
        p.hideNotification();
        p.historyPanel.classList.add('hidden');
        p.repoTree = { source: 'github', owner: 'o', repo: 'r', ref: 'HEAD', items: [], fileSet: new Set(['a.js', 'b.js']) };
        p.openRepoFile = async () => {};
        p.fetchRepoFilesMany = async () => [];
        p.journey = { summary: 'What it is.', path: [{ file: 'a.js', why: 'first' }, { file: 'b.js', why: 'then' }], parts: [{ name: 'Core', role: 'does it', files: ['a.js'] }], done: ['a.js'] };
        p.walkPanel.classList.remove('hidden');
        p.showJourneyMap();
      });
      await see('map');
      await page.evaluate(async () => {
        const p = window.__panel;
        p.walkView = 'file';
        p.walk = { path: 'a.js', range: { start: 1, end: 9 }, total: 9, summary: 'Sum.', blocks: [{ start: 1, end: 4, title: 'One', explain: 'It does **this**.' }, { start: 5, end: 9, title: 'Two', explain: 'b' }], current: 0, typed: {}, notes: {} };
        await p.renderWalk();
      });
      await see('walk');
      assert.deepEqual(bad, {});
      const options = await b.open('options.html', { width: 900, height: 2800 });
      await options.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      for (const hash of ['general', 'models', 'prompts', 'data', 'labs']) {
        await options.evaluate((h) => { location.hash = h; }, hash);
        await wait(options, 300);
        assert.deepEqual(await options.evaluate(measure), [], `Settings, ${hash}`);
      }
      assert.deepEqual(b.errors, []);
    } finally { await b.close(); }
  });
}

test('a message shown over a sheet stays clear of the message box once the sheet closes', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await page.evaluate(() => { const p = window.__panel; p.openLibrary('answers'); p.showNotification('Deleted', { undo() {} }); });
    await wait(page, 400);
    await page.focus('#history-search');
    await page.keyboard.press('Escape');
    await wait(page, 400);
    assert.equal(await page.evaluate(() => {
      const bar = window.__panel.notificationBar.getBoundingClientRect();
      return bar.height > 0 && bar.bottom <= document.querySelector('.composer').getBoundingClientRect().top;
    }), true);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
