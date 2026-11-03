// Image jobs for Claude Code (scripts/image-bridge.mjs). Hidden: nothing
// shows, and when that server isn't running the panel only asks for work now
// and then. Each job takes over the chat frame until its picture is back.

const BRIDGE = 'http://127.0.0.1:47615';
// Normal chats: a temporary chat may not make images
const SITE_URL = { chatgpt: 'https://chatgpt.com/', gemini: 'https://gemini.google.com/app' };

export class ImageBridgePart {
  startImageBridge() {
    const tick = async () => {
      let wait = 30000;
      try {
        const res = await fetch(`${BRIDGE}/jobs/next`, { method: 'POST' });
        wait = 3000;
        if (res.status === 200) await this.runImageJob(await res.json());
      } catch (e) { /* no server: look again later */ }
      setTimeout(tick, wait);
    };
    tick();
  }

  async runImageJob(job) {
    const report = (what, body, type) =>
      fetch(`${BRIDGE}/jobs/${job.id}/${what}`, { method: 'POST', body, headers: { 'Content-Type': type } });
    try {
      await this.loadChat(SITE_URL[job.site]);
      // Arm the watch first, so it knows which pictures were there before
      const reply = this.chatRequest('WATCH_FOR_IMAGE', { timeoutMs: 200000 });
      this.postToChat({ action: 'AUTO_SUBMIT_PROMPT', prompt: job.prompt });
      const { dataUrl, src } = await reply;
      // The page couldn't read its own picture (another origin): the panel may
      const blob = await (await fetch(dataUrl || src, { credentials: 'include' })).blob();
      const res = await report('image', blob, blob.type);
      if (!res.ok) throw new Error((await res.json()).error);
    } catch (e) {
      await report('error', JSON.stringify({ message: e.message }), 'application/json').catch(() => {});
    }
  }
}
