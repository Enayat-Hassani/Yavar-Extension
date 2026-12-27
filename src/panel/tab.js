// The tab you are looking at: what it is, and reading its page or video.
// Its methods join YavarSidePanel's (see the end of sidepanel.js), so `this` is the panel.

import { parseGitHubUrl } from '../utils/github.js';

export class TabPart {
  // What the tab you're looking at is (a web page, a GitHub repo, a video)
  // decides the start page's actions and what the + menu can add.
  setupTabContext() {
    const update = () => this.updateTabContext();
    update();
    try {
      chrome.tabs.onActivated.addListener(update);
      chrome.tabs.onUpdated.addListener((id, info) => {
        if (info.status === 'complete' || info.url) update();
      });
      chrome.windows?.onFocusChanged?.addListener(update);
    } catch (e) {
      console.warn('[Yavar] Could not watch tab changes:', e);
    }
  }

  async updateTabContext() {
    let url = '';
    try {
      const [tab] = await this.getActiveTabs();
      url = tab?.url || '';
    } catch (e) { /* no tab: nothing to offer */ }

    // The reader shows the repo you were already on: keep that context
    if (url.startsWith(chrome.runtime.getURL('reader.html'))) return;
    // "Usable" = a real web page that isn't one of the AI chat sites themselves
    const isHttp = /^https?:\/\//i.test(url);
    const isAIHost = /(chatgpt\.com|chat\.openai\.com|claude\.ai|gemini\.google\.com)/i.test(url);
    const usable = isHttp && !isAIHost;
    const video = usable && (/:\/\/(www\.)?youtube\.com\/watch\?/i.test(url) || /:\/\/youtu\.be\//i.test(url));
    const gh = parseGitHubUrl(url);
    // The reading map you started for this repo, so the menus can offer to continue it
    let journey = null;
    if (gh) {
      const key = `journey:${gh.owner}/${gh.repo}`;
      try { journey = (await chrome.storage.local.get(key))[key] || null; } catch (e) { /* none yet */ }
    }
    this._tabCtx = { usable, gh, url, video, journey: this.journeyStatus(journey) };
    this.renderHome();
  }

  // The page in the active tab, or in `tab`, as Markdown (utils/page-core.js),
  // put into the page first: a tab opened before Yavar was doesn't have it.
  // `plain`: without Markdown's marks.
  async getActivePageText(maxChars = 40000, { tab = null, plain = false } = {}) {
    const from = tab || (await this.getActiveTabs())[0];
    if (!from?.id) throw new Error('No active tab');
    const target = { tabId: from.id };
    let read = null;
    try {
      await chrome.scripting.executeScript({ target, files: ['src/utils/page-core.js'] });
      const [res] = await chrome.scripting.executeScript({ target, args: [maxChars, plain],
        func: (max, plain) => globalThis.YavarPageCore.readPage(max, { plain }) });
      read = res?.result;
    } catch (e) { /* a page Chrome keeps extensions out of */ }
    if (!read?.text) throw new Error('Could not read this page (try reloading the tab)');
    return { text: read.text, title: read.title || from.title || 'page', url: read.url || from.url || '', share: read.share };
  }

  // The other pages open in this window, for + → Another open tab
  async loadOpenTabs() {
    const [active] = await this.getActiveTabs();
    if (!active) return [];
    const tabs = await chrome.tabs.query({ windowId: active.windowId });
    return (this._openTabs = tabs.filter(t => t.id !== active.id && /^https?:/.test(t.url || ''))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0)).slice(0, 20));
  }

  async chooseTab() {
    if (!(await this.loadOpenTabs()).length) { this.showNotification('No other web page is open in this window'); return; }
    this.toggleToolMenu('tabs', document.getElementById('composer-add'));
  }

  // Read the active YouTube tab's transcript. Injects into the page's MAIN world
  // and reads the LIVE player response (`#movie_player.getPlayerResponse()`),
  // which — unlike the page-load `ytInitialPlayerResponse` — stays correct after
  // YouTube's in-page navigation. Fetches the caption track from page context
  // (correct origin/cookies) and flattens it to text.
  async getVideoTranscript(maxChars = 100000) {
    const [tab] = await this.getActiveTabs();
    if (!tab?.id) throw new Error('No active tab');

    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: async (max) => {
        try {
          // Live player first; fall back to the initial page-load response.
          let pr = null;
          try { pr = document.getElementById('movie_player')?.getPlayerResponse?.(); } catch (e) {}
          if (!pr?.captions) pr = window.ytInitialPlayerResponse;
          const title = pr?.videoDetails?.title || document.title || 'video';
          const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
          if (!tracks || !tracks.length) {
            return { error: 'This video has no captions available.' };
          }
          // Prefer a human (non-ASR) English track; fall back to first track.
          const en = tracks.filter(t => (t.languageCode || '').toLowerCase().startsWith('en'));
          const pool = en.length ? en : tracks;
          const pick = pool.find(t => t.kind !== 'asr') || pool[0];
          const url = pick.baseUrl + (pick.baseUrl.includes('fmt=') ? '' : '&fmt=json3');
          const resp = await fetch(url);
          if (!resp.ok) return { error: 'Could not download the transcript (HTTP ' + resp.status + ').' };
          const data = await resp.json();
          const lines = (data.events || [])
            .map(ev => (ev.segs || []).map(s => s.utf8 || '').join(''))
            .map(s => s.replace(/\n+/g, ' ').trim())
            .filter(Boolean);
          let text = lines.join('\n');
          if (!text) return { error: 'The transcript came back empty.' };
          text = '# ' + title + '\n\n' + text;
          const share = text.length > max ? Math.max(1, Math.floor(max / text.length * 100)) : 100;
          if (share < 100) text = text.slice(0, max) + '\n… [truncated]';
          return { text, title, url: location.href, share };
        } catch (e) {
          return { error: 'Transcript extraction failed: ' + (e?.message || e) };
        }
      },
      args: [maxChars]
    });

    const r = res?.result;
    if (r?.error) throw new Error(r.error);
    if (r?.text) return { text: r.text, title: r.title, url: r.url, share: r.share };
    throw new Error('Could not read this video (try reloading the tab)');
  }
}
