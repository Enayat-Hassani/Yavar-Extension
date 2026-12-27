// The extras: IELTS practice and Add to Morfia (under Settings → Labs), and Ideas.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.

import { coachSteps, loadCoach, coachPrompt } from '../utils/coach.js';
import { materialFile, addToMorfia } from '../utils/material.js';
import { ideaSteps, loadIdeas, ideasPrompt, pickSecond, withFindings, exchangePrompt, mergePrompt } from '../utils/ideas.js';
import { SideChat } from './sidechat.js';

export class LabsPart {
  // IELTS coach: the article goes with the first step as a file; each send
  // wraps what you typed in the current step's prompt, then moves on
  async startCoach() {
    try {
      const [{ text, title, url }, { about, prompts }] = await Promise.all([this.getActivePageText(60000, { plain: true }), loadCoach()]);
      this._coach = { i: 0, steps: coachSteps(prompts), about, title, url, page: text };
      this.composerTool = 'coach';
      this.renderComposer();
      this.setView('app');
      this.threadInput.focus();
    } catch (e) {
      this.showProblem(e.message);
    }
  }

  async coachSend(text) {
    const c = this._coach;
    if (!c) return;
    this.composerTool = 'coach';
    this.renderComposer();
    const first = c.i === 0;
    const filename = (c.title.replace(/[^\w.-]+/g, '-').slice(0, 40) || 'article') + '.txt';
    const answer = await this.askInThread({
      title: c.title.slice(0, 60), label: text,
      prompt: await coachPrompt(c.steps[c.i], text, c),
      items: first ? [{ label: c.title.slice(0, 40) || 'This page' }] : [],
      attachments: first ? [{ filename, content: c.page, mime: 'text/plain' }] : []
    });
    if (this._coach !== c) return;   // ended or restarted while waiting
    // A failed answer keeps the step, so the attempt can be sent again
    if (answer != null) c.i++;
    if (c.i >= c.steps.length) { this._coach = null; this.composerTool = null; }
    this.renderComposer();
  }

  // Ideas: each send runs the current round, then any rounds that follow on
  // their own, and waits for you at the next round that asks something.
  // With a second chat (Settings → Prompts), Scan and Diverge run in both
  // chats at once (ideasBoth); the second one starts loading right away.
  async startIdeas() {
    this.endIdeas();
    const saved = await loadIdeas();
    const second = this.answerWith === 'api' ? null : pickSecond(this.models, this.getCurrentModel()?.id, saved.second);
    this._ideas = { i: 0, steps: ideaSteps(saved.prompts), side: second && this.openSideChat(second) };
    this.layoutChats();
    this.composerTool = 'ideas';
    this.renderComposer();
    this.setView('app');
    this.threadInput.focus();
  }

  // Its own method, so the browser tests can stand in a stub chat
  openSideChat(model) {
    return new SideChat(model, this.aiFrame.parentElement);
  }

  endIdeas() {
    this._ideas?.side?.close();
    this._ideas = null;
    this.layoutChats();
  }

  // The chat view shows the second chat beside the open one while there is
  // one; elsewhere it stays hidden behind it
  layoutChats() {
    const side = this._ideas?.side;
    const shown = this._view === 'chat' && !!side;
    this.aiFrame?.parentElement.classList.toggle('has-side-chat', shown);
    if (side) {
      side.frame.toggleAttribute('aria-hidden', !shown);
      side.frame.tabIndex = shown ? 0 : -1;
    }
  }

  async ideasSend(text) {
    const s = this._ideas;
    if (!s) return;
    // A second chat can still be answering after the open one finished
    if (s.running) { this.showNotification('Wait for this round to finish'); return; }
    this.composerTool = 'ideas';
    if (s.i === 0) s.topic = text;
    s.running = true;
    try {
      do {
        const step = s.steps[s.i];
        const ask = { title: `Ideas · ${s.topic.slice(0, 50)}`, label: step.auto ? `${step.name} (next round)` : text };
        const answer = s.side && (step.id === 'scan' || step.id === 'diverge')
          ? await this.ideasBoth(s, step, ask, ideasPrompt(step, text))
          : await this.askInThread({ ...ask, prompt: ideasPrompt(step, text) });
        if (this._ideas !== s) return;   // ended or restarted while waiting
        // A failed answer keeps the round, so it can be sent again
        if (answer == null) break;
        s.i++;
        this.renderComposer();
      } while (s.i < s.steps.length && s.steps[s.i].auto);
    } finally {
      s.running = false;
    }
    if (s.i >= s.steps.length) { this.endIdeas(); this.composerTool = null; }
    this.renderComposer();
  }

  // One round in both chats. Scan: the same prompt in each. Diverge: each
  // gets the other's findings, then they review each other's ideas once and
  // the open chat merges both sides. Resolves with the open chat's last
  // answer, or null to run the round again (both chats, from its start).
  async ideasBoth(s, step, ask, prompt) {
    if (step.id === 'scan') {
      const [home, side] = await this.askBoth(s, ask, prompt, prompt);
      if (home != null && side != null) s.findings = { home, side };
      return home;
    }
    const [homeIdeas, sideIdeas] = await this.askBoth(s, ask,
      withFindings(prompt, s.findings.side, 'A'), withFindings(prompt, s.findings.home, 'B'));
    if (homeIdeas == null || sideIdeas == null) return homeIdeas;
    const [homeReview, sideReview] = await this.askBoth(s, { ...ask, label: 'Exchange (next round)' },
      exchangePrompt(sideIdeas, 'A'), exchangePrompt(homeIdeas, 'B'));
    if (homeReview == null || this._ideas !== s) return null;
    // Critique and Deepen run in the open chat only; the second stays open
    // until Ideas ends, so the chat view can still show both
    return this.askInThread({ ...ask, label: 'Merge (next round)', prompt: mergePrompt(sideIdeas, sideReview) });
  }

  // The same round in the open chat and the second one at once, each with
  // its own prompt. The second chat's answer gets a card under the open
  // chat's. If it fails, the rest of the session runs in the open chat.
  async askBoth(s, ask, homePrompt, sidePrompt) {
    if (this.threadBusy()) { this.showNotification('Wait for the current answer, or press ■ to stop it'); return [null, null]; }
    const side = s.side;
    // askInThread draws its card before its first await, so it can be paired
    // with this one: side by side when the panel is wide, stacked otherwise
    const homeAsk = this.askInThread({ ...ask, prompt: homePrompt });
    const pair = document.createElement('div');
    pair.className = 'thread-pair';
    pair.append(this.threadBody.lastElementChild);
    this.threadBody.append(pair);
    const card = this.answerCard(pair, { title: side.model.name, openInChat: false });
    const sideAsk = side.ask(sidePrompt, (t) => card.update(t))
      .then((t) => { card.done(t); return t; }, (e) => { card.fail(e.message); return null; });
    const home = await homeAsk;
    let other = null;
    if (this._ideas === s) {
      // Still answering: keep ■ showing, so it can be stopped
      this.setBusy(true);
      try { other = await sideAsk; } finally { this.setBusy(false); }
    }
    if (other != null) {
      this._turns = [...this.threadTurns(), { q: ask.label, a: other, by: side.model.name, el: card.el }];
    } else if (this._ideas === s && s.side === side && !side.stopped) {
      side.close();
      s.side = null;
      this.layoutChats();
      this.showNotification(`${side.model.name} didn't answer · Ideas goes on in ${this.getCurrentModel()?.name || 'one chat'} alone`);
    }
    return [home, other];
  }

  // The article in the tab, added to Morfia's library, with the selected
  // passage as the place its reader opens
  async saveForMorfia() {
    try {
      const [{ settings }, { morfiaToken }] = await Promise.all([
        chrome.storage.sync.get('settings'), chrome.storage.local.get('morfiaToken')]);
      if (!morfiaToken) throw new Error("Add Morfia's connection code in Settings → Labs");
      const base = settings?.morfiaBase || 'http://localhost:8000';
      this.showNotification('Adding to Morfia…');
      const [tab] = await this.getActiveTabs();
      const [{ text, title, url }, quote] = await Promise.all([
        this.getActivePageText(110000, { plain: true }),
        // The selection is optional: without it Morfia opens at the top
        chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection() || '') })
          .then(([r]) => r?.result || '').catch(() => '')
      ]);
      const file = materialFile({
        title, url, text, quote,
        producer: 'Yavar ' + chrome.runtime.getManifest().version, capturedAt: new Date().toISOString()
      });
      if (!file.text) throw new Error('This page has no readable text');
      const added = await addToMorfia(file, { base, token: morfiaToken });
      this.showNotification(`${added.already ? 'Already in Morfia' : 'Added to Morfia'}: ${added.title}`);
    } catch (e) {
      this.showProblem(e.message);
    }
  }
}
