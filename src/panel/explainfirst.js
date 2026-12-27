// Explain it first: a part of your own change waits for your sentence on what
// it does. The AI then answers with only what the sentence left out or got
// wrong. Off until you turn it on under Changes; Just explain it skips a part.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.
//
// A checked sentence is kept as one of the part's notes ({ label, text, check }),
// so the part counts as read and the check moves with it like any answer.
// What is still being written lives in _firstDrafts, by part.

import { checkPrompt, parseCheck, checkSays, SENTENCE_MAX } from '../utils/explainfirst.js';
import { highlightLines } from '../utils/markdown.js';
import { isProse } from '../utils/changes.js';
import { langFromPath } from '../utils/github.js';

const SHOWN = 3;        // points before "smaller details"
const FOLD_ROWS = 24;   // code rows before the box folds

// A row that holds nothing but a comment, from its coloured HTML
const isCommentRow = (html) => html.includes('tok-c') && !html.replace(/<span class="tok-c">[^<]*<\/span>/g, '').trim();

export class ExplainFirstPart {
  async loadExplainFirst() {
    try { this._explainFirst = !!(await chrome.storage.local.get('explainFirst')).explainFirst; } catch (e) { /* stays off */ }
  }

  async setExplainFirst(on) {
    this._explainFirst = on;
    try { await chrome.storage.local.set({ explainFirst: on }); } catch (e) { this.showProblem(`That choice wasn't saved: ${e.message}`); }
  }

  explainFirstSwitch() {
    return `<label class="rv-first"><input type="checkbox" data-wk="first-toggle"${this._explainFirst ? ' checked' : ''}>` +
      `<span>Let me explain each change first<small>You write one sentence, then Yavar shows only what you left out.</small></span></label>`;
  }

  // What is being written for the open part. A walk made afresh starts clean.
  firstDraft(w = this.walk) {
    const id = `${w.key}|${w.created}|${w.current}`;
    this._firstDrafts = this._firstDrafts || {};
    return (this._firstDrafts[id] = this._firstDrafts[id] || { phase: '', text: '' });
  }

  // A check can come from a backup file, so its shape is looked at
  firstNote(w = this.walk) {
    return (w.notes?.[w.current] || []).findLast(n => typeof n.check?.sentence === 'string' && Array.isArray(n.check.points)) || null;
  }

  // Is the open part waiting for your sentence? Only code of your own that
  // has new lines to look at, and nothing said about it yet, unless you
  // chose to change your sentence.
  askingFirst(w = this.walk) {
    if (w?.change?.kind !== 'local' || !w.blocks) return false;
    const { phase } = this.firstDraft(w);
    if (phase === 'write' || phase === 'checking') return true;
    const b = w.blocks[w.current];
    return !!this._explainFirst && phase !== 'skip' && !!b.start && !isProse(b) && !w.notes?.[w.current]?.length;
  }

  // Your sentence and what came of it, above the code
  drawFirst() {
    const box = this.walkBody.querySelector('.wk-first');
    if (!box) return;
    const d = this.firstDraft();
    const note = this.firstNote();
    if (d.phase === 'checking') box.innerHTML = this.firstChecking(d);
    else if (this.askingFirst()) box.innerHTML = this.firstWrite(d, !!note);
    else if (note) box.innerHTML = this.firstResult(note.check, d);
    else box.innerHTML = '';
    const field = box.querySelector('textarea');
    box.onkeydown = (e) => {
      if (e.key === 'Escape' && d.phase === 'checking') {
        // Stops the check; the sheet stays open
        e.stopPropagation();
        this.stopFirst();
      } else if (e.target === field && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        this.checkSentence();
      }
    };
    if (!field) return;
    const grow = () => { field.style.height = 'auto'; field.style.height = `${field.scrollHeight + 2}px`; };
    field.addEventListener('input', () => { d.text = field.value; grow(); });
    grow();
  }

  firstWrite(d, again) {
    return `<label class="wk-first-label" for="wk-first-field">What does this change do?</label>` +
      `<textarea id="wk-first-field" class="wk-first-field" rows="1" maxlength="${SENTENCE_MAX}" placeholder="It…" aria-describedby="wk-first-hint">${this.escapeHtml(d.text)}</textarea>` +
      `<span class="sr-only" id="wk-first-hint">Enter checks your sentence. Shift and Enter makes a new line.</span>` +
      (d.problem ? `<p class="wk-first-say" role="alert">${this.escapeHtml(d.problem)}</p>` : '') +
      `<div class="wk-first-acts"><button type="button" class="wk-first-main" data-wk="first-check">Check my sentence</button>` +
        (again ? `<button type="button" class="wk-first-plain" data-wk="first-cancel">Cancel</button>`
          : `<button type="button" class="wk-first-plain" data-wk="first-skip">Just explain it</button>`) + `</div>`;
  }

  firstChecking(d) {
    return `<div class="wk-first-label">Your sentence</div>` +
      `<p class="wk-first-sent">${this.escapeHtml(d.text)}</p>` +
      // askForJson writes here what it is doing, and asks here before using another AI
      `<div class="sheet-live wk-first-say" role="status"><span class="sheet-live-hint">Checking your sentence</span></div>` +
      `<div class="wk-first-acts"><button type="button" class="wk-first-plain" data-wk="first-stop">Stop</button></div>`;
  }

  firstResult(check, d) {
    const esc = (t) => this.escapeHtml(t);
    const { sentence: s, points } = check;
    const q = points[0]?.quote;
    const said = q ? `${esc(s.slice(0, q.at))}<s>${esc(s.slice(q.at, q.at + q.length))}</s>${esc(s.slice(q.at + q.length))}` : esc(s);
    const shown = d.more ? points : points.slice(0, SHOWN);
    const left = points.length - shown.length;
    const last = this.walk.current === this.walk.blocks.length - 1;
    const row = (p, k) => {
      const text = (p.quote ? `<small>You wrote “${esc(s.slice(p.quote.at, p.quote.at + p.quote.length))}”</small>` : '') +
        esc(p.text).replace(/`([^`]+)`/g, '<code>$1</code>');
      return `<li>${p.lines ? `<button type="button" data-wk="first-point" data-k="${k}" aria-pressed="${d.open === k}">${text}</button>` : `<div tabindex="-1">${text}</div>`}</li>`;
    };
    return `<div class="wk-first-label">Your sentence</div>` +
      `<p class="wk-first-sent" tabindex="-1" aria-describedby="wk-first-says">${said}</p>` +
      `<p class="wk-first-say" id="wk-first-says">${esc(checkSays(check))}</p>` +
      (points.length ? `<h4 class="wk-first-head">Not in your sentence</h4><ul class="wk-first-list">${shown.map(row).join('')}</ul>` : '') +
      `<div class="wk-first-acts"><button type="button" class="wk-first-main" data-wk="${last ? 'summary' : 'next'}">${last ? 'Summary' : 'Next change'}</button>` +
        (left ? `<button type="button" class="wk-first-plain" data-wk="first-more">${left} smaller detail${left === 1 ? '' : 's'}</button>` : '') +
        `<button type="button" class="wk-first-plain" data-wk="first-edit">Edit</button></div>`;
  }

  // The part's code with its removed lines in place, as you read it before
  // answering. Comments often say what the code does, so they wait until
  // you have tried. True when it drew the box.
  fillFirstCode(host, text, b) {
    const asking = this.askingFirst();
    if (!asking && !this.firstNote()) return false;
    const d = this.firstDraft();
    const lang = langFromPath(b.path);
    const rows = [];
    const removed = (at) => (b.del || []).filter(([where]) => at(where))
      .forEach(([, no, t]) => rows.push({ no, html: highlightLines(t, lang)[0], cls: ' is-del', mark: '−' }));
    const added = new Set(b.add || []);
    highlightLines(text.replace(/\n$/, ''), lang).forEach((html, k) => {
      const no = b.start + k;
      removed(at => at === no);
      rows.push({ no, html, k, cls: added.has(no) ? ' is-add' : '', mark: added.has(no) ? '+' : '' });
    });
    removed(at => at > b.end);
    const comments = rows.filter(r => isCommentRow(r.html)).length;
    const hide = asking && !d.comments;
    const shown = hide ? rows.filter(r => !isCommentRow(r.html)) : rows;
    const fold = shown.length > FOLD_ROWS && !d.unfolded;
    const lines = asking ? null : this.firstNote().check.points[d.open]?.lines;
    const hot = (r) => lines && r.k >= lines[0] && r.k <= lines[1] ? ' is-hot' : '';
    host.classList.add('wk-first-code');
    host.classList.toggle('is-folded', fold);
    host.innerHTML =
      (asking && comments ? `<div class="wk-first-hush"><span>${comments} comment line${comments === 1 ? '' : 's'} ${hide ? 'hidden until you try' : 'shown'}</span>` +
        `<button type="button" class="wk-first-plain" data-wk="first-comments">${hide ? 'Show' : 'Hide'}</button></div>` : '') +
      `<pre><code>${shown.map(r => `<span class="wk-cl${r.cls}${hot(r)}"><i>${r.no}</i><b>${r.mark}</b><span>` +
        `${r.cls === ' is-del' ? '<span class="sr-only">Removed: </span>' : ''}${r.html}</span></span>`).join('')}</code></pre>` +
      (fold ? `<button type="button" class="md-code-more" data-wk="first-unfold">Show all ${shown.length} lines</button>` : '');
    host.hidden = false;
    return true;
  }

  async onFirstClick(act, el) {
    const d = this.firstDraft();
    const focus = (sel) => this.walkBody.querySelector(sel)?.focus({ preventScroll: true });
    if (act === 'first-check') return this.checkSentence();
    if (act === 'first-stop') return this.stopFirst();
    if (act === 'first-cancel') {
      d.phase = '';
      await this.renderWalk();
      return focus('[data-wk="first-edit"]');
    }
    if (act === 'first-edit') {
      Object.assign(d, { phase: 'write', text: this.firstNote()?.check.sentence || d.text, open: null, more: false, problem: '' });
      await this.renderWalk();
      return focus('.wk-first-field');
    }
    if (act === 'first-skip') {
      if (this.firstBusy()) return;
      // Drawn again without the question, the part is explained at once (autoLines)
      d.phase = 'skip';
      await this.renderWalk();
      return this.walkBody.focus({ preventScroll: true });
    }
    if (act === 'first-more') {
      d.more = true;
      this.drawFirst();
      return focus(`.wk-first-list li:nth-child(${SHOWN + 1}) > *`);
    }
    if (act === 'first-comments') {
      d.comments = !d.comments;
      await this.fillBlockCode();
      return focus('[data-wk="first-comments"]');
    }
    if (act === 'first-unfold') {
      d.unfolded = true;
      return this.fillBlockCode();
    }
    if (act === 'first-point') {
      const k = Number(el.dataset.k);
      d.open = d.open === k ? null : k;
      this.walkBody.querySelectorAll('[data-wk="first-point"]').forEach(p => p.setAttribute('aria-pressed', String(Number(p.dataset.k) === d.open)));
      if (d.open != null) d.unfolded = true;
      await this.fillBlockCode();
      // The last line, then the first: a long run shows from its start
      const hot = this.walkBody.querySelectorAll('.wk-cl.is-hot');
      hot[hot.length - 1]?.scrollIntoView({ block: 'nearest' });
      hot[0]?.scrollIntoView({ block: 'nearest' });
    }
  }

  // Like stopThread, for a check: whether it is still being sent or answered
  stopFirst() {
    this._askStop?.press();
    this._apiAbort?.abort();
    this.postToChat({ action: 'STOP_WATCH' });
    this.cancelChatRequests('stopped', 'stopped');
  }

  firstBusy() {
    if (!this._panelAsk && !this.threadBusy()) return false;
    this.showNotification('Wait for the current answer first');
    return true;
  }

  async checkSentence() {
    const w = this.walk;
    const i = w.current;
    const b = w.blocks[i];
    const d = this.firstDraft();
    if (d.phase === 'checking') return;
    const field = this.walkBody.querySelector('.wk-first-field');
    const sentence = (field?.value ?? d.text).trim();
    if (!sentence) {
      if (field) { field.placeholder = 'A few words first'; field.focus(); }
      return;
    }
    if (this.firstBusy()) return;
    Object.assign(d, { phase: 'checking', text: sentence, problem: '', open: null, more: false });
    const here = () => this.walk?.key === w.key && this.walk.created === w.created;
    this.drawFirst();
    this.walkBody.querySelector('[data-wk="first-stop"]')?.focus({ preventScroll: true });
    try {
      // `live` is the whole sheet: the part may be drawn again meanwhile
      const { value } = await this.askForJson(checkPrompt(b, sentence, { repo: w.change.repo, summary: w.summary }), {
        parse: (text) => parseCheck(text, sentence, b), topic: w.key, hint: 'Checking your sentence', live: this.walkBody
      });
      if (value) {
        d.phase = '';
        if (here()) {
          const others = (this.walk.notes?.[i] || []).filter(n => !n.check);
          await this.saveWalk({ ...this.walk, notes: { ...this.walk.notes, [i]: [...others, { label: 'Your sentence', text: value.points.map(p => `- ${p.text}`).join('\n'), check: value }].slice(-4) } });
        }
      } else {
        Object.assign(d, { phase: 'write', problem: 'Yavar couldn’t read the reply. Your sentence is still here, so you can check it again.' });
      }
    } catch (e) {
      Object.assign(d, { phase: 'write', problem: e.kind === 'stopped' ? '' : `Your sentence wasn’t checked: ${e.message}` });
    }
    if (!here() || this.walkView !== 'file') return;
    // Moved on meanwhile: the part now open gets its turn
    if (this.walk.current !== i || this.walk.summaryOpen) return this.autoLines();
    const had = document.activeElement === document.body || this.walkBody.contains(document.activeElement);
    await this.renderWalk();
    if (had) this.walkBody.querySelector('.wk-first-sent, .wk-first-field')?.focus({ preventScroll: true });
  }
}
