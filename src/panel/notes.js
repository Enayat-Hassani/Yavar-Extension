// The notes scratchpad.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.

export class NotesPart {
  // Reading and appending take turns, so an answer added while the notes are
  // still loading isn't overwritten by them
  notesTurn(work) {
    this._notesTurn = (this._notesTurn || Promise.resolve()).then(work, work);
    return this._notesTurn;
  }

  // Append a captured answer to the Notes doc. With the notes closed the
  // editor may be empty or behind what's stored, so they're read first.
  // Resolves to whether it was saved.
  appendToNotes(entry) {
    return this.notesTurn(async () => {
      if (!this.notesOpen || !this._notesReady) await this.readNotes();
      if (!this._notesReady) {
        this.showNotification("⚠️ Your notes couldn't be read, so nothing was added");
        return false;
      }
      return this.appendNote(entry);
    });
  }

  appendNote(entry) {
    const stamp = new Date(entry.ts).toLocaleString();
    const promptBlock = entry.prompt ? `**Prompt:** ${entry.prompt}\n\n` : '';
    const block = `\n\n---\n### ${entry.platform} · ${stamp}\n${promptBlock}${entry.answer || ''}\n`;
    const current = this.cmEditor.getValue();
    this.cmEditor.setValue(current ? current + block : block.trimStart());
    return this.saveNotes();
  }

  initCodeMirror() {
    this.cmEditor = CodeMirror(this.notesEditorContainer, {
      mode: null,
      theme: 'yavar',
      lineNumbers: false,
      lineWrapping: true,
      tabSize: 2,
      indentWithTabs: false,
      placeholder: 'Write notes, code snippets, ideas...',
      autofocus: false
    });
    this.cmEditor.on('change', () => { if (!this._notesSyncing) this.saveNotes(); });
    this._notesBy = { id: crypto.randomUUID(), n: 0 };
  }

  toggleNotes() {
    this.notesOpen = !this.notesOpen;
    if (this.notesOpen) {
      // Notes are the Library's second tab: the answers tab steps aside
      this._libTab = 'notes';
      this.historyPanel?.classList.add('hidden');
      this.notesPanel.classList.remove('hidden');
      this.loadNotes();
      this.cmEditor.refresh();
      this.cmEditor.focus();
    } else {
      this.notesPanel.classList.add('hidden');
      this.saveNotes();
    }
  }

  loadNotes() {
    this._notesReady = false;   // until they're read, the editor must not be saved over them
    return this.notesTurn(() => this.readNotes());
  }

  async readNotes() {
    this._notesReady = false;
    try {
      const { yavarNotes } = await chrome.storage.local.get('yavarNotes');
      this.cmEditor.setValue(yavarNotes || '');
      this._notesReady = true;
    } catch (e) {
      console.error('[Yavar] Failed to load notes:', e);
    }
  }

  // The notes were changed in another Yavar window: this editor follows, so
  // typing here doesn't write an older copy over them
  onNotesChanged(changes) {
    if (!changes.yavarNotes || !this._notesReady) return;
    const by = changes.yavarNotesBy?.newValue;
    if (by?.id === this._notesBy.id && by.n !== this._notesBy.n) return;   // more of this window's typing is on its way
    const text = changes.yavarNotes.newValue || '';
    if (text === this.cmEditor.getValue()) return;
    const cursor = this.cmEditor.getCursor();
    const { left, top } = this.cmEditor.getScrollInfo();
    this._notesSyncing = true;
    this.cmEditor.setValue(text);
    this._notesSyncing = false;
    this.cmEditor.setCursor(cursor, null, { scroll: false });
    this.cmEditor.scrollTo(left, top);
  }

  async saveNotes() {
    if (!this._notesReady) return false;
    try {
      // Marked as this window's write, so the others take it and this one doesn't take it back
      this._notesBy = { ...this._notesBy, n: this._notesBy.n + 1 };
      await chrome.storage.local.set({ yavarNotes: this.cmEditor.getValue(), yavarNotesBy: this._notesBy });
      return true;
    } catch (e) {
      this.showNotification(`⚠️ Your notes weren't saved: ${e.message}`);
      return false;
    }
  }

  // One stray click shouldn't wipe notes
  handleClearNotesClick() {
    if (!this.cmEditor.getValue()) return;
    if (!this.confirmTwice('notes', 'Click again to clear your notes')) return;
    const before = this.cmEditor.getValue();
    this.clearNotes();
    // Undo keeps what was written since
    this.showNotification('Notes cleared', { undo: () => {
      const since = this.cmEditor.getValue();
      this.cmEditor.setValue(since ? `${before}\n\n${since}` : before);
    } });
  }

  downloadNotes() {
    const text = this.cmEditor.getValue();
    if (!text.trim()) {
      this.showNotification('Notes are empty');
      return;
    }
    this.downloadText(`yavar-notes-${this.fileDateStamp()}.md`, text);
  }

  fileDateStamp() {
    return new Date().toISOString().slice(0, 10);
  }

  downloadText(filename, text, mime = 'text/markdown') {
    const url = URL.createObjectURL(new Blob([text], { type: mime + ';charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  clearNotes() {
    this.cmEditor.setValue('');   // saved by the editor's change event
  }

  async copyNotes() {
    try {
      await navigator.clipboard.writeText(this.cmEditor.getValue());
      this.showNotification('Copied notes to clipboard!');
    } catch (e) {
      console.error('[Yavar] Failed to copy notes:', e);
    }
  }
}
