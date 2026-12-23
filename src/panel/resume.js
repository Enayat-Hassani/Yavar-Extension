// The conversation, kept while the browser is open: closing the panel, or
// Chrome reloading it, brings back the questions, their answers and the
// message being written. Kept per window in chrome.storage.session, which is
// memory only, so a private chat never reaches the disk.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.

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
    const thread = {
      turns, items, asking: this._asking || '', draft: this.threadInput?.value || '',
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
      this.addThreadQuestion(saved.asking);
      const note = document.createElement('div');
      note.className = 'thread-note';
      note.textContent = 'The panel closed before this answer arrived. Edit the question to ask it again.';
      this.threadBody.appendChild(note);
    }
    this.composerItems = saved.items || [];
    if (saved.draft && !this.threadInput.value) this.threadInput.value = saved.draft;
    this.renderComposer();
    this.threadInput.dispatchEvent(new Event('input'));
    this.threadBody.lastElementChild?.scrollIntoView({ block: 'end' });
  }
}
