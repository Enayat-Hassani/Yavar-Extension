// Explain it first: with it on, a part of your own change waits for your
// sentence; the reply shows only what the sentence left out or got wrong.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, makeRepo, filesOf, openFolder, stubChat } from './harness.mjs';

const BEFORE = {
  'README.md': '# Shop\n',
  'src/cart.js': 'export function total(items) {\n  let sum = 0;\n  for (const i of items) sum += i.price;\n  return sum;\n}\n',
  'src/tax.js': 'export const RATE = 0.2;\n'
};
const AFTER = {
  'README.md': '# Shop with tax\n',
  'src/cart.js': 'export function total(items) {\n  let sum = 0;\n  // Quantity counts now\n  for (const i of items) sum += i.price * i.qty;\n  if (sum > 10) sum *= 1.2;\n  return Math.round(sum);\n}\n',
  'src/tax.js': 'export const RATE = 0.25;\n'
};
const GOOD = { matched: ['tax'], wrong: { quote: 'always', text: 'Tax is added only when the sum is over 10.', from: 5, to: 5 },
  missing: [{ text: 'Each price is multiplied by its `qty`.', from: 4, to: 4 }, { text: 'The total is rounded.', from: 6, to: 6 },
    { text: 'Fourth.', from: null, to: null }, { text: 'Fifth.', from: 6, to: 6 }] };

// Opens your uncommitted changes, through the switch under Changes. The chat
// answers window.__reply; window.__hold keeps it waiting until __release().
async function start(b, { on = true } = {}) {
  const page = await b.open('sidepanel.html');
  await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
  await stubChat(page, (label, prompt) => [...prompt.matchAll(/^### Part (\d+)/gm)].map(m => `### Part ${m[1]}\n- explained`).join('\n\n'));
  await page.evaluate((good) => {
    const p = window.__panel;
    window.__reply = '```json\n' + JSON.stringify(good) + '\n```';
    window.__checks = [];
    p.askInPanel = async (prompt, { topic }) => {
      window.__checks.push({ prompt, topic });
      p._panelAsk = true;
      p.armStop();
      try {
        if (window.__hold) await p.untilStopped(new Promise(r => { window.__release = r; }));
        return window.__reply;
      } finally { p._panelAsk = false; }
    };
  }, GOOD);
  await page.evaluate(async () => { await window.__panel.startReview(); await window.__panel.showChanges(); });
  if (on) await page.click('.rv-first');
  await page.click('[data-wk="review"][data-base="head"]');
  await page.waitForFunction(() => window.__panel.walk?.blocks && document.querySelector('.wk-code pre'));
  return page;
}
const go = (page, act) => page.click(`[data-wk="${act}"]`);
const asks = (page) => page.evaluate(() => window.__asks.length);

test('off by default: the first part is explained at once, with nothing to fill in', async () => {
  const b = await launch();
  try {
    const page = await start(b, { on: false });
    await page.waitForFunction(() => window.__asks.length === 1 && window.__panel.walk.notes[0]);
    assert.equal(await page.locator('.wk-first-field').count(), 0);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('your sentence is checked, wrong words are crossed out, and a point marks its lines', async () => {
  const b = await launch();
  try {
    const page = await start(b);
    assert.equal(await asks(page), 0);
    assert.equal(await page.locator('.wk-dock').isVisible(), false);
    // Before you try: the removed line is there, the comment is not
    const code = () => page.locator('.wk-code').innerText();
    assert.match(await code(), /sum \+= i\.price;/);
    assert.doesNotMatch(await code(), /Quantity counts/);
    await go(page, 'first-comments');
    await page.waitForFunction(() => /Quantity counts/.test(document.querySelector('.wk-code').innerText));

    await page.fill('.wk-first-field', 'It always adds tax <img src=x onerror="window.__hit=1">');
    await page.press('.wk-first-field', 'Enter');
    await page.waitForSelector('.wk-first-list');
    assert.equal(await page.locator('.wk-first-sent s').innerText(), 'always');
    assert.match(await page.locator('.wk-first-sent').innerText(), /<img src=x/);
    assert.equal(await page.locator('#wk-first-says').innerText(), '1 of 6 ideas matched.');
    assert.equal(await page.locator('.wk-first-list li').count(), 3);
    assert.match(await page.locator('.wk-first-list li').first().innerText(), /You wrote “always”\nTax is added only/);
    assert.equal(await page.locator('.wk-dock').isVisible(), true);

    await page.locator('[data-wk="first-point"]').nth(1).click();
    await page.waitForSelector('.wk-cl.is-hot');
    assert.match(await page.locator('.wk-cl.is-hot').innerText(), /i\.price \* i\.qty/);
    await go(page, 'first-more');
    assert.equal(await page.locator('.wk-first-list li').count(), 5);

    const r = await page.evaluate(() => {
      const { key: topic, notes } = window.__panel.walk;
      return { asks: window.__asks.length, topics: window.__checks.map(c => c.topic), topic, hit: window.__hit, matched: notes[0][0].check.matched };
    });
    assert.equal(r.asks, 0);   // no explanation was asked for behind it
    assert.deepEqual(r.topics, [r.topic]);   // one question, in the change's own chat
    assert.equal(r.hit, undefined);
    assert.equal(r.matched, 1);

    // The next part waits for its own sentence; coming back finds the first kept
    await page.locator('.wk-first-main').click();
    await page.waitForSelector('.wk-first-field');
    await go(page, 'prev');
    await page.waitForSelector('.wk-first-list');
    assert.equal(await asks(page), 0);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('Just explain it explains that part only', async () => {
  const b = await launch();
  try {
    const page = await start(b);
    await go(page, 'first-skip');
    await page.waitForFunction(() => window.__panel.walk.notes[0]?.length);
    const r = await page.evaluate(() => ({ asks: window.__asks.length, notes: Object.keys(window.__panel.walk.notes), checks: window.__checks.length }));
    assert.deepEqual(r, { asks: 1, notes: ['0'], checks: 0 });
    assert.equal(await page.locator('.wk-first-field').count(), 0);
    await page.locator('.wk-steps [data-wk="next"]').click();
    await page.waitForSelector('.wk-first-field');
    assert.equal(await asks(page), 1);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('Esc stops a check, and a reply that cannot be read keeps your words', async () => {
  const b = await launch();
  try {
    const page = await start(b);
    await go(page, 'first-check');   // nothing written: nothing is sent
    assert.equal(await page.evaluate(() => window.__checks.length), 0);

    await page.evaluate(() => { window.__hold = true; });
    await page.fill('.wk-first-field', 'It adds tax');
    await go(page, 'first-check');
    await page.waitForFunction(() => window.__release);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.wk-first-field');
    assert.equal(await page.inputValue('.wk-first-field'), 'It adds tax');
    assert.equal(await page.locator('#walk-panel').isVisible(), true);

    await page.evaluate(() => { window.__hold = false; window.__reply = 'Looks right to me!'; window.__panel.otherChat = () => null; });
    await go(page, 'first-check');
    await page.waitForSelector('.wk-first [role="alert"]');
    assert.equal(await page.inputValue('.wk-first-field'), 'It adds tax');
    assert.equal(await page.evaluate(() => window.__checks.length), 3);   // the stopped one, then asked twice

    // Editing a checked sentence, and changing your mind
    await page.evaluate(() => { window.__reply = '{"matched":["tax"],"wrong":null,"missing":[]}'; });
    await go(page, 'first-check');
    await page.waitForSelector('#wk-first-says');
    assert.equal(await page.locator('#wk-first-says').innerText(), 'Nothing missed. You explained all of it.');
    await go(page, 'first-edit');
    assert.equal(await page.inputValue('.wk-first-field'), 'It adds tax');
    await go(page, 'first-cancel');
    await page.waitForSelector('#wk-first-says');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('moving on while it is checked, or while you write, loses nothing', async () => {
  const b = await launch();
  try {
    const page = await start(b);
    await page.evaluate(() => { window.__hold = true; });
    await page.fill('.wk-first-field', 'It adds tax always');
    await go(page, 'first-check');
    await page.waitForFunction(() => window.__release);
    await page.locator('.wk-steps [data-wk="next"]').click();
    await page.waitForSelector('.wk-first-field');
    await page.fill('.wk-first-field', 'It raises the rate');
    await page.evaluate(() => window.__release());
    await page.waitForFunction(() => window.__panel.walk.notes[0]?.length);
    // Drawn again (another answer arrived): the words and the caret stay
    await page.evaluate(() => { document.querySelector('.wk-first-field').setSelectionRange(3, 3); return window.__panel.renderWalk(); });
    const r = await page.evaluate(() => { const f = document.activeElement; return [f.className, f.value, f.selectionStart]; });
    assert.deepEqual(r, ['wk-first-field', 'It raises the rate', 3]);
    await go(page, 'prev');
    await page.waitForSelector('.wk-first-list');

    // The switch is remembered
    await go(page, 'review-back');
    await page.waitForSelector('.rv-first input');
    assert.equal(await page.isChecked('.rv-first input'), true);
    assert.equal(await page.evaluate(async () => (await chrome.storage.local.get('explainFirst')).explainFirst), true);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
