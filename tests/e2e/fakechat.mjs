// Stand-ins for the chat sites, served by the test browser itself, so Yavar's
// own script (src/ai-bridge.js) runs in the real frame against a page shaped
// like each site. `chat.mode` says how the page behaves with the next message:
//   ok      thinks for `chat.think` ms, then writes `chat.reply` in pieces
//   quiet   the same, without a stop button Yavar recognises
//   limit   shows a usage limit and writes nothing
//   error   shows "Something went wrong"
//   stuck   the send button never enables
//   signin  no message box, only "Log in"
//   changed answers in markup Yavar doesn't know, without a known stop button
// `chat.refuse`: pasted files are dropped, without a word. `chat.draft`: text
// left in the message box. `chat.limit`: the notice shown in mode limit.
// `chat.reply` is text, or a function of the message sent.
// `chat.got` holds the messages sent, `chat.files` the names of the files
// that went with each, `chat.stopped` how often the site's own
// stop button was pressed.

// How each site marks its message box, its buttons and what was said. Kept
// from what the sites are known to use: a real page can still differ.
const SITES = {
  'chatgpt.com': {
    form: '<form data-chatgpt-composer><div id="prompt-textarea" contenteditable="true"></div><button type="button" data-testid="send-button" disabled>Send</button></form>',
    user: '<div data-message-author-role="user"><p></p></div>',
    assistant: '<div data-message-author-role="assistant"><div class="markdown"><p></p></div></div>',
    stop: '<button data-testid="stop-button">x</button>'
  },
  'claude.ai': {
    form: '<fieldset><div class="ProseMirror" contenteditable="true"></div><button type="button" aria-label="Send message" disabled>Send</button></fieldset>',
    user: '<div data-testid="user-message"><p></p></div>',
    assistant: '<div data-is-streaming="true"><div class="font-claude-response"><p></p></div></div>',
    stop: '<button aria-label="Stop response">x</button>'
  },
  'gemini.google.com': {
    form: '<div class="ql-editor" contenteditable="true"></div><button type="button" class="send-button" aria-label="Send message" disabled>Send</button>',
    user: '<user-query><p></p></user-query>',
    assistant: '<message-content><p></p></message-content>',
    stop: '<button class="send-button stop" aria-label="Antwort stoppen">x</button>'
  }
};

const PAGE = (mode, site, draft) => `<!doctype html><title>Fake</title><body style="font:14px system-ui">
<main id="log"></main>
${mode === 'signin' ? '<a href="/auth/login">Log in</a>' : site.form}
<script>
const site = ${JSON.stringify(site)};
const log = document.getElementById('log'), box = document.querySelector('[contenteditable]'), send = document.querySelector('button');
const make = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content.firstChild; };
const say = (role, text) => { const d = make(site[role]); d.querySelector('p').textContent = text; log.append(d); return d.querySelector('p'); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let how = {}, chips = [];
if (box) box.textContent = ${JSON.stringify(draft)};
const ask = async () => how = await (await fetch('/yavar-test/mode')).json();
box?.addEventListener('input', async () => { await ask(); send.disabled = how.mode === 'stuck' || !box.textContent; });
// As the site's editor does: pasted text goes in, pasted files become chips
box?.addEventListener('paste', async (e) => {
  e.preventDefault();
  const files = [...e.clipboardData.files].map(f => f.name);
  if (files.length) {
    await ask();
    if (how.refuse) return;
    for (const f of files) { const c = make('<div class="chip"></div>'); c.textContent = f; box.before(c); chips.push(c); }
    return;
  }
  const text = e.clipboardData.getData('text/plain');
  if (text) { box.textContent += text; box.dispatchEvent(new Event('input')); }
});
send?.addEventListener('click', async () => {
  const text = box.innerText.trim();
  if (!text) return;
  box.textContent = ''; send.disabled = true;
  await fetch('/yavar-test/got', { method: 'POST', body: JSON.stringify({ text, files: chips.map(c => c.textContent) }) });
  chips.forEach(c => c.remove()); chips = [];
  await ask();
  if (how.mode === 'changed') {
    const put = (t) => { const s = make('<section></section>'); s.textContent = t; log.append(s); };
    put(text); await sleep(how.think); put(how.reply);
    return;
  }
  say('user', text);
  if (how.mode === 'limit') { log.insertAdjacentHTML('beforeend', '<p>' + how.limit + '</p>'); return; }
  if (how.mode === 'error') { await sleep(500); log.insertAdjacentHTML('beforeend', '<p>Something went wrong (1060)</p>'); return; }
  let halted = false;
  const stop = how.mode === 'quiet' ? make('<button>x</button>') : make(site.stop);
  stop.onclick = () => { halted = true; stop.remove(); fetch('/yavar-test/stopped', { method: 'POST' }); };
  document.body.append(stop);
  for (let t = 0; t < how.think && !halted; t += 100) await sleep(100);
  if (halted) return;
  const p = say('assistant', '');
  for (const word of how.reply.split(' ')) { if (halted) return; p.textContent += (p.textContent ? ' ' : '') + word; await sleep(150); }
  stop.remove();
  p.closest('[data-is-streaming]')?.setAttribute('data-is-streaming', 'false');
});
</script>`;

export async function fakeChat(ctx, start = {}) {
  const chat = { mode: 'ok', reply: 'It works like this.', think: 300, got: [], files: [], stopped: 0, refuse: false, draft: '',
    limit: "You've hit your limit. Please try again later.", ...start };
  for (const [host, site] of Object.entries(SITES)) await ctx.route(`https://${host}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/yavar-test/mode') return route.fulfill({ json: { mode: chat.mode, reply: typeof chat.reply === 'function' ? chat.reply(chat.got.at(-1) || '') : chat.reply, think: chat.think, refuse: chat.refuse, limit: chat.limit } });
    if (path === '/yavar-test/got') { const m = route.request().postDataJSON(); chat.got.push(m.text); chat.files.push(m.files); return route.fulfill({ body: '' }); }
    if (path === '/yavar-test/stopped') { chat.stopped++; return route.fulfill({ body: '' }); }
    return route.fulfill({ contentType: 'text/html', body: PAGE(chat.mode, site, chat.draft) });
  });
  return chat;
}
