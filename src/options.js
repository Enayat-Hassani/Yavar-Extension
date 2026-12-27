// Options Page - the one place for Yavar's settings

import { escapeHtml } from './utils/html.js';
import { collect, merge, summary } from './utils/backup.js';
import { loadTemplates, saveTemplates, DEFAULT_TEMPLATES } from './utils/templates.js';
import { loadModels } from './utils/models.js';
import { COACH_KEY, coachSteps, lacksAttempt, loadCoach } from './utils/coach.js';
import { IDEAS_KEY, ideaSteps, lacksText, loadIdeas } from './utils/ideas.js';
import { PROMPTS_KEY, editableIntents, loadEdits } from './utils/intents.js';
import { pingMorfia } from './utils/material.js';
import { OPENROUTER_BASE, DEFAULT_MONTHLY_CAP, isFreeModel, loadApiConfig, buildRoute, askWithBudget, loadSpend, spentThisMonth } from './utils/llm.js';

const DEFAULT_SETTINGS = {
  defaultAI: 'chatgpt',
  enableFloatingMenu: true,
  disabledSites: [],
  autoSubmit: true,
  tempChats: true,
  inChatButtons: true,
  answerWith: 'chat',
  apiFreeModels: [],
  apiPaidModel: '',
  apiMonthlyCap: DEFAULT_MONTHLY_CAP,
  apiGatewayBase: '',
  apiGatewayModel: '',
  ieltsCoach: false,
  morfia: false,
  morfiaBase: 'http://localhost:8000'
};

// Toggles that map one checkbox to one boolean setting
const TOGGLES = {
  'enable-floating-menu': 'enableFloatingMenu',
  'setting-auto-submit': 'autoSubmit',
  'setting-temp-chats': 'tempChats',
  'setting-inchat': 'inChatButtons',
  'setting-ielts-coach': 'ieltsCoach',
  'setting-morfia': 'morfia'
};

class OptionsPage {
  constructor() {
    this.settings = { ...DEFAULT_SETTINGS };
    this.models = [];
    this.templates = [];
    this.init();
  }

  async init() {
    this.cacheElements();
    this.bindEvents();
    await this.loadSettings();
    await this.loadModelsList();
    this.renderShortcuts();
    this.loadGithubToken();
    this.loadApiKeys();
    const version = document.getElementById('app-version');
    if (version) version.textContent = 'v' + chrome.runtime.getManifest().version;
    this.templates = await loadTemplates();
    this.renderTemplates();
    this.coach = await loadCoach();
    this.renderCoach();
    this.review = await loadEdits();
    this.renderReview();
    this.ideas = await loadIdeas();
    this.renderIdeas();
    this.showPage();
    window.addEventListener('hashchange', () => this.showPage());
    // Wrapping changes with the width: fit the open page's prompts again
    window.addEventListener('resize', fitVisible);
    // The panel's model menu changes the current model: keep the select in step
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && (changes.aiModels || changes.currentModelId)) this.loadModelsList();
    });
  }

  cacheElements() {
    this.defaultAiSelect = document.getElementById('default-ai');
    this.modelsList = document.getElementById('models-list');
    this.addModelForm = document.getElementById('add-model-form');


    this.disabledSiteInput = document.getElementById('disabled-site');
    this.addSiteBtn = document.getElementById('add-site-btn');
    this.disabledSitesList = document.getElementById('disabled-sites-list');

    this.exportSettingsBtn = document.getElementById('export-settings-btn');
    this.importSettingsBtn = document.getElementById('import-settings-btn');
    this.resetSettingsBtn = document.getElementById('reset-settings-btn');
    this.importFileInput = document.getElementById('import-file');

    this.configureShortcutsBtn = document.getElementById('configure-shortcuts-btn');

    this.templatesList = document.getElementById('templates-list');
    this.addTemplateBtn = document.getElementById('add-template-btn');
    this.resetTemplatesBtn = document.getElementById('reset-templates-btn');

    this.shortcutsList = document.getElementById('shortcuts-list');
    this.toast = document.getElementById('toast');
  }

  bindEvents() {
    this.defaultAiSelect.addEventListener('change', () => this.saveDefaultModel());
    this.addModelForm.addEventListener('submit', (e) => this.addModel(e));
    this.modelsList.addEventListener('change', (e) => {
      const id = e.target.closest('[data-model-toggle]')?.dataset.modelToggle;
      if (id) this.setModelEnabled(id, e.target.checked);
    });
    this.modelsList.addEventListener('click', (e) => {
      const id = e.target.closest('[data-model-delete]')?.dataset.modelDelete;
      if (id) this.deleteModel(id);
    });

    for (const [elId, key] of Object.entries(TOGGLES)) {
      document.getElementById(elId)?.addEventListener('change', (e) => this.saveSetting({ [key]: e.target.checked }));
    }


    document.getElementById('save-github-token')?.addEventListener('click', () => this.saveGithubToken());

    document.getElementById('save-openrouter-key')?.addEventListener('click', () => this.saveLocalKey('openrouterKey', 'openrouter-key'));
    document.getElementById('gateway-key')?.addEventListener('change', () => this.saveLocalKey('gatewayKey', 'gateway-key'));
    document.getElementById('load-free-models')?.addEventListener('click', () => this.loadFreeModels());
    document.getElementById('free-models')?.addEventListener('change', () => this.saveFreeModels());
    document.getElementById('paid-model')?.addEventListener('change', (e) => this.saveSetting({ apiPaidModel: e.target.value.trim() }));
    document.getElementById('monthly-cap')?.addEventListener('change', (e) => {
      const cap = parseFloat(e.target.value);
      this.saveSetting({ apiMonthlyCap: Number.isFinite(cap) && cap >= 0 ? cap : DEFAULT_MONTHLY_CAP }).then(() => this.showSpend());
    });
    document.getElementById('gateway-base')?.addEventListener('change', (e) => this.saveSetting({ apiGatewayBase: e.target.value.trim().replace(/\/+$/, '') }));
    document.getElementById('gateway-model')?.addEventListener('change', (e) => this.saveSetting({ apiGatewayModel: e.target.value.trim() }));
    document.getElementById('test-api')?.addEventListener('click', () => this.testApi());
    document.getElementById('save-morfia-token')?.addEventListener('click', () => this.connectMorfia());
    document.getElementById('morfia-base')?.addEventListener('change', (e) => this.saveSetting({ morfiaBase: e.target.value.trim() || DEFAULT_SETTINGS.morfiaBase }));

    this.addSiteBtn.addEventListener('click', () => this.addDisabledSite());
    // Delegated: inline onclick handlers are blocked by the extension CSP
    this.disabledSitesList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-site]');
      if (btn) this.removeDisabledSite(btn.dataset.removeSite);
    });
    this.disabledSiteInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.addDisabledSite();
    });

    this.exportSettingsBtn.addEventListener('click', () => this.exportSettings());
    document.getElementById('backup-btn').addEventListener('click', () => this.exportSettings({ everything: true }));
    this.importSettingsBtn.addEventListener('click', () => this.importFileInput.click());
    this.importFileInput.addEventListener('change', (e) => this.handleImport(e));
    this.resetSettingsBtn.addEventListener('click', () => this.resetSettings());

    this.configureShortcutsBtn.addEventListener('click', () => {
      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    });

    this.addTemplateBtn?.addEventListener('click', () => this.addTemplate());
    this.resetTemplatesBtn?.addEventListener('click', () => this.resetTemplates());
    this.templatesList?.addEventListener('input', (e) => this.handleTemplateEdit(e));
    this.coachList = document.getElementById('coach-steps');
    this.coachAbout = document.getElementById('coach-about');
    this.coachList?.addEventListener('input', (e) => this.handleCoachEdit(e));
    this.coachList?.addEventListener('click', (e) => {
      const id = e.target.closest('[data-reset-step]')?.dataset.resetStep;
      if (id) this.resetCoachStep(id);
    });
    this.reviewList = document.getElementById('review-steps');
    this.reviewList?.addEventListener('input', (e) => this.handleReviewEdit(e));
    this.reviewList?.addEventListener('click', (e) => {
      const id = e.target.closest('[data-reset-review]')?.dataset.resetReview;
      if (id) { delete this.review[id]; this.persistReview(); this.renderReview(); }
    });
    this.ideasList = document.getElementById('ideas-steps');
    this.ideasSecond = document.getElementById('ideas-second');
    this.ideasSecond?.addEventListener('change', () => { this.ideas.second = this.ideasSecond.value; this.persistIdeas(); });
    this.ideasList?.addEventListener('input', (e) => this.handleIdeasEdit(e));
    this.ideasList?.addEventListener('click', (e) => {
      const id = e.target.closest('[data-reset-idea]')?.dataset.resetIdea;
      if (id) { delete this.ideas.prompts[id]; this.persistIdeas(); this.renderIdeas(); }
    });
    this.coachAbout?.addEventListener('input', () => {
      this.coach.about = this.coachAbout.value;
      fitHeight(this.coachAbout);
      this.persistCoach();
    });
    this.templatesList?.addEventListener('change', (e) => this.handleTemplateEdit(e));
    // Don't lose the last edit when the tab closes
    window.addEventListener('pagehide', () => this.saveWaiting());
    this.templatesList?.addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]');
      if (del) this.deleteTemplate(parseInt(del.dataset.del, 10));
    });
  }

  async loadSettings() {
    try {
      const { settings } = await chrome.storage.sync.get('settings');
      this.settings = { ...DEFAULT_SETTINGS, ...settings };
    } catch (error) {
      console.error('[Yavar] Failed to load settings:', error);
    }
    this.populateForm();
  }

  // Merge into what's stored now, not into what this page loaded: the panel
  // writes settings too
  async saveSetting(patch) {
    try {
      const { settings } = await chrome.storage.sync.get('settings');
      this.settings = { ...DEFAULT_SETTINGS, ...settings, ...patch };
      await chrome.storage.sync.set({ settings: this.settings });
    } catch (error) {
      console.error('[Yavar] Failed to save settings:', error);
      this.showToast('Could not save the setting', true);
    }
  }

  populateForm() {
    for (const [elId, key] of Object.entries(TOGGLES)) {
      const el = document.getElementById(elId);
      if (el) el.checked = !!this.settings[key];
    }
    document.getElementById('paid-model').value = this.settings.apiPaidModel || '';
    document.getElementById('monthly-cap').value = this.settings.apiMonthlyCap;
    this.showSpend();
    document.getElementById('gateway-base').value = this.settings.apiGatewayBase || '';
    document.getElementById('gateway-model').value = this.settings.apiGatewayModel || '';
    document.getElementById('morfia-base').value = this.settings.morfiaBase;
    this.renderFreeModels();
    this.renderDisabledSites();
  }

  // ===== Models =====
  async loadModelsList() {
    try {
      this.models = await loadModels();
      const { currentModelId } = await chrome.storage.sync.get('currentModelId');
      this.currentModelId = currentModelId || this.settings.defaultAI;
    } catch (error) {
      console.error('[Yavar] Failed to load models:', error);
    }
    this.renderModels();
  }

  renderModels() {
    const enabled = this.models.filter(m => m.enabled);
    this.defaultAiSelect.innerHTML = enabled.map(m =>
      `<option value="${this.escapeHtml(m.id)}">${this.escapeHtml(m.name)}</option>`).join('');
    if (enabled.some(m => m.id === this.currentModelId)) this.defaultAiSelect.value = this.currentModelId;
    this.renderIdeasSecond();

    this.modelsList.innerHTML = this.models.map(m => `
      <div class="model-row">
        <span class="model-row-icon" data-model="${this.escapeHtml(m.id)}" aria-hidden="true">${this.escapeHtml((m.name || '?').trim().replace(/^(.)(.?).*$/, (_, a, b) => a.toUpperCase() + b.toLowerCase()))}</span>
        <span class="model-row-info">
          <span class="model-row-name">${this.escapeHtml(m.name)}</span>
          <span class="model-row-url">${this.escapeHtml(m.url)}</span>
        </span>
        ${m.custom ? `<button type="button" class="btn-icon-danger" data-model-delete="${this.escapeHtml(m.id)}" title="Delete ${this.escapeHtml(m.name)}" aria-label="Delete ${this.escapeHtml(m.name)}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
        </button>` : ''}
        <label class="toggle-label" title="Show in the model menu">
          <input type="checkbox" data-model-toggle="${this.escapeHtml(m.id)}" ${m.enabled ? 'checked' : ''}
                 aria-label="Show ${this.escapeHtml(m.name)} in the model menu">
          <span class="toggle"></span>
        </label>
      </div>`).join('');
  }

  async saveModels() {
    try {
      await chrome.storage.sync.set({ aiModels: this.models });
    } catch (error) {
      console.error('[Yavar] Failed to save models:', error);
      this.showToast('Could not save the models', true);
    }
  }

  async setModelEnabled(id, enabled) {
    const model = this.models.find(m => m.id === id);
    if (!model) return;
    if (!enabled && this.models.filter(m => m.enabled).length === 1) {
      this.showToast('Keep at least one model on', true);
      this.renderModels();
      return;
    }
    model.enabled = enabled;
    await this.saveModels();
    this.renderModels();
  }

  async deleteModel(id) {
    const model = this.models.find(m => m.id === id);
    if (!model?.custom) return;
    if (!confirm(`Delete ${model.name}?`)) return;
    this.models = this.models.filter(m => m.id !== id);
    await this.saveModels();
    this.renderModels();
  }

  async addModel(e) {
    e.preventDefault();
    const name = document.getElementById('model-name').value.trim();
    const url = document.getElementById('model-url').value.trim();
    if (!name || !url) return;
    // Only real web pages can be framed; reject javascript:, file:, typos, etc.
    let parsed;
    try { parsed = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url); } catch (err) { parsed = null; }
    if (!parsed || !/^https?:$/.test(parsed.protocol)) {
      this.showToast('Enter a valid http(s) URL', true);
      return;
    }
    this.models.push({ id: 'custom_' + Date.now(), name, url: parsed.href, icon: '🌐', enabled: true, custom: true });
    await this.saveModels();
    this.addModelForm.reset();
    this.renderModels();
    this.showToast(`${name} added`);
  }

  // The side panel opens whichever model is current, so set both.
  async saveDefaultModel() {
    this.currentModelId = this.defaultAiSelect.value;
    await this.saveSetting({ defaultAI: this.currentModelId });
    try {
      await chrome.storage.sync.set({ currentModelId: this.currentModelId });
      this.showToast('Saved');
    } catch (error) {
      console.error('[Yavar] Failed to save default model:', error);
    }
  }

  // ===== GitHub token (local only) =====
  async loadGithubToken() {
    try {
      const { githubToken } = await chrome.storage.local.get('githubToken');
      document.getElementById('github-token').value = githubToken || '';
    } catch (e) { /* leave empty */ }
  }

  async saveGithubToken() {
    const token = document.getElementById('github-token').value.trim();
    await chrome.storage.local.set({ githubToken: token });
    this.showToast(token ? 'Token saved' : 'Token removed');
  }

  // ===== Model APIs (keys local only) =====
  async loadApiKeys() {
    try {
      const keys = await chrome.storage.local.get(['openrouterKey', 'gatewayKey', 'morfiaToken']);
      document.getElementById('openrouter-key').value = keys.openrouterKey || '';
      document.getElementById('gateway-key').value = keys.gatewayKey || '';
      document.getElementById('morfia-token').value = keys.morfiaToken || '';
    } catch (e) { /* leave empty */ }
  }

  async saveLocalKey(storageKey, inputId) {
    const value = document.getElementById(inputId).value.trim();
    await chrome.storage.local.set({ [storageKey]: value });
    this.showToast(value ? 'Key saved' : 'Key removed');
  }

  // OpenRouter's current free models, biggest context first; ticked ones are
  // the chosen models (kept in the order you chose them)
  async loadFreeModels() {
    const btn = document.getElementById('load-free-models');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Loading…';
    try {
      const res = await fetch(`${OPENROUTER_BASE}/models`);
      if (!res.ok) throw new Error('OpenRouter answered ' + res.status);
      const { data } = await res.json();
      this.freeCatalog = (data || []).filter(isFreeModel)
        .sort((a, b) => (b.context_length || 0) - (a.context_length || 0));
      this.renderFreeModels();
    } catch (e) {
      this.showToast('Could not load the models: ' + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  renderFreeModels() {
    const box = document.getElementById('free-models');
    const chosen = this.settings.apiFreeModels || [];
    // Chosen models first, in order, even before the list is loaded
    const byId = new Map((this.freeCatalog || []).map(m => [m.id, m]));
    const rows = [...chosen.map(id => byId.get(id) || { id }), ...(this.freeCatalog || []).filter(m => !chosen.includes(m.id))];
    if (!rows.length) return;
    box.innerHTML = rows.map(m => {
      const ctx = m.context_length ? `${Math.round(m.context_length / 1000)}k context` : '';
      const n = chosen.indexOf(m.id);
      return `<label class="free-model"><input type="checkbox" value="${this.escapeHtml(m.id)}"${n >= 0 ? ' checked' : ''}>` +
        `<span class="free-model-name">${n >= 0 ? `<b>${n + 1}.</b> ` : ''}${this.escapeHtml(m.name || m.id)}</span>` +
        `<span class="free-model-meta">${this.escapeHtml(ctx)}</span></label>`;
    }).join('');
  }

  saveFreeModels() {
    const ticked = [...document.querySelectorAll('#free-models input:checked')].map(i => i.value);
    const kept = (this.settings.apiFreeModels || []).filter(id => ticked.includes(id));
    const added = ticked.filter(id => !kept.includes(id));
    this.saveSetting({ apiFreeModels: [...kept, ...added] }).then(() => this.renderFreeModels());
  }

  async showSpend() {
    const el = document.getElementById('spent-this-month');
    try {
      const spent = spentThisMonth(await loadSpend());
      el.textContent = `Spent this month: $${spent.toFixed(spent && spent < 0.01 ? 4 : 2)} of $${Number(this.settings.apiMonthlyCap).toFixed(2)}. At the limit, Yavar uses only the free models until next month.`;
    } catch (e) { el.textContent = ''; }
  }

  async testApi() {
    const out = document.getElementById('test-api-result');
    const btn = document.getElementById('test-api');
    btn.disabled = true;   // one test at a time: a paid model may answer
    const route = buildRoute(await loadApiConfig());
    out.textContent = 'Asking…';
    try {
      const { text, step, cost } = await askWithBudget(route, [{ role: 'user', content: 'Reply with just: OK' }], {
        onAttempt: (s) => { out.textContent = `Trying ${s.label}…`; }
      });
      out.textContent = `✓ ${step.label}${step.paid ? ` (paid, $${cost.toFixed(5)})` : ''} answered: ${text.trim().slice(0, 80)}`;
      if (step.paid) this.showSpend();
    } catch (e) {
      out.textContent = '✕ ' + e.message;
    } finally {
      btn.disabled = false;
    }
  }

  // The code is kept on this device only, like the API keys
  async connectMorfia() {
    const out = document.getElementById('morfia-status');
    const token = document.getElementById('morfia-token').value.trim();
    await chrome.storage.local.set({ morfiaToken: token });
    if (!token) { out.textContent = 'Code removed.'; return; }
    out.textContent = 'Checking…';
    try {
      await pingMorfia({ base: this.settings.morfiaBase, token });
      out.textContent = '✓ Connected to Morfia.';
    } catch (e) {
      out.textContent = '✕ ' + e.message;
    }
  }

  renderShortcuts() {
    if (!this.shortcutsList || !chrome.commands?.getAll) return;
    chrome.commands.getAll((commands) => {
      const rows = (commands || [])
        .filter(c => c.description)
        .map(c => {
          const keys = c.shortcut
            ? c.shortcut.split('+').map(k => `<kbd>${this.escapeHtml(k)}</kbd>`).join(' + ')
            : '<span class="help-text">Not set</span>';
          return `<p><strong>${this.escapeHtml(c.description)}:</strong> ${keys}</p>`;
        });
      this.shortcutsList.innerHTML = rows.join('') +
        '<p class="help-text">In the chat view: <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> saves the AI\'s last answer.</p>';
    });
  }

  showToast(text, isError = false) {
    if (!this.toast) return;
    this.toast.textContent = text;
    this.toast.classList.toggle('toast-error', isError);
    this.toast.hidden = false;
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { this.toast.hidden = true; }, 2200);
  }

  // ===== Floating menu: sites where it never shows =====
  async addDisabledSite() {
    const site = this.disabledSiteInput.value.trim();
    if (!site) return;
    let domain = site;
    try {
      domain = new URL(/^https?:/i.test(site) ? site : `https://${site}`).host;   // a local app keeps its port
    } catch (e) { /* use as typed */ }
    const sites = this.settings.disabledSites || [];
    if (!sites.includes(domain)) await this.saveSetting({ disabledSites: [...sites, domain] });
    this.disabledSiteInput.value = '';
    this.renderDisabledSites();
  }

  async removeDisabledSite(site) {
    await this.saveSetting({ disabledSites: (this.settings.disabledSites || []).filter(s => s !== site) });
    this.renderDisabledSites();
  }

  renderDisabledSites() {
    const sites = this.settings.disabledSites || [];
    this.disabledSitesList.hidden = !sites.length;
    this.disabledSitesList.innerHTML = sites.map(site => `
      <div class="disabled-site-tag">
        ${this.escapeHtml(site)}
        <button type="button" data-remove-site="${this.escapeHtml(site)}" title="Remove" aria-label="Remove ${this.escapeHtml(site)}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
    `).join('');
  }

  // Data Management
  // Exports everything a user would miss on a new machine: settings, prompt
  // templates and custom models. (The GitHub token is left out on purpose.)
  // `everything`: a backup, with the answers, notes and reading progress too
  async exportSettings({ everything = false } = {}) {
    const { aiModels } = await chrome.storage.sync.get('aiModels');
    const data = {
      yavarExport: 1,
      settings: this.settings,
      promptTemplates: this.templates,
      coach: this.coach,
      review: this.review,
      ideas: this.ideas,
      aiModels: Array.isArray(aiModels) ? aiModels : undefined,
      data: everything ? collect(await chrome.storage.local.get(null)) : undefined
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `yavar-${everything ? 'backup' : 'settings'}-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.showToast(everything ? 'Backup saved to your downloads' : 'Settings exported');
  }

  async handleImport(event) {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid settings file');
      }

      // Your own things first: if they don't fit, nothing at all is changed
      let restored = '';
      if (parsed.yavarExport && parsed.data) {
        const joined = merge(await chrome.storage.local.get(null), parsed.data);
        restored = summary(joined);
        // An open Yavar takes the notes as another window's writing
        if (joined.patch.yavarNotes) joined.patch.yavarNotesBy = { id: 'restore', n: Date.now() };
        if (Object.keys(joined.patch).length) await chrome.storage.local.set(joined.patch);
      }

      // New format wraps sections; old exports were the bare settings object.
      const imported = parsed.yavarExport ? parsed.settings : parsed;
      if (imported && typeof imported === 'object') {
        const clean = {};
        if (typeof imported.defaultAI === 'string') clean.defaultAI = imported.defaultAI;
        if (typeof imported.enableFloatingMenu === 'boolean') clean.enableFloatingMenu = imported.enableFloatingMenu;
        if (Array.isArray(imported.disabledSites)) clean.disabledSites = imported.disabledSites.filter(x => typeof x === 'string');
        if (typeof imported.morfiaBase === 'string') clean.morfiaBase = imported.morfiaBase;
        if (Number.isFinite(imported.apiMonthlyCap) && imported.apiMonthlyCap >= 0) clean.apiMonthlyCap = imported.apiMonthlyCap;
        for (const k of ['apiPaidModel', 'apiGatewayBase', 'apiGatewayModel']) {
          if (typeof imported[k] === 'string') clean[k] = imported[k];
        }
        if (Array.isArray(imported.apiFreeModels)) clean.apiFreeModels = imported.apiFreeModels.filter(x => typeof x === 'string');
        if (imported.answerWith === 'chat' || imported.answerWith === 'api') clean.answerWith = imported.answerWith;
        for (const k of ['autoSubmit', 'tempChats', 'inChatButtons', 'ieltsCoach', 'morfia']) {
          if (typeof imported[k] === 'boolean') clean[k] = imported[k];
        }
        await this.saveSetting(clean);
      }

      if (parsed.yavarExport && Array.isArray(parsed.promptTemplates)) {
        this.templates = parsed.promptTemplates
          .filter(t => t && typeof t.body === 'string')
          .map((t, i) => ({
            id: String(t.id || 'tpl-' + Date.now() + '-' + i),
            name: String(t.name || 'Template'),
            icon: String(t.icon || '•').slice(0, 2),
            menu: !!t.menu,
            primary: !!t.primary,
            body: t.body
          }));
        await saveTemplates(this.templates);
        this.renderTemplates();
      }

      if (parsed.yavarExport && parsed.coach && typeof parsed.coach === 'object') {
        const prompts = {};
        for (const s of coachSteps()) {
          const body = parsed.coach.prompts?.[s.id];
          if (typeof body === 'string' && body.trim() && !lacksAttempt(body)) prompts[s.id] = body;
        }
        this.coach = { about: typeof parsed.coach.about === 'string' ? parsed.coach.about : '', prompts };
        this.persistCoach();
        await this.saveWaiting();
        this.renderCoach();
      }

      if (parsed.yavarExport && parsed.ideas && typeof parsed.ideas === 'object') {
        const prompts = {};
        for (const s of ideaSteps()) {
          const body = parsed.ideas.prompts?.[s.id];
          if (typeof body === 'string' && body.trim() && !lacksText(s, body)) prompts[s.id] = body;
        }
        const second = typeof parsed.ideas.second === 'string' ? parsed.ideas.second : 'auto';
        this.ideas = { prompts, second };
        await this.persistIdeas();
        this.renderIdeas();
      }

      if (parsed.yavarExport && parsed.review && typeof parsed.review === 'object') {
        this.review = Object.fromEntries(editableIntents().map(s => [s.id, parsed.review[s.id]])
          .filter(([, body]) => typeof body === 'string' && body.trim()));
        this.persistReview();
        await this.saveWaiting();
        this.renderReview();
      }

      if (parsed.yavarExport && Array.isArray(parsed.aiModels)) {
        const models = parsed.aiModels.filter(m =>
          m && typeof m.id === 'string' && typeof m.name === 'string' && /^https?:\/\//i.test(m.url || ''));
        if (models.length) await chrome.storage.sync.set({ aiModels: models });
      }

      this.populateForm();
      await this.loadModelsList();
      this.showToast(!parsed.data ? 'Settings imported' : restored ? `Restored ${restored}` : 'Everything in this backup was already here');
    } catch (error) {
      console.error('[Yavar] Failed to import settings:', error);
      this.showToast(/quota/i.test(error.message) ? "Not enough room in Yavar's storage: delete some saved answers, then try again" : "Couldn't read this file: it isn't a Yavar backup or settings file", true);
    }

    event.target.value = '';
  }

  // Settings only: templates, models and the token have their own resets
  async resetSettings() {
    if (!confirm('Reset all settings to their defaults? Templates, models and your GitHub token are kept.')) return;
    try {
      await chrome.storage.sync.set({ settings: { ...DEFAULT_SETTINGS } });
      this.settings = { ...DEFAULT_SETTINGS };
      this.populateForm();
      this.showToast('Settings reset');
    } catch (error) {
      console.error('[Yavar] Failed to reset settings:', error);
      this.showToast('Could not reset settings', true);
    }
  }

  // ===== Prompt Templates =====
  renderTemplates() {
    if (!this.templatesList) return;

    if (!this.templates.length) {
      this.templatesList.innerHTML = '<div class="empty-state">No templates. Add one below.</div>';
      return;
    }

    this.templatesList.innerHTML = this.templates.map((t, i) => `
      <div class="template-card" data-index="${i}">
        <div class="template-row">
          <input type="text" class="template-icon-input" data-field="icon" data-index="${i}"
                 value="${this.escapeHtml(t.icon || '')}" maxlength="2" title="Icon" placeholder="•">
          <input type="text" class="template-name-input" data-field="name" data-index="${i}"
                 value="${this.escapeHtml(t.name || '')}" placeholder="Template name">
          <label class="template-menu-toggle" title="Show as a button in the selection menu">
            <input type="checkbox" data-field="menu" data-index="${i}" ${t.menu ? 'checked' : ''}>
            <span>In menu</span>
          </label>
          <button class="btn-icon-danger" data-del="${i}" title="Delete template">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
        <textarea class="template-body-input" data-field="body" data-index="${i}" rows="3"
                  placeholder="Prompt text. Use {{selection}}, {{page}}, {{clipboard}}…">${this.escapeHtml(t.body || '')}</textarea>
      </div>
    `).join('');
  }

  handleTemplateEdit(e) {
    const el = e.target;
    const field = el.dataset.field;
    if (field == null) return;
    const i = parseInt(el.dataset.index, 10);
    if (!this.templates[i]) return;

    if (field === 'menu') this.templates[i].menu = el.checked;
    else this.templates[i][field] = el.value;

    // Keep a stable id so it survives edits
    if (!this.templates[i].id) this.templates[i].id = 'tpl-' + Date.now() + '-' + i;

    // Debounced: every keystroke would otherwise be a storage.sync write, and
    // sync allows only ~120 writes per minute.
    this.saveSoon('templates', () => saveTemplates(this.templates));
  }

  addTemplate() {
    this.templates.push({
      id: 'tpl-' + Date.now(),
      name: 'New template',
      icon: '•',
      menu: false,
      body: '{{selection}}'
    });
    this.persistTemplates();
    this.renderTemplates();
    // Focus the new card's name field
    const last = this.templatesList.querySelector('.template-card:last-child .template-name-input');
    last?.focus();
    last?.select();
  }

  deleteTemplate(i) {
    if (Number.isNaN(i) || !this.templates[i]) return;
    this.templates.splice(i, 1);
    this.persistTemplates();
    this.renderTemplates();
  }

  resetTemplates() {
    if (!confirm('Reset all prompt templates to the defaults? Your custom templates will be lost.')) return;
    this.templates = DEFAULT_TEMPLATES.map(t => ({ ...t }));
    this.persistTemplates();
    this.renderTemplates();
  }

  persistTemplates() {
    return this.saveNow('templates', () => saveTemplates(this.templates));
  }

  // ===== Pages =====
  showPage() {
    const pages = ['general', 'models', 'prompts', 'data', 'labs'];
    const page = pages.find(p => location.hash === '#' + p) || 'general';
    for (const p of pages) document.getElementById('page-' + p).hidden = p !== page;
    document.querySelectorAll('.page-nav a').forEach(a => {
      if (a.dataset.page === page) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    // Textareas measured while hidden have no height
    fitVisible();
  }

  // ===== Reading code =====
  // The code-reading intents; only edited ones are stored, as with the coach's steps
  renderReview() {
    if (!this.reviewList) return;
    this.reviewList.innerHTML = editableIntents(this.review).map(s => `
      <div class="template-card">
        <div class="template-row">
          <span class="coach-step-name">${this.escapeHtml(s.name)}</span>
          <button type="button" class="btn-secondary btn-small" data-reset-review="${s.id}" ${s.edited ? '' : 'hidden'}>Reset</button>
        </div>
        <textarea class="template-body-input" data-review="${s.id}" rows="1" aria-label="Prompt for ${this.escapeHtml(s.name)}">${this.escapeHtml(s.body)}</textarea>
      </div>`).join('');
    this.reviewList.querySelectorAll('textarea').forEach(fitHeight);
  }

  handleReviewEdit(e) {
    const el = e.target.closest('[data-review]');
    if (!el) return;
    fitHeight(el);
    const id = el.dataset.review;
    const def = editableIntents().find(s => s.id === id).body;
    if (el.value.trim() && el.value !== def) this.review[id] = el.value;
    else delete this.review[id];
    el.closest('.template-card').querySelector('[data-reset-review]').hidden = !this.review[id];
    this.persistReview();
  }

  persistReview() {
    return this.saveSoon('prompts', () => chrome.storage.sync.set({ [PROMPTS_KEY]: this.review }));
  }

  // Saved once typing pauses: storage.sync allows about 120 writes a minute.
  // What still waits when the page closes is saved then (saveWaiting).
  saveSoon(what, write) {
    this._saves = this._saves || new Map();
    clearTimeout(this._saves.get(what)?.timer);
    this._saves.set(what, { write, timer: setTimeout(() => this.saveNow(what, write), 400) });
  }

  async saveNow(what, write) {
    clearTimeout(this._saves?.get(what)?.timer);
    this._saves?.delete(what);
    try {
      await write();
    } catch (error) {
      console.error(`[Yavar] Failed to save the ${what}:`, error);
      this.showToast(/quota/i.test(error.message) ? `The ${what} are too large to sync: shorten one` : `Could not save the ${what}`, true);
    }
  }

  saveWaiting() {
    return Promise.all([...(this._saves || [])].map(([what, { write }]) => this.saveNow(what, write)));
  }

  // ===== Ideas rounds =====
  // Only edited rounds are stored, as with the coach's steps
  renderIdeas() {
    this.renderIdeasSecond();
    if (!this.ideasList) return;
    this.ideasList.innerHTML = ideaSteps(this.ideas.prompts).map((s, i) => `
      <div class="template-card">
        <div class="template-row">
          <span class="coach-step-name">${i + 1}. ${this.escapeHtml(s.name)}${s.auto ? ' <span class="help-text">runs on its own</span>' : ''}</span>
          <button type="button" class="btn-secondary btn-small" data-reset-idea="${s.id}" ${s.edited ? '' : 'hidden'}>Reset</button>
        </div>
        <textarea class="template-body-input" data-idea="${s.id}" rows="1" aria-label="Prompt for round ${i + 1}, ${this.escapeHtml(s.name)}">${this.escapeHtml(s.body)}</textarea>
        <p class="coach-step-error" role="alert" hidden>Keep {{text}}: it carries what you type for this round.</p>
      </div>`).join('');
    this.ideasList.querySelectorAll('textarea').forEach(fitHeight);
  }

  // Built-in chats only: a custom model has no bridge to read its answers
  renderIdeasSecond() {
    if (!this.ideasSecond || !this.ideas) return;
    const chats = this.models.filter(m => m.enabled && !m.custom);
    this.ideasSecond.innerHTML = [['auto', 'Automatic'], ['off', 'Off (one chat)'], ...chats.map(m => [m.id, m.name])]
      .map(([v, n]) => `<option value="${this.escapeHtml(v)}">${this.escapeHtml(n)}</option>`).join('');
    this.ideasSecond.value = [...this.ideasSecond.options].some(o => o.value === this.ideas.second) ? this.ideas.second : 'auto';
  }

  handleIdeasEdit(e) {
    const el = e.target.closest('[data-idea]');
    if (!el) return;
    fitHeight(el);
    const card = el.closest('.template-card');
    const id = el.dataset.idea;
    const step = ideaSteps().find(s => s.id === id);
    const invalid = lacksText(step, el.value);
    card.querySelector('.coach-step-error').hidden = !invalid;
    if (invalid) return;
    if (el.value.trim() && el.value !== step.body) this.ideas.prompts[id] = el.value;
    else delete this.ideas.prompts[id];
    card.querySelector('[data-reset-idea]').hidden = !this.ideas.prompts[id];
    this.persistIdeas();
  }

  persistIdeas() {
    clearTimeout(this._ideasTimer);
    return new Promise((resolve) => {
      this._ideasTimer = setTimeout(async () => {
        try {
          await chrome.storage.sync.set({ [IDEAS_KEY]: this.ideas });
        } catch (error) {
          console.error('[Yavar] Failed to save the Ideas prompts:', error);
          this.showToast(/quota/i.test(error.message) ? 'Ideas prompts too large to sync - shorten one' : 'Could not save the Ideas prompts', true);
        }
        resolve();
      }, 400);
    });
  }

  // ===== IELTS coach =====
  // Only edited steps are stored, so an improved default still reaches the rest
  renderCoach() {
    if (!this.coachList) return;
    this.coachAbout.value = this.coach.about;
    this.coachList.innerHTML = coachSteps(this.coach.prompts).map((s, i) => `
      <div class="template-card">
        <div class="template-row">
          <span class="coach-step-name">${i + 1}. ${this.escapeHtml(s.name)}</span>
          <button type="button" class="btn-secondary btn-small" data-reset-step="${s.id}" ${s.edited ? '' : 'hidden'}>Reset</button>
        </div>
        <textarea class="template-body-input" data-step="${s.id}" rows="1" aria-label="Prompt for step ${i + 1}, ${this.escapeHtml(s.name)}">${this.escapeHtml(s.body)}</textarea>
        <p class="coach-step-error" role="alert" hidden>Keep {{selection}}: it carries what you type for this step.</p>
      </div>`).join('');
    this.coachList.querySelectorAll('textarea').forEach(fitHeight);
  }

  handleCoachEdit(e) {
    const el = e.target.closest('[data-step]');
    if (!el) return;
    fitHeight(el);
    const card = el.closest('.template-card');
    const invalid = lacksAttempt(el.value);
    card.querySelector('.coach-step-error').hidden = !invalid;
    if (invalid) return;
    const id = el.dataset.step;
    const def = coachSteps().find(s => s.id === id).body;
    if (el.value.trim() && el.value !== def) this.coach.prompts[id] = el.value;
    else delete this.coach.prompts[id];
    card.querySelector('[data-reset-step]').hidden = !this.coach.prompts[id];
    this.persistCoach();
  }

  resetCoachStep(id) {
    delete this.coach.prompts[id];
    this.persistCoach();
    this.renderCoach();
  }

  persistCoach() {
    return this.saveSoon('coach prompts', () => chrome.storage.sync.set({ [COACH_KEY]: this.coach }));
  }

  escapeHtml(text) {
    return escapeHtml(text);
  }
}

// Grow a textarea to its content
function fitHeight(el) {
  el.style.overflowY = 'hidden';   // sub-pixel line heights leave a stray 2px scroll
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + el.offsetHeight - el.clientHeight + 'px';   // plus the border
}

function fitVisible() {
  document.querySelectorAll('.settings-container:not([hidden]) textarea').forEach(fitHeight);
}

// Initialize options page
const optionsPage = new OptionsPage();
