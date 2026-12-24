// The design system holds: pages take type, shape and colour from
// styles/tokens.css, and never name a token that isn't defined.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../styles/${f}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const pages = { sidepanel: ['editor'], options: [], reader: ['editor'] };

for (const [page, more] of Object.entries(pages)) {
  test(`${page}.css keeps to the tokens`, () => {
    const css = read(page);
    const rules = css.replace(/:root \{[^}]*\}/g, '').replace(/url\("[^"]*"\)/g, '').replace(/mask-image:[^;}]*/g, '');
    assert.deepEqual(rules.match(/font-size: [\d.]+px/g) || [], [], 'type off the scale');
    assert.deepEqual((rules.match(/border-radius: [\d.]+px/g) || []).filter(r => parseFloat(r.split(' ')[1]) > 2), [], 'radius off the scale');
    assert.deepEqual(rules.match(/#[0-9a-f]{3,8}\b/gi) || [], [], 'a colour of its own');
    const all = [read('tokens'), css, ...more.map(read)].join('\n');
    const defined = new Set([...all.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
    const missing = [...all.matchAll(/var\((--[\w-]+)\)/g)].map(m => m[1]).filter(v => !defined.has(v));
    assert.deepEqual([...new Set(missing)], [], 'a token nobody defines');
  });
}
