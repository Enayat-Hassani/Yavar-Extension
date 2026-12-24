// The steps repeated all day: asking on, asking again, starting over.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './harness.mjs';
import { fakeChat } from './fakechat.mjs';

const start = async (how) => {
  const b = await launch();
  const chat = await fakeChat(b.ctx, how);
  const page = await b.open('sidepanel.html');
  return { b, chat, page };
};
const idle = (page) => page.waitForFunction(() => !window.__panel.threadBusy() && !window.__panel._next, null, { polling: 100 });

test('a follow-up written during an answer waits for it, and can be taken back', async () => {
  const { b, chat, page } = await start({ think: 2500 });
  try {
    await page.fill('#thread-input', 'one');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__panel.threadBusy());
    await page.keyboard.press('Enter');   // an empty box: nothing is stopped
    assert.equal(await page.evaluate(() => window.__panel.threadBusy()), true);
    await page.fill('#thread-input', 'two');
    await page.keyboard.press('Enter');
    assert.equal(await page.isVisible('#composer-next'), true);
    await page.keyboard.press('Escape');  // takes the wait back, not the answer
    assert.equal(await page.isVisible('#composer-next'), false);
    assert.equal(await page.evaluate(() => window.__panel.threadBusy()), true);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.answer-card').length === 2, null, { polling: 100 });
    await idle(page);
    assert.deepEqual(chat.got, ['one', 'two']);
    assert.equal(await page.inputValue('#thread-input'), '');
    // After a failure the waiting message isn't sent, and isn't lost
    chat.mode = 'limit';
    await page.fill('#thread-input', 'three');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__panel.threadBusy());
    await page.fill('#thread-input', 'four');
    await page.keyboard.press('Enter');
    await idle(page);
    await page.waitForTimeout(300);
    assert.equal(chat.got.length, 3);
    assert.equal(await page.inputValue('#thread-input'), 'four');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('↑ brings the last question back with what was attached to it', async () => {
  const { b, page } = await start();
  try {
    await page.evaluate(() => {
      const p = window.__panel;
      p.addComposerItem({ kind: 'selection', label: 'selection', filename: 's.js', content: 'const a = 1;\nreturn a;', what: 'the code' });
      p.sendComposer('explain');
    });
    await page.waitForFunction(() => document.querySelector('.thread-q'));
    await idle(page);
    await page.focus('#thread-input');
    await page.keyboard.press('ArrowUp');
    // Its action was a tap, not typed: the code is back with its actions
    assert.deepEqual(await page.evaluate(() => ({ items: window.__panel.composerItems.map(i => i.label), text: window.__panel.threadInput.value,
      modes: document.querySelectorAll('.composer-mode').length > 0 })), { items: ['selection'], text: '', modes: true });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a conversation started over by mistake comes back, and goes on with what was said', async () => {
  const { b, chat, page } = await start();
  try {
    await page.fill('#thread-input', 'one');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__panel.threadTurns().length === 1, null, { polling: 100 });
    await idle(page);
    await page.click('#app-new');
    assert.equal(await page.evaluate(() => document.querySelectorAll('.thread-q').length), 0);
    await page.click('.notification-undo');
    const back = await page.evaluate(() => ({ q: document.querySelector('.thread-q').textContent, turns: window.__panel.threadTurns().length }));
    assert.deepEqual(back, { q: 'one', turns: 1 });
    await page.fill('#thread-input', 'two');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__panel.threadTurns().length === 2, null, { polling: 100 });
    assert.match(chat.got[1], /conversation-so-far\.md/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
