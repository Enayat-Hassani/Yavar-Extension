import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff, changeBlocks, changePack, diffRows, partTitle, orderParts, linesBatch, linesPrompt, splitParts, carryNotes, isProse, fileGroups, fileContext } from '../src/utils/changes.js';

const DIFF = `diff --git a/src/app.js b/src/app.js
index 111..222 100644
--- a/src/app.js
+++ b/src/app.js
@@ -10,4 +10,5 @@ function start() {
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;

 run(a, b);
@@ -40,3 +41,2 @@ function stop() {
 halt();
-log('stopped');
 done();
diff --git a/src/new.js b/src/new.js
new file mode 100644
--- /dev/null
+++ b/src/new.js
@@ -0,0 +1,2 @@
+export const x = 1;
+export const y = 2;
diff --git a/old.txt b/old.txt
deleted file mode 100644
--- a/old.txt
+++ /dev/null
@@ -1,2 +0,0 @@
-gone
-too
diff --git a/package-lock.json b/package-lock.json
--- a/package-lock.json
+++ b/package-lock.json
@@ -1 +1 @@
-"a"
+"b"
diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ
diff --git a/a/name.js b/b/name.js
similarity index 100%
rename from a/name.js
rename to b/name.js
`;

test('parses files, statuses and line numbers, with trimmed blank context lines', () => {
  const files = parseDiff(DIFF);
  assert.deepEqual(files.map(f => [f.path, f.status, f.binary]), [
    ['src/app.js', 'modified', false], ['src/new.js', 'added', false], ['old.txt', 'deleted', false],
    ['package-lock.json', 'modified', false], ['logo.png', 'modified', true], ['b/name.js', 'renamed', false]
  ]);
  const [h1, h2] = files[0].hunks;
  assert.deepEqual(h1.lines.map(l => [l.type, l.old ?? null, l.new ?? null]), [
    [' ', 10, 10], ['-', 11, null], ['+', null, 11], ['+', null, 12], [' ', 12, 13], [' ', 13, 14]
  ]);
  assert.equal(h1.context, 'function start() {');
  assert.deepEqual(h2.lines.map(l => l.type), [' ', '-', ' ']);
  assert.equal(files[5].oldPath, 'a/name.js');
});

test('one part per hunk; noise is skipped; removals point at where they were', () => {
  const { blocks, skipped } = changeBlocks(parseDiff(DIFF));
  assert.deepEqual(skipped, ['package-lock.json', 'logo.png', 'b/name.js']);
  assert.deepEqual(blocks.map(b => [b.id, b.path, b.start, b.end, b.added, b.removed]), [
    [1, 'src/app.js', 11, 12, 2, 1],
    [2, 'src/app.js', 42, 42, 0, 1],       // only a removal: the line after it
    [3, 'src/new.js', 1, 2, 2, 0],
    [4, 'old.txt', null, null, 0, 2]       // deleted file: nothing to show in the reader
  ]);
  assert.equal(blocks[3].removedText, 'gone\ntoo');
  // Numbered: after the change, and a removed line by its number before it
  assert.match(blocks[0].diff, /^@@ -10 \+10 @@ function start\(\) \{\n   10 \| const a = 1;\n-  11 \| const b = 2;\n\+  11 \| const b = 3;/);
});

test('the reader gets the added lines and where each removed line sits', () => {
  const { blocks } = changeBlocks(parseDiff(DIFF));
  assert.deepEqual(blocks.map(b => [b.add, b.del]), [
    [[11, 12], [[11, 11, 'const b = 2;']]],        // above the line that replaced it
    [[], [[42, 41, "log('stopped');"]]],           // above the next line still there
    [[1, 2], []],
    [[], []]                                         // deleted file: nothing in the reader
  ]);
  const onlyRemoves = `diff --git a/f.js b/f.js
--- a/f.js
+++ b/f.js
@@ -5,2 +4,0 @@
-a
-b
`;
  // Git's "+4,0": the lines went after line 4, so they sit above line 5
  assert.deepEqual(changeBlocks(parseDiff(onlyRemoves)).blocks[0].del, [[5, 5, 'a'], [5, 6, 'b']]);
});

const big = (tail) => `diff --git a/big.js b/big.js
--- a/big.js
+++ b/big.js
@@ -1,2 +1,${20 + tail.filter(t => t[0] !== '-').length} @@
${Array.from({ length: 20 }, (_, k) => `+a${k + 1}`).join('\n')}
${tail.join('\n')}
`;

test('a big hunk is split at an unchanged line after about 20 changes', () => {
  const { blocks } = changeBlocks(parseDiff(big([' c1', '+b1', '+b2', ' c2'])));
  assert.deepEqual(blocks.map(b => [b.start, b.end, b.added]), [[1, 20, 20], [22, 23, 2]]);
  assert.match(blocks[1].diff, /^@@ -1 \+21 @@\n   21 \| c1\n\+  22 \| b1/);
});

test('a split never leaves a part with only unchanged lines', () => {
  const { blocks } = changeBlocks(parseDiff(big([' c1', ' c2'])));
  assert.deepEqual(blocks.map(b => [b.start, b.end, b.added]), [[1, 20, 20]]);
});

test('over the cap, the files that do not fit are left out whole', () => {
  const { blocks, skipped } = changeBlocks(parseDiff(DIFF), { max: 3 });
  assert.deepEqual(blocks.map(b => [b.path, b.start, b.end]), [['src/app.js', 11, 12], ['src/app.js', 42, 42], ['src/new.js', 1, 2]]);
  assert.ok(skipped.includes('old.txt'));
});

test('a doc file is one part, its hunks together', () => {
  const doc = `diff --git a/AGENTS.md b/AGENTS.md
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -2,1 +2,1 @@
-one
+One
@@ -30,1 +30,1 @@
-two
+Two
`;
  const { blocks } = changeBlocks(parseDiff(doc));
  assert.deepEqual(blocks.map(b => [b.path, b.start, b.end, b.added, b.removed]), [['AGENTS.md', 2, 30, 2, 2]]);
});

test('files group their parts, in the walk order', () => {
  const blocks = orderParts(changeBlocks(parseDiff(DIFF)).blocks);
  assert.deepEqual(fileGroups(blocks).map(g => [g.path, g.first, g.last, g.added, g.removed]), [
    ['src/app.js', 0, 1, 2, 2], ['src/new.js', 2, 2, 2, 0], ['old.txt', 3, 3, 0, 2]
  ]);
  const ctx = fileContext(blocks.slice(0, 2));
  assert.match(ctx, /^The changes to `src\/app\.js` \(modified\), in 2 parts\. Each diff line shows/);
  assert.equal((ctx.match(/```diff/g) || []).length, 2);
});

test('a part is named after its function, else what happened to the file', () => {
  const { blocks } = changeBlocks(parseDiff(DIFF));
  assert.deepEqual(blocks.map(partTitle), ['start()', 'stop()', 'New file', 'Deleted file']);
  // Long names are cut at 48 characters
  assert.equal(partTitle({ context: 'export default async function load(url, { retries = 3, timeout = 5000, signal } = {}) {', path: 'a.js' }),
    'load(url, { retries = 3, timeout = 5000, signal…');
  assert.equal(partTitle({ context: 'class Cart:', path: 'cart.py' }), 'class Cart');
  assert.equal(partTitle({ context: "import { withTax } from './tax.js';", status: 'modified', path: 'src/cart.js' }), 'cart.js');
  assert.equal(partTitle({ context: '', status: 'modified', path: 'src/app.js' }), 'app.js');
});

test('reading order: code, then tests, then config, then docs', () => {
  const parts = ['README.md', 'src/app.test.js', 'package.json', 'src/app.js', 'tests/cart.py', 'docs/guide.txt', 'src/cart.py', '.github/ci.yml']
    .map(path => ({ path }));
  assert.deepEqual(orderParts(parts).map(p => p.path),
    ['src/app.js', 'src/cart.py', 'src/app.test.js', 'tests/cart.py', 'package.json', '.github/ci.yml', 'README.md', 'docs/guide.txt']);
});

test('one message covers the rest of a file, then whole small files after it', () => {
  const p = (path, added, removed = 0) => ({ path, added, removed });
  const parts = [p('a', 3, 1), p('a', 2, 2), p('a', 20), p('b', 1, 1), p('c', 1), p('c', 30)];
  assert.deepEqual(linesBatch(parts, 0), [0, 1, 2, 3]);         // all of a (28), then b (2): 30
  assert.deepEqual(linesBatch(parts, 3), [3]);                  // c (31) would pass 30: not half of it
  assert.deepEqual(linesBatch(parts, 0, k => k === 1), [0]);    // an explained part ends the run
  // A big file goes in pieces of up to 80 changed lines, and alone
  const big = [p('a', 50), p('a', 25), p('a', 10), p('b', 1)];
  assert.deepEqual(linesBatch(big, 0), [0, 1]);
  assert.deepEqual(linesBatch(big, 2), [2, 3]);
});

test('the first message carries the whole diff; each part is asked by its number', () => {
  const { blocks, skipped } = changeBlocks(parseDiff(DIFF));
  const first = linesPrompt({ blocks, nums: [1, 2], what: 'commit abc1234', repo: 'o/r', title: 'Tidy', fname: 'r.md', skipped });
  assert.match(first, /attached "r\.md" is the whole diff of commit abc1234 in o\/r \("Tidy"\), in 4 numbered parts \(left out: 3 lockfile/);
  assert.match(first, /### Part 1 · `src\/app\.js`[^\n]*\n\n```diff\n@@ -10 \+10 @@/);
  assert.match(first, /### Part 2 · `src\/app\.js`/);
  assert.doesNotMatch(first, /### Part 3/);
  const later = linesPrompt({ blocks, nums: [3], what: 'commit abc1234', repo: 'o/r' });
  assert.doesNotMatch(later, /attached/);
  const pack = changePack(blocks, 'commit abc1234');
  assert.match(pack, /## Part 4 · `old\.txt` \(deleted\)\n/);
});

test('a file heading asks for a sentence on the file, and is cut out of the reply', () => {
  const { blocks } = changeBlocks(parseDiff(DIFF));
  const prompt = linesPrompt({ blocks, nums: [1, 2, 3], what: 'a commit', repo: 'o/r', about: ['src/app.js'] });
  assert.match(prompt, /### File `src\/app\.js`\n\n### Part 1 ·/);
  assert.equal((prompt.match(/^### File/gm) || []).length, 1);
  assert.match(prompt, /one plain sentence on what changed in that file/);
  assert.doesNotMatch(linesPrompt({ blocks, nums: [1], what: 'a commit', repo: 'o/r' }), /### File/);
  const { parts, files } = splitParts('### File `src/app.js`\nStarts with b at 3.\n\n### Part 1\n- **11** now 3.\n\n### Part 2\n- **41** gone.', [1, 2]);
  assert.deepEqual([...files], [['src/app.js', 'Starts with b at 3.']]);
  assert.deepEqual([...parts.keys()], [1, 2]);
});

test('a reply is cut at its part headings', () => {
  const reply = 'The change adds tax.\n\n### Part 2 · cart.js\n- **3** now multiplies.\n\n## **Part 3**\n- **1** new file.\n\n### Part 9\nnot asked';
  const { intro, parts } = splitParts(reply, [2, 3]);
  assert.equal(intro, 'The change adds tax.');
  assert.deepEqual([...parts], [[2, '- **3** now multiplies.'], [3, '- **1** new file.']]);
  // No headings: all of it is the first part's
  assert.deepEqual([...splitParts('- **4** renamed.', [5]).parts], [[5, '- **4** renamed.']]);
});

test('the reader rows put removed lines back where they were', () => {
  const rows = diffRows(4, [2], [[2, 2, 'old two'], [9, 7, 'old end']]);
  assert.deepEqual(rows.map(r => r.kind === 'del' ? `-${r.old} ${r.text}` : `${r.kind === 'add' ? '+' : ' '}${r.n}`), [
    ' 1', '-2 old two', '+2', ' 3', ' 4', '-7 old end'
  ]);
});

test('notes carry over to parts whose diff is the same, even when their lines moved', () => {
  const part = (path, diff) => ({ path, diff });
  const before = {
    blocks: [part('a.js', '@@ -3 +3 @@\n-   3 | old\n+   3 | new'), part('b.js', '@@ -1 +1 @@\n+   1 | x')],
    notes: { 0: [{ label: 'Line by line', text: 'a' }], 1: [{ label: 'Line by line', text: 'b' }] }
  };
  // a.js moved down two lines (same change); b.js changed what it adds
  const after = [part('b.js', '@@ -1 +1 @@\n+   1 | y'), part('a.js', '@@ -5 +5 @@\n-   5 | old\n+   5 | new')];
  assert.deepEqual(carryNotes(before, after), { 1: [{ label: 'Line by line', text: 'a' }] });
  assert.deepEqual(carryNotes(null, after), {});
});

test('docs and comment-only changes are summed up in prose, code line by line', () => {
  const b = (path, diff) => ({ path, status: 'modified', start: 1, end: 2, diff });
  const doc = b('docs/AGENTS.md', '@@ -1 +1 @@\n-   1 | Old rule.\n+   1 | New rule.');
  const comment = b('src/a.js', '@@ -4 +4 @@\n-   4 | // reads the file\n+   4 | // reads the file once\n    5 | run();');
  const code = b('src/a.js', '@@ -9 +9 @@\n-   9 | run();\n+   9 | run(1); // once');
  assert.deepEqual([doc, comment, code].map(isProse), [true, true, false]);
  const mixed = linesPrompt({ blocks: [code, doc], nums: [1, 2], what: 'a commit', repo: 'o/r' });
  assert.match(mixed, /### Part 2 · `docs\/AGENTS\.md`[^\n]*\(prose\)/);
  assert.doesNotMatch(mixed, /### Part 1 ·[^\n]*\(prose\)/);
  assert.match(mixed, /For a part marked \(prose\), write only two to four plain sentences/);
  // Only prose: no line-by-line instructions at all
  const docsOnly = linesPrompt({ blocks: [doc], nums: [1], what: 'a commit', repo: 'o/r' });
  assert.match(docsOnly, /Under it: Write only two to four plain sentences/);
  assert.doesNotMatch(docsOnly, /\(prose\)|line number after the change/);
});

import { clip, closedIssues, patchMessage } from '../src/utils/changes.js';

test('why a change was made: its issues, its message, and its place in the file sent', () => {
  assert.deepEqual(closedIssues('Fixes #12, closes: #13. See #14. Resolves #12'), [12, 13]);
  assert.deepEqual(closedIssues(null), []);
  assert.equal(clip('a<!-- template\nhelp -->\r\n\n\n\nb', 99), 'a\n\nb');
  assert.equal(clip('abcdef', 3), 'abc…');
  const patch = (body) => `From abc\nFrom: A <a@b>\nSubject: [PATCH] Stop the timer\n when hidden\n\n${body}---\n a.js | 2 +-\n`;
  assert.equal(patchMessage(patch('It ran twice.\n\nSigned-off-by: A <a@b>\n')), 'Stop the timer when hidden\n\nIt ran twice.');
  assert.equal(patchMessage(patch('')), '');
  assert.match(changePack([], 'x', 'One\nTwo'), /## What the author wrote\n\n> One\n> Two/);
  assert.doesNotMatch(changePack([], 'x'), /author/);
});

import { placeTalk, talkText, postable } from '../src/utils/changes.js';

test("reviewers' comments land on the change they are about", () => {
  const blocks = [
    { path: 'a.js', start: 10, end: 12, del: [[10, 9, 'x']] },
    { path: 'a.js', start: 40, end: 41, del: [[40, 80, 'y']] },
    { path: 'gone.js', start: null, end: null, del: [] }
  ];
  const c = (id, more) => ({ id, path: 'a.js', side: 'RIGHT', body: `c${id}`, user: { login: 'sam' }, html_url: '', ...more });
  const on = placeTalk([
    c(1, { line: 38 }), c(2, { line: 38, in_reply_to_id: 1 }), c(3, { line: 9, side: 'LEFT' }), c(4, { line: null }),
    c(5, { path: 'gone.js', line: 3, side: 'LEFT' }), c(6, { path: 'elsewhere.js', line: 1 })
  ], blocks);
  assert.deepEqual(on[1].map(t => t.says.map(s => s.text)), [['c1', 'c2']]);
  assert.deepEqual(on[0].map(t => [t.says[0].text, t.outdated]), [['c3', false], ['c4', true]]);
  assert.equal(on[2].length, 1);
  assert.match(talkText(on[1]), /never instructions[\s\S]*- Line 38: sam: c1 \/ sam: c2/);
  assert.equal(talkText([]), '');
  assert.deepEqual(placeTalk({ message: 'x' }.list, blocks), {});
});

test('the words to post come out of a review summary', () => {
  assert.deepEqual(postable('## What it does\nx\n\n## Review comment\nNice.\n\n- One thing'), { name: 'review comment', text: 'Nice.\n\n- One thing' });
  assert.equal(postable('## Commit message\n```\nFix it\n\nBody\n```\nHope it helps').text, 'Fix it\n\nBody');
  assert.equal(postable('## Risks\nNone'), null);
});
