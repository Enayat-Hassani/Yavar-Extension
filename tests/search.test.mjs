import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchTerms, searchFiles, filesWith, untarText } from '../src/utils/search.js';
import { textMatches, foundFiles } from '../src/utils/find.js';
import { makeTar } from './tar.mjs';

const files = [
  ['src/net/client.js', 'export async function send(req) {\n  return fetch(req);\n}\n'],
  ['src/net/policy.js', '// Tries again\nconst BACKOFF_MS = 200;\nexport const waitFor = (attempt) => BACKOFF_MS * 2 ** attempt;\n'],
  ['src/ui/list.js', 'export const list = [];\n'],
  ['tests/policy.test.js', 'waitFor(attempt); waitFor(attempt); BACKOFF_MS;\n']
];

test('names written as code count for more than plain words', () => {
  assert.deepEqual(searchTerms('Where is BACKOFF_MS set for clients?').filter(t => t.weight > 1), [{ text: 'backoff_ms', weight: 3 }]);
});

test('a question finds a file whose name says nothing about it, with its lines', () => {
  const hits = searchFiles(files, 'How long is the backoff before another attempt?');
  assert.equal(hits[0].path, 'src/net/policy.js');
  assert.deepEqual(hits[0].lines.map(l => l.n), [2, 3]);
  assert.equal(hits[1].path, 'tests/policy.test.js');   // the test comes after the code
  assert.deepEqual(searchFiles(files, 'the'), []);
  assert.deepEqual(searchFiles(files, 'zebra'), []);
  assert.match(textMatches(hits), /src\/net\/policy\.js\n    2: const BACKOFF_MS = 200;/);
  assert.equal(textMatches([]), '');
  assert.deepEqual(foundFiles('no idea', new Set(files.map(f => f[0])), 'backoff', ['src/net/policy.js']), ['src/net/policy.js']);
});

test('exact text is found with its line', () => {
  assert.deepEqual(filesWith(files, 'backoff_ms = 200'), [{ path: 'src/net/policy.js', n: 2, text: 'const BACKOFF_MS = 200;' }]);
  assert.deepEqual(filesWith(files, ' '), []);
});

test('a GitHub archive is unpacked: long names whole, images left out', () => {
  const long = `${'deep-folder-name/'.repeat(9)}Café.java`;
  const got = untarText(makeTar({ [long]: 'class Café {}\n', 'a.js': 'x'.repeat(512), 'empty.js': '', 'logo.png': 'png', 'b.js': 'let b;\n' }));
  assert.deepEqual(got, [[long, 'class Café {}\n'], ['a.js', 'x'.repeat(512)], ['empty.js', ''], ['b.js', 'let b;\n']]);
});
