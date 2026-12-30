// A second chat site running beside the main one, so Ideas can ask two chats
// at once and Claude Code's jobs don't take over the open one. Its own iframe,
// bridge-ready queue and requests; the main frame's (panel/chat.js) are
// untouched. Not a panel part: labs.js makes one per Ideas session, which the
// chat view shows beside the main chat (layoutChats), and imagebridge.js one
// per job, which is never shown. Whoever makes one closes it.

import { chatError, replyFailure } from '../utils/chatReply.js';
import { keepFocus } from '../utils/keepFocus.js';

export class SideChat {
  constructor(model, container) {
    this.model = model;
    this.ready = false;
    this.queue = [];
    this.requests = new Map();
    this.opened = new Promise((resolve) => { this._open = resolve; });   // once it can take messages
    this.frame = document.createElement('iframe');
    this.frame.className = 'side-chat';
    // Same powers as the main frame (sidepanel.html #ai-frame)
    this.frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-storage-access-by-user-activation');
    // Chrome lets a framed site focus its message box only after a click, or with this;
    // a panel opened by itself for a job (background.js) has had no click
    this.frame.setAttribute('allow', 'clipboard-write; focus-without-user-activation');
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
          this._open();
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
      if (data.action === 'ANSWER_PHASE') { req.arm(); return; }   // sending or thinking: still at it
      const fail = replyFailure(data, this.model.name);
      const plain = /^(TEMP_CHAT_STARTED|IMAGE_READY)$/.test(data.action);
      if (data.action !== 'ANSWER_SETTLED' && !plain && !fail) return;
      this.settle(data.requestId, fail, plain ? data : data.text || '');
    };
    window.addEventListener('message', this.onMessage);
    this.endFocus = keepFocus(this.frame, () => this.frame.tabIndex === -1);
    // In case the bridge announced itself before the frame's load event
    this.frame.addEventListener('load', () => { try { this.frame.contentWindow.postMessage({ action: 'BRIDGE_PING' }, '*'); } catch (e) { /* ignore */ } });
    this.frame.src = model.url;
    container.appendChild(this.frame);
  }

  post(payload) {
    if (this.ready && this.frame.contentWindow) this.frame.contentWindow.postMessage(payload, '*');
    else this.queue.push(payload);
  }

  settle(id, error, value) {
    const req = this.requests.get(id);
    if (!req) return;
    this.requests.delete(id);
    clearTimeout(req.timer);
    if (error) req.reject(error);
    else req.resolve(value);
  }

  // Post { action, requestId } to the bridge and resolve with its reply: the
  // answer's text, or the whole message for a picture or a private chat.
  // Fails after timeoutMs without progress (each ANSWER_PROGRESS restarts the
  // clock); a chat still loading gets 30 s more, and one that never loads
  // (blocked page) fails too.
  request(action, { timeoutMs = 120000, onProgress = null } = {}) {
    const id = `side_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve, reject) => {
      const req = { resolve, reject, onProgress, timer: null };
      req.arm = (ms = timeoutMs) => {
        clearTimeout(req.timer);
        req.timer = setTimeout(() => this.settle(id, new Error(`${this.model.name} did not respond`)), ms);
      };
      req.arm(this.ready ? timeoutMs : timeoutMs + 30000);
      this.requests.set(id, req);
      this.post({ action, requestId: id });
    });
  }

  // Send a prompt and resolve with the finished answer
  ask(prompt, onProgress = null) {
    this.stopped = false;
    // Arm the watch before sending, as the main frame does (askAndCapture)
    const answer = this.request('WATCH_FOR_ANSWER', { onProgress });
    this.post({ action: 'AUTO_SUBMIT_PROMPT', prompt });
    return answer;
  }

  // ■: stop waiting (the chat may still finish the answer)
  stop() {
    this.stopped = true;
    this.post({ action: 'STOP_WATCH' });
    for (const id of [...this.requests.keys()]) this.settle(id, chatError('stopped', 'stopped'));
  }

  close() {
    window.removeEventListener('message', this.onMessage);
    this.endFocus();
    for (const id of [...this.requests.keys()]) this.settle(id, chatError('the chat was closed', 'closed'));
    this.frame.remove();
  }
}
