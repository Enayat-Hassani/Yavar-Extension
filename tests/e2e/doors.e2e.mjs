// Who may speak to your AI, and where your words may go.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, wait } from './harness.mjs';
import { fakeChat } from './fakechat.mjs';

test("a page's script can't press Yavar's menu for you", async () => {
  const b = await launch();
  try {
    await b.ctx.route('https://example.org/**', (r) => r.fulfill({ contentType: 'text/html', body: '<p id="a" style="margin:200px">some words</p>' }));
    const sw = b.ctx.serviceWorkers()[0];
    // (A real press also opens the panel, which takes the prompt at once)
    await sw.evaluate(() => { self.seen = ''; chrome.storage.session.onChanged.addListener((c) => { self.seen = c.pendingAutoSubmit?.newValue || self.seen; }); });
    const pending = () => sw.evaluate(() => self.seen);
    const tab = await b.ctx.newPage();
    await tab.goto('https://example.org/');
    await wait(tab, 300);
    await tab.locator('#a').click({ clickCount: 3 });
    await wait(tab, 300);
    const button = '#yavar-floating-menu [data-template-id="explain"]';
    await tab.evaluate((s) => document.querySelector(s).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), button);
    await wait(tab, 400);
    assert.equal(await pending(), '');
    await tab.locator(button).click();
    await wait(tab, 400);
    assert.match(await pending(), /some words/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a chat frame that moved to another site is never given a question', async () => {
  const b = await launch();
  try {
    await fakeChat(b.ctx);
    await b.ctx.route('https://example.org/**', (r) => r.fulfill({ contentType: 'text/html',
      body: '<body><script>window.heard = []; addEventListener("message", (e) => heard.push(e.data.action)); parent.postMessage({ action: "BRIDGE_READY" }, "*");</script>' }));
    const page = await b.open('sidepanel.html');
    await page.waitForFunction(() => window.__panel._bridgeReady);
    const frame = page.frames().find(f => f.url().startsWith('https://chatgpt.com'));
    await frame.evaluate(() => { location.href = 'https://example.org/'; }).catch(() => {});
    await wait(page, 1500);
    const status = await page.evaluate(async () => {
      const p = window.__panel;
      p.postToChat({ action: 'AUTO_SUBMIT_PROMPT', prompt: 'secret' });
      p.deliver({ action: 'AUTO_SUBMIT_PROMPT', prompt: 'secret' });
      return p._bridgeReady;
    });
    await wait(page, 500);
    const moved = page.frames().find(f => f.url().startsWith('https://example.org'));
    assert.equal(status, false);
    assert.deepEqual((await moved.evaluate(() => window.heard)).filter(a => a !== 'BRIDGE_PING'), []);
  } finally { await b.close(); }
});

test('the menu can be switched off for one site from the menu, a local app by its port', async () => {
  const b = await launch();
  try {
    await b.ctx.route(/^http:/, (r) => r.fulfill({ contentType: 'text/html', body: '<p id="a" style="margin:200px">some words</p>' }));
    const sw = b.ctx.serviceWorkers()[0];
    const sites = () => sw.evaluate(async () => (await chrome.storage.sync.get('settings')).settings?.disabledSites);
    const shows = async (tab) => {
      await tab.mouse.click(5, 5);
      await wait(tab, 100);
      await tab.locator('#a').click({ clickCount: 3 });
      await wait(tab, 200);
      return tab.evaluate(() => document.getElementById('yavar-floating-menu')?.style.display === 'block');
    };
    const tab = await b.ctx.newPage();
    await tab.goto('http://localhost:8000/');
    await wait(tab, 300);
    assert.equal(await shows(tab), true);
    await tab.click('[data-yavar-more]');
    assert.equal((await tab.textContent('[data-yavar-off]')).trim(), 'Hide on localhost:8000');
    await tab.click('[data-yavar-off]');
    await tab.waitForSelector('#yavar-menu-note');
    assert.deepEqual(await sites(), ['localhost:8000']);
    assert.equal(await shows(tab), false);
    // The same app by its other name, but not the one beside it
    await tab.goto('http://127.0.0.1:8000/');
    await wait(tab, 300);
    assert.equal(await shows(tab), false);
    await tab.goto('http://localhost:3000/');
    await wait(tab, 300);
    assert.equal(await shows(tab), true);
    await tab.click('[data-yavar-more]');
    await tab.click('[data-yavar-off]');
    await tab.click('#yavar-menu-note button');
    await wait(tab, 200);
    assert.deepEqual(await sites(), ['localhost:8000']);
    assert.equal(await shows(tab), true);
    // Settings keeps the port too
    const options = await b.open('options.html');
    await options.fill('#disabled-site', 'http://localhost:5173/app');
    await options.click('#add-site-btn');
    await wait(options, 200);
    assert.deepEqual(await sites(), ['localhost:8000', 'localhost:5173']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
