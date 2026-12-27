import { test } from 'node:test';
import assert from 'node:assert/strict';
import { questionWords, likelyFiles, fileList, foundFiles, answerPrompt } from '../src/utils/find.js';

const paths = ['src/net/retry.js', 'src/net/client.js', 'src/ui/list.js', 'README.md', '.env', 'logo.png'];
const set = new Set(paths);

test('a question finds files by name', () => {
  assert.deepEqual(questionWords('How does the client handle retries?'), ['client', 'handle', 'retr']);
  assert.deepEqual(likelyFiles(paths, 'How does the client handle retries?').sort(), ['src/net/client.js', 'src/net/retry.js']);
  assert.deepEqual(likelyFiles(paths, 'What is this?'), []);
});

test('the file list is whole for a small project, and shows what matches in a big one', () => {
  assert.match(fileList(paths, ''), /retry\.js/);
  assert.doesNotMatch(fileList(paths, ''), /\.env|logo/);
  const big = Array.from({ length: 900 }, (_, i) => `pkg${i % 30}/file${i}.js`).concat('zz/deep/scheduler.js');
  const list = fileList(big, 'where is the scheduler?');
  assert.ok(list.split('\n').length < 520);
  assert.match(list, /Files whose paths match the question:\nzz\/deep\/scheduler\.js$/);
});

test("the finder's reply gives real files, however it is written", () => {
  assert.deepEqual(foundFiles('NEED: src/net/retry.js\nNEED: made/up.js\nNEED: .env', set, ''), ['src/net/retry.js']);
  assert.deepEqual(foundFiles('1. `src/net/client.js`\n- README.md - overview', set, ''), ['src/net/client.js', 'README.md']);
  assert.deepEqual(foundFiles('I am not sure.', set, 'the list'), ['src/ui/list.js']);
});

test('an answer is asked for from the code, with its lines', () => {
  const p = answerPrompt({ repo: 'o/r', question: 'Why?', fname: 'r-files.md', paths: ['a.js'] });
  assert.match(p, /attached "r-files\.md"/);
  assert.match(p, /START-END/);
  assert.doesNotMatch(answerPrompt({ repo: 'o/r', question: 'Why?' }), /attached/);
});

test('a later question brings the files its search finds that the chat has not got', async () => {
  const { moreFiles } = await import('../src/utils/find.js');
  const hits = [{ path: 'a.js', score: 10 }, { path: 'b.js', score: 6 }, { path: 'c.js', score: 1 }];
  assert.deepEqual(moreFiles(hits, [], 'q', () => false), ['a.js', 'b.js']);
  assert.deepEqual(moreFiles(hits, [], 'q', (p) => p === 'a.js'), ['b.js']);
  assert.deepEqual(moreFiles([], ['src/cart.js', 'src/x.js'], 'where is the cart', () => false), ['src/cart.js']);
});
