// Picking up where you left off: the conversation and unfinished reading.
// The conversation is kept while the browser is open: closing the panel, or
// Chrome reloading it, brings back the questions, their answers and the
// message being written. Kept per window in chrome.storage.session, which is
// memory only, so a private chat never reaches the disk.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.

import { folderById } from '../utils/folders.js';

// chrome.storage.session holds 10 MB for everything; a longer conversation
// keeps its newest turns
const KEEP_CHARS = 1500000;

export class ResumePart {
  async savedThread() {
    try {
      this._threadKey = `thread:${(await chrome.windows.getCurrent()).id}`;
      return (await chrome.storage.session.get(this._threadKey))[this._threadKey] || null;
    } catch (e) { return null; }
  }

  // Called when a question goes out, when its answer is in, and as you type
  keepThread() {
    clearTimeout(this._keepTimer);
    if (!this._threadKey || !this._threadRestored) return;
    let room = KEEP_CHARS;
    const fits = (n) => (room -= n) >= 0;
    const turns = this.threadTurns().map(({ q, a, by }) => ({ q, a, by })).reverse()
      .filter(t => fits(t.q.length + t.a.length)).reverse();
    const items = this.composerItems.filter(it => fits(JSON.stringify(it).length));
    // Too big to keep: the question alone, without a button that asks it again
    const asking = this._asking && (fits(JSON.stringify(this._asking).length) ? this._asking : { label: this._asking.label });
    const thread = {
      turns, items, asking, draft: this.threadInput?.value || '',
      title: document.getElementById('thread-title')?.textContent || ''
    };
    const empty = !turns.length && !items.length && !thread.asking && !thread.draft.trim();
    (empty ? chrome.storage.session.remove(this._threadKey) : chrome.storage.session.set({ [this._threadKey]: thread }))
      .catch(e => console.warn('[Yavar] The conversation was not kept:', e.message));
  }

  keepThreadSoon() {
    clearTimeout(this._keepTimer);
    this._keepTimer = setTimeout(() => this.keepThread(), 400);
  }

  restoreThread(saved) {
    this._threadRestored = true;
    if (!saved) return;
    if (saved.turns.length || saved.asking) this.openThread({ title: saved.title });
    this._turns = saved.turns.map((t) => {
      this.addThreadQuestion(t.q);
      const card = this.answerCard(this.threadBody, { title: t.by, saveAs: { prompt: t.q }, openInChat: false });
      card.done(t.a);
      return { ...t, el: card.el };
    });
    // The chat behind it is a new one: the next question carries the conversation
    this._handoff = this._turns.length > 0;
    if (saved.asking) {
      const { label, again } = saved.asking;
      const { items = [], typed = label } = again?.ask || again?.project || {};
      this.addThreadQuestion(label, items, typed);
      const asked = this.threadBody.lastElementChild;
      const note = document.createElement('div');
      note.className = 'thread-note';
      note.textContent = 'The panel closed before this answer arrived.' + (again ? '' : ' Edit the question to ask it again.');
      if (again) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'answer-chip';
        btn.textContent = 'Ask again';
        btn.addEventListener('click', () => this.askSaved(again, () => { asked.remove(); note.remove(); }));
        note.append(btn);
        note.classList.add('has-action');
      }
      this.threadBody.appendChild(note);
    }
    this.composerItems = saved.items || [];
    if (saved.draft && !this.threadInput.value) this.threadInput.value = saved.draft;
    this.renderComposer();
    this.threadInput.dispatchEvent(new Event('input'));
    this.threadBody.lastElementChild?.scrollIntoView({ block: 'end' });
  }

  // Ask a question the panel closed on. `clear` takes the unanswered one away.
  async askSaved({ ask, project, repo }, clear) {
    if (this.threadBusy()) { this.showNotification('Wait for the current answer, or press ■ to stop it'); return; }
    if (ask) { clear(); return this.askInThread(ask); }
    try {
      // A folder needs Chrome's permission again, within this click
      if (repo.source === 'local') await (await folderById(repo.repo))?.requestPermission({ mode: 'read' });
      if (!(await this.restoreSource(repo))) throw new Error(`open the ${repo.repo} folder again first`);
    } catch (e) {
      this.showProblem(`Could not ask again: ${e.message}`);
      return;
    }
    this._askTree = this.repoTree;
    this.composerTool = 'repo';
    this.renderComposer();
    clear();
    return this.askProject(project);
  }

  // ----- What you're partway through reading -----

  // A short list beside the saved walks (which can be megabytes), newest
  // first: the files and GitHub changes begun and not finished. A folder's
  // own changes are left out: they are read afresh from Changes.
  async noteReading(id, w) {
    const c = w.change;
    if (!w.blocks?.length || c?.local) return;
    const n = w.blocks.length;
    const progress = c ? this.changeProgress(w) : '';
    const finished = c ? /^(All|Read)/.test(progress) : w.current === n - 1 && w.range.end >= w.total;
    const t = this.repoTree;
    const entry = {
      id, ts: Date.now(), change: !!c, block: w.current,
      name: c ? c.title || c.label : w.path.split('/').pop(),
      where: c ? `${c.owner}/${c.repo}` : this.repoDisplayName(),
      at: c ? progress || 'Just begun' : `Block ${w.current + 1} of ${n}`,
      repo: c || !t ? null : { source: t.source || 'github', owner: t.owner, repo: t.repo, ref: t.ref, name: this.repoDisplayName() }
    };
    try {
      const { readingNow = [] } = await chrome.storage.local.get('readingNow');
      const rest = readingNow.filter(r => r.id !== id);
      await chrome.storage.local.set({ readingNow: finished ? rest : [entry, ...rest].slice(0, 12) });
    } catch (e) { /* the walk itself is saved */ }
  }

  async dropReading(ids) {
    try {
      const { readingNow = [] } = await chrome.storage.local.get('readingNow');
      const left = readingNow.filter(r => !ids.includes(r.id));
      if (left.length < readingNow.length) await chrome.storage.local.set({ readingNow: left });
    } catch (e) { /* dropped when it's opened */ }
  }

  async loadReadingNow() {
    try {
      const { readingNow = [], firstRun } = await chrome.storage.local.get(['readingNow', 'firstRun']);
      this._readingNow = readingNow;
      this._firstRun = !!firstRun;
      this.renderHome();
    } catch (e) { /* the start page without them */ }
  }

  async firstRunDone() {
    this._firstRun = false;
    this.renderHome();
    try { await chrome.storage.local.remove('firstRun'); } catch (e) { /* shown once more */ }
  }

  async resumeReading(id) {
    const r = (this._readingNow || []).find(x => x.id === id);
    if (!r) return;
    // A folder needs Chrome's permission again after a restart, within this click
    if (r.repo?.source === 'local') {
      const handle = await folderById(r.repo.repo);
      try { await handle?.requestPermission({ mode: 'read' }); } catch (e) { /* restoreSource says what to do */ }
    }
    if (!(await this.reopenWalk({ id, block: r.block }, r.repo))) return this.dropReading([id]);
    this.followWalk();
  }
}
