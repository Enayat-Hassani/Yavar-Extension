import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDEA_STEPS, ideasPrompt, ideaSteps, lacksText, pickSecond, clip, CLIP_CHARS, withFindings, exchangePrompt, mergePrompt } from '../src/utils/ideas.js';

test('a round you answer carries your text; a round that runs on its own needs none', () => {
  for (const s of IDEA_STEPS) {
    assert.equal(/\{\{\s*text\s*\}\}/.test(s.body), !s.auto, s.id);
    assert.equal(!!s.ask, !s.auto, s.id);
  }
});

test('the first round asks for what you want ideas for, and ideas come only after research', () => {
  assert.equal(IDEA_STEPS[0].auto, undefined);
  assert.match(IDEA_STEPS[0].body, /No ideas yet/);
  // You pick what to develop before the critique, so the rounds pause there
  assert.equal(IDEA_STEPS.findIndex(s => s.id === 'critique'), 2);
  assert.equal(IDEA_STEPS[2].auto, undefined);
});

test('ideasPrompt puts the text in place, $ signs and all', () => {
  const p = ideasPrompt(IDEA_STEPS[0], '  cheaper bus tickets for $2 $& less  ');
  assert.match(p, /^I want genuinely new ideas for: cheaper bus tickets for \$2 \$& less\n/);
  assert.doesNotMatch(p, /\{\{/);
});

test('ideaSteps applies only the edits, and an empty edit keeps the default', () => {
  const steps = ideaSteps({ critique: 'Pick: {{text}}', scan: '   ', nope: 'x' });
  assert.deepEqual(steps.map(s => s.id), IDEA_STEPS.map(s => s.id));
  const by = Object.fromEntries(steps.map(s => [s.id, s]));
  assert.deepEqual([by.critique.body, by.critique.edited], ['Pick: {{text}}', true]);
  assert.deepEqual([by.scan.body, by.scan.edited], [IDEA_STEPS[0].body, false]);
  assert.equal(by.diverge.edited, false);
  assert.equal(by.critique.auto, undefined);   // the rest of the round is kept
  assert.equal(ideaSteps().some(s => s.edited), false);
});

test('a round you answer needs {{text}}; a round that runs on its own does not', () => {
  const ask = IDEA_STEPS.find(s => !s.auto);
  const auto = IDEA_STEPS.find(s => s.auto);
  assert.equal(lacksText(ask, 'No placeholder here'), true);
  assert.equal(lacksText(ask, 'Develop {{ text }}'), false);
  assert.equal(lacksText(auto, 'No placeholder here'), false);
});

const MODELS = [
  { id: 'gemini', name: 'Gemini', enabled: true, custom: false },
  { id: 'chatgpt', name: 'ChatGPT', enabled: false, custom: false },
  { id: 'mine', name: 'Mine', enabled: true, custom: true },
  { id: 'claude', name: 'Claude', enabled: true, custom: false }
];

test('the second chat is an enabled built-in chat that is not the open one', () => {
  assert.equal(pickSecond(MODELS, 'gemini', 'auto').id, 'claude');   // ChatGPT off, Mine has no bridge
  assert.equal(pickSecond(MODELS, 'claude').id, 'gemini');
  assert.equal(pickSecond(MODELS, 'gemini', 'off'), null);
  assert.equal(pickSecond(MODELS, 'gemini', 'chatgpt'), null);   // chosen, but turned off since
  assert.equal(pickSecond(MODELS, 'gemini', 'gemini'), null);    // the open chat can't be its own second
  assert.equal(pickSecond(MODELS, 'gemini', 'mine'), null);
  assert.equal(pickSecond(MODELS.slice(0, 3), 'gemini'), null);  // no other chat to use
});

test('an answer pasted into the other chat is cut, and says so', () => {
  assert.equal(clip('  short  '), 'short');
  const long = clip('x'.repeat(CLIP_CHARS + 50));
  assert.ok(long.startsWith('x'.repeat(CLIP_CHARS)));
  assert.ok(!long.includes('x'.repeat(CLIP_CHARS + 1)));
  assert.match(long, /the rest was cut/);
});

test('each side makes ideas with the other side\'s findings, under its own letter', () => {
  const body = ideasPrompt(IDEA_STEPS[1]);
  const a = withFindings(body, 'F1. Fares rose 20%.', 'A');
  assert.match(a, /F1\. Fares rose 20%\./);
  assert.ok(a.includes(body));
  assert.match(a, /A1, A2/);
  assert.match(withFindings(body, 'F9', 'B'), /B1, B2/);
});

test('each side reviews the other\'s ideas and adds its own, numbered apart', () => {
  const p = exchangePrompt('B1. Shared cabs at night.', 'A');
  assert.match(p, /B1\. Shared cabs at night\./);
  assert.match(p, /weakest/);
  assert.match(p, /AX1, AX2, AX3/);
});

test('the merge gets the other side\'s ideas and review, and tags where each idea came from', () => {
  const p = mergePrompt('B1. Shared cabs.', 'B2 is weak. BX1. Fare pooling.');
  assert.match(p, /B1\. Shared cabs\./);
  assert.match(p, /BX1\. Fare pooling\./);
  for (const tag of ['[both]', '[only A]', '[only B]', '[from critique]']) assert.ok(p.includes(tag), tag);
  assert.match(p, /I1, I2/);
  // Without the other side's review there is no BX to merge
  const lone = mergePrompt('B1. Shared cabs.', null);
  assert.doesNotMatch(lone, /Its review/);
  assert.doesNotMatch(lone, /BX…/);
});
