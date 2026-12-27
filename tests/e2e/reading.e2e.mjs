// Reading, with your eyes on the code: the reader draws a part's diff in the
// file, line numbers in an explanation open the reader, ‹ › and the arrow
// keys step the walk from either side, and a file walk offers the same help
// as a change, with typing practice kept.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, makeRepo, filesOf, openFolder, stubChat, wait } from './harness.mjs';

const BEFORE = {
  'src/cart.js': 'export function total(items) {\n  let sum = 0;\n  for (const i of items) sum += i.price;\n  return sum;\n}\n\nexport function count(items) {\n  return items.length;\n}\n'
};
const AFTER = {
  'src/cart.js': 'export function total(items, tax = 0) {\n  let sum = 0;\n  for (const i of items) sum += i.price * i.qty;\n  return sum * (1 + tax);\n}\n\nexport function count(items) {\n  return items.length;\n}\n',
  'src/tax.js': 'export const TAX = 0.2;\n'
};
const LINES = (label, prompt) => label === 'Line by line'
  ? [...prompt.matchAll(/^### Part (\d+)/gm)].map(m => `### Part ${m[1]}\n- **1** takes a \`tax\` rate.\n- **3-4** multiply by quantity, then add tax.`).join('\n\n')
  : 'ok';

async function startReview(page) {
  await page.evaluate(async () => {
    const p = window.__panel;
    await p.startReview();
    await p.showChanges();
    document.querySelector('[data-wk="review"][data-base="head"]').click();
  });
  await page.waitForFunction(() => window.__panel.walk?.notes?.[0]);
  await wait(page, 300);
}

test('a change leads with judging it, and what the bar has no room for waits in the ⋯ menu', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, LINES);
    await startReview(page);
    const r = await page.evaluate(() => {
      const shown = () => [...document.querySelectorAll('.wk-dock .run-ask')].filter(x => x.offsetParent).map(x => x.textContent);
      const dock = shown();
      document.querySelector('[data-wk="moreacts"]').click();
      return { dock, more: shown() };
    });
    // Each change is explained line by line as it opens, so Lines comes after judging it
    assert.deepEqual(r.dock, ['Bugs', 'Improve', 'Explain', 'Lines']);
    assert.deepEqual(r.more, ['Bugs', 'Improve', 'Explain', 'Lines', 'How to test it', 'Quiz me', 'Write it yourself']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('line numbers in an explanation open the reader, and the walk steps from both sides', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, LINES);
    await startReview(page);
    const refs = await page.evaluate(() => [...document.querySelectorAll('.walk-notes .line-ref')].map(r => `${r.dataset.start}-${r.dataset.end}`));
    assert.deepEqual(refs, ['1-1', '3-4']);
    await page.evaluate(() => document.querySelector('.walk-notes .line-ref[data-start="3"]').click());
    await wait(page, 300);
    const view = await page.evaluate(async () => (await chrome.storage.session.get('readerView')).readerView);
    assert.deepEqual([view.lines, view.focus, view.nav], [{ start: 3, end: 4 }, true, { prev: false, next: true }]);

    // The reader's › steps the panel; ← in the panel steps back
    const reader = await b.open('reader.html', { width: 1000, height: 500 });
    await wait(reader, 400);
    await reader.keyboard.press('ArrowRight');
    await page.waitForFunction(() => window.__panel.walk.current === 1);
    await page.evaluate(() => document.querySelector('.wk-title').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    await page.waitForFunction(() => window.__panel.walk.current === 0);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the reader draws a part as a diff inside the file', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, LINES);
    await startReview(page);
    const reader = await b.open('reader.html', { width: 1000, height: 500 });
    await wait(reader, 500);
    const r = await reader.evaluate(() => ({
      label: document.getElementById('rd-label').textContent,
      gutter: [...document.getElementById('rd-gutter').children].slice(0, 9).map(x => x.textContent),
      marks: [...document.querySelectorAll('.rd-mark')].map(m => `${m.dataset.kind} ${m.dataset.start}-${m.dataset.end}`),
      text: [...document.getElementById('rd-text').children].slice(0, 3).map(x => x.textContent)
    }));
    // The change starts on the function's own line, so nothing above names it: the file does
    assert.equal(r.label, 'File 1 of 2 · cart.js');
    // Old line 1 in red above new line 1 in green; lines 3-4 likewise
    assert.deepEqual(r.gutter, ['−', '1', '2', '−', '−', '3', '4', '5', '6']);
    assert.deepEqual(r.marks, ['del 0-0', 'add 1-1', 'del 3-4', 'add 5-6']);
    assert.deepEqual(r.text, ['export function total(items) {', 'export function total(items, tax = 0) {', '  let sum = 0;']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a file walk offers the same help as a change, and typing practice compares', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'Nothing real.');
    await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds up the items."},{"start":7,"end":9,"title":"count()","explain":"Counts them."}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};   // these journeys read block by block
      await p.startWalk('src/cart.js');
      await p.saveWalk({ ...p.walk, level: 'lines' });
      await p.renderWalk();
    });
    await page.waitForFunction(() => window.__panel.walk?.blocks);
    const r = await page.evaluate(async () => {
      const dock = [...document.querySelectorAll('.wk-dock .run-ask')].filter(x => x.offsetParent).map(x => x.textContent);
      document.querySelector('[data-wk="bugs"]').click();
      for (let t = 0; t < 50 && !window.__asks.length; t++) await new Promise(x => setTimeout(x, 100));
      // Typing practice: open it, type the block with one line wrong, compare
      document.querySelector('[data-wk="moreacts"]').click();
      document.querySelector('[data-wk="type"]').click();
      await new Promise(x => setTimeout(x, 200));
      const p = window.__panel;
      p._walkCode.setValue('export function total(items, tax = 0) {\n  let sum = 0;\n  for (const i of items) sum += i.price;\n  return sum * (1 + tax);\n}');
      document.querySelector('[data-wk="compare"]').click();
      for (let t = 0; t < 50 && !document.querySelector('.walk-score'); t++) await new Promise(x => setTimeout(x, 100));
      return { dock, asked: window.__asks.map(a => a.label), bugsPrompt: window.__asks[0].prompt.slice(0, 80),
        score: document.querySelector('.walk-score')?.textContent || '', best: p.walk.typed?.[0]?.best };
    });
    // A block is already explained line by line, so learning it leads
    assert.deepEqual(r.dock, ['Explain', 'Type', 'Quiz', 'Lines', 'Bugs']);
    assert.deepEqual(r.asked, ['Find bugs']);
    // A one-line gap joins the block before it (walkthrough.js)
    assert.match(r.bugsPrompt, /^I'm reading lines 1-6 of `src\/cart\.js` from shop\. Review this code for bugs/);
    assert.match(r.score, /^80% match/);
    assert.equal(r.best, 80);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the reader brings back the walk its highlight belongs to, even after the panel moved on', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'ok');
    await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds up the items."},{"start":7,"end":9,"title":"count()","explain":"Counts them."}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};   // these journeys read block by block
      await p.startWalk('src/cart.js');
      await p.saveWalk({ ...p.walk, level: 'lines' });
      await p.renderWalk();
    });
    await page.waitForFunction(() => window.__panel.walk?.blocks);
    const reader = await b.open('reader.html', { width: 1000, height: 500 });
    await wait(reader, 400);
    assert.equal(await reader.evaluate(() => document.getElementById('rd-explain').hidden), false, 'the sign shows by the highlight');

    // The panel moved on to another walk and closed the sheet: › in the reader
    // reopens the file's walk and steps it, not the other one
    await page.evaluate(() => {
      const p = window.__panel;
      p.walkPanel.classList.add('hidden');
      p.walk = { key: 'walk:other', path: 'other.js', blocks: [{ start: 1, end: 1 }, { start: 2, end: 2 }], current: 0 };
    });
    await reader.keyboard.press('ArrowRight');
    await page.waitForFunction(() => window.__panel.walk.path === 'src/cart.js' && window.__panel.walk.current === 1);
    assert.equal(await page.evaluate(() => window.__panel.walkPanel.classList.contains('hidden')), false);
    await wait(page, 300);

    // Closed again, and forgotten in memory: the sign opens it at the block the reader shows
    await page.evaluate(() => { const p = window.__panel; p.walkPanel.classList.add('hidden'); p.walk = null; });
    await reader.evaluate(() => document.getElementById('rd-explain').click());
    await page.waitForFunction(() => window.__panel.walk?.path === 'src/cart.js' && !window.__panel.walkPanel.classList.contains('hidden'));
    const r = await page.evaluate(() => ({ current: window.__panel.walk.current, title: document.querySelector('.wk-title').textContent }));
    assert.deepEqual(r, { current: 1, title: 'count()' });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a file walk says so when its file changed since, and can be walked again', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'ok');
    await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      window.__walks = 0;
      p.askForJson = async (prompt, o) => (window.__walks++, { value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds up the items."},{"start":7,"end":9,"title":"count()","explain":"Counts them."}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};   // these journeys read block by block
      await p.startWalk('src/cart.js');
      await p.saveWalk({ ...p.walk, level: 'lines' });
      await p.renderWalk();
    });
    await page.waitForFunction(() => window.__panel.walk?.blocks);
    // Opened again unchanged: no notice
    await page.evaluate(() => window.__panel.startWalk('src/cart.js'));
    await wait(page, 400);
    assert.equal(await page.evaluate(() => !!document.querySelector('.wk-stale')), false);
    // Edited in another editor: two lines added at the top
    await page.evaluate(async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('shop');
      const f = await (await root.getDirectoryHandle('src')).getFileHandle('cart.js');
      const text = await (await f.getFile()).text();
      const w = await f.createWritable();
      await w.write(`// Cart\n\n${text}`);
      await w.close();
      const p = window.__panel;
      p.clearFileCache('local:');
      await p.startWalk('src/cart.js');
    });
    await page.waitForSelector('.wk-stale');
    assert.match(await page.evaluate(() => document.querySelector('.wk-stale').textContent), /cart\.js changed since this walk/);
    await page.evaluate(() => document.querySelector('[data-wk="rewalk"]').click());
    await page.waitForFunction(() => window.__walks === 2 && window.__panel.walk?.blocks);
    await wait(page, 300);
    assert.equal(await page.evaluate(() => !!document.querySelector('.wk-stale')), false);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('saved walks make room for themselves: the ones unused longest go, and only when storage fills', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      p.showNotification = (t) => { window.__note = t; };
      const day = 24 * 60 * 60 * 1000;
      const pad = 'x'.repeat(120 * 1024);
      const walk = (ago) => ({ blocks: [{ start: 1, end: 2 }], pad, opened: Date.now() - ago * day });
      // A few old walks and little else: nothing goes
      await chrome.storage.local.set({ 'walk:o/r:a.js': walk(200), 'journey:o/r': { path: [], pad } });
      await p.pruneWalks();
      const light = Object.keys(await chrome.storage.local.get(null)).filter(k => /^(walk|journey):/.test(k)).length;
      // 20 walks unused for 200 days and 40 recent ones, about 7.2 MB
      const many = {};
      for (let k = 0; k < 20; k++) many[`walk:o/r:old${k}.js`] = walk(200 + k);
      for (let k = 0; k < 40; k++) many[`walk:o/r:new${k}.js`] = walk(k);
      await chrome.storage.local.set(many);
      await p.pruneWalks();
      const keys = Object.keys(await chrome.storage.local.get(null));
      return { light, old: keys.filter(k => k.includes(':old') || k === 'walk:o/r:a.js').length,
        recent: keys.filter(k => k.includes(':new')).length, journey: keys.includes('journey:o/r'), note: window.__note };
    });
    assert.equal(r.light, 2);
    assert.deepEqual({ old: r.old, recent: r.recent, journey: r.journey }, { old: 0, recent: 40, journey: true });
    assert.match(r.note, /^Made room: 21 saved walks/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('reaching the last block of a file marks it read on the reading map', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'ok');
    const done = await page.evaluate(async () => {
      const p = window.__panel;
      await p.saveJourney({ summary: 'A cart.', path: [{ file: 'src/cart.js', why: '' }, { file: 'src/tax.js', why: '' }], parts: [], done: [] });
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"a"},{"start":7,"end":9,"title":"count()","explain":"b"}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};   // these journeys read block by block
      await p.startWalk('src/cart.js');
      await p.saveWalk({ ...p.walk, level: 'lines' });
      await p.renderWalk();
      const before = [...(p.journey.done || [])];
      await p.gotoWalk(1);
      return { before, after: (await p.loadJourney()).done };
    });
    assert.deepEqual(done, { before: [], after: ['src/cart.js'] });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the reading map gives the big picture and the README before the code, and where you are once reading', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo({ ...BEFORE, 'README.md': '# Shop\n\nA cart.\n' }, AFTER)));
    await stubChat(page, () => 'ok');
    const order = (done) => page.evaluate(async (done) => {
      const p = window.__panel;
      await p.saveJourney({ summary: 'A cart.', path: [{ file: 'src/cart.js', why: '' }, { file: 'src/tax.js', why: '' }],
        parts: [{ name: 'Cart', role: 'Adds things up.', files: ['src/cart.js'] }], done });
      p.renderJourney();
      const body = p.walkBody;
      return {
        sections: [...body.querySelectorAll('.sheet-label')].map(l => l.textContent),
        docs: [...body.querySelectorAll('.jr-docs .jr-file')].map(d => d.dataset.path),
        docsBeforeFiles: !!body.querySelector('.jr-docs + .jr-path')
      };
    }, done);
    assert.deepEqual(await order([]), { sections: ['How it is organised', 'Reading order'], docs: ['README.md'], docsBeforeFiles: true });
    assert.deepEqual((await order(['src/cart.js'])).sections, ['Reading order', 'How it is organised']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the reading map asks for the syntax of the whole project once, and a file\'s Syntax tab builds on it', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo({ ...BEFORE, 'README.md': '# Shop\n\nA cart.\n' }, AFTER)));
    await stubChat(page, (label) => label === 'Syntax across the project' ? 'Default parameters, see `src/cart.js:1-5`.' : 'ok');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const wait = async (f) => { for (let t = 0; t < 50 && !f(); t++) await new Promise(x => setTimeout(x, 100)); };
      await p.saveJourney({ summary: 'A cart.', path: [{ file: 'src/cart.js', why: '' }], parts: [], done: [] });
      p.renderJourney();
      const box = () => document.querySelector('.jr-syntax');
      const closed = !box().open;
      box().open = true;
      await wait(() => p.journey.syntax);
      const asked = window.__asks.map(a => ({ label: a.label, attached: a.attached, prompt: a.prompt }));
      // Back on the map, the saved answer shows without asking
      p.showJourneyMap();
      box().open = true;
      await new Promise(x => setTimeout(x, 200));
      const shown = document.querySelector('.jr-syntax-body')?.textContent || '';
      // A file's Syntax prompt then carries the project answer
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds."}]}\n${fence}`), text: '', tried: 1 });
      await p.startWalk('src/cart.js');
      await wait(() => p.walk?.levels?.overview);
      document.querySelector('[data-level="syntax"]').click();
      await wait(() => p.walk.levels?.syntax);
      return { closed, asked, shown, askedAfter: window.__asks.length, syntaxPrompt: window.__asks.at(-1).prompt, saved: p.journey.syntax };
    });
    assert.equal(r.closed, true);
    assert.equal(r.asked.length, 1);
    assert.equal(r.asked[0].label, 'Syntax across the project');
    assert.deepEqual(r.asked[0].attached, ['shop-core-files.md']);
    assert.match(r.asked[0].prompt, /language features and idioms this project uses/);
    assert.match(r.asked[0].prompt, /path\/to\/file\.ext:START-END/);
    assert.match(r.shown, /Default parameters/);
    assert.equal(r.askedAfter, 3);   // syntax of the project, the file's overview, the file's syntax: the reopened map asked nothing
    assert.match(r.syntaxPrompt, /language features and syntax[\s\S]*mark which features are new[\s\S]*### Syntax across the project\n\nDefault parameters/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('Overview and Syntax cover a long file whole, outline what is cut, and stay through Next lines', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const long = (n) => Array.from({ length: n }, (_, i) => `export function f${i + 1}() { return ${i + 1}; }`).join('\n') + '\n';
    const extra = { 'src/big.js': long(1000), 'src/huge.js': long(5000) };
    await openFolder(page, 'shop', filesOf(makeRepo({ ...BEFORE, ...extra }, { ...AFTER, ...extra })));
    await stubChat(page, (label) => label === 'Overview' ? 'Many small functions.' : 'ok');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const wait = async (f) => { for (let t = 0; t < 50 && !f(); t++) await new Promise(x => setTimeout(x, 100)); };
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => {
        const [, start, end] = /lines (\d+)-(\d+)/.exec(prompt);
        return { value: o.parse(`${fence}json\n{"summary":"Many.","blocks":[{"start":${start},"end":${end},"title":"all","explain":"Adds."}]}\n${fence}`), text: '', tried: 1 };
      };
      await p.startWalk('src/big.js');
      await wait(() => p.walk?.levels?.overview);
      const range = p.walk.range;
      const bigPrompt = window.__asks[0].prompt;
      await p.createWalk('src/big.js', null, 401);   // Next lines
      const next = { start: p.walk.range.start, overview: p.walk.levels?.overview, asks: window.__asks.length };
      await p.startWalk('src/huge.js');
      await wait(() => p.walk?.levels?.overview && p.walk.path === 'src/huge.js');
      return { range, bigPrompt, next, hugePrompt: window.__asks.at(-1).prompt };
    });
    assert.equal(r.range.end, 400);   // the blocks cover 400 lines; the overview covers all of them
    assert.match(r.bigPrompt, /^The attached "big\.js\.md" is `src\/big\.js` from shop \(lines 1-1000\)\./);
    assert.equal(r.next.start, 401);
    assert.equal(r.next.overview, 'Many small functions.');
    assert.equal(r.next.asks, 1);
    assert.match(r.hugePrompt, /The file has 5000 lines; lines 1-\d+ are shown\./);
    assert.match(r.hugePrompt, /Outline of the definitions after them \(the first 400 of \d+\):\n- line \d+: function f\d+/);
    assert.doesNotMatch(r.hugePrompt, /line 1: function f1\b/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('in a file walk, Explain more studies the block and Line by line waits in the ⋯ menu', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'ok');
    const asked = await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds up the items."},{"start":7,"end":9,"title":"count()","explain":"Counts them."}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};   // these journeys read block by block
      await p.startWalk('src/cart.js');
      await p.saveWalk({ ...p.walk, level: 'lines' });
      await p.renderWalk();
      const ask = async (act) => {
        const n = window.__asks.length;
        document.querySelector(`.wk-dock [data-wk="${act}"]`).click();
        for (let t = 0; t < 50 && window.__asks.length === n; t++) await new Promise(x => setTimeout(x, 100));
        const a = window.__asks.at(-1);
        return { label: a.label, prompt: a.prompt.slice(0, 200) };
      };
      const more = await ask('more');
      document.querySelector('[data-wk="moreacts"]').click();
      return { more, lines: await ask('lines') };
    });
    assert.equal(asked.more.label, 'Explain more');
    assert.match(asked.more.prompt, /Explain what this does and how it works, step by step/);
    assert.equal(asked.lines.label, 'Line by line');
    assert.match(asked.lines.prompt, /Go through it line by line/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the ⋯ menu keeps the bar one row, and closes on a choice, a click elsewhere or Escape', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html', { width: 340, height: 700 });
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'ok');
    await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds up."},{"start":7,"end":9,"title":"count()","explain":"Counts."}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};   // these journeys read block by block
      await p.startWalk('src/cart.js');
      await p.saveWalk({ ...p.walk, level: 'lines' });
      await p.renderWalk();
    });
    const menuOpen = () => page.evaluate(() => !document.querySelector('.wk-extra').hidden);
    // Every control of the bar sits on one row, even this narrow
    const tops = await page.evaluate(() => [...document.querySelectorAll('.wk-acts > button')].map(x => Math.round(x.getBoundingClientRect().top + x.offsetHeight / 2)));
    assert.equal(new Set(tops).size, 1);
    await page.click('[data-wk="moreacts"]');
    assert.equal(await menuOpen(), true);
    await page.click('.wk-title');
    assert.equal(await menuOpen(), false);
    await page.click('[data-wk="moreacts"]');
    await page.keyboard.press('Escape');
    assert.equal(await menuOpen(), false);
    assert.equal(await page.evaluate(() => document.getElementById('walk-panel').classList.contains('hidden')), false);
    await page.click('[data-wk="moreacts"]');
    await page.click('.wk-extra [data-wk="tests"]');
    assert.equal(await menuOpen(), false);
    await page.waitForFunction(() => window.__asks.length);
    assert.equal(await page.evaluate(() => window.__asks.at(-1).label), 'How to test it');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the chat button unrolls a field that names the lines, and Escape rolls it up before closing the sheet', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'Because it adds.');
    await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds up."},{"start":7,"end":9,"title":"count()","explain":"Counts."}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};   // these journeys read block by block
      await p.startWalk('src/cart.js');
      await p.saveWalk({ ...p.walk, level: 'lines' });
      await p.renderWalk();
    });
    const fieldOpen = () => page.evaluate(() => !document.querySelector('.wk-ask').hidden);
    const dockHeight = () => page.evaluate(() => document.querySelector('.wk-dock').offsetHeight);
    assert.equal(await fieldOpen(), false);
    const before = await dockHeight();
    await page.click('.wk-ask-open');
    assert.equal(await fieldOpen(), true);
    // The field covers the actions' row; the dock doesn't grow
    assert.equal(await dockHeight(), before);
    const field = page.locator('.wk-ask-input');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'wk-ask-input');
    assert.equal(await field.getAttribute('placeholder'), 'Ask about lines 1–6…');
    await field.fill('Why a loop?');
    await field.press('Enter');
    await page.waitForFunction(() => window.__asks.length);
    assert.equal(await page.evaluate(() => window.__asks[0].label), 'Why a loop?');
    await field.focus();
    await page.keyboard.press('Escape');
    assert.equal(await fieldOpen(), false);
    assert.equal(await page.evaluate(() => document.activeElement.className), 'wk-ask-open');
    const open = () => page.evaluate(() => !document.getElementById('walk-panel').classList.contains('hidden'));
    assert.equal(await open(), true);
    await page.keyboard.press('Escape');
    assert.equal(await open(), false);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the bar shows as many actions as the panel is wide, and ⋯ holds the rest', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html', { width: 340, height: 700 });
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'ok');
    await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds up."}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};   // these journeys read block by block
      await p.startWalk('src/cart.js');
      await p.saveWalk({ ...p.walk, level: 'lines' });
      await p.renderWalk();
    });
    const split = () => page.evaluate(() => ({
      bar: [...document.querySelectorAll('.wk-acts > .run-ask')].map(x => x.textContent),
      menu: [...document.querySelectorAll('.wk-extra .run-ask')].map(x => x.textContent),
      more: !document.querySelector('.wk-more-toggle').hidden
    }));
    const narrow = await split();
    assert.deepEqual(narrow.bar, ['Explain', 'Type', 'Quiz', 'Lines']);
    assert.deepEqual(narrow.menu, ['Find bugs', 'Improve it', 'How to test it']);
    assert.equal(narrow.more, true);
    // Wide enough for all of them: no ⋯
    await page.setViewportSize({ width: 800, height: 700 });
    await page.waitForFunction(() => document.querySelector('.wk-more-toggle').hidden);
    assert.deepEqual(await split(), { bar: ['Explain', 'Type', 'Quiz', 'Lines', 'Bugs', 'Improve', 'Tests'], menu: [], more: false });
    await page.setViewportSize({ width: 340, height: 700 });
    await page.waitForFunction(() => !document.querySelector('.wk-more-toggle').hidden);
    assert.deepEqual(await split(), narrow);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a saved reading can be deleted, with its file walks but not the walks of its changes', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, () => 'ok');
    const left = await page.evaluate(async () => {
      const p = window.__panel;
      await p.saveJourney({ summary: 'A cart.', path: [{ file: 'src/cart.js', why: '' }], parts: [], done: ['src/cart.js'] });
      await chrome.storage.local.set({ 'readMarks:local/shop': ['src/cart.js'], 'walk:local/shop:src/cart.js': { blocks: [] },
        'walk:local/shop:@uncommitted': { blocks: [] }, 'walk:local/other:src/a.js': { blocks: [] } });
      p.walkPanel.classList.remove('hidden');
      p.showJourneyMap();
      const del = () => p.walkBody.querySelector('[data-wk="journey-delete"]').click();
      del();
      await new Promise(x => setTimeout(x, 100));
      const kept = !!(await chrome.storage.local.get('journey:local/shop'))['journey:local/shop'];
      del();   // asks twice
      for (let t = 0; t < 30 && p.walkView !== 'folders'; t++) await new Promise(x => setTimeout(x, 100));
      return { kept, view: p.walkView, journey: p.journey, keys: Object.keys(await chrome.storage.local.get(null)).filter(k => /^(journey|readMarks|walk):/.test(k)).sort() };
    });
    assert.equal(left.kept, true);
    assert.equal(left.view, 'folders');
    assert.equal(left.journey, null);
    assert.deepEqual(left.keys, ['walk:local/other:src/a.js', 'walk:local/shop:@uncommitted']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the reading order can be edited: moved, dragged, taken out and added to', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo({ ...BEFORE, 'README.md': '# Shop\n', 'plan.md': '# Plan\n' }, AFTER)));
    await stubChat(page, () => 'ok');
    await page.evaluate(async () => {
      const p = window.__panel;
      await p.saveJourney({ summary: 'A cart.', path: ['src/cart.js', 'src/tax.js', 'README.md'].map(file => ({ file, why: '' })), parts: [], done: [] });
      p.walkPanel.classList.remove('hidden');
      p.showJourneyMap();
    });
    const order = () => page.evaluate(async () => (await window.__panel.loadJourney()).path.map(p => p.file));
    await page.click('[data-wk="jr-edit"]');
    // README.md up twice: first
    await page.click('[aria-label="Move README.md up"]');
    await page.click('[aria-label="Move README.md up"]');
    assert.deepEqual(await order(), ['README.md', 'src/cart.js', 'src/tax.js']);
    await page.dragAndDrop('.jr-path li[data-k="2"]', '.jr-path li[data-k="1"]');
    assert.deepEqual(await order(), ['README.md', 'src/tax.js', 'src/cart.js']);
    await page.click('[aria-label="Take src/tax.js out of the order"]');
    await page.fill('.jr-add-input', 'plan.md');
    await page.press('.jr-add-input', 'Enter');
    await page.waitForFunction(() => document.querySelectorAll('.jr-path li').length === 3, null, { polling: 100 });
    assert.deepEqual(await order(), ['README.md', 'src/cart.js', 'plan.md']);
    // Only files of the project can be added
    await page.fill('.jr-add-input', 'nope.js');
    await page.press('.jr-add-input', 'Enter');
    assert.deepEqual(await order(), ['README.md', 'src/cart.js', 'plan.md']);
    // Done: the order is the way to read, starting with the README
    await page.click('[data-wk="jr-edit"]');
    assert.equal(await page.textContent('.jr-actions .jr-primary'), 'Start with README.md →');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a document in the reading order is summed up, not walked line by line', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo({ ...BEFORE, 'plan.md': '# Plan\n\nFirst the cart, then tax.\n' }, AFTER)));
    await stubChat(page, () => 'ok');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const asked = [];
      p.askForJson = async () => { asked.push('blocks'); return { value: null, text: '', tried: 1 }; };
      p.askInPanel = async (prompt, o) => { asked.push({ prompt, files: o.attachments.map(a => a.filename) }); return '**A plan.** Cart first, then tax.'; };
      await p.saveJourney({ summary: 'A cart.', path: [{ file: 'plan.md', why: '' }, { file: 'src/cart.js', why: '' }], parts: [], done: [] });
      await p.startWalk('plan.md');
      const view = (await chrome.storage.session.get('readerView')).readerView;
      return {
        asked,
        explain: document.querySelector('.wk-explain').innerHTML,
        dock: [...document.querySelectorAll('.wk-acts > .run-ask, .wk-extra .run-ask')].map(x => x.textContent),
        shown: view?.path, lines: view?.lines || null,
        finish: document.querySelector('[data-wk="finish"]')?.textContent
      };
    });
    assert.equal(r.asked.length, 1);
    assert.match(r.asked[0].prompt, /its document `plan\.md`\. Sum up this document/);
    assert.deepEqual(r.asked[0].files, ['plan.md']);
    assert.match(r.explain, /<strong>A plan\.<\/strong>/);
    assert.deepEqual(r.dock, ['Quiz']);
    // The reader shows the whole document, nothing highlighted
    assert.equal(r.shown, 'plan.md');
    assert.equal(r.lines, null);
    assert.equal(r.finish, 'Finish file');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a document changed in another editor shows again in the reader, and the chat is given the new version', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo({ ...BEFORE, 'plan.md': '# Plan\n\nFirst the cart, then tax.\n' }, AFTER)));
    await page.evaluate(async () => {
      const p = window.__panel;
      window.__prompts = [];
      p.askInPanel = async (prompt) => (window.__prompts.push(prompt), '**A plan.** Cart first, then tax.');
      await p.startWalk('plan.md');
    });
    const reader = await b.open('reader.html');
    await reader.waitForFunction(() => document.getElementById('rd-text').children.length === 3);
    assert.equal(await page.evaluate(() => !!document.querySelector('.wk-stale')), false);
    // Edited in another editor: a line added at the end
    await page.evaluate(async () => {
      const f = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('shop')).getFileHandle('plan.md');
      const w = await f.createWritable();
      await w.write('# Plan\n\nFirst the cart, then tax.\nThen shipping.\n');
      await w.close();
    });
    await reader.waitForFunction(() => document.getElementById('rd-text').children.length === 4, null, { timeout: 5000 });
    assert.match(await reader.textContent('#rd-status'), /plan\.md changed on disk/);
    // The walk covers the new line and says its summary is older than the file
    await page.waitForSelector('.wk-stale');
    assert.match(await page.textContent('.wk-stale'), /plan\.md was edited after this summary/);
    assert.equal(await page.textContent('.wk-stale [data-wk="rewalk"]'), 'Sum it up again');
    await page.evaluate(() => document.querySelector('[data-wk="quiz"]').click());
    await page.waitForFunction(() => window.__prompts.length === 2);
    const quiz = await page.evaluate(() => window.__prompts[1]);
    assert.match(quiz, /Then shipping\./);
    assert.match(quiz, /edited these lines since they were explained/);
    await page.evaluate(() => document.querySelector('[data-wk="rewalk"]').click());
    await page.waitForFunction(() => window.__prompts.length === 3 && !document.querySelector('.wk-stale'));
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the reader wraps long lines keeping their numbers, and shows Markdown rendered, both remembered', async () => {
  const b = await launch();
  try {
    const reader = await b.open('reader.html', { width: 700, height: 600 });
    const show = (path, content, lines = null) => reader.evaluate(([path, content, lines]) => chrome.storage.session.set({ readerView: {
      repo: { source: 'github', owner: 'o', repo: 'r', ref: 'HEAD', name: 'o/r' }, path, content, lines, label: '', ts: Date.now() } }),
      [path, content, lines]);
    const long = 'const note = "' + 'word '.repeat(60) + '";';
    await show('src/a.js', `const a = 1;\n${long}\nconst b = 2;\n`, { start: 3, end: 3 });
    await reader.waitForFunction(() => document.getElementById('rd-text').children.length === 3);
    const geo = () => reader.evaluate(() => {
      const rows = [...document.getElementById('rd-text').children];
      const nums = [...document.getElementById('rd-gutter').children];
      const band = document.getElementById('rd-band');
      return { heights: rows.map(r => r.offsetHeight), numTops: nums.map(n => n.offsetTop), rowTops: rows.map(r => r.offsetTop),
        numbers: nums.map(n => n.textContent), band: band.offsetTop, scrolls: document.querySelector('.rd-src-scroll').scrollWidth > document.querySelector('.rd-src-scroll').clientWidth };
    });
    const flat = await geo();
    assert.equal(new Set(flat.heights).size, 1);
    assert.equal(flat.scrolls, true);
    assert.equal(await reader.isVisible('#rd-preview'), false);   // not Markdown
    await reader.click('#rd-wrap');
    await wait(reader, 400);   // the highlight glides to its new place
    const wrapped = await geo();
    // The long line takes several rows; its number stays on the first, the next number moves down with the next line
    assert.ok(wrapped.heights[1] > flat.heights[1] * 2, JSON.stringify(wrapped.heights));
    assert.equal(wrapped.scrolls, false);
    assert.deepEqual(wrapped.numbers, ['1', '2', '3']);
    assert.deepEqual(wrapped.numTops.map(t => t - wrapped.numTops[0]), wrapped.rowTops.map(t => t - wrapped.rowTops[0]));
    // The highlight follows line 3 to where it now is
    assert.equal(wrapped.band, wrapped.rowTops[2]);
    assert.equal(await reader.getAttribute('#rd-wrap', 'aria-pressed'), 'true');

    await show('PLAN.md', '# Plan\n\nFirst **the cart**.\n');
    await reader.waitForSelector('#rd-preview:not([hidden])');
    await reader.click('#rd-preview');
    assert.equal(await reader.innerHTML('#rd-md h1'), 'Plan');
    assert.equal(await reader.isVisible('#rd-code'), false);
    // Both choices are kept for next time
    await reader.reload();
    await reader.waitForSelector('#rd-md:not([hidden]) h1');
    assert.equal(await reader.getAttribute('#rd-wrap', 'aria-pressed'), 'true');
    await reader.click('#rd-preview');
    assert.equal(await reader.isVisible('#rd-code'), true);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a new file walk starts with the big picture, then its syntax, then block by block', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, (label) => label === 'Overview' ? 'Two functions, **1-5** and **7-9**.' : 'Default parameters on **1**.');
    await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"Cart totals.","blocks":[{"start":1,"end":5,"title":"total()","explain":"Adds up the items."},{"start":7,"end":9,"title":"count()","explain":"Counts them."}]}\n${fence}`), text: '', tried: 1 });
      await p.startWalk('src/cart.js');
    });
    await page.waitForFunction(() => window.__panel.walk?.levels?.overview);
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const tabs = () => [...document.querySelectorAll('.wk-levels [role="tab"]')].map(t => `${t.textContent}${t.getAttribute('aria-selected') === 'true' ? '*' : ''}`);
      const first = { tabs: tabs(), text: document.querySelector('.wk-level-notes')?.textContent || '', refs: document.querySelectorAll('.wk-level-notes .line-ref').length };
      document.querySelector('[data-level="syntax"]').click();
      for (let t = 0; t < 50 && !p.walk.levels?.syntax; t++) await new Promise(x => setTimeout(x, 100));
      // Back to the overview: kept, not asked again
      document.querySelector('[data-level="overview"]').click();
      await new Promise(x => setTimeout(x, 200));
      const kept = document.querySelector('.wk-level-notes')?.textContent || '';
      // A question on the overview is about the whole file, and kept under it
      document.querySelector('.wk-ask-input').value = 'Why two functions?';
      document.querySelector('.wk-ask-send').click();
      for (let t = 0; t < 50 && !p.walk.levelNotes?.overview; t++) await new Promise(x => setTimeout(x, 100));
      const question = window.__asks[2]?.prompt || '';
      // Stepping the blocks is reading line by line
      document.querySelector('[data-wk="next"]').click();
      await new Promise(x => setTimeout(x, 200));
      return { first, kept, after: tabs(), title: document.querySelector('.wk-title')?.textContent,
        question, notes: p.walk.levelNotes?.overview?.map(n => n.label),
        asked: window.__asks.map(a => a.label), overviewPrompt: window.__asks[0].prompt, syntaxPrompt: window.__asks[1]?.prompt || '' };
    });
    assert.deepEqual(r.first.tabs, ['Overview*', 'Syntax', 'Lines']);
    assert.match(r.first.text, /Two functions/);
    assert.equal(r.first.refs, 2);
    assert.deepEqual(r.asked, ['Overview', 'Syntax', 'Why two functions?']);
    assert.match(r.question, /^Below is `src\/cart\.js` from shop \(lines 1-9\)\. I'm reading it from the big picture \(its overview\).*My question: Why two functions\?/);
    assert.match(r.question, /What you told me about this earlier:\n\n### Overview\n\nTwo functions/);
    assert.deepEqual(r.notes, ['Why two functions?']);
    assert.match(r.overviewPrompt, /^Below is `src\/cart\.js` from shop \(lines 1-9\)\. Give me the big picture/);
    assert.match(r.overviewPrompt, /total\(items, tax = 0\)/);
    assert.match(r.syntaxPrompt, /language features and syntax/);
    assert.match(r.kept, /Two functions/);
    assert.deepEqual(r.after, ['Overview', 'Syntax', 'Lines*']);
    assert.equal(r.title, 'count()');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a narrow walk bar keeps the name whole on its row, and the block shows its own lines above its explanation', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');   // 420px
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, LINES);
    await startReview(page);
    await page.waitForFunction(() => document.querySelector('.wk-code:not([hidden])'));
    const r = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect();
      const ctx = document.querySelector('.wk-ctx');
      const code = document.querySelector('.wk-code');
      return {
        cut: ctx.scrollWidth > ctx.clientWidth,
        posBelowName: box('.wk-pos').top > box('.wk-ctx').bottom - 2,
        stepsWithPos: Math.abs(box('.wk-steps').top - box('.wk-where').top) < 6,
        numbers: [...code.querySelectorAll('i')].map(i => i.textContent),
        code: code.querySelector('code').textContent.split('\n').length > 0 && code.textContent.includes('i.price * i.qty'),
        codeAboveNotes: code.getBoundingClientRect().bottom <= box('.walk-notes').top + 1
      };
    });
    assert.equal(r.cut, false);
    assert.equal(r.posBelowName, true);
    assert.equal(r.stepsWithPos, true);
    // The lines the part covers, numbered as in the file
    assert.deepEqual(r.numbers.slice(0, 2), ['1', '2']);
    assert.equal(r.code, true);
    assert.equal(r.codeAboveNotes, true);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the reader offers the way into the panel: Open in Yavar on a walk, a walk of the lines on a citation', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await openFolder(page, 'shop', filesOf(makeRepo(BEFORE, AFTER)));
    await stubChat(page, LINES);
    await startReview(page);
    const reader = await b.open('reader.html', { width: 1000, height: 500 });
    await wait(reader, 500);
    const walking = await reader.evaluate(() => ({
      open: document.getElementById('rd-open').textContent,
      lit: [...document.getElementById('rd-gutter').children].map((g, k) => g.classList.contains('is-lit') ? k + 1 : 0).filter(Boolean)
    }));
    assert.equal(walking.open, 'Open in Yavar');
    // The numbers of the highlighted rows stand out from the rest
    assert.ok(walking.lit.length >= 2, 'the highlighted rows have lit numbers');

    // The same lines opened from a citation: no walk, so the button offers one
    await reader.evaluate(async () => {
      const { readerView } = await chrome.storage.session.get('readerView');
      await chrome.storage.session.set({ readerView: { ...readerView, walk: null, nav: null, label: '', diff: null, lines: { start: 1, end: 3 }, ts: Date.now() } });
    });
    await reader.waitForFunction(() => document.getElementById('rd-open').textContent === 'Walk these lines');

    // The panel, opened by that click, walks them (followReader is what it runs)
    await page.evaluate(async () => {
      const p = window.__panel;
      const fence = '`'.repeat(3);
      p.askForJson = async (prompt, o) => ({ value: o.parse(`${fence}json\n{"summary":"","blocks":[{"start":1,"end":3,"title":"total()","explain":"Adds up."}]}\n${fence}`), text: '', tried: 1 });
      p.askLevel = async () => {};
      await p.followReader({ dir: 0, walk: null, repo: { source: 'local', repo: 'shop', name: 'shop' }, path: 'src/cart.js', lines: { start: 1, end: 3 } });
    });
    await page.waitForFunction(() => window.__panel.walk?.blocks);
    const w = await page.evaluate(() => ({ path: window.__panel.walk.path, range: window.__panel.walk.range }));
    assert.equal(w.path, 'src/cart.js');
    assert.deepEqual(w.range, { start: 1, end: 3 });
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
