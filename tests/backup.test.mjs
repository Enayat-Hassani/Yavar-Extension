import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, merge, summary } from '../src/utils/backup.js';

const data = {
  yavarHistory: [{ id: 'b', ts: 2, answer: 'B' }, { id: 'a', ts: 1, answer: 'A' }],
  yavarNotes: 'from before',
  'walk:o/r:a.js': { blocks: [1] }, 'journey:o/r': { path: [] }, 'readMarks:o/r': ['a.js'],
  readingNow: [{ id: 'walk:o/r:a.js', ts: 5, name: 'a.js' }]
};

test('a backup leaves out keys, tokens, spending and consent', () => {
  const all = { ...data, openrouterKey: 'k', gatewayKey: 'k', githubToken: 't', morfiaToken: 't', apiSpend: { usd: 1 }, sendElsewhere: { x: true }, firstRun: true };
  assert.deepEqual(collect(all), data);
});

test('restored on an empty device, everything is back', () => {
  const r = merge({}, data);
  assert.deepEqual(r.patch, { ...data, yavarHistory: data.yavarHistory.map(e => ({ ...e, prompt: '', platform: '', topic: '' })) });
  assert.equal(summary(r), '2 answers, your notes and 2 readings');
});

test('restoring adds to what is here and replaces none of it', () => {
  const here = { yavarHistory: [{ id: 'c', ts: 3, answer: 'C' }, { id: 'a', ts: 1, answer: 'mine' }], yavarNotes: 'new notes',
    'walk:o/r:a.js': { blocks: [1, 2] }, 'readMarks:o/r': ['b.js'] };
  const { patch, readings } = merge(here, data);
  assert.deepEqual(patch.yavarHistory.map(e => e.id + e.answer), ['cC', 'bB', 'amine']);
  assert.equal(patch.yavarNotes, 'new notes\n\n---\n\nfrom before');
  assert.equal(patch['walk:o/r:a.js'], undefined);
  assert.deepEqual(patch['readMarks:o/r'], ['b.js', 'a.js']);
  assert.equal(readings, 1);
});

test('the same backup twice adds nothing the second time', () => {
  const once = merge({}, data).patch;
  const again = merge(once, data);
  assert.deepEqual(again.patch, {});
  assert.equal(summary(again), '');
});

test('a file from elsewhere cannot bring in keys, broken answers or unsafe ids', () => {
  const { patch } = merge({}, { githubToken: 'x', settings: 1, yavarNotes: 7, 'walk:x': 'text', readingNow: [{ id: 'walk:gone', name: 'x' }],
    yavarHistory: [null, { answer: 5 }, { id: '"><img>', ts: 'x', answer: 'ok', prompt: {} }] });
  assert.deepEqual(patch, { yavarHistory: [{ id: 'r0-2', ts: 0, answer: 'ok', prompt: '', platform: '', topic: '' }] });
  assert.deepEqual(merge({}, null).patch, {});
});
