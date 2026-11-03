// Image bridge: lets Claude Code make images through the chat sites Yavar is
// signed in to. Claude adds a job here; the open Yavar panel takes it, asks
// ChatGPT or Gemini in a normal chat, and posts the picture back.
//
//   node scripts/image-bridge.mjs            (port 47615, files under ~/Documents/Coding_Projects)
//   curl -s localhost:47615/jobs -d '{"site":"chatgpt","prompt":"…","out_dir":"/abs/dir","name":"logo-1"}'
//   curl -s localhost:47615/jobs/<id>        → {"status":"queued|running|done|error", "file"?, "error"?}
//
// Only this machine can reach it, and web pages can't use it: requests that
// carry an Origin must come from an extension page.
import { createServer } from 'node:http';
import { realpathSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';

const PORT = Number(process.env.PORT || 47615);
const ROOT = realpathSync(process.env.IMAGE_BRIDGE_ROOT || join(homedir(), 'Documents', 'Coding_Projects'));
const JOB_TIMEOUT = 4 * 60 * 1000;
const MAX_IMAGE = 25 * 1024 * 1024;
const SITES = ['chatgpt', 'gemini'];
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

const jobs = new Map();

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
  }
}

function newJob(body) {
  const { site, prompt, out_dir: outDir, name } = body;
  if (!SITES.includes(site)) return 'site must be chatgpt or gemini';
  if (typeof prompt !== 'string' || !prompt.trim()) return 'prompt is required';
  if (typeof name !== 'string' || !/^[\w.-]{1,80}$/.test(name) || name.startsWith('.')) return 'name: letters, digits, . _ - only';
  let dir;
  try { dir = realpathSync(String(outDir)); } catch (e) { return 'out_dir does not exist'; }
  if (dir !== ROOT && !dir.startsWith(ROOT + sep)) return `out_dir must be inside ${ROOT}`;
  const job = { id: randomUUID(), site, prompt, dir, name, status: 'queued', created: Date.now() };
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
  const [, , id, what] = new URL(req.url, 'http://x').pathname.split('/');
  try {
    if (req.method === 'POST' && req.url === '/jobs') {
      let body;
      try { body = JSON.parse(await readBody(req, 100000)); } catch (e) { return send(res, 400, { error: 'body must be JSON' }); }
      const job = newJob(body);
      return typeof job === 'string' ? send(res, 400, { error: job }) : send(res, 201, { id: job.id });
    }
    // One job at a time: the panel has one chat frame
    if (req.method === 'POST' && req.url === '/jobs/next') {
      if ([...jobs.values()].some(j => j.status === 'running')) return send(res, 204);
      const job = [...jobs.values()].find(j => j.status === 'queued');
      if (!job) return send(res, 204);
      job.status = 'running';
      job.started = Date.now();
      return send(res, 200, { id: job.id, site: job.site, prompt: job.prompt });
    }
    const job = jobs.get(id);
    if (!job) return send(res, 404, { error: 'no such job' });
    if (req.method === 'GET' && !what) {
      const { status, file, error } = job;
      return send(res, 200, { status, file, error });
    }
    if (req.method === 'POST' && job.status !== 'running') return send(res, 409, { error: `job is ${job.status}` });
    if (req.method === 'POST' && what === 'image') {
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
