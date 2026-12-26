// Image bridge: lets Claude Code make images (or get a text answer) through
// the chat sites Yavar is signed in to. Claude adds a job here; the open Yavar
// panel takes it, asks ChatGPT or Gemini in a normal chat, and posts the
// picture (or the answer, saved as name.md) back.
//
//   node scripts/image-bridge.mjs            (port 47615, files under ~/Documents/Coding_Projects)
//   curl -s localhost:47615/jobs -d '{"site":"chatgpt","prompt":"…","out_dir":"/abs/dir","name":"logo-1"}'
//   curl -s localhost:47615/jobs -d '{"kind":"text","site":"gemini","prompt":"…","out_dir":"/abs/dir","name":"ideas"}'
// Text jobs run in a temporary chat. Image jobs need a normal chat; image
// jobs with the same "thread" share one chat (e.g. both grids of one round).
// "attach": up to 4 image paths under the root, pasted into the chat before the prompt
// (e.g. a sheet of logos to critique).
//   curl -s localhost:47615/jobs/<id>        → {"status":"queued|running|asking|replied|done|error", "file"?, "error"?, "question"?}
// When the chat asks a question instead of drawing ("which direction should I draw?"), the panel
// posts it to the job. An image job answers it by itself with "auto_reply" (a default is used; "" turns
// it off, and it is used at most twice). Otherwise the job waits in "asking" and Claude answers with
//   curl -s localhost:47615/jobs/<id>/reply -d '{"text":"…"}'
//
// Only this machine can reach it, and web pages can't use it: requests that
// carry an Origin must come from an extension page.
import { createServer } from 'node:http';
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.PORT || 47615);
const ROOT = realpathSync(process.env.IMAGE_BRIDGE_ROOT || join(homedir(), 'Documents', 'Coding_Projects'));
const JOB_TIMEOUT = 4 * 60 * 1000;
const ASK_TIMEOUT = 15 * 60 * 1000;
const MAX_AUTO_REPLIES = 2;
const DEFAULT_AUTO_REPLY = 'Do not ask me anything. Create the image now, exactly as the first message describes it, all six cells in one sheet.';
const BUSY = ['running', 'asking', 'replied'];
const MAX_IMAGE = 25 * 1024 * 1024;
const SITES = ['chatgpt', 'gemini'];
const KINDS = ['image', 'text'];
const MAX_TEXT = 1024 * 1024;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const TYPE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const MAX_ATTACH = 4;

const jobs = new Map();

// The panel only polls while it is open. Chrome ignores a chrome-extension:// URL opened from outside, so
// the extension's background worker asks here (GET /panel-wanted) and opens the panel tab itself.
let lastPoll = 0;

function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// A job that ran too long (the panel closed, the site never drew a picture) fails
function expire() {
  for (const job of jobs.values()) {
    if (job.status === 'running' && Date.now() - job.started > JOB_TIMEOUT) {
      job.status = 'error';
      job.error = 'timed out';
    }
    if (job.status === 'asking' && Date.now() - job.asked > ASK_TIMEOUT) {
      job.status = 'error';
      job.error = 'the chat asked a question and nobody answered';
    }
  }
}

function newJob(body) {
  const { site, prompt, out_dir: outDir, name, kind = 'image', thread, attach = [], auto_reply: autoReply } = body;
  if (!KINDS.includes(kind)) return 'kind must be image or text';
  if (thread !== undefined && (typeof thread !== 'string' || !/^[\w.-]{1,80}$/.test(thread))) return 'thread: letters, digits, . _ - only';
  if (!SITES.includes(site)) return 'site must be chatgpt or gemini';
  if (autoReply !== undefined && (typeof autoReply !== 'string' || autoReply.length > 1000)) return 'auto_reply: a string of at most 1000 characters';
  if (typeof prompt !== 'string' || !prompt.trim()) return 'prompt is required';
  if (typeof name !== 'string' || !/^[\w.-]{1,80}$/.test(name) || name.startsWith('.')) return 'name: letters, digits, . _ - only';
  let dir;
  try { dir = realpathSync(String(outDir)); } catch (e) { return 'out_dir does not exist'; }
  if (dir !== ROOT && !dir.startsWith(ROOT + sep)) return `out_dir must be inside ${ROOT}`;
  if (!Array.isArray(attach) || attach.length > MAX_ATTACH) return `attach: a list of at most ${MAX_ATTACH} image paths`;
  const files = [];
  for (const a of attach) {
    let f;
    try { f = realpathSync(String(a)); } catch (e) { return `attach: ${a} does not exist`; }
    if (!f.startsWith(ROOT + sep)) return `attach must be inside ${ROOT}`;
    if (!TYPE[extname(f).toLowerCase()]) return 'attach: png, jpeg or webp only';
    if (statSync(f).size > MAX_IMAGE) return 'attach: file too large';
    files.push(f);
  }
  const job = {
    id: randomUUID(), kind, thread, site, prompt, dir, name, attach: files, status: 'queued', created: Date.now(),
    autoReply: autoReply ?? (kind === 'image' ? DEFAULT_AUTO_REPLY : ''), asks: 0
  };
  jobs.set(job.id, job);
  return job;
}

export const server = createServer(async (req, res) => {
  // A page on another site can point a name at 127.0.0.1 (DNS rebinding); the Host gives it away
  const host = req.headers.host || '';
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(res, 403, { error: 'bad host' });
  const origin = req.headers.origin;
  if (origin && !origin.startsWith('chrome-extension://')) return send(res, 403, { error: 'bad origin' });

  expire();
  const [, , id, what, index] = new URL(req.url, 'http://x').pathname.split('/');
  try {
    if (req.method === 'POST' && req.url === '/jobs') {
      let body;
      try { body = JSON.parse(await readBody(req, 100000)); } catch (e) { return send(res, 400, { error: 'body must be JSON' }); }
      const job = newJob(body);
      return typeof job === 'string' ? send(res, 400, { error: job }) : send(res, 201, { id: job.id });
    }
    // One job at a time: the panel has one chat frame
    if (req.method === 'POST' && req.url === '/jobs/next') {
      lastPoll = Date.now();
      if ([...jobs.values()].some(j => BUSY.includes(j.status))) return send(res, 204);
      const job = [...jobs.values()].find(j => j.status === 'queued');
      if (!job) return send(res, 204);
      job.status = 'running';
      job.started = Date.now();
      return send(res, 200, { id: job.id, kind: job.kind, thread: job.thread, site: job.site, prompt: job.prompt, attach: job.attach.length });
    }
    if (req.method === 'GET' && req.url === '/panel-wanted') {
      const waiting = [...jobs.values()].some(j => j.status === 'queued');
      return send(res, waiting && Date.now() - lastPoll > 10000 ? 200 : 204);
    }
    const job = jobs.get(id);
    if (!job) return send(res, 404, { error: 'no such job' });
    if (req.method === 'GET' && !what) {
      const { status, file, error } = job;
      return send(res, 200, { status, file, error, question: status === 'asking' ? job.question : undefined });
    }
    // The chat asked a question instead of answering: answered by the job's auto_reply, else by Claude
    if (req.method === 'POST' && what === 'ask') {
      if (job.status !== 'running') return send(res, 409, { error: `job is ${job.status}` });
      job.question = (await readBody(req, MAX_TEXT)).toString().slice(0, 4000);
      job.asks += 1;
      if (job.autoReply && job.asks <= MAX_AUTO_REPLIES) {
        job.reply = job.autoReply;
        job.status = 'replied';
        return send(res, 200, { auto: true });
      }
      job.status = 'asking';
      job.asked = Date.now();
      return send(res, 200, { auto: false });
    }
    if (req.method === 'POST' && what === 'reply') {
      if (job.status !== 'asking') return send(res, 409, { error: `job is ${job.status}, not waiting for a reply` });
      let text;
      try { text = String(JSON.parse(await readBody(req, 100000)).text || '').trim(); } catch (e) { return send(res, 400, { error: 'body must be JSON' }); }
      if (!text) return send(res, 400, { error: 'text is required' });
      job.reply = text;
      job.status = 'replied';
      return send(res, 200, {});
    }
    // The panel collects the reply and goes back to watching: 204 = not yet
    if (req.method === 'GET' && what === 'reply') {
      if (job.status === 'asking') return send(res, 204);
      if (job.status !== 'replied') return send(res, 409, { error: `job is ${job.status}` });
      job.status = 'running';
      job.started = Date.now();
      return send(res, 200, { text: job.reply });
    }
    // The panel fetches each attachment of the job it is running; it can't read local files itself
    if (req.method === 'GET' && what === 'attach') {
      const f = job.status === 'running' && job.attach[Number(index)];
      if (!f) return send(res, 404, { error: 'no such attachment' });
      res.writeHead(200, { 'Content-Type': TYPE[extname(f).toLowerCase()] });
      return res.end(readFileSync(f));
    }
    // An error may also end a job that is waiting on a question
    if (req.method === 'POST' && !(what === 'error' ? BUSY : ['running']).includes(job.status)) return send(res, 409, { error: `job is ${job.status}` });
    if (req.method === 'POST' && what === 'text' && job.kind === 'text') {
      job.file = join(job.dir, `${job.name}.md`);
      writeFileSync(job.file, await readBody(req, MAX_TEXT));
      job.status = 'done';
      return send(res, 200, { file: job.file });
    }
    if (req.method === 'POST' && what === 'image' && job.kind === 'image') {
      const ext = EXT[String(req.headers['content-type']).split(';')[0]];
      if (!ext) return send(res, 415, { error: 'png, jpeg or webp only' });
      const data = await readBody(req, MAX_IMAGE);
      job.file = join(job.dir, `${job.name}.${ext}`);
      writeFileSync(job.file, data);
      job.status = 'done';
      return send(res, 200, { file: job.file });
    }
    if (req.method === 'POST' && what === 'error') {
      let message = 'failed';
      try { message = String(JSON.parse(await readBody(req, 10000)).message || message).slice(0, 300); } catch (e) { /* keep the default */ }
      job.status = 'error';
      job.error = message;
      return send(res, 200, {});
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(PORT, '127.0.0.1', () => console.log(`image bridge on 127.0.0.1:${PORT}, files under ${ROOT}`));
}
