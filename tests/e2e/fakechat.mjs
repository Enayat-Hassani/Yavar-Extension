// A stand-in for chatgpt.com, served by the test browser itself, so Yavar's
// own script (src/ai-bridge.js) runs in the real frame against a page shaped
// like the site. `chat.mode` says how the page behaves with the next message:
//   ok      thinks for `chat.think` ms, then writes `chat.reply` in pieces
//   quiet   the same, without a stop button Yavar recognises
//   limit   shows a usage limit and writes nothing
//   error   shows "Something went wrong"
//   stuck   the send button never enables
//   signin  no message box, only "Log in"
// `chat.got` holds the messages sent, `chat.stopped` how often the site's own
// stop button was pressed.

const PAGE = (mode) => `<!doctype html><title>Fake</title><body style="font:14px system-ui">
<main id="log"></main>
${mode === 'signin' ? '<a href="/auth/login">Log in</a>' : '<form data-chatgpt-composer><div id="prompt-textarea" contenteditable="true"></div><button type="button" data-testid="send-button" disabled>Send</button></form>'}
<script>
const log = document.getElementById('log'), box = document.getElementById('prompt-textarea'), send = document.querySelector('[data-testid="send-button"]');
const say = (role, text) => { const d = document.createElement('div'); d.dataset.messageAuthorRole = role; d.innerHTML = '<div class="markdown"><p></p></div>'; d.querySelector('p').textContent = text; log.append(d); return d.querySelector('p'); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let how = {};
const ask = async () => how = await (await fetch('/yavar-test/mode')).json();
box?.addEventListener('input', async () => { await ask(); send.disabled = how.mode === 'stuck' || !box.textContent; });
// As the site's editor does: pasted text goes in, pasted files become chips
box?.addEventListener('paste', (e) => {
  e.preventDefault();
  const text = e.clipboardData.getData('text/plain');
  if (text) { box.textContent += text; box.dispatchEvent(new Event('input')); }
});
send?.addEventListener('click', async () => {
  const text = box.innerText.trim();
  if (!text) return;
  box.textContent = ''; send.disabled = true;
  await fetch('/yavar-test/got', { method: 'POST', body: text });
  say('user', text);
  if (how.mode === 'limit') { log.insertAdjacentHTML('beforeend', '<p>You\\'ve hit your limit. Please try again later.</p>'); return; }
  if (how.mode === 'error') { await sleep(500); log.insertAdjacentHTML('beforeend', '<p>Something went wrong (1060)</p>'); return; }
  let halted = false;
  const stop = document.createElement('button');
  stop.textContent = 'x';
  if (how.mode !== 'quiet') stop.dataset.testid = 'stop-button';
  stop.onclick = () => { halted = true; stop.remove(); fetch('/yavar-test/stopped', { method: 'POST' }); };
  document.body.append(stop);
  for (let t = 0; t < how.think && !halted; t += 100) await sleep(100);
  if (halted) return;
  const p = say('assistant', '');
  for (const word of how.reply.split(' ')) { if (halted) return; p.textContent += (p.textContent ? ' ' : '') + word; await sleep(150); }
  stop.remove();
});
</script>`;

export async function fakeChat(ctx, start = {}) {
  const chat = { mode: 'ok', reply: 'It works like this.', think: 300, got: [], stopped: 0, ...start };
  await ctx.route('https://chatgpt.com/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/yavar-test/mode') return route.fulfill({ json: { mode: chat.mode, reply: chat.reply, think: chat.think } });
    if (path === '/yavar-test/got') { chat.got.push(route.request().postData()); return route.fulfill({ body: '' }); }
    if (path === '/yavar-test/stopped') { chat.stopped++; return route.fulfill({ body: '' }); }
    return route.fulfill({ contentType: 'text/html', body: PAGE(chat.mode) });
  });
  return chat;
}
