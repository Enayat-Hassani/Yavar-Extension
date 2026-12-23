// Saved answers: storage, the panel, and export.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.

export class HistoryPart {
  // History is kept in memory after the first read (it can be several MB);
  // writes go through setHistory, and changes from another Yavar window come
  // in through storage.onChanged.
  async getHistory() {
    if (this._history) return this._history;
    try {
      const { yavarHistory } = await chrome.storage.local.get('yavarHistory');
      this._history = Array.isArray(yavarHistory) ? yavarHistory : [];
    } catch (e) {
      console.error('[Yavar] Failed to load history:', e);
      return [];
    }
    return this._history;
  }

  // Stored first: the list never shows an answer that wasn't kept
  async setHistory(list) {
    await chrome.storage.local.set({ yavarHistory: list });
    this._history = list;
  }

  // Resolves to whether it was saved: long answers can fill the 10 MB Chrome
  // gives an extension. Nothing is deleted to make room: that's for you to do.
  async addHistoryEntry(entry) {
    try {
      await this.setHistory([entry, ...(await this.getHistory())]);
      return true;
    } catch (e) {
      console.error('[Yavar] Failed to save the answer:', e);
      this.showNotification(/quota/i.test(e.message)
        ? "⚠️ Not saved: Yavar's storage is full. Export the Library, then delete some answers"
        : `⚠️ The answer wasn't saved: ${e.message}`);
      return false;
    }
  }

  async deleteHistoryEntry(id) {
    const gone = (await this.getHistory()).filter(e => e.id === id);
    if (!gone.length) return;
    await this.setHistory(this._history.filter(e => e.id !== id));
    this.renderHistory();
    this.showNotification('Answer deleted', { undo: () => this.restoreHistory(gone) });
  }

  async clearHistory() {
    const gone = await this.getHistory();
    await this.setHistory([]);
    this.renderHistory();
    this.showNotification(`Deleted ${gone.length} saved answer${gone.length === 1 ? '' : 's'}`, { undo: () => this.restoreHistory(gone) });
  }

  // Undo: deleted answers go back in their place, beside any saved since
  async restoreHistory(gone) {
    const now = await this.getHistory();
    const have = new Set(now.map(e => e.id));
    try {
      await this.setHistory([...now, ...gone.filter(e => !have.has(e.id))].sort((a, b) => (b.ts || 0) - (a.ts || 0)));
    } catch (e) {
      this.showNotification(`⚠️ Couldn't bring them back: ${e.message}`);
    }
    this.renderHistory();
  }

  async handleClearHistoryClick() {
    if (!(await this.getHistory()).length) return;
    if (!this.confirmTwice('history', 'Click again to delete every saved answer')) return;
    await this.clearHistory();
  }

  toggleHistory() {
    if (this.historyPanel.classList.contains('hidden')) this.openLibrary('answers');
    else this.historyPanel.classList.add('hidden');
  }

  // The Library: saved answers and notes, one sheet with two tabs. It opens
  // on the tab used last; `tab` picks one.
  openLibrary(tab = this._libTab || 'answers') {
    this._libTab = tab;
    if (tab === 'notes') {
      this.historyPanel.classList.add('hidden');
      if (!this.notesOpen) this.toggleNotes();
      return;
    }
    if (this.notesOpen) this.toggleNotes();
    this.renderHistory();
    this.historyPanel.classList.remove('hidden');
    this.historySearch.focus();
  }

  async renderHistory() {
    const history = await this.getHistory();
    const q = (this.historySearch?.value || '').toLowerCase().trim();
    const filtered = q
      ? history.filter(e =>
          (e.answer || '').toLowerCase().includes(q) ||
          (e.prompt || '').toLowerCase().includes(q) ||
          (e.platform || '').toLowerCase().includes(q) ||
          (e.topic || '').toLowerCase().includes(q))
      : history;

    if (!filtered.length) {
      this.historyList.innerHTML = `<div class="history-empty">${
        history.length
          ? 'No matches.'
          : 'No saved answers yet.<br>Open an AI chat, then click <strong>Save answer</strong> (or press Ctrl+Shift+S).'
      }</div>`;
      return;
    }

    this.historyList.innerHTML = filtered.map(e => {
      const date = new Date(e.ts).toLocaleString();
      const answer = e.answer || '';
      const preview = this.escapeHtml(answer.slice(0, 240)) + (answer.length > 240 ? '…' : '');
      const promptLine = e.prompt
        ? `<div class="history-prompt" title="${this.escapeHtml(e.prompt)}">${this.escapeHtml(e.prompt.slice(0, 140))}</div>`
        : '';
      return `
        <div class="history-item" data-id="${e.id}">
          <div class="history-meta">
            <span class="history-platform">${this.escapeHtml(e.platform || 'AI')}</span>
            ${e.topic ? `<button class="history-topic" data-topic="${this.escapeHtml(e.topic)}" title="Show answers about ${this.escapeHtml(e.topic)}">${this.escapeHtml(e.topic)}</button>` : ''}
            <span class="history-date">${date}</span>
          </div>
          ${promptLine}
          <div class="history-answer" data-act="expand" data-id="${e.id}" title="Click to expand">${preview}</div>
          <div class="history-item-actions">
            <button class="history-btn" data-act="copy" data-id="${e.id}">Copy</button>
            <button class="history-btn" data-act="notes" data-id="${e.id}">→ Notes</button>
            <button class="history-btn history-btn-danger" data-act="delete" data-id="${e.id}">Delete</button>
          </div>
        </div>`;
    }).join('');
  }

  handleHistoryListClick(e) {
    const topicEl = e.target.closest('.history-topic');
    if (topicEl) {
      this.historySearch.value = topicEl.dataset.topic;
      this.renderHistory();
      return;
    }
    const answerEl = e.target.closest('.history-answer[data-act="expand"]');
    if (answerEl) {
      this.toggleHistoryAnswer(answerEl);
      return;
    }
    const btn = e.target.closest('.history-btn');
    if (!btn) return;
    const { act, id } = btn.dataset;
    if (act === 'copy') this.copyHistoryEntry(id);
    else if (act === 'notes') this.insertHistoryToNotes(id);
    else if (act === 'delete') this.deleteHistoryEntry(id);
  }

  // Swap the short preview for the full answer (and back). Full text is only
  // read on demand so the list stays light with many long entries.
  async toggleHistoryAnswer(el) {
    if (window.getSelection()?.toString()) return; // don't collapse while selecting text
    const expanded = el.classList.toggle('expanded');
    const answer = (await this.getHistory()).find(x => x.id === el.dataset.id)?.answer || '';
    el.textContent = expanded ? answer : answer.slice(0, 240) + (answer.length > 240 ? '…' : '');
    el.title = expanded ? 'Click to collapse' : 'Click to expand';
  }

  async copyHistoryEntry(id) {
    const entry = (await this.getHistory()).find(x => x.id === id);
    if (!entry) return;
    try {
      await navigator.clipboard.writeText(entry.answer || '');
      this.showNotification('📋 Answer copied to clipboard');
    } catch (err) {
      console.error('[Yavar] Failed to copy history entry:', err);
    }
  }

  async insertHistoryToNotes(id) {
    const entry = (await this.getHistory()).find(x => x.id === id);
    if (!entry) return;
    if (await this.appendToNotes(entry)) this.showNotification('📝 Added to notes');
  }

  // Everything in the Library as one Markdown file: the saved answers, then the notes
  async exportHistory() {
    const history = await this.getHistory();
    let notes = '';
    try { notes = ((await chrome.storage.local.get('yavarNotes')).yavarNotes || '').trim(); } catch (e) { /* no notes */ }
    if (!history.length && !notes) {
      this.showNotification('Nothing in the Library to export yet');
      return;
    }
    const blocks = history.map(e => {
      const head = `## ${e.topic ? e.topic + ' · ' : ''}${e.platform || 'AI'} · ${new Date(e.ts).toLocaleString()}`;
      const src = e.url ? `\n\n<${e.url}>` : '';
      const prompt = e.prompt ? `\n\n**Prompt:**\n\n${e.prompt}` : '';
      return `${head}${src}${prompt}\n\n**Answer:**\n\n${e.answer || ''}`;
    });
    const md = `# Yavar Library\n\nExported ${new Date().toLocaleString()} · ${history.length} answer(s)${notes ? ' and your notes' : ''}\n\n---\n\n` +
      blocks.join('\n\n---\n\n') + (notes ? `${blocks.length ? '\n\n---\n\n' : ''}# Notes\n\n${notes}` : '') + '\n';
    this.downloadText(`yavar-library-${this.fileDateStamp()}.md`, md);
    this.showNotification(`⬇️ Exported ${history.length} answer(s)${notes ? ' and your notes' : ''}`);
  }
}
