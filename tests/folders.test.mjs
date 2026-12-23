import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeId, sameFolder } from '../src/utils/folders.js';

test('a folder keeps its name as its id until another folder has it', () => {
  assert.equal(freeId('app', new Set()), 'app');
  assert.equal(freeId('app', new Set(['app'])), 'app (2)');
  assert.equal(freeId('app', new Set(['app', 'app (2)'])), 'app (3)');
});

test('folders are compared by entry, not by name', async () => {
  const f = (name, key) => ({ name, key, isSameEntry: async (o) => o.key === key });
  assert.equal(await sameFolder(f('app', 1), f('app', 1)), true);
  assert.equal(await sameFolder(f('app', 1), f('app', 2)), false);
  const old = { name: 'app', isSameEntry: async () => { throw new Error('no'); } };
  assert.equal(await sameFolder(old, f('app', 2)), true);
});
