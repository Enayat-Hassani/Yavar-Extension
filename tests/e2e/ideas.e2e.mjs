// Ideas: a creative search in rounds. Your topic runs the scan and then the
// ideas round on its own; it waits for your pick before the critique, which
// runs the last round on its own and ends the tool.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from './harness.mjs';

test('Ideas scans, makes ideas, waits for your pick, then critiques and deepens', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const pause = (ms) => new Promise(x => setTimeout(x, ms));
      const asks = [];
      p.askInThread = async (o) => { asks.push(o); return 'ok'; };
      p.openSideChat = () => null;   // one chat, as before
      const chip = () => document.querySelector('.composer-tool .composer-item-name')?.textContent || '';
      const send = async (text) => { p.threadInput.value = text; p.sendComposer(); await pause(200); };
      document.querySelector('.home [data-home="ideas"]').click();
      await pause(200);
      const start = { chip: chip(), placeholder: p.threadInput.placeholder };
      await send('cheaper bus tickets');
      const paused = { chip: chip(), placeholder: p.threadInput.placeholder, asked: asks.length };
      await send('I2 and I5');
      return { start, paused, end: chip(), prompts: asks.map(a => a.prompt.split('\n')[0]), labels: asks.map(a => a.label) };
    });
    assert.deepEqual(r.start, { chip: 'Ideas 1/4 · Scan', placeholder: 'What do you want ideas for?' });
    assert.equal(r.paused.asked, 2);
    assert.equal(r.paused.chip, 'Ideas 3/4 · Critique');
    assert.match(r.paused.placeholder, /Which ideas or directions/);
    assert.equal(r.end, '');
    assert.deepEqual(r.prompts, ['I want genuinely new ideas for: cheaper bus tickets', 'Now make ideas with these methods, 2 or 3 ideas each:',
      'Develop these: I2 and I5', 'Take the three strongest that survived. For each:']);
    assert.deepEqual(r.labels, ['cheaper bus tickets', 'Diverge (next round)', 'I2 and I5', 'Deepen (next round)']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a round edited in Settings is the text Ideas sends', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const p = window.__panel;
      const pause = (ms) => new Promise(x => setTimeout(x, ms));
      await chrome.storage.sync.set({ ideas: { prompts: { scan: 'Only look at prices for: {{text}}', diverge: 'Two wild ideas, no more.' } } });
      const asks = [];
      p.askInThread = async (o) => { asks.push(o); return 'ok'; };
      p.openSideChat = () => null;
      document.querySelector('.home [data-home="ideas"]').click();
      await pause(200);
      p.threadInput.value = 'bus tickets';
      p.sendComposer();
      await pause(200);
      return asks.map(a => a.prompt);
    });
    // The edited rounds are sent; the round nobody edited keeps its default
    assert.deepEqual(r, ['Only look at prices for: bus tickets', 'Two wild ideas, no more.']);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

// A stand-in second chat: answers S1, S2… (or fails), and records what it was sent
const SIDE_STUB = `(fail) => ({
  model: { id: 'chatgpt', name: 'ChatGPT' }, asks: [], closed: false, stopped: false, frame: document.createElement('iframe'),
  ask(prompt) { this.asks.push(prompt); return fail ? Promise.reject(new Error('no reply from the AI')) : Promise.resolve('S' + this.asks.length); },
  stop() { this.stopped = true; },
  close() { this.closed = true; }
})`;

test('with a second chat, both scan and make ideas, review each other once, and the open chat merges', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async (stub) => {
      const p = window.__panel;
      const pause = (ms) => new Promise(x => setTimeout(x, ms));
      const side = eval(stub)(false);
      p.openSideChat = () => side;
      const home = [];
      p.askInThread = async (o) => { home.push(o); return 'H' + home.length; };
      const send = async (text) => { p.threadInput.value = text; p.sendComposer(); await pause(300); };
      document.querySelector('.home [data-home="ideas"]').click();
      await pause(200);
      await send('cheaper bus tickets');
      const paused = { chip: document.querySelector('.composer-tool .composer-item-name')?.textContent || '', closed: side.closed,
        cards: [...document.querySelectorAll('#thread-body .answer-card .answer-title')].map(t => t.textContent) };
      await send('I1');
      return { home: home.map(o => o.prompt), labels: home.map(o => o.label), side: side.asks, paused, sideAfter: side.asks.length };
    }, SIDE_STUB);
    // Scan: the same prompt in both
    assert.match(r.home[0], /^I want genuinely new ideas for: cheaper bus tickets/);
    assert.equal(r.side[0], r.home[0]);
    // Diverge: each with the other's findings, under its own letter
    assert.match(r.home[1], /found these[\s\S]*\nS1\n[\s\S]*Number your ideas A1/);
    assert.match(r.side[1], /found these[\s\S]*\nH1\n[\s\S]*Number your ideas B1/);
    // Exchange: each reviews the other's ideas
    assert.match(r.home[2], /without seeing yours:\n\nS2\n[\s\S]*AX1/);
    assert.match(r.side[2], /without seeing yours:\n\nH2\n[\s\S]*BX1/);
    // Merge, in the open chat: the other side's ideas and its review
    assert.match(r.home[3], /Its ideas \(B1…\):\n\nS2\n[\s\S]*\n\nS3\n/);
    assert.deepEqual(r.labels.slice(0, 4), ['cheaper bus tickets', 'Diverge (next round)', 'Exchange (next round)', 'Merge (next round)']);
    // Then it waits for your pick; Critique and Deepen are the open chat's,
    // and the second chat stays open (the chat view still shows it) until Ideas ends
    assert.equal(r.paused.chip, 'Ideas 3/4 · Critique');
    assert.equal(r.paused.closed, false);
    assert.deepEqual(r.paused.cards, ['ChatGPT', 'ChatGPT', 'ChatGPT']);
    assert.equal(r.sideAfter, 3);
    assert.match(r.home[4], /^Develop these: I1/);
    assert.equal(r.home.length, 6);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('in the thread, both chats\' answers to a round sit side by side, with the round\'s prompt centred between them', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    await page.setViewportSize({ width: 800, height: 700 });
    await page.evaluate(async (stub) => {
      const p = window.__panel;
      const side = eval(stub)(false);
      p.openSideChat = () => side;
      // The real askInThread, with the open chat's answer stubbed
      p.showAnswerIn = async (c, title) => { p.answerCard(c, { title }).done('home'); return 'H'; };
      document.querySelector('.home [data-home="ideas"]').click();
      await new Promise(x => setTimeout(x, 200));
      p.threadInput.value = 'cheaper bus tickets';
      p.sendComposer();
      await new Promise(x => setTimeout(x, 400));
    }, SIDE_STUB);
    const layout = () => page.evaluate(() => [...document.querySelectorAll('#thread-body .thread-pair')].map((pair) => {
      const [a, s] = [...pair.children].map(c => c.getBoundingClientRect());
      return { titles: [...pair.querySelectorAll('.answer-title')].map(t => t.textContent),
        sideBySide: Math.abs(a.top - s.top) < 1 && s.left > a.right - 1,
        promptCentred: getComputedStyle(pair.previousElementSibling).alignSelf === 'center' };
    }));
    const wide = await layout();
    // Scan, Diverge and Exchange each make a pair: the open chat's answer, then the second chat's
    assert.equal(wide.length, 3);
    for (const p of wide) assert.deepEqual(p, { titles: ['ChatGPT', 'ChatGPT'], sideBySide: true, promptCentred: true });
    await page.setViewportSize({ width: 390, height: 700 });
    assert.ok((await layout()).every(p => !p.sideBySide));
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a second chat that does not answer leaves the rest of Ideas to the open chat', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async (stub) => {
      const p = window.__panel;
      const pause = (ms) => new Promise(x => setTimeout(x, ms));
      const side = eval(stub)(true);
      p.openSideChat = () => side;
      const home = [];
      p.askInThread = async (o) => { home.push(o); return 'H' + home.length; };
      document.querySelector('.home [data-home="ideas"]').click();
      await pause(200);
      p.threadInput.value = 'cheaper bus tickets';
      p.sendComposer();
      await pause(300);
      return { home: home.map(o => o.prompt), side: side.asks.length, closed: side.closed,
        note: document.getElementById('notification-text')?.textContent || '',
        chip: document.querySelector('.composer-tool .composer-item-name')?.textContent || '' };
    }, SIDE_STUB);
    assert.equal(r.side, 1);
    assert.equal(r.closed, true);
    assert.match(r.note, /ChatGPT didn't answer · Ideas goes on in .+ alone/);
    // The open chat's scan stands, and Diverge is the one-chat round
    assert.equal(r.home.length, 2);
    assert.match(r.home[1], /^Now make ideas with these methods/);
    assert.equal(r.chip, 'Ideas 3/4 · Critique');
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('the chat view shows both chats while Ideas has a second one, and one again after', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async (stub) => {
      const p = window.__panel;
      const pause = (ms) => new Promise(x => setTimeout(x, ms));
      const side = eval(stub)(false);
      p.openSideChat = () => side;
      const split = () => p.aiFrame.parentElement.classList.contains('has-side-chat');
      document.querySelector('.home [data-home="ideas"]').click();
      await pause(200);
      const inApp = split();
      p.setView('chat');
      const inChat = { split: split(), hidden: side.frame.hasAttribute('aria-hidden'), tab: side.frame.tabIndex };
      p.setView('app');
      const back = { split: split(), hidden: side.frame.hasAttribute('aria-hidden') };
      p.setView('chat');
      p.endIdeas();
      return { inApp, inChat, back, ended: split() };
    }, SIDE_STUB);
    assert.equal(r.inApp, false);
    assert.deepEqual(r.inChat, { split: true, hidden: false, tab: 0 });
    assert.deepEqual(r.back, { split: false, hidden: true });
    assert.equal(r.ended, false);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('ending Ideas closes the second chat', async () => {
  const b = await launch();
  try {
    const page = await b.open('sidepanel.html');
    const closed = await page.evaluate(async (stub) => {
      const p = window.__panel;
      const pause = (ms) => new Promise(x => setTimeout(x, ms));
      const side = eval(stub)(false);
      p.openSideChat = () => side;
      document.querySelector('.home [data-home="ideas"]').click();
      await pause(200);
      p.clearComposerTool();
      return side.closed;
    }, SIDE_STUB);
    assert.equal(closed, true);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

// The real second frame, on a stand-in chat page (chat sites refuse headless
// browsers). The page is cross-origin, so it talks only by messages: it
// reports each one it gets as { action: 'GOT', data }, and { action: 'SAY',
// data } makes it post `data` to the panel from the frame, as ai-bridge.js does.
const FAKE_CHAT = `<!doctype html><script>
addEventListener('message', (e) => {
  if (e.data?.action === 'SAY') parent.postMessage(e.data.data, '*');
  else parent.postMessage({ action: 'GOT', data: e.data }, '*');
});
</script>`;

test('the second chat frame waits for its bridge, trusts only its own frame, and reads the answer', async () => {
  const b = await launch();
  try {
    await b.ctx.route('https://fake-chat.test/**', (route) => route.fulfill({ contentType: 'text/html', body: FAKE_CHAT }));
    const page = await b.open('sidepanel.html');
    const r = await page.evaluate(async () => {
      const { SideChat } = await import('./src/panel/sidechat.js');
      const pause = (ms) => new Promise(x => setTimeout(x, ms));
      const side = new SideChat({ id: 'chatgpt', name: 'ChatGPT', url: 'https://fake-chat.test/' }, document.querySelector('.iframe-container'));
      await new Promise((ok) => side.frame.addEventListener('load', ok, { once: true }));
      const w = side.frame.contentWindow;
      // What the frame received; the load ping (BRIDGE_PING) is the frame's, not a request
      const all = [];
      addEventListener('message', (e) => { if (e.source === w && e.data?.action === 'GOT') all.push(e.data.data); });
      const got = () => all.filter(m => m.action !== 'BRIDGE_PING');
      const say = async (data) => { w.postMessage({ action: 'SAY', data }, '*'); await pause(50); };
      const progress = [];
      const answer = side.ask('Hello', (t) => progress.push(t));
      await pause(100);
      const beforeReady = got().length;
      await say({ action: 'BRIDGE_READY' });
      await pause(1000);   // the message box renders just after the bridge
      const sent = got().map(m => m.action + (m.prompt ? ':' + m.prompt : ''));
      const id = got()[0].requestId;
      // A reply from outside this frame is ignored
      window.postMessage({ action: 'ANSWER_SETTLED', requestId: id, text: 'forged' }, '*');
      await say({ action: 'ANSWER_PROGRESS', requestId: id, text: 'Hi' });
      await say({ action: 'ANSWER_SETTLED', requestId: id, text: 'Hi there' });
      const text = await answer;
      // A failure the bridge reports rejects with its meaning
      const failing = side.ask('Again').catch(e => e.message);
      await pause(100);
      await say({ action: 'ANSWER_WATCH_NOT_SENT', requestId: got().at(-2).requestId });
      const failed = await failing;
      // ■ rejects what it was waiting for; closing removes the frame
      const stopping = side.ask('Third').catch(e => e.message);
      await pause(100);
      side.stop();
      const stopped = await stopping;
      await pause(100);
      const stopSent = got().at(-1).action;
      side.close();
      return { beforeReady, sent, text, progress, failed, stopped, stopSent, inPage: !!document.querySelector('.side-chat') };
    });
    assert.equal(r.beforeReady, 0);
    assert.deepEqual(r.sent, ['WATCH_FOR_ANSWER', 'AUTO_SUBMIT_PROMPT:Hello']);
    assert.equal(r.text, 'Hi there');
    assert.deepEqual(r.progress, ['Hi']);
    assert.match(r.failed, /didn't send the message/);
    assert.equal(r.stopped, 'stopped');
    assert.equal(r.stopSent, 'STOP_WATCH');
    assert.equal(r.inPage, false);
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
