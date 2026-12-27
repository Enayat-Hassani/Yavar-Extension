// AI Bridge - Runs inside AI chat iframes (ChatGPT, Claude, Gemini)
// Handles auto-submit of prompts via postMessage from the sidepanel

(function () {
  'use strict';

  const SELECTORS = {
    chatgpt: {
      input: '#prompt-textarea, div[contenteditable="true"][data-composer-markdown], textarea[name="prompt"], textarea[data-id="root"], div[contenteditable="true"][id="prompt-textarea"]',
      button: 'button[data-testid="send-button"], #composer-submit-button, button[data-composer-submit], form[data-chatgpt-composer] button[type="submit"], button[aria-label="Send prompt" i]'
    },
    claude: {
      input: 'div[contenteditable="true"].ProseMirror, div[contenteditable="true"]',
      button: 'button[aria-label="Send message" i], button[data-testid="send-button"]'
    },
    gemini: {
      input: 'div[contenteditable="true"].ql-editor, div[contenteditable="true"]',
      button: 'button[aria-label="Send message"], button.send-button'
    }
  };

  // Selectors for reading the assistant's response back out of the page.
  // These are best-effort and may need updating as the AI sites change their DOM.
  const RESPONSE_SELECTORS = {
    chatgpt: {
      message: 'div[data-message-author-role="assistant"], li[data-message-role="assistant"], [data-chatgpt-search-unit-key$=":assistant"]',
      content: '.markdown, .prose, [data-assistant-markdown], [data-markdown-text-style="assistant-message"]'
    },
    claude: {
      message: 'div.font-claude-message, div.font-claude-response, [data-testid="assistant-message"]',
      content: null
    },
    gemini: {
      message: 'message-content, .model-response-text',
      content: null
    }
  };

  // Present while a response is still streaming (used to warn about partial captures)
  const STOP_SELECTORS = 'button[data-testid="stop-button"], button[aria-label*="Stop generating" i], button[aria-label*="Stop response" i], button[aria-label="Stop"], ' +
    // The same in any language: Gemini's send button turned to stop, Claude's answer still arriving
    'button.send-button.stop, [data-is-streaming="true"]';

  // Only the Yavar side panel may drive this bridge. The chat sites can be
  // framed by other pages too, and without this check any website could send
  // prompts into the user's logged-in chat and read the answers back.
  const EXTENSION_ORIGIN = (() => {
    try { return new URL(chrome.runtime.getURL('')).origin; } catch (e) { return null; }
  })();

  function isFromYavar(event) {
    return !!EXTENSION_ORIGIN && event.origin === EXTENSION_ORIGIN && event.source === window.parent;
  }

  function postToYavar(message) {
    if (!EXTENSION_ORIGIN || window.parent === window) return;
    window.parent.postMessage(message, EXTENSION_ORIGIN);
  }

  function detectPlatform() {
    const host = window.location.hostname;
    if (host.includes('chatgpt.com') || host.includes('chat.openai.com')) return 'chatgpt';
    if (host.includes('claude.ai')) return 'claude';
    if (host.includes('gemini.google.com')) return 'gemini';
    return null;
  }

  function extractLastAnswer() {
    const platform = detectPlatform();
    if (!platform) return { ok: false, reason: 'unknown-platform' };

    const sel = RESPONSE_SELECTORS[platform];
    const nodes = document.querySelectorAll(sel.message);
    if (!nodes.length) return { ok: false, reason: 'no-messages' };

    const md = answerMarkdown(nodes[nodes.length - 1]);
    if (!md) return { ok: false, reason: 'empty' };

    return { ok: true, text: md, platform, generating: !!document.querySelector(STOP_SELECTORS) };
  }

  // ---- Auto-watch: wait for a NEW response to finish streaming, then post it ----
  // Poll-based (NOT mutation-debounce): the AI sites mutate the DOM constantly
  // even when idle, which made a "wait for DOM silence" approach hang forever.
  // Instead we poll on a fixed cadence and settle when the answer TEXT is stable.
  let watchInterval = null;
  let watchRequestId = null;
  let watchSafetyTimer = null;
  // True while autoSubmit waits for the chat to accept the message (a file
  // upload keeps the send button disabled); the answer watch doesn't count
  // that time as "no reply"
  let submitting = false;
  let halted = false;   // Stop was pressed: a message still going in isn't sent
  let delivered = false;   // the message left the box after send was pressed
  let lastPrompt = '';
  let emptied = null;   // a watched ask's message box, once what was left in it is out
  let draft = '';       // that text, put back when you come to the chat

  function stopAnswerWatch() {
    if (watchInterval) { clearInterval(watchInterval); watchInterval = null; }
    if (watchSafetyTimer) { clearTimeout(watchSafetyTimer); watchSafetyTimer = null; }
    watchRequestId = null;
    emptied = null;
  }

  // End the watch with a reason the panel can explain
  function failWatch(action, extra = {}) {
    const requestId = watchRequestId;
    if (!requestId) return;
    stopAnswerWatch();
    postToYavar({ action, requestId, ...extra });
  }

  // Stop: the site's own answer too, or the next question would wait for it
  function haltAnswer() {
    halted = true;
    if (watchRequestId && !submitting) [...document.querySelectorAll(STOP_SELECTORS)].find(el => el.matches('button'))?.click();
    stopAnswerWatch();
  }

  // What the site itself says went wrong: a usage limit, or an error like
  // "Something went wrong (1060)". Phrases inside your own messages and in
  // answers (code being explained, say) don't count. Read sparingly:
  // innerText lays out the page.
  const LIMIT_RE = /(you['’]ve (hit|reached|exceeded)|you (hit|reached)|you are out of)[^\n]{0,60}(limit|messages|usage)[^\n]{0,60}|(message|usage|rate|daily) limit (reached|exceeded)[^\n]{0,60}|too many requests[^\n]{0,60}/gi;
  const ERROR_RE = /something went wrong[^\n]{0,80}/gi;
  function siteSays(re) {
    const platform = detectPlatform();
    const within = [USER_SELECTORS[platform], RESPONSE_SELECTORS[platform]?.message].filter(Boolean).join(',');
    const found = (document.body?.innerText || '').match(re) || [];
    if (!found.length || !within) return found;
    for (const el of document.querySelectorAll(within)) {
      for (const own of (el.innerText || '').match(re) || []) {
        const i = found.indexOf(own);
        if (i >= 0) found.splice(i, 1);
      }
    }
    return found;
  }

  // A limit in the site's own language. Only lines that appeared after the
  // message was sent are looked at, outside what was said, menus (a chat's
  // title can say "limit") and the message box.
  const LIMIT_WORD = /(^|[^\p{L}])(limit|limite|límite|limiet|kvot|quota|kontingent)|лимит|ліміт|محدودیت|حد مجاز|الحد |上限|限制|额度|額度|制限|한도|제한|सीमा/iu;
  const linesOf = (el) => (el?.innerText || '').split('\n').map(l => l.trim()).filter(Boolean);
  function siteLines() {
    const platform = detectPlatform();
    const said = [USER_SELECTORS[platform], RESPONSE_SELECTORS[platform]?.message, 'nav', 'aside', 'a', '[contenteditable="true"]'].filter(Boolean).join(',');
    const skip = new Set([...document.querySelectorAll(said)].flatMap(linesOf));
    return linesOf(document.body).filter(l => !skip.has(l) && !lastPrompt.includes(l));
  }

  // The message shows on the page and something came after it, though not in
  // the markup Yavar knows: the text after it, or ''
  function textAfterMine(before) {
    const head = lastPrompt.trim().split('\n')[0].slice(0, 60).trim();
    const lines = linesOf(document.body);
    const at = head ? lines.findLastIndex(l => l.includes(head)) : -1;
    return at < 0 ? '' : lines.slice(at + 1).filter(l => !lastPrompt.includes(l) && !before.has(l)).join('\n');
  }

  function startAnswerWatch(requestId) {
    stopAnswerWatch();
    halted = false;
    delivered = false;
    const platform = detectPlatform();
    if (!platform) {
      try { postToYavar({ action: 'ANSWER_WATCH_FAILED', reason: 'unknown-platform', requestId }); } catch (e) {}
      return;
    }
    watchRequestId = requestId;
    emptied = emptyBox(SELECTORS[platform]);
    emptied.catch(() => {});   // no message box: whoever uses it says so

    const sel = RESPONSE_SELECTORS[platform];
    const countUser = () => (USER_SELECTORS[platform] ? document.querySelectorAll(USER_SELECTORS[platform]).length : 0);
    const userBefore = countUser();
    const baselineCount = document.querySelectorAll(sel.message).length;
    const preArm = extractLastAnswer();
    const preArmText = preArm.ok ? preArm.text : '';

    const TICK = 600;
    const STABLE_TICKS = 3;      // ~1.8s of unchanged text after generation stops
    const UNSURE_TICKS = 6;      // ~3.6s when no stop button was ever seen: a pause may not be the end
    const STALL_MS = 22000;      // your message didn't show up and nothing is being written
    const UNREAD_MS = 10000;     // the site is done, or wrote something, and Yavar finds no answer
    const QUIET_MS = 20000;      // sent, and no sign of an answer yet: say so
    const IDLE_TIMEOUT_MS = 90000; // give up only after this long with no activity

    const errorsBefore = siteSays(ERROR_RE).length;
    const limitsBefore = siteSays(LIMIT_RE).length;
    const linesBefore = new Set(siteLines());
    // A notice is short: an answer in a shape Yavar can't read may mention limits too
    const newLimit = () => {
      const fresh = siteLines().filter(l => !linesBefore.has(l));
      return (fresh.join('').length <= 400 && fresh.find(l => l.length >= 15 && LIMIT_WORD.test(l))) || '';
    };

    let sawGenerating = false;
    let lastText = '';
    let lastProgress = '';
    let stableTicks = 0;
    let elapsed = 0;
    let lastActivity = Date.now();
    let endedAt = 0;      // when the site stopped writing, with no answer found
    let deliveredAt = 0;
    let limitSeen = '';   // must still be there at the next look
    let after = '';
    let afterAt = 0;

    // Stream the answer so far to the panel (only when it changed)
    const progress = (text) => {
      if (!text || text === lastProgress) return;
      lastProgress = text;
      lastActivity = Date.now();
      try { postToYavar({ action: 'ANSWER_PROGRESS', text, requestId }); } catch (e) {}
    };

    const settle = (text) => {
      const rid = requestId;
      stopAnswerWatch();
      try {
        postToYavar({
          action: 'ANSWER_SETTLED', text, platform, url: window.location.href, requestId: rid
        });
      } catch (e) {
        console.warn('[Yavar Bridge] Failed to post settled answer:', e);
      }
    };

    // No answer came: the site's own words say why better than "no reply"
    const giveUp = (action) => {
      const limit = siteSays(LIMIT_RE).pop() || newLimit();
      if (limit) failWatch('ANSWER_WATCH_LIMIT', { message: limit.trim() });
      else failWatch(action);
    };

    // What's going on, every few seconds: the panel shows it, and knows a
    // long think or upload from a dead page
    let lastPhase = '';
    let phaseAt = 0;
    const phase = (name) => {
      if (name === lastPhase && Date.now() - phaseAt < 5000) return;
      lastPhase = name;
      phaseAt = Date.now();
      postToYavar({ action: 'ANSWER_PHASE', phase: name, requestId });
    };

    watchInterval = setInterval(() => {
      if (watchRequestId !== requestId) return;
      if (submitting) { elapsed = 0; lastActivity = Date.now(); phase('sending'); return; }
      elapsed += TICK;

      const generating = !!document.querySelector(STOP_SELECTORS);
      const cur = extractLastAnswer();
      const curCount = document.querySelectorAll(sel.message).length;
      const isNewAnswer = curCount > baselineCount || (cur.ok && cur.text && cur.text !== preArmText);
      if (cur.ok && isNewAnswer) progress(cur.text);

      // Still generating → keep waiting, reset stability
      if (generating) {
        sawGenerating = true;
        lastActivity = Date.now();
        endedAt = 0;
        phase('thinking');
        stableTicks = 0;
        return;
      }

      if (cur.ok && cur.text && isNewAnswer) {
        if (cur.text === lastText) {
          if (++stableTicks >= (sawGenerating ? STABLE_TICKS : UNSURE_TICKS)) settle(cur.text);
        } else {
          lastText = cur.text;
          stableTicks = 0;
        }
        return;
      }

      const sent = countUser() > userBefore;
      if (delivered && !deliveredAt) deliveredAt = Date.now();
      if (sent || delivered) phase(deliveredAt && !sawGenerating && Date.now() - deliveredAt > QUIET_MS ? 'quiet' : 'thinking');
      if (elapsed % 3000 < TICK) {
        const limits = siteSays(LIMIT_RE);
        if (limits.length > limitsBefore) return failWatch('ANSWER_WATCH_LIMIT', { message: limits.pop().trim() });
        const errors = siteSays(ERROR_RE);
        if (errors.length > errorsBefore) return failWatch('ANSWER_WATCH_ERROR', { message: errors.pop().trim() });
        const limit = delivered ? newLimit() : '';
        if (limit && limit === limitSeen) return failWatch('ANSWER_WATCH_LIMIT', { message: limit });
        limitSeen = limit;
      }
      // The site wrote and stopped, and there is no answer where Yavar looks:
      // it is on the page, in a shape Yavar can't read
      if (sawGenerating) {
        endedAt = endedAt || Date.now();
        if (Date.now() - endedAt >= UNREAD_MS) return giveUp('ANSWER_WATCH_UNREADABLE');
      } else if (deliveredAt && !sent) {
        const now = textAfterMine(linesBefore);
        if (now !== after) { after = now; afterAt = Date.now(); }
        else if (after && Date.now() - Math.max(afterAt, deliveredAt) >= UNREAD_MS) return giveUp('ANSWER_WATCH_UNREADABLE');
      }
      // Your message shows, so it was sent: a model may think for a while
      // behind a stop button Yavar doesn't recognise (another language, a new
      // layout). Without either, it probably never went.
      if (!sawGenerating && !sent && elapsed >= STALL_MS) giveUp('ANSWER_WATCH_STALLED');
    }, TICK);

    // Time out only after a long stretch with no generation and no new text
    const checkIdle = () => {
      if (watchRequestId !== requestId) return;
      const idle = Date.now() - lastActivity;
      if (idle >= IDLE_TIMEOUT_MS) giveUp('ANSWER_WATCH_TIMEOUT');
      else watchSafetyTimer = setTimeout(checkIdle, IDLE_TIMEOUT_MS - idle);
    };
    watchSafetyTimer = setTimeout(checkIdle, IDLE_TIMEOUT_MS);
  }

  function waitForElement(selector, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const el = document.querySelector(selector);
      if (el) return resolve(el);

      const observer = new MutationObserver(() => {
        const el = document.querySelector(selector);
        if (el) {
          observer.disconnect();
          resolve(el);
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });

      setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Timeout waiting for: ${selector}`));
      }, timeout);
    });
  }

  function insertTextIntoInput(inputEl, text) {
    if (inputEl.tagName === 'TEXTAREA' || inputEl.tagName === 'INPUT') {
      // For textarea/input elements, set value directly via native setter
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype, 'value'
      ).set;
      nativeInputValueSetter.call(inputEl, text);
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (inputEl.contentEditable === 'true') {
      // For contenteditable elements (ChatGPT, Claude, Gemini use these)
      inputEl.focus();

      // Try execCommand first — most reliable for contenteditable
      const success = document.execCommand('insertText', false, text);
      if (success) {
        return;
      }

      // Fallback: clipboard paste event with text data (NOT file)
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: new DataTransfer()
      });
      pasteEvent.clipboardData.items.add(text, 'text/plain');
      inputEl.dispatchEvent(pasteEvent);
    }
  }

  const boxText = (el) => (el?.value !== undefined ? el.value : el?.innerText || '').trim();

  // Text already in the box (a half-written message of yours) would go out in
  // front of Yavar's question: it is taken out, and put back when you are in the
  // chat again (typing there takes the focus, so not while you're elsewhere)
  async function emptyBox(selectors) {
    const el = await waitForElement(selectors.input, 10000);
    const left = boxText(el);
    if (!left) return;
    if (left !== lastPrompt.trim()) draft = left;
    el.focus();
    if (el.value !== undefined) { insertTextIntoInput(el, ''); return; }
    document.execCommand('selectAll');
    document.execCommand('delete');
    await new Promise(r => setTimeout(r, 60));   // the site's editor takes note
  }

  function putDraftBack() {
    if (!draft || submitting || watchRequestId) return;
    const text = draft;
    const el = text && document.querySelector(SELECTORS[detectPlatform()]?.input);
    if (!el || boxText(el)) return;
    draft = '';
    insertTextIntoInput(el, text);
  }

  document.addEventListener('pointerover', putDraftBack, { passive: true });
  document.addEventListener('focusin', putDraftBack);

  // The message box to type or paste in
  async function messageBox(selectors) {
    if (emptied) await emptied;
    return waitForElement(selectors.input, 10000);
  }

  async function autoSubmit(prompt) {
    const platform = detectPlatform();
    if (!platform) {
      console.warn('[Yavar Bridge] Unknown platform, cannot auto-submit');
      return;
    }


    const selectors = SELECTORS[platform];

    try {
      submitting = true;
      halted = false;
      const inputEl = await messageBox(selectors);
      if (halted) { submitting = false; return; }
      inputEl.focus();
      lastPrompt = prompt;
      insertTextIntoInput(inputEl, prompt);

      const sent = await submitWhenReady(selectors);
      submitting = false;
      delivered = sent;
      if (!sent && !halted) {
        const limit = siteSays(LIMIT_RE).pop();
        failWatch(limit ? 'ANSWER_WATCH_LIMIT' : 'ANSWER_WATCH_NOT_SENT', { message: limit?.trim() });
      }
    } catch (err) {
      submitting = false;
      console.warn('[Yavar Bridge] No message box:', err.message);
      failWatch('ANSWER_WATCH_NO_INPUT', { signIn: asksToSignIn() });
    }
  }

  function asksToSignIn() {
    return [...document.querySelectorAll('a, button')].some(el => el.offsetParent !== null &&
      (/\/(auth\/)?(log-?in|sign-?in)\b|accounts\.google\.com/i.test(el.getAttribute('href') || '') || /^(log|sign) ?in\b/i.test((el.textContent || '').trim())));
  }

  // Press send once the chat allows it, and resolve true when the message
  // has left the input. With a file attached the send button stays disabled
  // until the upload finishes, which can take far longer than a fixed wait.
  async function submitWhenReady(selectors) {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const inputText = () => boxText(document.querySelector(selectors.input));
    const deadline = Date.now() + 90000;
    let presses = 0;
    await sleep(400);
    while (Date.now() < deadline && presses < 6 && !halted) {
      if (presses > 0 && inputText() === '') return true;
      const btn = document.querySelector(selectors.button);
      if (btn?.matches(STOP_SELECTORS)) {
        // An earlier answer is still being written: the button would stop it
      } else if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
        btn.click();
        presses++;
      } else if (!btn) {
        // No send button matched (the site may have changed): try Enter
        const el = document.querySelector(selectors.input);
        el?.focus();
        el?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        presses++;
      }
      // A disabled button means an upload is still running: keep waiting
      await sleep(presses ? 800 : 500);
    }
    return presses > 0 && inputText() === '';
  }

  // The panel sends each message exactly once, after BRIDGE_READY (see the
  // message listener), so no duplicate filtering is needed here.
  function handleAutoSubmit(prompt) {
    autoSubmit(prompt);
  }

  function handleAutoPasteOnly(prompt) {
    const platform = detectPlatform();
    if (!platform) {
      console.warn('[Yavar Bridge] Unknown platform, cannot paste');
      return;
    }


    const selectors = SELECTORS[platform];

    (async () => {
      try {
        const inputEl = await waitForElement(selectors.input, 10000);

        inputEl.focus();
        insertTextIntoInput(inputEl, prompt);

      } catch (err) {
        console.error('[Yavar Bridge] handleAutoPasteOnly failed:', err);
      }
    })();
  }

  // Did the site take a pasted file? It then shows it: its name, a picture, or
  // something new around the message box. The sites give no other sign, so
  // the panel says "doesn't seem to have", not "didn't".
  function fileSigns(name) {
    const stem = name.replace(/\.\w+$/, '');
    const platform = detectPlatform();
    const input = document.querySelector(SELECTORS[platform].input);
    const said = [USER_SELECTORS[platform], RESPONSE_SELECTORS[platform].message].join(',');
    let around = input?.closest('form, fieldset');
    if (!around) {
      for (let el = input?.parentElement; el && el !== document.body && !el.querySelector(said); el = el.parentElement) {
        around = el;
        if (el.querySelector(SELECTORS[platform].button)) break;
      }
    }
    const labels = [...document.querySelectorAll('[aria-label], [title], [alt]')]
      .filter(el => ['aria-label', 'title', 'alt'].some(a => el.getAttribute(a)?.includes(stem))).length;
    return {
      named: (document.body.textContent || '').split(stem).length + labels,
      images: document.querySelectorAll('img').length,
      around: around ? around.querySelectorAll('*').length - (input?.querySelectorAll('*').length || 0) : 0
    };
  }

  async function pasteFile(file, inputEl) {
    const before = fileSigns(file.name);
    const dt = new DataTransfer();
    dt.items.add(file);
    inputEl.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }));
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      await new Promise(r => setTimeout(r, 200));
      const now = fileSigns(file.name);
      if (now.named > before.named || now.around > before.around || (file.type.startsWith('image/') && now.images > before.images)) return true;
    }
    return false;
  }

  function handleAutoPasteScreenshot(imageDataUrl, requestId) {
    (async () => {
      const platform = detectPlatform();
      if (!platform) {
        console.warn('[Yavar Bridge] Unknown platform, cannot paste screenshot');
        return;
      }


      const selectors = SELECTORS[platform];

      try {
        // Convert data URL to blob
        const response = await fetch(imageDataUrl);
        const blob = await response.blob();
        const file = new File([blob], 'screenshot_' + Date.now() + '.png', { type: 'image/png' });


        // Get the input element
        const inputEl = await messageBox(selectors);

        inputEl.focus();
        const taken = pasteFile(file, inputEl);

        // Alternative method: Some platforms support direct file input
        // Try creating a file input change event as fallback
        setTimeout(() => {
          try {
            const fileChangeEvent = new Event('change', { bubbles: true });
            // Some rich text editors listen for this
            inputEl.dispatchEvent(fileChangeEvent);
          } catch (err) {
            console.warn('[Yavar Bridge] Fallback event failed:', err);
          }
        }, 200);

        const ok = await taken;
        if (requestId) postToYavar({ action: 'FILE_PASTED', requestId, ok });
      } catch (err) {
        console.error('[Yavar Bridge] handleAutoPasteScreenshot failed:', err);
        if (requestId) postToYavar({ action: 'FILE_PASTED', requestId, ok: null });
      }
    })();
  }

  // Attach a text file (e.g. a big source file as .md) to the chat input.
  // Web UIs accept far larger content as an attachment than as pasted text.
  function handleAttachFile(filename, content, mime, requestId) {
    const platform = detectPlatform();
    if (!platform) { console.warn('[Yavar Bridge] Unknown platform, cannot attach'); return; }
    const selectors = SELECTORS[platform];

    (async () => {
      try {
        const inputEl = await messageBox(selectors);
        inputEl.focus();
        const ok = await pasteFile(new File([content], filename, { type: mime || 'text/plain' }), inputEl);
        if (requestId) postToYavar({ action: 'FILE_PASTED', requestId, ok });
      } catch (err) {
        console.error('[Yavar Bridge] handleAttachFile failed:', err);
        if (requestId) postToYavar({ action: 'FILE_PASTED', requestId, ok: null });
      }
    })();
  }

  // ---- Yavar controls inside the chat ----
  // An action row under each finished answer. Rendered in a shadow root so
  // the site's CSS can't touch it (and ours can't leak), re-attached when
  // the site re-renders. Only in the Yavar side panel; can be turned off in
  // Settings. Everything else lives in the Yavar view.

  const USER_SELECTORS = {
    chatgpt: 'div[data-message-author-role="user"], li[data-message-role="user"] [data-user-message-bubble], [data-chatgpt-search-unit-key$=":user"] [data-user-message-bubble]',
    claude: '[data-testid="user-message"]',
    gemini: 'user-query'
  };

  let inChatEnabled = true;

  const UI_CSS = `
    :host { all: initial; --fg:#15181e; --muted:#5a616e; --line:rgba(0,0,0,.12); --hover:rgba(11,108,240,.09); --accent:#0b6cf0; }
    :host([dark]) { --fg:#eef0f4; --muted:#a0a7b4; --line:rgba(255,255,255,.14); --hover:rgba(61,149,255,.18); --accent:#6db2ff; }
    * { box-sizing: border-box; font: 500 12px/1.2 system-ui, -apple-system, 'Segoe UI', sans-serif; }
    .row { display:flex; flex-wrap:wrap; align-items:center; gap:4px; margin:8px 0 2px; opacity:.72; transition:opacity .15s; }
    .row:hover, .row:focus-within { opacity:1; }
    .brand { color:var(--muted); font-weight:600; font-size:11px; margin-right:2px; letter-spacing:.02em; }
    button { display:inline-flex; align-items:center; gap:4px; padding:4px 9px; color:var(--fg); background:transparent;
      border:1px solid var(--line); border-radius:999px; cursor:pointer; white-space:nowrap; }
    button:hover { background:var(--hover); border-color:var(--accent); color:var(--accent); }
    button:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
    button.ok { color:#1f9d55; border-color:#1f9d55; }
    [hidden] { display:none !important; }
  `;

  function looksDark() {
    const pick = (el) => {
      const m = el && getComputedStyle(el).backgroundColor.match(/\d+(\.\d+)?/g);
      if (!m || (m.length === 4 && Number(m[3]) === 0)) return null;
      const [r, g, b] = m.map(Number);
      return (0.299 * r + 0.587 * g + 0.114 * b) < 128;
    };
    const fromBg = pick(document.body) ?? pick(document.documentElement);
    if (fromBg != null) return fromBg;
    return document.documentElement.classList.contains('dark') || matchMedia('(prefers-color-scheme: dark)').matches;
  }

  // Computed once per refresh pass (getComputedStyle is too costly for every
  // answer bar or scroll frame)
  let isDark = false;

  function makeHost(tag) {
    const host = document.createElement(tag);
    host.setAttribute('data-yavar-ui', '');
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = UI_CSS;
    root.appendChild(style);
    host.toggleAttribute('dark', isDark);
    return { host, root };
  }

  function flash(btn, label) {
    const old = btn.dataset.label || btn.textContent;
    btn.dataset.label = old;
    btn.textContent = label;
    btn.classList.add('ok');
    setTimeout(() => { btn.textContent = old; btn.classList.remove('ok'); }, 1600);
  }

  function answerMarkdown(msgEl) {
    const sel = RESPONSE_SELECTORS[detectPlatform()];
    const contentEl = sel?.content ? (msgEl.querySelector(sel.content) || msgEl) : msgEl;
    return yavarAnswerMarkdown(contentEl) || (contentEl.innerText || '').trim();
  }

  // The user's question that this answer replies to (last one before it)
  function questionFor(msgEl) {
    const sel = USER_SELECTORS[detectPlatform()];
    if (!sel) return '';
    let q = null;
    for (const u of document.querySelectorAll(sel)) {
      if (u.compareDocumentPosition(msgEl) & Node.DOCUMENT_POSITION_FOLLOWING) q = u;
    }
    return q ? (q.innerText || '').trim().slice(0, 4000) : '';
  }

  function addAnswerBar(msgEl) {
    const { host, root } = makeHost('yavar-answer-bar');
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML =
      '<span class="brand">Yavar</span>' +
      '<button data-a="save" title="Save this answer to Yavar history">Save</button>' +
      '<button data-a="notes" title="Append this answer to your Yavar notes">→ Notes</button>' +
      '<button data-a="copy" title="Copy as Markdown">Copy MD</button>';
    root.appendChild(row);

    row.addEventListener('click', async (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      e.stopPropagation();
      const text = answerMarkdown(msgEl);
      const base = { platform: detectPlatform(), url: location.href };
      if (btn.dataset.a === 'save') {
        postToYavar({ action: 'ANSWER_CAPTURED', text, prompt: questionFor(msgEl), ...base });
        flash(btn, 'Saved ✓');
      } else if (btn.dataset.a === 'notes') {
        postToYavar({ action: 'YAVAR_TO_NOTES', text, prompt: questionFor(msgEl), ...base });
        flash(btn, 'Added ✓');
      } else if (btn.dataset.a === 'copy') {
        try { await navigator.clipboard.writeText(text); flash(btn, 'Copied ✓'); }
        catch (err) { postToYavar({ action: 'YAVAR_COPY', text }); flash(btn, 'Copied ✓'); }
      }
    });
    msgEl.appendChild(host);
  }

  function decorateAnswers(generating) {
    const sel = RESPONSE_SELECTORS[detectPlatform()];
    if (!sel) return;
    const msgs = document.querySelectorAll(sel.message);
    msgs.forEach((m, i) => {
      if (generating && i === msgs.length - 1) return;           // still streaming
      if (m.querySelector(':scope > yavar-answer-bar')) return;   // cheapest check first
      if (m.parentElement?.closest(sel.message)) return;           // nested match
      if (!m.textContent.trim()) return;                           // textContent: no layout
      addAnswerBar(m);
    });
  }

  function removeInChatUi() {
    document.querySelectorAll('yavar-answer-bar').forEach(el => el.remove());
  }

  function applyInChat(enabled) {
    inChatEnabled = enabled;
    if (enabled) refreshInChatUi();
    else removeInChatUi();
  }

  function refreshInChatUi() {
    if (!inChatEnabled) return;
    isDark = looksDark();
    const generating = !!document.querySelector(STOP_SELECTORS);
    decorateAnswers(generating);
  }

  // Mutations caused only by our own answer bars don't need another pass
  const isOwnNode = (n) => n.nodeType === 1 && n.hasAttribute('data-yavar-ui');
  const onlyOwnChanges = (records) => records.every(r =>
    [...r.addedNodes, ...r.removedNodes].every(isOwnNode) || (r.type === 'attributes'));

  if (EXTENSION_ORIGIN && window.parent !== window && window.parent === window.top && detectPlatform()) {
    try {
      chrome.storage.sync.get('settings')
        .then(({ settings }) => applyInChat(settings?.inChatButtons ?? true))
        .catch(() => {});
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes.settings) applyInChat(changes.settings.newValue?.inChatButtons ?? true);
      });
    } catch (e) { /* storage unavailable: keep defaults */ }

    // One observer drives the answer bars
    let queued = null;
    const schedule = (records) => {
      if (queued || (records && onlyOwnChanges(records))) return;
      queued = setTimeout(() => { queued = null; trackTemp(); refreshInChatUi(); }, 700);
    };
    const start = () => {
      refreshInChatUi();
      new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    };
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
  }

  // ---- Private (temporary) chats for Yavar's background work ----
  // ChatGPT and Claude open one from a URL; Gemini only has a button. We
  // remember that this page is one while the user stays in that conversation
  // (the URL can change after the first message) and forget it when they
  // start a new chat.
  const NEW_CHAT_PATH = { chatgpt: /^\/$/, claude: /^\/new\/?$/, gemini: /^(\/u\/\d+)?\/app\/?$/ };
  const here = () => location.pathname + location.search;

  function tempUrl() {
    const q = new URLSearchParams(location.search);
    const p = detectPlatform();
    return (p === 'chatgpt' && q.get('temporary-chat') === 'true') || (p === 'claude' && q.has('incognito'));
  }

  let tempSession = tempUrl();
  let lastLoc = here();
  function trackTemp() {
    const now = here();
    if (now === lastLoc) return;
    lastLoc = now;
    if (tempUrl()) tempSession = true;
    else if (NEW_CHAT_PATH[detectPlatform()]?.test(location.pathname)) tempSession = false;
  }

  // Gemini's button has moved between the side menu and the start page, so
  // look for it by test id, label or tooltip, not one fixed selector. The
  // test id can sit on a wrapper around the button (temp-chat-button-container),
  // and clicking the wrapper does nothing, so take the button inside it.
  const CLICKABLE = 'button, a, [role="button"]';
  function findTempButton() {
    const visible = (el) => el && el.offsetParent !== null;
    const byId = [...document.querySelectorAll('[data-test-id*="temp-chat" i], [data-test-id*="temporary" i]')]
      .map(el => el.matches(CLICKABLE) ? el : el.querySelector(CLICKABLE) || el.closest(CLICKABLE)).find(visible);
    if (byId) return byId;
    const re = /temporary chat/i;
    return [...document.querySelectorAll(CLICKABLE)].find(el => visible(el) && (
      re.test(el.getAttribute('aria-label') || '') || re.test(el.getAttribute('mattooltip') || '') ||
      re.test(el.getAttribute('title') || '') || re.test((el.textContent || '').trim().slice(0, 40))));
  }

  async function waitFor(find, timeout) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const el = find();
      if (el) return el;
      await new Promise(r => setTimeout(r, 150));
    }
    return null;
  }

  async function startGeminiTempChat() {
    let btn = await waitFor(findTempButton, 2500);
    if (!btn) {
      // In a narrow panel the button can live in the collapsed side menu
      const menu = document.querySelector('[data-test-id="side-nav-menu-button"], button[aria-label*="main menu" i]');
      menu?.click();
      btn = await waitFor(findTempButton, 4000);
      if (!btn && menu) menu.click();   // put the menu back
    }
    if (!btn) return false;
    if (!tempChatOn(btn)) btn.click();
    // Only report a private chat once Gemini shows one; a click that didn't
    // take would otherwise send Yavar's work to a normal, saved chat
    if (!await waitFor(() => tempChatOn(btn), 4000)) return false;
    await new Promise(r => setTimeout(r, 900));   // let the new chat's URL settle
    tempSession = true;
    lastLoc = here();
    return true;
  }

  // The button's wrapper gets .temp-chat-on and the page shows a
  // temporary-chat card; aria-pressed covers a plain toggle button
  function tempChatOn(btn) {
    return btn.getAttribute('aria-pressed') === 'true' || !!btn.closest('.temp-chat-on') ||
      !!document.querySelector('.temporary-chat-card');
  }

  // ---- Generated pictures, for Claude Code's image jobs (panel/imagebridge.js) ----
  // Best-effort like the selectors above; any new large picture is the fallback
  const IMAGE_SELECTORS = {
    chatgpt: 'img[alt*="generated image" i]',
    gemini: 'generated-image img, single-image img'
  };

  // Wait for a picture that wasn't on the page when the watch began, once
  // the reply has finished and the picture has stopped changing, then post it
  async function watchForImage(requestId) {
    const seen = new Set([...document.images].map(i => i.src));
    const isNew = i => i.complete && i.src && !seen.has(i.src) && i.naturalWidth >= 256;
    const end = Date.now() + 180000;
    let last = null, since = 0;
    while (Date.now() < end) {
      await new Promise(r => setTimeout(r, 1500));
      const hinted = [...document.querySelectorAll(IMAGE_SELECTORS[detectPlatform()] || ':not(*)')];
      const big = [...document.images].filter(i => i.naturalWidth >= 512 && i.naturalHeight >= 512);
      const img = [...hinted, ...big].filter(isNew).pop();
      if (!img || document.querySelector(STOP_SELECTORS)) { last = null; continue; }
      // ChatGPT sharpens the picture in steps; take it once it stays the same
      if (img.src !== last) { last = img.src; since = Date.now(); continue; }
      if (Date.now() - since < 4000) continue;
      let dataUrl = null;
      try {
        const blob = await (await fetch(img.src, { credentials: 'include' })).blob();
        dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      } catch (e) { /* another origin: the panel fetches src itself */ }
      postToYavar({ action: 'IMAGE_READY', requestId, dataUrl, src: img.src });
      return;
    }
    postToYavar({ action: 'IMAGE_FAILED', requestId });
  }

  // Listen for postMessage from sidepanel
  window.addEventListener('message', (event) => {
    if (!isFromYavar(event)) return;

    // Handshake: the panel queues messages until it knows we're listening
    if (event.data?.action === 'BRIDGE_PING') {
      postToYavar({ action: 'BRIDGE_READY', platform: detectPlatform() });
      return;
    }

    if (event.data?.action === 'AUTO_SUBMIT_PROMPT' && event.data?.prompt) {
      handleAutoSubmit(event.data.prompt);
    }

    if (event.data?.action === 'AUTO_PASTE_PROMPT' && event.data?.prompt) {
      handleAutoPasteOnly(event.data.prompt);
    }

    if (event.data?.action === 'AUTO_PASTE_SCREENSHOT' && event.data?.imageData) {
      handleAutoPasteScreenshot(event.data.imageData, event.data.requestId);
    }

    if (event.data?.action === 'CAPTURE_LAST_ANSWER') {
      const result = extractLastAnswer();
      const reply = result.ok
        ? {
            action: 'ANSWER_CAPTURED',
            text: result.text,
            platform: result.platform,
            generating: result.generating,
            url: window.location.href,
            requestId: event.data.requestId
          }
        : {
            action: 'ANSWER_CAPTURE_FAILED',
            reason: result.reason,
            platform: detectPlatform(),
            requestId: event.data.requestId
          };
      try {
        postToYavar(reply);
      } catch (e) {
        console.warn('[Yavar Bridge] Failed to post answer to parent:', e);
      }
    }

    if (event.data?.action === 'AUTO_ATTACH_FILE' && event.data?.content) {
      handleAttachFile(event.data.filename || 'file.md', event.data.content, event.data.mime, event.data.requestId);
    }

    if (event.data?.action === 'WATCH_FOR_ANSWER') {
      startAnswerWatch(event.data.requestId);
    }

    if (event.data?.action === 'CHAT_STATE') {
      trackTemp();
      postToYavar({ action: 'CHAT_STATE', requestId: event.data.requestId, platform: detectPlatform(), temporary: tempSession });
    }

    if (event.data?.action === 'START_TEMP_CHAT') {
      const requestId = event.data.requestId;
      (detectPlatform() === 'gemini' ? startGeminiTempChat() : Promise.resolve(false))
        .catch(() => false)
        .then(ok => postToYavar({ action: 'TEMP_CHAT_STARTED', requestId, ok }));
    }

    if (event.data?.action === 'WATCH_FOR_IMAGE') {
      watchForImage(event.data.requestId);
    }

    if (event.data?.action === 'STOP_WATCH') {
      haltAnswer();
    }
  });

  // Tell the Yavar panel we're ready to receive messages
  if (EXTENSION_ORIGIN && window.parent !== window && detectPlatform()) {
    postToYavar({ action: 'BRIDGE_READY', platform: detectPlatform() });
  }

})();
