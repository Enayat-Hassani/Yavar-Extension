// What Yavar reads from a web page: its shape kept, its furniture left out;
// and pages from several tabs in one question.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, wait } from './harness.mjs';

const LONG = 'A sentence long enough to count as the text of a page. '.repeat(5);
const PAGES = {
  '/guide': `<title>Guide</title><header>Site header</header><nav>Menu</nav><main><article>
    <header><h1>Retries   explained <a href="#top">#</a></h1><a href="/ci"><img alt="Build passing" width="90" height="20"></a></header><p>${LONG}<strong>Bold</strong> and <a href="/more">a link</a>.</p>
    <p style="display:none">secret trick</p><button>Subscribe</button>
    <ol><li>First</li><li><p>Second</p><ul><li>Inner <code>x = 1</code></li></ul></li></ol>
    <table><tr><th>Try</th><th>Wait</th></tr><tr><td>1</td><td>2|s</td></tr></table>
    <pre><code>npm i</code><small>SHELL</small><button>Copy</button></pre><pre class="language-js">if (a) {\n\n    retry();\n}<button>Copy (1)</button></pre><blockquote><p>Quoted</p></blockquote>
    </article></main><footer>Copyright</footer>`,
  '/thread': `<title>Thread</title><main>${['One', 'Two', 'Three'].map(x => `<article><p>${x} says ${LONG}</p></article>`).join('')}</main>`,
  '/bare': '<title>Bare</title><div>Line one<br>line two</div><table role="presentation"><tr><td>Cell a</td><td>Cell b</td></tr></table>'
};

async function serve(b) {
  await b.ctx.route('https://pages.example/**', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGES[new URL(r.request().url()).pathname] || 'none' }));
}
// The panel's own reading, of the tab at this address
const read = (panel, path, opts = {}) => panel.evaluate(async ([path, opts]) => {
  const [tab] = await chrome.tabs.query({ url: `https://pages.example${path}` });
  return (await window.__panel.getActivePageText(60000, { tab, ...opts })).text;
}, [path, opts]);

test('a page is read as it looks: headings, lists, tables and code, without its furniture', async () => {
  const b = await launch();
  try {
    await serve(b);
    for (const path of Object.keys(PAGES)) await (await b.ctx.newPage()).goto(`https://pages.example${path}`);
    const panel = await b.open('sidepanel.html');
    const guide = await read(panel, '/guide');
    assert.match(guide, /^# Guide\n\n## Retries explained\n\nA sentence/);
    assert.match(guide, /\[a link\]\(https:\/\/pages\.example\/more\)\./);
    assert.match(guide, /\n1\. First\n2\. Second\n {3}- Inner `x = 1`\n/);
    assert.match(guide, /\| Try \| Wait \|\n\| --- \| --- \|\n\| 1 \| 2\\\|s \|/);
    assert.match(guide, /```js\nif \(a\) \{\n\n {4}retry\(\);\n\}\n```/);
    assert.match(guide, /\n> Quoted$/);
    assert.doesNotMatch(guide, /secret|SHELL|Copy|Build|Subscribe|Menu|Site header|Copyright/);
    // As plain text, for a reader that isn't an AI
    const plain = await read(panel, '/guide', { plain: true });
    assert.match(plain, /\n\nRetries explained\n\n/);
    assert.doesNotMatch(plain, /`|\]\(|---/);
    // Every post of a discussion, not only the first
    assert.match(await read(panel, '/thread'), /One says[\s\S]*Two says[\s\S]*Three says/);
    assert.equal(await read(panel, '/bare'), '# Bare\n\nLine one\nline two\n\nCell a\n\nCell b');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('pages from other open tabs join one message, and one tap compares them', async () => {
  const b = await launch();
  try {
    await serve(b);
    for (const path of ['/guide', '/thread']) await (await b.ctx.newPage()).goto(`https://pages.example${path}`);
    const panel = await b.open('sidepanel.html');
    for (const name of ['Guide', 'Thread']) {
      await panel.click('#composer-add');
      await panel.click('[data-tool="choose_tab"]');
      await panel.locator('#tool-menu-list [data-tool^="tab:"]', { hasText: name }).click();
      await panel.locator('.composer-item', { hasText: name }).waitFor();
    }
    await panel.evaluate(() => { window.__panel.showAnswerIn = async (el, label, prompt, opts) => { window.asked = { prompt, files: opts.attachments.map(a => a.filename) }; return 'ok'; }; });
    await panel.click('#composer-modes [data-mode="compare"]');
    await wait(panel, 200);
    const asked = await panel.evaluate(() => window.asked);
    assert.deepEqual(asked.files, ['Guide.md', 'Thread.md']);
    assert.match(asked.prompt, /Compare these/);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
