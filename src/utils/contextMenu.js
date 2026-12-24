// Context Menu Handler

import { openPanel, handToPanel } from './panel.js';
import { intentText, loadEdits } from './intents.js';

export const ContextMenuHandler = {
  async createMenus() {
    // Remove existing menus first
    await chrome.contextMenus.removeAll();

    // Create context menu items
    chrome.contextMenus.create({
      id: 'yavar-copy-selection',
      title: 'Send selection to Yavar',
      contexts: ['selection']
    });

    chrome.contextMenus.create({
      id: 'yavar-copy-page',
      title: 'Add this page to the Yavar chat',
      contexts: ['page']
    });

    chrome.contextMenus.create({
      id: 'yavar-screenshot',
      title: 'Pick a part of this page for Yavar',
      contexts: ['page']
    });

    // On GitHub: Explain, as everywhere else, asked about the selected code
    chrome.contextMenus.create({
      id: 'yavar-explain-code',
      title: 'Explain this code with Yavar',
      contexts: ['selection'],
      documentUrlPatterns: ['https://github.com/*']
    });
  },

  async handleClick(info, tab) {
    switch (info.menuItemId) {
      case 'yavar-copy-selection':
        await this.sendSelectionToYavar(info.selectionText, tab);
        break;

      case 'yavar-copy-page':
        await this.copyPageToYavar(tab);
        break;

      case 'yavar-screenshot':
        await this.captureAndSend(tab);
        break;

      case 'yavar-explain-code':
        await this.explainCode(info.selectionText, tab);
        break;
    }
  },

  async explainCode(selectionText, tab) {
    try {
      // Open first: sidePanel.open() must run before any await to keep the
      // user gesture from the menu click.
      const opening = openPanel({ windowId: tab.windowId });
      const prompt = `${intentText(await loadEdits().catch(() => ({})), 'explain')}\n\n\`\`\`\n${selectionText}\n\`\`\``;
      await handToPanel(tab.windowId, { pendingAutoSubmit: prompt, pendingPromptLabel: 'Explain this code', lastSubmitTime: Date.now() });
      await opening;
    } catch (error) {
      console.error('[Yavar] Explain code failed:', error);
    }
  },

  async sendSelectionToYavar(text, tab) {
    try {
      // The panel adds it to the message as a chip that remembers the page
      const opening = openPanel({ windowId: tab.windowId });
      await handToPanel(tab.windowId, { pendingSelection: { text, title: tab.title || '', url: tab.url || '' } });
      await opening;
    } catch (error) {
      console.error('[Yavar] Failed to send selection:', error);
    }
  },

  // The side panel's "Add page" flow extracts readable text and attaches long
  // pages as a file, so hand off to it rather than pasting raw innerText.
  async copyPageToYavar(tab) {
    try {
      const opening = openPanel({ windowId: tab.windowId });
      await handToPanel(tab.windowId, { pendingAction: 'add_page' });
      await opening;
    } catch (error) {
      console.error('[Yavar] Failed to send page:', error);
    }
  },

  async captureAndSend(tab) {
    try {
      // Open first (needs the menu click's user gesture), then pick on the
      // page, as + → Screenshot and the shortcut do
      const opening = openPanel({ windowId: tab.windowId });
      await handToPanel(tab.windowId, { pendingAction: 'screenshot' });
      await opening;
    } catch (error) {
      console.error('[Yavar] Screenshot capture failed:', error);
    }
  }
};
