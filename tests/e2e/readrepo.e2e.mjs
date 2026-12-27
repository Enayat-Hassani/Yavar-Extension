// Reading a repository: big ones listed whole, lists that don't go stale,
// and searching inside the files. GitHub is stood in for.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { launch } from './harness.mjs';
import { fakeChat } from './fakechat.mjs';
import { makeTar } from '../tar.mjs';

const at = 'src/main/java/org/springframework/samples/petclinic/';
const FILES = {
  'README.md': '# Shop\n\nA small shop.',
  [at + 'ShopApplication.java']: 'package org.springframework.samples.petclinic;\nimport org.springframework.samples.petclinic.owner.Limits;\nclass ShopApplication { Limits limits; }\n',
  [at + 'owner/Limits.java']: 'package org.springframework.samples.petclinic.owner;\nclass Limits {\n  static final int COOLDOWN = 30;\n}\n'
};

// GitHub with these files; `gh` can be changed between requests
async function github(b, page, gh) {
  const got = { trees: 0, archives: 0 };
  await b.ctx.route('https://api.github.com/**', (r) => {
    if (!r.request().url().includes('/git/trees/')) return r.fulfill({ status: 404, body: '{}' });
    got.trees++;
    if (gh.status) return r.fulfill({ status: gh.status, body: '{}' });
    const tree = Object.entries(gh.files).map(([path, text]) => ({ path, type: 'blob', size: text.length })).concat(gh.extra || []);
    return r.fulfill({ json: { truncated: !!gh.truncated, tree } });
  });
  await b.ctx.route('https://codeload.github.com/**', (r) => {
    got.archives++;
    return gh.noArchive ? r.fulfill({ status: 500, body: '' }) : r.fulfill({ body: gzipSync(makeTar(gh.files)), contentType: 'application/x-gzip' });
  });
  await b.ctx.route('https://raw.githubusercontent.com/**', (r) => {
    const text = gh.files[decodeURIComponent(r.request().url().split('/HEAD/')[1] || '')];
    return text ? r.fulfill({ body: text }) : r.fulfill({ status: 404, body: '' });
  });
  await page.evaluate(async () => {
    const p = window.__panel;
    p.getActiveTabs = async () => [{ id: 1, url: 'https://github.com/o/shop', title: 'o/shop' }];
    await p.updateTabContext();
    p.showReaderTab = async () => {};
  });
  return got;
}

test('a big repository is listed whole, and says so when GitHub cuts it', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html', { width: 320, height: 760 });
    const extra = Array.from({ length: 26000 }, (_, i) => ({ path: `aa/d${i % 300}/file${i}.ts`, type: 'blob', size: 900 })).concat({ path: 'zz/last/Needle.ts', type: 'blob', size: 900 });
    const gh = { files: FILES, extra };
    await github(b, page, gh);
    await page.evaluate(() => window.__panel.openPicker('repo'));
    await page.waitForSelector('#picker-list .pk-file');
    assert.equal(await page.locator('.cut-note').count(), 0);
    await page.fill('#picker-search', 'needle');
    await page.waitForSelector('[data-pk-file="zz/last/Needle.ts"]');
    // Cut by GitHub: said in the picker and before the big picture
    gh.truncated = true;
    await page.evaluate(() => { window.__panel._treeCache.clear(); return window.__panel.openPicker('repo'); });
    await page.waitForSelector('#picker-list .cut-note');
    assert.match(await page.textContent('#picker-list .cut-note'), /first 26,004 files and folders, so some are missing/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the file list is asked for again after half an hour, and kept when GitHub refuses', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const gh = { files: { ...FILES } };
    const got = await github(b, page, gh);
    const listed = () => page.evaluate(async () => { await window.__panel.ensureRepoTree(); return window.__panel.repoTree.fileSet.size; });
    const age = () => page.evaluate(async () => {
      window.__panel._treeCache.forEach(t => { t.ts -= 31 * 60 * 1000; });
      await chrome.storage.session.remove('tree:o/shop@HEAD');
    });
    const before = await listed();
    gh.files['src/New.java'] = 'class New {}';
    const asked = got.trees;
    assert.equal(await listed(), before);
    assert.equal(got.trees, asked);
    await age();
    assert.equal(await listed(), before + 1);
    gh.status = 403;
    await age();
    assert.equal(await listed(), before + 1);
    assert.deepEqual(b.errors.filter(e => !/403/.test(e)), []);
  } finally { await b.close(); }
});

test('long paths fit the panel before the big picture is asked for', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html', { width: 320, height: 760 });
    await github(b, page, { files: FILES });
    await page.evaluate(async () => { const p = window.__panel; await p.ensureRepoTree(); await p.openJourney(); });
    await page.click('.jr-sends summary');
    const paths = await page.locator('.jr-sends code').allTextContents();
    assert.ok(paths.includes(at + 'ShopApplication.java') && paths.includes(at + 'owner/Limits.java'));
    const out = await page.evaluate(() => [...document.querySelectorAll('.jr-sends code')].filter(c => c.getBoundingClientRect().right > innerWidth || c.scrollWidth > c.clientWidth && c.clientWidth).length);
    assert.equal(out, 0);
  } finally { await b.close(); }
});

test('a question finds code by what is inside the files', async () => {
  const b = await launch();
  try {
    // A chat that can't choose: what the search found is used
    const chat = await fakeChat(b.ctx, { think: 100, reply: (m) => (/Which files do you need/.test(m) ? 'I am not sure.' : 'It is 30.') });
    const page = await b.open('sidepanel.html');
    const got = await github(b, page, { files: FILES });
    await page.click('[data-home="ask_repo"]');
    await page.waitForSelector('.composer-tool');
    await page.fill('#thread-input', 'How long is the cooldown?');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.thread-read'), null, { polling: 100, timeout: 40000 });
    assert.match(chat.got[0], /Files whose text matches the question[^]*Limits\.java\n\s+3: static final int COOLDOWN = 30;/);
    assert.match(await page.textContent('.thread-read'), /owner\/Limits\.java/);
    assert.equal(got.archives, 1);
  } finally { await b.close(); }
});

test('the picker searches inside the files when asked', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html', { width: 320, height: 760 });
    const gh = { files: FILES, noArchive: true };
    const got = await github(b, page, gh);
    await page.evaluate(() => window.__panel.openPicker('repo'));
    await page.waitForSelector('#picker-list .pk-file');
    await page.fill('#picker-search', 'cooldown = 30');
    await page.click('[data-pk-inside]');
    await page.waitForFunction(() => /Couldn't search inside/.test(document.getElementById('picker-list').textContent), null, { polling: 100 });
    gh.noArchive = false;
    await page.evaluate(() => window.__panel.openPicker('repo'));
    await page.waitForSelector('#picker-list .pk-file');
    await page.fill('#picker-search', 'cooldown = 30');
    await page.click('[data-pk-inside]');
    const row = page.locator(`[data-pk-file="${at}owner/Limits.java"]`);
    await row.waitFor();
    assert.match(await row.textContent(), /3: static final int COOLDOWN = 30;/);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'picker-search');
    await row.click();
    assert.match(await page.textContent('#picker-count'), /1 file/);
    // The text is there now: the next search needs no press and no download
    await page.fill('#picker-search', 'small shop');
    await page.waitForSelector('[data-pk-file="README.md"]');
    assert.equal(got.archives, 2);
  } finally { await b.close(); }
});
