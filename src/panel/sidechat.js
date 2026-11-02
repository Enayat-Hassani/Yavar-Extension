// A second chat site running beside the main one, so Ideas can ask two chats
// at once. Its own iframe, bridge-ready queue and requests; the main frame's
// (panel/chat.js) are untouched. Not a panel part: labs.js makes one per
// Ideas session and closes it when the session ends. The chat view shows it
// beside the main chat (layoutChats).

import { replyFailure } from '../utils/chatReply.js';

export class SideChat {
  constructor(model, container) {
    this.model = model;
    this.ready = false;
    this.queue = [];
    this.requests = new Map();
    this.frame = document.createElement('iframe');
    this.frame.className = 'side-chat';
    // Same powers as the main frame (sidepanel.html #ai-frame)
    this.frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-storage-access-by-user-activation');
    this.frame.setAttribute('allow', 'clipboard-write');
    // Hidden until the chat view shows it (layoutChats in labs.js)
    this.frame.setAttribute('aria-hidden', 'true');
    this.frame.tabIndex = -1;
    this.onMessage = (event) => {
      // Only this frame's bridge, never the main chat or another window
      if (event.source !== this.frame.contentWindow) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.action === 'BRIDGE_READY') {
        if (this.ready) return;   // announced and answered a ping both
        // The message box renders just after the bridge (as in loadChat)
        setTimeout(() => {
          this.ready = true;
          this.queue.splice(0).forEach(p => this.post(p));
        }, 800);
        return;
      }
      const req = data.requestId && this.requests.get(data.requestId);
      if (!req) return;
      if (data.action === 'ANSWER_PROGRESS') {
        req.arm();
        try { req.onProgress?.(data.text || ''); } catch (e) { /* UI errors shouldn't kill the request */ }
        return;
      }
      const fail = replyFailure(data);
      if (data.action !== 'ANSWER_SETTLED' && !fail) return;
      this.settle(data.requestId, fail ? new Error(fail) : null, data.text || '');
    };
    window.addEventListener('message', this.onMessage);
    // In case the bridge announced itself before the frame's load event
    this.frame.addEventListener('load', () => { try { this.frame.contentWindow.postMessage({ action: 'BRIDGE_PING' }, '*'); } catch (e) { /* ignore */ } });
    this.frame.src = model.url;
    container.appendChild(this.frame);
  }

  post(payload) {
    if (this.ready && this.frame.contentWindow) this.frame.contentWindow.postMessage(payload, '*');
    else this.queue.push(payload);
  }

  settle(id, error, text) {
    const req = this.requests.get(id);
    if (!req) return;
    this.requests.delete(id);
    clearTimeout(req.timer);
    if (error) req.reject(error);
    else req.resolve(text);
  }

  // Send a prompt and resolve with the finished answer. Fails after 2 minutes
  // without progress (each ANSWER_PROGRESS restarts the clock); a chat still
  // loading gets 30 s more, and one that never loads (blocked page) fails too.
  ask(prompt, onProgress = null) {
    this.stopped = false;
    const id = `side_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve, reject) => {
      const req = { resolve, reject, onProgress, timer: null };
      req.arm = (ms = 120000) => {
        clearTimeout(req.timer);
        req.timer = setTimeout(() => this.settle(id, new Error(`${this.model.name} did not respond`)), ms);
      };
      req.arm(this.ready ? 120000 : 150000);
      this.requests.set(id, req);
      // Arm the watch before sending, as the main frame does (askAndCapture)
      this.post({ action: 'WATCH_FOR_ANSWER', requestId: id });
      this.post({ action: 'AUTO_SUBMIT_PROMPT', prompt });
    });
  }

  // ■: stop waiting (the chat may still finish the answer)
  stop() {
    this.stopped = true;
    this.post({ action: 'STOP_WATCH' });
    for (const id of [...this.requests.keys()]) this.settle(id, new Error('stopped'));
  }

  close() {
    window.removeEventListener('message', this.onMessage);
    for (const id of [...this.requests.keys()]) this.settle(id, new Error('the second chat was closed'));
    this.frame.remove();
  }
}
