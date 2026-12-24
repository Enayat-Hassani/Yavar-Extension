// Saved answers: storage, the panel, and export.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.

import { renderMarkdown } from '../utils/markdown.js';
import { message } from '../utils/states.js';

// Answers drawn at once; the rest wait behind a button
const PAGE = 60;
const PREVIEW = 400;

// Made once: building a date format costs more than using it a hundred times
const CLOCK = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat([], { day: 'numeric', month: 'short' });
const DAY_YEAR = new Intl.DateTimeFormat([], { day: 'numeric', month: 'short', year: 'numeric' });
const FULL = new Intl.DateTimeFormat([], { dateStyle: 'full', timeStyle: 'short' });

// "Today, 14:05", "22 Dec", or with the year when it isn't this one
function savedOn(ts, now = new Date()) {
  const d = new Date(ts);
  if (d.toDateString() === now.toDateString()) return `Today, ${CLOCK.format(d)}`;
  return (d.getFullYear() === now.getFullYear() ? DAY : DAY_YEAR).format(d);
}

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
      this.showProblem(/quota/i.test(e.message)
        ? "Not saved: Yavar's storage is full. Export the Library, then delete some answers"
        : `The answer wasn't saved: ${e.message}`);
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
      this.showProblem(`Couldn't bring them back: ${e.message}`);
    }
    this.renderHistory();
  }

  async handleClearHistoryClick() {
    if (!(await this.getHistory()).length) return;
    if (!this.confirmTwice('history', 'Click again to delete every saved answer')) return;
    await this.clearHistory();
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
      this.historyList.innerHTML = history.length
        ? message(`No saved answers match “${this.historySearch.value.trim()}”`, { actions: [{ label: 'Clear the search', attr: 'data-act="clear-search"' }] })
        : message('No saved answers yet. Press the bookmark under an answer to keep it here.');
      return;
    }

    const shown = Math.max(PAGE, this._historyShown || 0);
    this.historyList.innerHTML = filtered.slice(0, shown).map(e => {
      const date = savedOn(e.ts);
      const answer = e.answer || '';
      const promptLine = e.prompt
        ? `<div class="history-prompt" title="${this.escapeHtml(e.prompt)}">${this.escapeHtml(e.prompt.slice(0, 140))}</div>`
        : '';
      return `
        <div class="history-item" data-id="${e.id}">
          <div class="history-meta">
            <span class="history-platform">${this.escapeHtml(e.platform || 'AI')}</span>
            ${e.topic ? `<button class="history-topic" data-topic="${this.escapeHtml(e.topic)}" title="Show answers about ${this.escapeHtml(e.topic)}">${this.escapeHtml(e.topic)}</button>` : ''}
            <time class="history-date" title="${FULL.format(new Date(e.ts))}">${date}</time>
          </div>
          ${promptLine}
          <div class="history-answer md" data-act="expand" data-id="${e.id}">${this.savedPreview(e)}</div>
          <div class="history-item-actions">
            ${answer.length > PREVIEW ? `<button class="history-btn" data-act="more" data-id="${e.id}" aria-expanded="false">Read all</button>` : ''}
            <button class="history-btn" data-act="copy" data-id="${e.id}">Copy</button>
            <button class="history-btn" data-act="notes" data-id="${e.id}">→ Notes</button>
            <button class="history-btn history-btn-danger" data-act="delete" data-id="${e.id}">Delete</button>
          </div>
        </div>`;
    }).join('') + (filtered.length > shown
      ? `<button type="button" class="history-btn history-more" data-act="page">Show older answers (${filtered.length - shown})</button>` : '');
  }

  // Previews are kept: the list is drawn again on every key of a search
  savedPreview(entry) {
    this._previews = this._previews || new WeakMap();
    let html = this._previews.get(entry);
    if (html == null) this._previews.set(entry, html = this.savedMarkdown(entry.answer || '', true));
    return html;
  }

  // A saved answer as it looked when it was written; the preview is its start
  savedMarkdown(answer, preview = false) {
    const box = document.createElement('div');
    box.innerHTML = renderMarkdown(preview && answer.length > PREVIEW ? answer.slice(0, PREVIEW) + '…' : answer).html;
    box.querySelectorAll('.is-folded').forEach(el => el.classList.remove('is-folded'));
    box.querySelectorAll('[data-md-act]').forEach(el => el.remove());
    return box.innerHTML;
  }

  handleHistoryListClick(e) {
    if (e.target.closest('[data-act="clear-search"]')) {
      this.historySearch.value = '';
      this.renderHistory();
      this.historySearch.focus();
      return;
    }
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
    if (act === 'page') { this._historyShown = Math.max(PAGE, this._historyShown || 0) + PAGE; this.renderHistory(); return; }
    if (act === 'more') this.toggleHistoryAnswer(btn.closest('.history-item').querySelector('.history-answer'));
    else if (act === 'copy') this.copyHistoryEntry(id);
    else if (act === 'notes') this.insertHistoryToNotes(id);
    else if (act === 'delete') this.deleteHistoryEntry(id);
  }

  // Swap the short preview for the full answer (and back). Full text is only
  // read on demand so the list stays light with many long entries.
  async toggleHistoryAnswer(el) {
    const btn = el.closest('.history-item').querySelector('[data-act="more"]');
    if (!btn || window.getSelection()?.toString()) return; // all of it shows, or text is being selected
    const expanded = el.classList.toggle('expanded');
    const answer = (await this.getHistory()).find(x => x.id === el.dataset.id)?.answer || '';
    el.innerHTML = this.savedMarkdown(answer, !expanded);
    btn.textContent = expanded ? 'Show less' : 'Read all';
    btn.setAttribute('aria-expanded', String(expanded));
  }

  async copyHistoryEntry(id) {
    const entry = (await this.getHistory()).find(x => x.id === id);
    if (!entry) return;
    try {
      await navigator.clipboard.writeText(entry.answer || '');
      this.showNotification('Answer copied');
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
