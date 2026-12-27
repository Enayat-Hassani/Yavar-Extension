// Image and text jobs for Claude Code (scripts/image-bridge.mjs). Hidden:
// nothing shows, and when that server isn't running the panel only asks for
// work now and then. Each job runs in a hidden chat of its own (sidechat.js), so
// the open chat and any question in it are left alone.

import { SideChat } from './sidechat.js';

const BRIDGE = 'http://127.0.0.1:47615';
// Normal chats: a temporary chat may not make images
const MAX_ASKS = 3;
// How long a picture may trail the chat's reply before the reply counts as a question
const PICTURE_GRACE = 20000;
// How long a thread's chat waits for its next job: time to look at a picture and ask for a change
const KEEP_CHAT = 10 * 60000;
const SITE = {
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/' },
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/app' }
};

export class ImageBridgePart {
  startImageBridge() {
    const tick = async () => {
      let wait = 30000;
      if (this._jobChat && this.jobChatIdle(Date.now() - this._jobChatUsed)) this.closeJobChat();
      try {
        const res = await fetch(`${BRIDGE}/jobs/next`, { method: 'POST' });
        wait = 3000;
        if (res.status === 200) await this.runImageJob(await res.json());
      } catch (e) { /* no server: look again later */ }
      setTimeout(tick, wait);
    };
    tick();
  }

  // Text: a temporary chat, nothing to keep. Images: a normal chat (temporary
  // chats may not make images), kept for the next job of the same thread.
  async openJobChat(job) {
    if (job.kind === 'image' && job.thread && job.thread === this._jobThread && this._jobChat?.ready) return this._jobChat;
    this.closeJobChat();
    const site = SITE[job.site];
    const privately = job.kind === 'text';
    const url = privately && job.site === 'chatgpt' ? 'https://chatgpt.com/?temporary-chat=true' : site.url;
    const chat = this._jobChat = new SideChat({ name: site.name, url }, this.aiFrame.parentElement);
    chat.frame.classList.add('is-job');   // never shown beside the open chat, as Ideas' is
    this._jobThread = job.kind === 'image' ? job.thread : null;
    // Pictures are pasted at a pace the site can follow, so not into the queue
    await Promise.race([chat.opened, new Promise(r => setTimeout(r, 20000))]);
    if (privately && job.site === 'gemini') {
      // Gemini's temporary button is on the start page; without it the chat stays normal
      try { await chat.request('START_TEMP_CHAT', { timeoutMs: 12000 }); } catch (e) { /* normal chat */ }
    }
    return chat;
  }

  // A thread's chat is kept after a job so the next one can go on in it. Is it
  // time to let it go? `idleMs`: how long since its last job ended. Asked
  // between jobs, every 3 s while the server runs and every 30 s otherwise.
  jobChatIdle(idleMs) {
    return idleMs >= KEEP_CHAT;
  }

  closeJobChat() {
    this._jobChat?.close();
    this._jobChat = this._jobThread = null;
  }

  // Paste the job's pictures into the input first; the send waits for their upload
  async attachJobImages(chat, job) {
    for (let i = 0; i < (job.attach || 0); i++) {
      const res = await fetch(`${BRIDGE}/jobs/${job.id}/attach/${i}`);
      if (!res.ok) throw new Error(`attachment ${i} missing`);
      const blob = await res.blob();
      const imageData = await new Promise((resolve, reject) => {
        const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob);
      });
      chat.post({ action: 'AUTO_PASTE_SCREENSHOT', imageData });
      await new Promise(r => setTimeout(r, 1500));
    }
  }

  // Send a prompt and wait for the picture or, if the chat only wrote text, for that text:
  // resolves { image } or { question }. Both watches are armed first, so they know what was there before.
  async sendAndWatch(chat, prompt) {
    const image = chat.request('WATCH_FOR_IMAGE', { timeoutMs: 200000 });
    const answer = chat.request('WATCH_FOR_ANSWER', { timeoutMs: 200000 });
    chat.post({ action: 'AUTO_SUBMIT_PROMPT', prompt });
    const first = await Promise.any([image.then(image => ({ image })), answer.then(question => ({ question }))])
      .catch(e => { throw e.errors?.[0] || e; });
    if (first.image) {
      chat.post({ action: 'STOP_WATCH' });
      return first;
    }
    // The picture can land a moment after the reply that announces it
    const late = await Promise.race([image.then(image => ({ image }), () => null), new Promise(r => setTimeout(r, PICTURE_GRACE))]);
    return late || first;
  }

  // The reply to a question the chat asked, once the bridge has one
  async waitForReply(job) {
    for (;;) {
      const res = await fetch(`${BRIDGE}/jobs/${job.id}/reply`);
      if (res.status === 200) return (await res.json()).text;
      if (res.status !== 204) throw new Error((await res.json()).error);
      await new Promise(r => setTimeout(r, 3000));
    }
  }

  async runImageJob(job) {
    const report = (what, body, type) =>
      fetch(`${BRIDGE}/jobs/${job.id}/${what}`, { method: 'POST', body, headers: { 'Content-Type': type } });
    try {
      const chat = await this.openJobChat(job);
      await this.attachJobImages(chat, job);
      if (job.kind === 'text') {
        const reply = chat.request('WATCH_FOR_ANSWER', { timeoutMs: 200000 });
        chat.post({ action: 'AUTO_SUBMIT_PROMPT', prompt: job.prompt });
        const res = await report('text', await reply, 'text/markdown');
        if (!res.ok) throw new Error((await res.json()).error);
        return;
      }
      let { image, question } = await this.sendAndWatch(chat, job.prompt);
      // The chat asked something instead of drawing: the bridge answers it (auto_reply or Claude)
      for (let asks = 0; !image; asks++) {
        if (asks >= MAX_ASKS) throw new Error('the chat kept asking questions instead of drawing');
        const ask = await report('ask', question, 'text/plain');
        if (!ask.ok) throw new Error((await ask.json()).error);
        ({ image, question } = await this.sendAndWatch(chat, await this.waitForReply(job)));
      }
      const { dataUrl, src } = image;
      // The page couldn't read its own picture (another origin): the panel may
      const blob = await (await fetch(dataUrl || src, { credentials: 'include' })).blob();
      const res = await report('image', blob, blob.type);
      if (!res.ok) throw new Error((await res.json()).error);
    } catch (e) {
      await report('error', JSON.stringify({ message: e.message }), 'application/json').catch(() => {});
    } finally {
      this._jobChatUsed = Date.now();
      if (!this._jobThread) this.closeJobChat();   // no later job goes on in it
    }
  }
}
