// Side Panel - Main Logic (2026 Redesign)
// Full viewport chat with bottom navigation and model management
import { escapeHtml } from './utils/html.js';
import { keepFocus } from './utils/keepFocus.js';
import { loadTemplates, expandTemplate, varsInTemplate } from './utils/templates.js';
import { DEFAULT_MODELS, loadModels as loadStoredModels } from './utils/models.js';
import { PROMPTS_KEY, loadEdits } from './utils/intents.js';
import { icon } from './utils/icons.js';
import { idbGet } from './utils/idb.js';
import { folderId } from './utils/folders.js';
import { hasSidePanel } from './utils/panel.js';
import { loadApiConfig, buildRoute } from './utils/llm.js';
import { parseGitHubUrl, changeOf } from './utils/github.js';
import { ChatPart } from './panel/chat.js';
import { AnswersPart } from './panel/answers.js';
import { RepoPart } from './panel/repo.js';
import { AskPart } from './panel/ask.js';
import { ContextPart } from './panel/context.js';
import { SheetsPart } from './panel/sheets.js';
import { WalkPart } from './panel/walk.js';
import { ExplainFirstPart } from './panel/explainfirst.js';
import { JourneyPart } from './panel/journey.js';
import { ReviewPart } from './panel/review.js';
import { ComposerPart } from './panel/composer.js';
import { ResumePart } from './panel/resume.js';
import { FocusPart } from './panel/focus.js';
import { TabPart } from './panel/tab.js';
import { CapturePart } from './panel/capture.js';
import { HistoryPart } from './panel/history.js';
import { NotesPart } from './panel/notes.js';
import { LabsPart } from './panel/labs.js';
import { ImageBridgePart } from './panel/imagebridge.js';

// Queued actions that work on the chat itself, so they leave the chat view showing
const CHAT_VIEW_ACTIONS = new Set(['add_page', 'attach_page', 'screenshot', 'screenshot_attach']);

// Session-storage keys other parts of the extension use to hand work to the panel
const PENDING_KEYS = ['pendingAutoSubmit', 'pendingPromptLabel', 'lastSubmitTime', 'pendingAction',
  'pendingScreenshot', 'pendingScreenshotRect', 'pendingCapture', 'pendingSelection', 'readerNav', 'pendingWindow'];

class YavarSidePanel {
  constructor() {
    this.models = [];
    this.currentModelId = 'chatgpt';   // same default as the background and Settings

    this.init();
  }

  // The tab the user is looking at. In Chrome's side panel that's the active
  // tab of this window; when Yavar runs in its own window (browsers without
  // a side panel API) it's the active tab of the last focused normal window.
  async getActiveTabs() {
    const own = chrome.runtime.getURL('');
    let tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0] || (tabs[0].url || '').startsWith(own)) {
      try {
        const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
        tabs = await chrome.tabs.query({ active: true, windowId: win.id });
      } catch (e) { /* keep what we have */ }
    }
    return tabs;
  }

  // "Open in chat": put the sheets away and show the real chat
  closeSheets() {
    this.setView?.('chat');
    document.querySelectorAll('.sheet').forEach(el => el.classList.add('hidden'));
  }

  async init() {
    // Let the background know a panel is open (used where there's no side panel API)
    try { chrome.runtime.connect({ name: 'yavar-panel' }); } catch (e) { /* ignore */ }
    this.cacheElements();
    this.setupThread();
    const thread = this.savedThread();
    await this.loadModels();
    this.updateModelPill();
    this.bindEvents();
    this.setupSheets();
    this.setupTabKeys();
    this.loadCurrentAI();
    this.setupIframeMessageListener();
    this.startImageBridge();
    this.setupStorageListener();
    this.loadPromptTemplates();
    this.restoreThread(await thread);
    this.loadReadingNow();
    this.setupTabContext();
    this.drainPending();
    this.pruneWalks();
  }

  cacheElements() {
    // Main elements
    this.aiFrame = document.getElementById('ai-frame');
    keepFocus(this.aiFrame, () => this._view === 'app');
    this.loadingState = document.getElementById('loading-state');
    this.notificationBar = document.getElementById('notification-bar');
    this.notificationText = document.getElementById('notification-text');
    this.notificationDismiss = document.getElementById('notification-dismiss');
    this.notificationUndo = document.getElementById('notification-undo');

    // Notes panel
    this.notesPanel = document.getElementById('notes-panel');
    this.notesEditorContainer = document.getElementById('notes-editor');
    this.btnClearNotes = document.getElementById('btn-clear-notes');
    this.btnCopyNotes = document.getElementById('btn-copy-notes');
    this.btnDownloadNotes = document.getElementById('btn-download-notes');
    this.notesOpen = false;

    // History panel (captured AI answers)
    this.historyPanel = document.getElementById('history-panel');
    this.historyList = document.getElementById('history-list');
    this.historySearch = document.getElementById('history-search');
    this.btnClearHistory = document.getElementById('btn-clear-history');
    this.btnExportHistory = document.getElementById('btn-export-history');
    this.btnCloseHistory = document.getElementById('btn-close-history');

    // Repo Reader
    this.repoTree = null;
    this.readMarks = new Set();

    // Menus
    this.toolMenu = document.getElementById('tool-menu');

  }

  async loadModels() {
    try {
      const { aiModels } = await chrome.storage.sync.get('aiModels');
      this.models = await loadStoredModels();
      if (!aiModels?.length) await this.saveModels();   // the frame rules read the stored list


      // Current model: last used, else the Default AI from Settings
      const { currentModelId, settings } = await chrome.storage.sync.get(['currentModelId', 'settings']);
      const wanted = currentModelId || settings?.defaultAI;
      this.answerWith = settings?.answerWith === 'api' ? 'api' : 'chat';
      this._coachOn = !!settings?.ieltsCoach;
      loadEdits().then(r => { this._promptEdits = r; }).catch(() => {});
      this.loadExplainFirst();
      idbGet('reviewFolder').then(async h => {
        if (!h) return;
        this._reviewName = await folderId(h);
        this._reviewFolder = h;
        this.renderHome();
      }).catch(() => {});
      this._morfiaOn = !!settings?.morfia;
      if (wanted && this.models.some(m => m.id === wanted)) {
        this.currentModelId = wanted;
      }
    } catch (error) {
      console.error('[Yavar] Failed to load models:', error);
      this.models = DEFAULT_MODELS.map(m => ({ ...m }));
    }
  }

  // Models were added, removed or turned off in Settings
  onModelsChanged(models) {
    if (!Array.isArray(models) || !models.length) return;
    this.models = models;
    if (!this.models.some(m => m.id === this.currentModelId && m.enabled)) {
      const next = this.models.find(m => m.enabled);
      if (next) this.switchModel(next.id);
    }
    this.updateModelPill();
  }

  async saveModels() {
    try {
      await chrome.storage.sync.set({ aiModels: this.models });
    } catch (error) {
      console.error('[Yavar] Failed to save models:', error);
    }
  }

  async saveCurrentModelId() {
    try {
      await chrome.storage.sync.set({ currentModelId: this.currentModelId });
    } catch (error) {
      console.error('[Yavar] Failed to save current model:', error);
    }
  }

  getCurrentModel() {
    return this.models.find(m => m.id === this.currentModelId)
      || this.models.find(m => m.enabled)
      || this.models[0];
  }

  bindEvents() {
    this.toolMenu?.addEventListener('click', (e) => {
      const item = e.target.closest('[data-tool]');
      if (!item) return;
      e.stopPropagation();   // the document handler would close a lens picker this opens
      if (item.disabled) return;
      if (this.toolMenu.dataset.kind === 'command' && this._cmd) { this.pickCommand(item.dataset.tool); return; }
      this.closeToolMenu({ refocus: true });   // what it runs may move the focus on
      this.runTool(item.dataset.tool);
    });
    this.toolMenu?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.closeToolMenu({ refocus: true });
      else if (e.key === 'Tab') this.closeToolMenu();
      else this.menuKey(this.toolMenu, e);
    });

    this.walkPanel = document.getElementById('walk-panel');
    this.walkBody = document.getElementById('walk-body');
    document.getElementById('walk-tabs').addEventListener('click', (e) => {
      const side = e.target.closest('[data-project]')?.dataset.project;
      if (side) this.showProject(side);
    });
    document.getElementById('walk-close')?.addEventListener('click', () => this.walkPanel.classList.add('hidden'));
    this.walkPanel?.addEventListener('keydown', (e) => {
      // The dock's open ⋯ menu takes the arrows first
      const extra = this.walkBody.querySelector('.wk-extra:not([hidden])');
      if (extra && this.menuKey(extra, e)) return;
      // ← → (or k j) step through the walk, unless you're typing; [ ] a
      // change's files; ↓ ↑ read on into the next change once the sheet is
      // scrolled to its end (or back at its top), and scroll it until then
      const typing = e.target.closest?.('input, textarea, [contenteditable="true"], .CodeMirror');
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const b = this.walkBody;
        const dir = { ArrowLeft: -1, k: -1, '[': -1, ArrowRight: 1, j: 1, ']': 1,
          ArrowUp: b.scrollTop <= 0 ? -1 : 0, ArrowDown: b.scrollTop + b.clientHeight >= b.scrollHeight - 2 ? 1 : 0 }[e.key];
        if (dir === 0) return;
        if (dir && (/Arrow(Up|Down)|[[\]]/.test(e.key) ? !!this.walk?.change : true)) {
          if (this.stepWalk(dir, { file: e.key === '[' || e.key === ']' })) e.preventDefault();
          return;
        }
      }
      if (e.key !== 'Escape') return;
      if (this.toggleMoreActs(false)) this.walkBody.querySelector('[data-wk="moreacts"]')?.focus();
      else if (!this.closeStepList(this.walkBody, true)) this.walkPanel.classList.add('hidden');
    });
    this.walkBody?.addEventListener('click', (e) => this.onWalkClick(e));
    // A wider or narrower panel shows more or fewer of the dock's actions
    let actsWidth = 0;
    if (this.walkBody) new ResizeObserver(([e]) => {
      if (e.contentRect.width !== actsWidth) { actsWidth = e.contentRect.width; this.fitActs(); }
    }).observe(this.walkBody);
    for (const body of [this.walkBody]) {
      body?.addEventListener('click', (e) => {
        if (e.target.closest('.wk-ask-open')) this.toggleAsk(body, true);
      });
      body?.addEventListener('keydown', (e) => {
        if (!e.target.matches('.wk-ask-input') || e.isComposing) return;
        if (e.key === 'Escape') {
          e.stopPropagation();   // rolls the field up, not the sheet
          this.toggleAsk(body, false, { refocus: true });
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          e.target.nextElementSibling.click();
        }
      });
      // Left empty: back to the actions. A question being written stays.
      body?.addEventListener('focusout', (e) => {
        const ask = e.target.closest?.('.wk-ask');
        if (!ask || ask.contains(e.relatedTarget) || ask.querySelector('.wk-ask-input').value.trim()) return;
        this.toggleAsk(body, false);
      });
      body?.addEventListener('input', (e) => {
        if (!e.target.matches('.wk-ask-input')) return;
        e.target.style.height = 'auto';
        e.target.style.height = Math.min(e.target.scrollHeight, 120) + 'px';
      });
    }

    // Close popovers when clicking outside
    document.addEventListener('click', (e) => {
      if (!this.toolMenu?.contains(e.target)) this.closeToolMenu();
    });

    // Notification dismiss
    this.notificationDismiss.addEventListener('click', () => this.hideNotification());
    this.notificationUndo.addEventListener('click', () => { this.hideNotification(); this._undo?.(); this._undo = null; });

    // Notes panel buttons
    this.btnClearNotes.addEventListener('click', () => this.handleClearNotesClick());
    this.btnDownloadNotes.addEventListener('click', () => this.downloadNotes());
    this.btnCopyNotes.addEventListener('click', () => this.copyNotes());
    document.getElementById('btn-close-notes')?.addEventListener('click', () => this.toggleNotes());
    this.notesPanel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.notesOpen) this.toggleNotes();
    });


    // History panel buttons
    this.btnCloseHistory.addEventListener('click', () => this.historyPanel.classList.add('hidden'));
    // The Library's two tabs, in the header of each
    for (const sheet of [this.historyPanel, this.notesPanel]) {
      sheet.addEventListener('click', (e) => {
        const tab = e.target.closest('[data-lib]')?.dataset.lib;
        if (tab) this.openLibrary(tab);
      });
    }
    this.historyPanel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.historyPanel.classList.add('hidden');
    });
    this.btnClearHistory.addEventListener('click', () => this.handleClearHistoryClick());
    this.btnExportHistory.addEventListener('click', () => this.exportHistory());
    this.historySearch.addEventListener('input', () => this.renderHistory());
    this.historyList.addEventListener('click', (e) => this.handleHistoryListClick(e));
    // "Add a GitHub token" and the like, in any message
    document.addEventListener('click', (e) => {
      const page = e.target.closest('[data-settings]')?.dataset.settings;
      if (page) this.openSettings(page);
    });

    // Iframe load handling
    this.aiFrame.addEventListener('load', () => this.handleFrameLoad());

    // While anything scrolls, rows passing under the pointer don't take hover (see .is-scrolling)
    let scrolling;
    document.addEventListener('scroll', () => {
      document.documentElement.classList.add('is-scrolling');
      clearTimeout(scrolling);
      scrolling = setTimeout(() => document.documentElement.classList.remove('is-scrolling'), 150);
    }, { capture: true, passive: true });
    // …until the pointer moves: then you're aiming, and a click right after must land
    document.addEventListener('pointermove', () => document.documentElement.classList.remove('is-scrolling'), { capture: true, passive: true });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      // Ctrl+Shift+S — capture the AI's last answer to history
      if (e.ctrlKey && e.shiftKey && (e.key === 'S' || e.key === 's')) {
        e.preventDefault();
        this.captureLastAnswer();
      }
    });
  }

  // A new chat page: nothing has been said in it yet (see claimChat)
  loadCurrentAI() {
    this._chatSession = null;
    const model = this.getCurrentModel();
    if (model) {
      this.loadingState.classList.remove('hidden');
      this.chatNavigating();
      this.aiFrame.src = model.url;
    }
  }

  // "API" in the model menu: answers come from the model APIs in Settings
  // (free models first, then paid) instead of the chat site
  async useApi() {
    if (!buildRoute(await loadApiConfig()).length) {
      this.showNotification('Add an OpenRouter key or a local gateway first');
      this.openSettings('models');
      return;
    }
    const changed = this.answerWith !== 'api';
    await this.setAnswerWith('api');
    if (changed) this.noteSwitch('API');
  }

  // Settings, at the page a message or a menu is about; its tab is reused
  async openSettings(page = 'general') {
    const base = chrome.runtime.getURL('options.html');
    const open = (await chrome.tabs.query({}).catch(() => [])).find(t => t.url?.startsWith(base));
    const url = `${base}#${page}`;
    if (!open) return chrome.tabs.create({ url });
    await chrome.tabs.update(open.id, { url, active: true });
    chrome.windows.update(open.windowId, { focused: true });
  }

  async setAnswerWith(v) {
    if (this.answerWith === v) return;
    this.answerWith = v;
    this._apiHistory = [];
    this.updateModelPill();
    try {
      const { settings } = await chrome.storage.sync.get('settings');
      await chrome.storage.sync.set({ settings: { ...settings, answerWith: v } });
    } catch (e) { /* stays for this session */ }
  }

  switchModel(modelId) {
    const changed = modelId !== this.currentModelId;
    this.currentModelId = modelId;
    this.saveCurrentModelId();
    this.loadCurrentAI();
    this.updateModelPill();
    if (changed) this.noteSwitch(this.getCurrentModel()?.name || 'another model');
  }

  // The next model picks up the conversation: its next question carries the
  // turns so far (see showAnswerIn). Say so where the conversation shows.
  noteSwitch(name) {
    if (!this.hasMessages?.()) return;
    this._handoff = this.threadTurns().length > 0;
    const note = document.createElement('div');
    note.className = 'thread-note';
    note.textContent = this._handoff ? `Switched to ${name} · it picks up this conversation` : `Switched to ${name} · new chat`;
    this.threadBody.appendChild(note);
    note.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }

  // The conversation's answered turns, oldest first (a retried answer's
  // turn goes with its card)
  threadTurns() {
    this._turns = (this._turns || []).filter(t => t.el.isConnected);
    return this._turns;
  }

  handleFrameLoad() {
    // A new page is in the frame, whoever moved it there: it has to say it's
    // ready (again). Also in case it did before we were listening.
    this._bridgeReady = false;
    try { this.aiFrame.contentWindow.postMessage({ action: 'BRIDGE_PING' }, '*'); } catch (e) { /* ignore */ }

    this._frameLoadedAt = Date.now();
    setTimeout(() => {
      this.loadingState.classList.add('hidden');
    }, 500);
  }

  openNewChat() {
    // Refresh the iframe to start a new chat session
    const model = this.getCurrentModel();
    if (model) {
      this.loadingState.classList.remove('hidden');
      const url = new URL(model.url);
      url.searchParams.set('_yavar', Date.now());
      this.chatNavigating();
      this.aiFrame.src = url.href;
    }
  }

  // A model's mark: its first two letters (ChatGPT and Claude share an initial) in a small tile, the same in the pill and menu
  modelMark(m) {
    const name = (m.name || '?').trim();
    return `<span class="model-mark" data-model="${this.escapeHtml(m.id)}">${this.escapeHtml(name.charAt(0).toUpperCase() + name.charAt(1).toLowerCase())}</span>`;
  }

  // The header pill shows the current model; the composer is addressed to it
  updateModelPill() {
    const m = this.answerWith === 'api' ? { id: 'api', name: 'API' } : this.getCurrentModel();
    const icon = document.getElementById('app-model-icon');
    const name = document.getElementById('app-model-name');
    if (icon) icon.innerHTML = m ? this.modelMark(m) : '';
    if (name) name.textContent = m?.name || 'Choose a model';
    if (this.threadInput && !this.composerItems?.length && !this.composerTool) this.threadInput.placeholder = `Ask ${m?.name || 'the AI'}, or type /`;
  }

  // Menus in the Yavar view: + (add to the message), its prompt templates, and ⋯
  toolMenuItems(kind) {
    const { usable, gh, video } = this._tabCtx || {};
    const repo = gh ? `${gh.owner}/${gh.repo}` : '';
    if (kind === 'add') {
      const file = gh?.kind === 'blob' && gh.rest.length > 1 ? gh.rest[gh.rest.length - 1] : '';
      return [
        ...(file ? [{ id: 'attach_file', icon: icon('file'), name: file, desc: 'Open in your tab' }] : []),
        { id: 'pick_repo', icon: icon('book'), name: 'Files from this repository', desc: repo, disabled: !gh },
        { id: 'pick_local', icon: icon('folder'), name: 'Files from a folder', desc: 'A project on this computer' },
        { id: 'attach_page', icon: icon(video ? 'video' : 'file'), name: video ? "This video's transcript" : 'This page', desc: video ? 'The captions of the video in your tab' : 'The text of the page in your tab', disabled: !usable },
        { id: 'choose_tab', icon: icon('layers'), name: 'Another open tab', desc: 'Add several pages to compare them' },
        { id: 'screenshot_attach', icon: icon('shot'), name: 'Screenshot', desc: 'Select an area of the page', disabled: !usable }
      ];
    }
    if (kind === 'tabs') {
      return (this._openTabs || []).map(t => {
        const host = new URL(t.url).hostname.replace(/^www\./, '');
        return { id: `tab:${t.id}`, icon: icon('file'), name: t.title || host, desc: t.discarded ? `${host} · asleep, open it first` : host, disabled: !!t.discarded };
      });
    }
    if (kind === 'prompts') {
      // A template that is only {{selection}} would leave your message as it is
      return (this._templates || []).filter(t => t.body.trim() !== '{{selection}}').map(t => ({ id: 'tpl:' + t.id, icon: this.escapeHtml(t.icon || '•'), name: t.name }));
    }
    if (kind === 'models') {
      const api = this.answerWith === 'api';
      return [
        ...this.models.filter(m => m.enabled).map(m => {
          const on = !api && m.id === this.currentModelId;
          return { id: 'model:' + m.id, icon: this.modelMark(m), name: m.name, checked: on, desc: on ? '' : 'Starts a new chat' };
        }),
        { id: 'answer:api', icon: this.modelMark({ id: 'api', name: 'API' }), name: 'API', checked: api,
          desc: 'Free models first, then paid', divider: true },
        { id: 'manage_models', icon: '<span class="model-mark is-plain">⋯</span>', name: 'Models and APIs', divider: true }
      ];
    }
    // What the start page offers for the tab stays here once a conversation has replaced it
    const file = gh?.kind === 'blob' && gh.rest.length > 1 ? gh.rest[gh.rest.length - 1] : '';
    // (Asking about chosen files lives in the + menu: "Files from this repository".)
    const { usable: onPage, video: onVideo } = this._tabCtx || {};
    const repoItems = !gh ? (onPage
      ? [{ id: 'summarize_page', icon: icon(onVideo ? 'video' : 'lines'), name: onVideo ? 'Summarize this video' : 'Summarize this page', desc: 'The main point and key details' }] : [])
    : [
      ...(changeOf(gh) ? [{ id: 'walk_diff', icon: icon('diff'), name: changeOf(gh).read, desc: 'Part by part, beside the code' }] : []),
      ...(gh.kind === 'issue' ? [{ id: 'find_issue', icon: icon('search'), name: `Find issue #${gh.number} in the code`, desc: 'What it asks for, and where to change it' }] : []),
      ...(file ? [{ id: 'walk_file', icon: icon('lines'), name: `Read ${file}`, desc: 'Block by block, beside the code' }] : []),
      { id: 'ask_repo', icon: icon('search'), name: 'Ask this repository', desc: 'Yavar finds the files that answer you' },
      { id: 'explain_repo', icon: icon('compass'), name: 'Read this repository', desc: this._tabCtx.journey || 'The big picture, then file by file' },
      { id: 'changes', icon: icon('commit'), name: 'Changes', desc: 'Recent commits, part by part' }
    ];
    if (!gh && this.repoTree?.source === 'local') {
      repoItems.push({ id: 'ask_repo', icon: icon('search'), name: `Ask ${this.repoDisplayName()}`, desc: 'Yavar finds the files that answer you' });
    }
    return [
      ...repoItems,
      { id: 'read_folder', icon: icon('folder'), name: 'Open a project folder', desc: 'Read it, or go over your changes', divider: repoItems.length > 0 },
      { id: 'ideas', icon: icon('sparkle'), name: 'Ideas', desc: 'Research widely, then ideas in rounds', divider: true },
      { id: 'library', icon: icon('bookmark'), name: 'Library', desc: 'Your saved answers and notes' },
      ...(this._morfiaOn && this._tabCtx?.usable && !this._tabCtx.video
        ? [{ id: 'save_morfia', icon: icon('forward'), name: 'Add to Morfia', desc: 'Add this article to your Morfia library' }] : []),
      ...(this.threadTurns().length ? [{ id: 'carry_over', icon: icon('forward'), name: 'Continue in a fresh chat', desc: 'Summarize this chat into a new one', divider: true }] : []),
      { id: 'settings', icon: icon('settings'), name: 'Settings', divider: true }
    ];
  }

  // icon is markup; name and desc are text
  menuItemsHtml(items, active = -1) {
    return items.map((t, i) =>
      (t.divider ? '<div class="lens-divider" role="separator"></div>' : '') +
      `<button type="button" role="${t.checked != null ? 'menuitemradio' : 'menuitem'}" class="lens-item${t.disabled ? ' is-disabled' : ''}${i === active ? ' is-active' : ''}" data-tool="${this.escapeHtml(t.id)}"` +
      `${t.disabled ? ' disabled' : ''}${t.checked != null ? ` aria-checked="${t.checked}"` : ''}>` +
      `<span class="lens-emoji">${t.icon}</span><span class="lens-text"><span class="lens-name">${this.escapeHtml(t.name)}</span>` +
      (t.desc ? `<span class="lens-desc">${this.escapeHtml(t.desc)}</span>` : '') + `</span>` +
      (t.checked ? '<svg class="lens-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"></path></svg>' : '') +
      `</button>`).join('');
  }

  toggleToolMenu(kind, anchor) {
    const menu = this.toolMenu;
    if (!menu) return;
    if (!menu.classList.contains('hidden') && menu.dataset.kind === kind) {
      this.closeToolMenu({ refocus: true });
      return;
    }
    this._menuAnchor?.setAttribute('aria-expanded', 'false');
    this._menuAnchor = anchor;
    anchor.setAttribute('aria-expanded', 'true');
    this._cmd = null;
    menu.dataset.kind = kind;
    const title = { add: 'Add to message', prompts: 'Use a prompt', tabs: 'Add an open tab', more: '', models: '' }[kind];
    const head = document.getElementById('tool-menu-title');
    head.textContent = title;
    head.hidden = !title;
    let items = this.toolMenuItems(kind);
    if (kind === 'more') {
      // ⋯ holds what is not already on screen: the start page's rows are not repeated
      const shown = new Set([...document.querySelectorAll('.home [data-home]')].map(b => b.dataset.home));
      items = items.filter(t => !shown.has(t.id)).map((t, i) => (i === 0 ? { ...t, divider: false } : t));
    }
    // + lists what can be added now; one line says what else a tab would add
    const addable = kind === 'add' ? items.filter(t => !t.disabled) : items;
    document.getElementById('tool-menu-list').innerHTML = this.menuItemsHtml(addable) +
      (addable.length < items.length ? '<div class="lens-note">Open a web page or a GitHub repository in your tab to add from it.</div>' : '');
    menu.classList.remove('hidden');
    const r = anchor.getBoundingClientRect();
    if (kind === 'models') {
      // Under the model pill, left-aligned
      menu.style.right = 'auto';
      menu.style.left = Math.max(8, r.left) + 'px';
      menu.style.top = (r.bottom + 6) + 'px';
    } else if (kind === 'more') {
      // Under the header button, right-aligned
      menu.style.left = 'auto';
      menu.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
      menu.style.top = (r.bottom + 6) + 'px';
    } else {
      // Above the composer's + button
      menu.style.right = 'auto';
      menu.style.left = Math.max(8, r.left) + 'px';
      menu.style.top = Math.max(8, r.top - menu.offsetHeight - 8) + 'px';
    }
    menu.querySelector('button:not([disabled])')?.focus({ preventScroll: true });   // the arrow keys go on from here
  }

  // One place for every action: the start page, the menus, the context menu
  // and shortcuts (queued as pendingAction) all come through here
  runTool(id) {
    if (id.startsWith('resume:')) { this.resumeReading(id.slice(7)); return; }
    if (id.startsWith('tpl:')) { this.applyTemplate(id.slice(4)); return; }
    if (id.startsWith('tab:')) {
      const tab = this._openTabs?.find(t => t.id === Number(id.slice(4)));
      if (tab) this.attachActivePage(tab);
      return;
    }
    if (id.startsWith('model:')) {
      // From API back to the chat site already open: still a switch for the conversation
      const sameSite = this.answerWith === 'api' && id.slice(6) === this.currentModelId;
      this.setAnswerWith('chat');
      this.switchModel(id.slice(6));
      if (sameSite) this.noteSwitch(this.getCurrentModel()?.name || 'the chat');
      return;
    }
    if (id === 'answer:api') { this.useApi(); return; }
    const tools = {
      changes: () => this.openChanges(),
      add_page: () => this.attachActivePage(),
      attach_page: () => this.attachActivePage(),
      choose_tab: () => this.chooseTab(),
      attach_file: () => this.quickAddActiveFile('add'),
      summarize_page: () => this.summarizeActivePage(),
      walk_file: () => this.walkActiveFile(),
      walk_diff: () => this.walkActiveDiff(),
      ask_repo: () => this.startAskRepo(),
      find_issue: () => this.findIssue(),
      explain_repo: () => this.openJourney(),
      read_folder: () => this.openJourney({ folder: true }),
      review_last: () => this.reviewLast(),
      library: () => this.openLibrary(),
      history: () => this.openLibrary('answers'),
      notes: () => this.toggleNotes(),
      settings: () => this.openSettings(),
      manage_models: () => this.openSettings('models'),
      first_done: () => this.firstRunDone(),
      new: () => this.newConversation(),
      chat: () => this.setView('chat'),
      pick_repo: () => this.openPicker('repo'),
      pick_local: () => this.openPicker('local'),
      screenshot: () => this.captureScreenshot(),
      screenshot_attach: () => this.captureScreenshot(),
      prompts: () => this.toggleToolMenu('prompts', document.getElementById('composer-add')),
      local: () => this.openPicker('local'),
      carry_over: () => this.carryOverToNewChat(),
      ielts: () => this.startCoach(),
      ideas: () => this.startIdeas(),
      save_morfia: () => this.saveForMorfia()
    };
    tools[id]?.();
  }

  // Two-click confirm (window.confirm is unreliable inside side panels):
  // true on a second click within 3 s; otherwise arms and shows the hint.
  confirmTwice(key, hint = 'Click clear again to confirm') {
    this._armed = this._armed || new Map();
    if (this._armed.has(key)) {
      clearTimeout(this._armed.get(key));
      this._armed.delete(key);
      return true;
    }
    this._armed.set(key, setTimeout(() => this._armed.delete(key), 3000));
    this.showNotification(hint);
    return false;
  }

  escapeHtml(text) {
    return escapeHtml(text);
  }

  // The main screen. Conversations run in the chat behind it (a private one
  // by default); here you read the answers, attach pages and files, and
  // start from what's open in your tab. "Chat" shows the real chat.
  setupThread() {
    this.appView = document.getElementById('app-view');
    this.threadBody = document.getElementById('thread-body');
    this.threadInput = document.getElementById('thread-input');
    this.composerItems = [];
    if (!this.appView) return;
    document.getElementById('app-to-chat')?.addEventListener('click', () => this.setView('chat'));
    document.getElementById('back-to-yavar')?.addEventListener('click', () => this.setView('app'));
    document.getElementById('chat-add-page')?.addEventListener('click', () => this.attachActivePage());
    document.getElementById('chat-screenshot')?.addEventListener('click', () => this.captureScreenshot());
    document.getElementById('app-new')?.addEventListener('click', () => this.newConversation());
    document.getElementById('app-model')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleToolMenu('models', e.currentTarget);
    });
    document.getElementById('app-more')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleToolMenu('more', e.currentTarget);
    });
    this.setupPicker();
    // "↓ Latest" when you've scrolled up away from the newest message
    const latest = document.createElement('button');
    latest.type = 'button';
    latest.className = 'thread-latest hidden';
    latest.textContent = '↓ Latest';
    latest.addEventListener('click', () => this.threadBody.scrollTo({ top: this.threadBody.scrollHeight, behavior: 'smooth' }));
    this.appView.querySelector('.composer').prepend(latest);
    this.threadBody.addEventListener('scroll', () => {
      const away = this.threadBody.scrollHeight - this.threadBody.scrollTop - this.threadBody.clientHeight;
      latest.classList.toggle('hidden', away < 240);
    }, { passive: true });
    // The dimmed area behind the file picker closes it (app-view's ::before)
    this.appView.addEventListener('click', (e) => {
      if (e.target === this.appView) this.closePicker();
    });
    this.updateModelPill();
    document.getElementById('thread-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.threadBusy()) this.stopThread();   // the button is ■ now
      else this.sendComposer();
    });
    document.querySelector('#composer-next button').addEventListener('click', () => { this.setNext(false); this.threadInput.focus(); });
    this.threadInput?.addEventListener('keydown', (e) => {
      if (!e.isComposing && this.commandMenuKey(e)) return;
      if (this.composerTool && !['coach', 'ideas'].includes(this.composerTool) && ((e.key === 'Escape' && !this.threadBusy()) || (e.key === 'Backspace' && !this.threadInput.value))) {
        e.preventDefault();
        this.clearComposerTool();
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        this.sendComposer();
      } else if (e.key === 'Escape' && this.threadBusy()) {
        e.preventDefault();
        if (this._next) this.setNext(false); else this.stopThread();
      } else if (e.key === 'ArrowUp' && !this.threadInput.value && !this.composerItems.length) {
        // Empty box: the last question comes back to change and ask again
        const edit = [...this.threadBody.querySelectorAll('.thread-q-edit')].pop();
        if (edit) { e.preventDefault(); edit.click(); }
      }
    });
    this.threadInput?.addEventListener('input', () => {
      this.threadInput.style.height = 'auto';
      this.threadInput.style.height = Math.min(this.threadInput.scrollHeight, 140) + 'px';
      this.updateSendState();
      this.updateCommandMenu();
    });
    this.threadInput?.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      this.addDroppedFiles(files);
    });
    this.appView.addEventListener('dragover', (e) => {
      if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
      e.preventDefault();
      this.appView.classList.add('is-dropping');
    });
    this.appView.addEventListener('dragleave', (e) => {
      if (!this.appView.contains(e.relatedTarget)) this.appView.classList.remove('is-dropping');
    });
    this.appView.addEventListener('drop', (e) => {
      this.appView.classList.remove('is-dropping');
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      this.addDroppedFiles(files);
    });
    document.getElementById('composer-add')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleToolMenu('add', e.currentTarget);
    });
    document.getElementById('composer-items')?.addEventListener('click', (e) => {
      if (e.target.closest('[data-clear-tool]')) { this.clearComposerTool(); this.threadInput.focus(); return; }
      const x = e.target.closest('[data-remove]');
      if (!x) return;
      this.composerItems.splice(Number(x.dataset.remove), 1);
      this.renderComposer();
    });
    document.getElementById('composer-modes')?.addEventListener('click', (e) => {
      const mode = e.target.closest('[data-mode]')?.dataset.mode;
      if (mode) this.sendComposer(mode);
    });
    this.threadBody.addEventListener('click', (e) => {
      const act = e.target.closest('[data-home]')?.dataset.home;
      if (act) this.runTool(act);
    });
    this.setView('app');
    this.renderHome();
  }

  setView(view) {
    this._view = view;
    this.appView?.classList.toggle('hidden', view !== 'app');
    document.getElementById('chat-bar')?.classList.toggle('hidden', view !== 'chat');
    if (view !== 'app') this.closePicker();
    if (view === 'app') setTimeout(() => { if (this.picker?.classList.contains('hidden') !== false) this.threadInput?.focus({ preventScroll: true }); }, 0);
    this.layoutChats();
  }

  hasMessages() {
    return !!this.threadBody?.querySelector('.thread-q');
  }

  // Start page: what you can do with the tab you're on
  renderHome() {
    if (!this.threadBody || this.hasMessages()) return;
    const { usable, gh, url } = this._tabCtx || {};
    const row = (id, icon, name, desc = '') =>
      `<button type="button" class="home-row" data-home="${id}"><span class="home-ico" aria-hidden="true">${icon}</span>` +
      `<span class="home-text"><span class="home-name">${this.escapeHtml(name)}</span>` +
      (desc ? `<span class="home-desc">${this.escapeHtml(desc)}</span>` : '') + `</span><span class="home-chev" aria-hidden="true">›</span></button>`;
    let hero;
    let ctx = '';
    if (gh) {
      const file = gh.kind === 'blob' && gh.rest.length > 1 ? gh.rest[gh.rest.length - 1] : '';
      hero = { kicker: 'GitHub repository', title: `${gh.owner}/${gh.repo}` };
      ctx = `<div class="home-group">` +
        (changeOf(gh) ? row('walk_diff', icon('diff'), changeOf(gh).read, 'Part by part, beside the code') : '') +
        (gh.kind === 'issue' ? row('find_issue', icon('search'), `Find issue #${gh.number} in the code`, 'What it asks for, and where to change it') : '') +
        (file ? row('walk_file', icon('lines'), `Read ${file}`, 'Block by block, beside the code') : '') +
        row('ask_repo', icon('search'), 'Ask this repository', 'Type a question; Yavar finds the files that answer it') +
        row('explain_repo', icon('compass'), 'Read this repository', this._tabCtx.journey || 'The big picture first, then file by file') +
        row('changes', icon('commit'), 'Changes', 'Recent commits, part by part') +
        `</div>`;
    } else if (usable) {
      let host = '';
      try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { /* ignore */ }
      hero = { kicker: host || 'This page', title: 'Start from this page' };
      ctx = `<div class="home-group">` +
        row('summarize_page', icon('lines'), 'Summarize', 'The main point and key details') +
        row('attach_page', icon('chat'), 'Ask about it', 'Attach the page, then ask your question') +
        (this._coachOn && !this._tabCtx.video ? row('ielts', icon('pen'), 'IELTS practice', 'Five steps, your attempt first') : '') +
        (this._morfiaOn && !this._tabCtx.video ? row('save_morfia', icon('forward'), 'Add to Morfia', 'Add this article to your Morfia library') : '') +
        `</div>`;
    } else {
      hero = { kicker: 'Yavar', title: 'Ask anything' };
      ctx = `<div class="home-group">` +
        row('read_folder', icon('folder'), 'Open a project folder', 'Read it from the big picture down, or go over your changes') +
        row('ideas', icon('sparkle'), 'Ideas', 'Research widely, then ideas in rounds with proven methods') +
        `</div>`;
    }
    // The project reviewed last, whatever the tab shows
    const review = this._reviewFolder
      ? `<div class="home-group">${row('review_last', icon('diff'), `Changes · ${this._reviewName || this._reviewFolder.name}`, 'Your work and recent commits, line by line')}</div>` : '';
    // Files and changes left partway, whichever tab you're on
    const reading = (this._readingNow || []).slice(0, 3);
    const resume = reading.length
      ? `<div><div class="home-label">Continue reading</div><div class="home-group">` + reading.map(r =>
          row(`resume:${r.id}`, icon(r.change ? 'diff' : 'lines'), r.name, `${r.where} · ${r.at}`)).join('') + `</div></div>` : '';
    const model = this.getCurrentModel()?.name || 'your AI';
    const first = this._firstRun
      ? `<section class="home-first" aria-label="Before your first question"><p><strong>Yavar asks through ${this.escapeHtml(model)}.</strong> ` +
          `Sign in there once and you're set. No API key needed.</p>` +
        `<div><button type="button" class="files-send jr-primary" data-home="chat">Open ${this.escapeHtml(model)}</button>` +
        `<button type="button" class="files-link-btn" data-home="first_done">I'm signed in</button></div></section>` : '';
    this.threadBody.innerHTML =
      `<div class="home">` + first +
        `<div class="home-hero"><span class="home-kicker">${this.escapeHtml(hero.kicker)}</span><h2>${this.escapeHtml(hero.title)}</h2></div>` +
        ctx + resume + review +
      `</div>`;
    document.getElementById('thread-title').textContent = '';
    document.getElementById('thread-sub').textContent = '';
    document.getElementById('thread-private')?.classList.add('hidden');
  }

  async newConversation() {
    if (this.threadBusy()) {
      this.stopThread();
      await new Promise(r => setTimeout(r, 0));   // let the stopped answer unwind
    }
    this.setNext(false);
    // Everything that makes the conversation, so it can come back
    const heading = ['thread-title', 'thread-sub'].map(id => document.getElementById(id));
    const old = this.threadTurns().length && { nodes: [...this.threadBody.childNodes], turns: this._turns, items: this.composerItems,
      api: this._apiHistory, heading: heading.map(el => el.textContent) };
    this.threadBody.replaceChildren();
    this.composerItems = [];
    this.composerTool = null;
    this._coach = null;
    this.endIdeas();
    this.renderComposer();
    this._freshChatNext = true;
    this._threadId = (this._threadId || 0) + 1;
    this._chatSession = null;
    this._apiHistory = [];
    this._turns = [];
    this._handoff = false;
    this.keepThread();
    this.renderHome();
    this.setView('app');
    if (old) this.showNotification('New conversation', { undo: () => {
      if (this.hasMessages()) { this.showNotification('A new conversation has begun, so the last one stays closed'); return; }
      this.threadBody.replaceChildren(...old.nodes);
      this._turns = old.turns;
      this._apiHistory = old.api;
      this.composerItems = [...old.items, ...this.composerItems];
      heading.forEach((el, i) => { el.textContent = old.heading[i]; });
      this._handoff = true;   // the chat behind it is a new one: it's told what was said
      this.renderComposer();
      this.keepThread();
      this.threadBody.lastElementChild?.scrollIntoView({ block: 'end' });
    } });
  }

  threadBusy() {
    return this.appView?.classList.contains('is-busy');
  }

  // Stop waiting for the answer (the chat may still finish it; "Open chat" shows it)
  stopThread() {
    if (!this.threadBusy()) return;
    this._ideas?.side?.stop();
    this._askStop?.press();
    if (!this._bridgeReady) this._chatQueue = [];   // not sent yet, and now it won't be
    if (this._apiAbort) { this._apiAbort.abort(); return; }
    this.postToChat({ action: 'STOP_WATCH' });
    this.cancelChatRequests('stopped', 'stopped');
  }

  setBusy(busy) {
    this.appView?.classList.toggle('is-busy', busy);
    const send = document.getElementById('thread-send');
    if (!send) return;
    send.title = busy ? 'Stop (Esc)' : 'Send (Enter)';
    send.setAttribute('aria-label', busy ? 'Stop' : 'Send');
    send.innerHTML = busy
      ? '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2" fill="currentColor"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"></path></svg>';
  }

  openThread({ title, sub = '' } = {}) {
    // The answer shows in the main view: put away sheets that would cover it
    this.historyPanel?.classList.add('hidden');
    if (!this.hasMessages()) {
      this.threadBody.innerHTML = '';
      if (title) document.getElementById('thread-title').textContent = title;
      document.getElementById('thread-sub').textContent = sub;
    }
    this.setView('app');
  }

  // `typed`: what you wrote, when the question also holds an action's name
  addThreadQuestion(label, items = [], typed = label) {
    this.threadBody.querySelectorAll('.answer-followups').forEach(el => el.remove());
    const q = document.createElement('div');
    q.className = 'thread-q';
    q.textContent = label;
    // Put the question back in the message box to change and resend it
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'thread-q-edit';
    edit.title = 'Edit and ask again';
    edit.setAttribute('aria-label', 'Edit and ask again');
    edit.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>';
    edit.addEventListener('click', () => {
      // With what was attached to it, so it's the same question again
      const missing = items.filter(it => !this.composerItems.includes(it));
      this.composerItems.push(...missing);
      this.renderComposer();
      this.fillComposer(typed);
    });
    q.appendChild(edit);
    if (items.length) {
      const chips = document.createElement('div');
      chips.className = 'thread-q-items';
      chips.innerHTML = items.map(i => `<span>${icon('clip', 12)}${this.escapeHtml(i.label)}</span>`).join('');
      q.prepend(chips);
    }
    this.threadBody.appendChild(q);
    q.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // Ask the chat and stream the answer into the Yavar view. `project`: the
  // question is on its files (`paths`, sent whole with it), so the answer may
  // ask for more of them. `prepare(status)`: work before the question can go
  // (finding its files), giving { prompt, attachments, paths, done }
  async askInThread({ title, sub = '', label, typed = label, prompt, attachments = [], items = [], project = null, paths = [], prepare = null, note = '', again = null }) {
    if (!this.appView) return null;
    if (this.threadBusy()) { this.showNotification('Wait for the current answer, or press ■ to stop it'); return null; }
    this.openThread({ title, sub });
    const args = arguments[0];
    this.addThreadQuestion(label, items, typed);
    const asked = this.threadBody.lastElementChild;
    this.setBusy(true);
    // Kept, should the panel close before the answer: `again` is what asks it
    // once more, plain data (a question on a project looks for its files anew)
    this._asking = { label, again: again || { ask: { title, sub, label, typed, prompt, attachments, items, project, paths, note } } };
    this.keepThread();
    try {
      const name = this.answerWith === 'api' ? 'API' : this.getCurrentModel()?.name || 'Answer';
      let done = null;
      if (prepare) {
        this.armStop();
        const status = this.workStatus(this.threadBody, 'Getting ready…');
        try {
          ({ prompt, attachments = [], paths = [], done } = await prepare(status));
        } catch (e) {
          const card = this.answerCard(this.threadBody, { title: name, collapsible: false, openInChat: false, onRetry: () => {
            if (this.threadBusy()) return;
            while (asked.nextSibling) asked.nextSibling.remove();
            asked.remove();
            this.askInThread(args);
          } });
          card.fail(e.message, e.kind);
          return null;
        } finally {
          status.done();
        }
      }
      const text = await this.showAnswerIn(this.threadBody, name, prompt, { attachments, note, collapsible: false, saveAs: { prompt: label } });
      // The files go to the chat that asked; an API answer has no such chat.
      // Files it didn't take go with the next question instead.
      const chat = this._chatSession;
      const lost = !!chat?.lost.length;
      if (text) done?.(lost);
      if (!text || !project || !chat || this.answerWith === 'api') return text;
      if (!lost) paths.forEach(p => chat.files.add(p));
      return await this.answerWithFiles(this.threadBody, name, text, project, chat);
    } finally {
      this.setBusy(false);
      this._asking = null;
      this.keepThread();
      document.getElementById('thread-private')?.classList.toggle('hidden', !this._chatIsTemp || this.answerWith === 'api');
      setTimeout(() => this.sendNext());   // once whoever asked has its answer
    }
  }

  // `undo`: a button that takes back what the message says was done.
  // `action`: { label, run }, a button that does something else about it.
  showNotification(text, { undo = null, action = undo && { label: 'Undo', run: undo }, problem = false } = {}) {
    this.notificationText.textContent = text;
    this.notificationBar.classList.toggle('is-problem', problem);
    this.notificationBar.classList.remove('hidden');
    this.placeNotification();
    this.notificationUndo.hidden = !action;
    this.notificationUndo.textContent = action?.label || '';
    this._undo = action?.run || null;

    // Restart the timer so a newer message isn't hidden by an older one's timeout
    clearTimeout(this._notificationTimer);
    this._notificationTimer = setTimeout(() => this.hideNotification(), action ? 10000 : problem ? 7000 : 4000);
  }

  // Above the message box or a sheet's dock, so it covers neither them nor
  // the header; placed again when a sheet opens or closes (setupSheets)
  placeNotification() {
    const under = [...document.querySelectorAll('.sheet:not(.hidden)')].at(-1)?.querySelector('.wk-dock')
      || (document.querySelector('.sheet:not(.hidden)') || this._view !== 'app' ? null : document.querySelector('.composer'));
    this.notificationBar.style.bottom = `${(under?.offsetHeight || 0) + 14}px`;
  }

  // Something didn't work: marked, and up longer. What a GitHub token fixes
  // comes with the way to add one, as in utils/states.js.
  showProblem(text) {
    this.showNotification(text.charAt(0).toUpperCase() + text.slice(1), { problem: true,
      ...(/GitHub token|free token/.test(text) && { action: { label: 'Add token', run: () => this.openSettings('data') } }) });
  }

  hideNotification() {
    this.notificationBar.classList.add('hidden');
  }

  // The in-chat "Prompts" menu lists the user's templates
  async loadPromptTemplates() {
    try { this._templates = await loadTemplates(); } catch (e) { this._templates = []; }
  }

  // "Use a prompt": expand a template around what you typed in the message box
  async applyTemplate(id) {
    const tpl = (this._templates || []).find(t => t.id === id);
    if (!tpl) return;
    const vars = varsInTemplate(tpl.body);
    const ctx = { selection: this.threadInput.value.trim() };
    try {
      const [tab] = await this.getActiveTabs();
      ctx.url = tab?.url || '';
      ctx.title = tab?.title || '';
      const gh = parseGitHubUrl(ctx.url);
      if (gh) ctx.repo = `${gh.owner}/${gh.repo}`;
    } catch (e) { /* no tab info */ }
    if (vars.includes('selection') && !ctx.selection) {
      this.showNotification(`Type or paste something first, then choose “${tpl.name}”`);
      this.threadInput.focus();
      return;
    }
    if (vars.includes('page')) {
      try { ctx.page = (await this.getActivePageText(12000)).text; }
      catch (e) { this.showNotification('Could not read the page: ' + e.message); return; }
    }
    this.threadInput.value = '';
    this.fillComposer(await expandTemplate(tpl.body, ctx));
  }

  // Buttons inside the chat page (bridge → panel)
  async handleInChatAction(data) {
    if (data.action === 'YAVAR_TO_NOTES') {
      const added = await this.appendToNotes({ ts: Date.now(), platform: this.getCurrentModel()?.name || data.platform || 'AI', prompt: data.prompt || '', answer: data.text || '' });
      if (added) this.showNotification('📝 Added to notes');
    } else if (data.action === 'YAVAR_COPY') {
      try { await navigator.clipboard.writeText(data.text || ''); } catch (e) { /* ignore */ }
    }
  }

  // A request queued by the context menu or a shortcut before the panel was open
  runPendingAction(action) {
    if (!(this._view === 'chat' && CHAT_VIEW_ACTIONS.has(action))) this.setView('app');
    this.runTool(action);
  }

  fillComposer(text) {
    if (this._view === 'chat') { this.forwardToIframe({ prompt: text }); return; }
    this.setView('app');
    const input = this.threadInput;
    if (!input) return;
    input.value = [input.value.trim(), text].filter(Boolean).join('\n\n');
    input.dispatchEvent(new Event('input'));
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }

  setupStorageListener() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'sync' && changes.promptTemplates) this.loadPromptTemplates();
      if (areaName === 'sync' && changes[PROMPTS_KEY]) this._promptEdits = changes[PROMPTS_KEY].newValue || {};
      if (areaName === 'sync' && changes.aiModels) this.onModelsChanged(changes.aiModels.newValue);
      if (areaName === 'sync' && changes.settings) {
        this.answerWith = changes.settings.newValue?.answerWith === 'api' ? 'api' : 'chat';
        this.updateModelPill();
        const { ieltsCoach, morfia } = changes.settings.newValue || {};
        if (!!ieltsCoach !== this._coachOn || !!morfia !== this._morfiaOn) {
          this._coachOn = !!ieltsCoach;
          this._morfiaOn = !!morfia;
          this.renderHome();
        }
      }
      if (areaName === 'local' && changes.yavarHistory && this._history) {
        this._history = changes.yavarHistory.newValue || [];
      }
      if (areaName === 'local') this.onNotesChanged(changes);
      if (areaName === 'local' && (changes.readingNow || changes.firstRun)) this.loadReadingNow();
      if (areaName !== 'session') return;

      if (changes.fileEdited?.newValue) this.onFileEdited(changes.fileEdited.newValue);
      if (PENDING_KEYS.some(k => changes[k]?.newValue !== undefined)) this.drainPending();
    });
  }

  // Items handed over through chrome.storage.session (floating-menu prompt,
  // context-menu text, queued actions, screenshots). One serialized drain
  // reads and removes them, so however many signals arrive (panel open,
  // storage changes), each item is handled exactly once. With a panel open in
  // several windows, the one in the window the item came from takes it.
  drainPending() {
    this._drain = (this._drain || Promise.resolve())
      .then(() => this.drainPendingOnce())
      .catch(e => console.error('[Yavar] Failed to handle pending items:', e));
    return this._drain;
  }

  // Without a side panel API there is one Yavar, in a window (or sidebar) of
  // its own, which takes everything
  async isForThisWindow(windowId) {
    if (windowId == null || !hasSidePanel()) return true;
    try { return (await chrome.windows.getCurrent()).id === windowId; } catch (e) { return true; }
  }

  async drainPendingOnce() {
    // Read and removed under a lock all Yavar pages share, so no two panels take the same item
    const r = await navigator.locks.request('yavar-pending', async () => {
      const found = await chrome.storage.session.get(PENDING_KEYS);
      const present = PENDING_KEYS.filter(k => found[k] !== undefined);
      if (!present.length || !(await this.isForThisWindow(found.pendingWindow))) return null;
      await chrome.storage.session.remove(present);
      return found;
    });
    if (!r) return;

    if (r.pendingAction) this.runPendingAction(r.pendingAction);
    // The reader's ‹ › or its sign by the highlight (it opened this panel if it was closed)
    if (r.readerNav && Date.now() - r.readerNav.ts < 60000) this.followReader(r.readerNav);
    // These land in the conversation or its message box: nothing may cover them
    if (r.pendingSelection?.text || r.pendingScreenshot || r.pendingAutoSubmit) document.querySelectorAll('.sheet').forEach(el => el.classList.add('hidden'));
    if (r.pendingSelection?.text) this.attachSelection(r.pendingSelection);
    if (r.pendingScreenshot) this.attachScreenshot(r.pendingScreenshot, r.pendingScreenshotRect, r.pendingCapture);
    // Floating-menu prompts older than 2 minutes are stale (panel closed meanwhile)
    if (r.pendingAutoSubmit && Date.now() - (r.lastSubmitTime || 0) < 120000) {
      this.handlePendingPrompt(r.pendingAutoSubmit, r.pendingPromptLabel);
    }
  }

  // A floating-menu prompt: asked in the thread, or left in the message box
  // to review when "send right away" is off (or an answer is still coming)
  async handlePendingPrompt(prompt, label) {
    let autoSubmit = true;
    try { autoSubmit = (await chrome.storage.sync.get('settings')).settings?.autoSubmit !== false; } catch (e) { /* as by default */ }
    // One that ends in a colon ("Answer my question about it:") waits for the rest
    if (!autoSubmit || this.threadBusy() || /:\s*$/.test(prompt)) {
      this.fillComposer(prompt);
      return;
    }
    if (this._view === 'chat') { this.forwardToIframe({ prompt, autoSubmit: true }); return; }
    this.askInThread({ title: 'Yavar', label: label || prompt.slice(0, 120), prompt });
  }

  // The last prompt we put in the chat, to pair with a saved answer
  rememberPrompt(prompt) {
    this._lastPrompt = prompt;
    this._lastPromptTime = Date.now();
  }
}

// The panel's features live in src/panel/, one class of methods each; their
// methods join the panel's here, so each keeps `this` as the panel.
for (const part of [ChatPart, AnswersPart, RepoPart, AskPart, ContextPart, SheetsPart, WalkPart, ExplainFirstPart, JourneyPart, ReviewPart, ComposerPart, ResumePart, FocusPart, TabPart, CapturePart, HistoryPart, NotesPart, LabsPart, ImageBridgePart]) {
  for (const [name, desc] of Object.entries(Object.getOwnPropertyDescriptors(part.prototype))) {
    if (name === 'constructor') continue;
    if (name in YavarSidePanel.prototype) throw new Error(`${part.name}.${name} is defined twice`);
    Object.defineProperty(YavarSidePanel.prototype, name, desc);
  }
}


// Initialize panel
const panel = new YavarSidePanel();
