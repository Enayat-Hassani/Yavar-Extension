# Yavar - Your AI Sidekick

A Chrome extension that embeds ChatGPT, Claude, and Gemini in a sidebar — so you can select anything on any page and route it to the AI, capture screenshots, read a GitHub repository, a commit or a local project block by block beside the code, and keep your AI answers in a searchable history.

## What it does

**AI sidebar** — opens `gemini.google.com`, `chatgpt.com`, or `claude.ai` in a full-viewport sidebar, with a model switcher (and support for adding your own custom models). Send selected text, screenshots, or whole-page content straight to the model.

**The Yavar view**: Yavar opens as a full-page app. The chat (ChatGPT, Claude or Gemini) keeps running behind it; the chat button in the header shows it, and **‹ Yavar** brings you back.

- **Header:** the model pill switches models; the new model picks up the conversation (API models get the earlier turns as their own, a chat site gets them as an attached `conversation-so-far.md`, newest turns first if it's long), and *Ask* on an API answer passes them on too, the pencil starts a new conversation, and **⋯** holds the Library (saved answers and notes), *Continue in a fresh chat* (once there is a conversation) and settings, plus the project tools once the start page is gone. It never repeats a row the start page already shows.
- **Start page:** actions for the tab you're on, and *Continue reading*: the files and changes you left partway. On GitHub: *Read <file>* on a file page, *Read this commit* or *Read pull request #N* on those pages, *Ask this repository*, *Read this repository* and *Changes*, on a comparison of two branches *Read what <branch> changes*, and on an issue *Find issue #N in the code*. On other pages: *Summarize*, *Ask about it*. *Open a project folder* is there with no page open, and always in ⋯.
- **Composer:** type to the model, or press **+** to add the file open in your tab, **files from the repository** or **a folder**, **this page** (on YouTube, the video's transcript), **another open tab** (add several and one tap compares them), or a **screenshot**: click an element on the page, or drag an area (↑ widens a click to the element around it, ✓ or Enter takes it). Along with the picture, Yavar sends what's in it as Markdown: text, a table as a table, links, image descriptions, the heading above it, and the HTML of a control or form. Each attachment chip shows its size in tokens, and the message box offers one-tap actions that fit what's attached: a table gets *Explain / Key takeaways / As CSV*, code *Explain / Find bugs / Line by line*, an error *Why this error? / How do I fix it?*, a paragraph *Summarize / Explain simply / Words to learn*. Type **/** for the rest: your prompt templates (they wrap what you typed), switching models, and every action in ⋯. **+** lists only what can be added right now. With files attached, one tap asks for *Explain*, *Line by line*, *How it fits*, *Find bugs*, *Improve it* or *Quiz me*.
- **Selections, pages and screenshots from outside the panel** (the floating menu, the right-click menu, the shortcuts) arrive in the composer. A floating-menu prompt is sent at once if *Settings → Everyday → Send floating-menu prompts right away* is on (it is, unless you turn it off); otherwise it waits in the message box.
- **Pages are read as they look**: headings, lists, tables, code and links go to the AI as Markdown, without menus, footers, buttons and hidden text. A discussion or a list of articles is read whole.
- **Answers** stream in and render tables, checklists, nested lists and coloured code (long blocks fold). Under each: Copy, Ask again, Save, and *Open in chat*, or with **API** chosen, *Ask ChatGPT/Claude/Gemini* to put the same question to the free chat. API answers suggest three follow-up questions. Hover your question to edit and resend it. ■ stops waiting.

**Inside the chat** — when you open the chat itself (the chat button in the header), each finished answer gets **Save** (stores that exact answer *with the question you asked*), **→ Notes** and **Copy MD**. They sit in isolated shadow DOM, so they never clash with the site's styles, and never appear in your normal chat tabs. Turn them off under *Settings → Everyday*. While the chat is showing, a selection, the right-click menu, a screenshot or a floating-menu prompt goes straight into it and the chat stays on screen; the page button in the bar above it adds the open page.

**Floating menu** — select text (or code on GitHub, where it also tells the AI the file and line numbers) on any page and a compact icon menu appears, driven by **customizable prompt templates**. Built-ins include:

- **Send** — add the selection to Yavar's message as a chip that remembers which page it came from (so does right-click → *Send selection to Yavar*).
- **Explain** — a step-by-step explanation in plain words, ending with one question to check you understood.
- **Summarize** — send it wrapped in a concise-summary prompt.

**⋯ → Hide on this site** switches the menu off where you don't want it (undo is one click, and *Settings → Everyday* lists the sites). A local app is hidden by its port, so `localhost:8000` leaves your other local pages alone.

Add, edit, or remove your own templates under *Settings → Prompts* using `{{selection}}`, `{{page}}`, `{{clipboard}}`, `{{url}}`, `{{title}}`, and `{{repo}}` placeholders. Pin the ones you use most to the menu; the rest (e.g. **Improve writing**, **Translate**) sit behind its **⋯** button.

**Reading code** — read a repository the way you would with a mentor beside you, without an API key. The chat site does the explaining, so reading costs no paid calls.

- **The reader.** Files open in a Yavar reader tab with the lines under discussion highlighted. It shows GitHub files and files from a local folder alike. A local file can be edited there: **Edit**, then **Save** (or ⌘S) writes it back to the folder, and the walkthrough's blocks move with your change. File references in answers (`src/app.js:12-30`) are links that open there.
- **Ask this repository.** Type a question ("where are failed requests retried?") and Yavar finds the files that answer it, sends them, and lists what it read. It searches inside the files, not only their names, so a question finds code its file name says nothing about. The answer cites lines that open in the reader. A chip in the message box keeps your next questions on the project; remove it to ask something else. It works on an open project folder too (⋯). The chat sees the project's file list, up to two matching lines from each of the 20 best matches, and the files it picks, up to six at a time. To search a GitHub repository, Yavar downloads it once as an archive, which uses none of the hourly requests; over 60 MB, it goes by file names.
- **Find an issue in the code.** On an issue page: what it asks for in plain words, the files and lines it comes from, and the smallest change that would fix it, from the issue and its discussion.
- **Read <file>.** A file is read in three levels, the tabs at the top of its walk. **Overview** comes first: what the file is for, its imports in order (why each library was chosen, and why it sits where it does), how many functions and classes it has and why each exists, and how data moves through it. **Syntax** lists the language features it uses, most used first, with the lines they appear on. Both cover the whole file (a very long one is sent in part, with an outline of the rest), are asked once and kept, and you can ask your own question on either. On a project's reading map, *Syntax across the project* lists the features and idioms used everywhere, so a file's Syntax then marks only what is new. **Lines** is the walk: the AI splits the file into blocks of related lines. You step through them in the panel while the reader highlights each block. Every block has *Explain more*, *Quiz me*, *Practise typing* (retype the lines from memory; Yavar compares them with the original and marks what differs) and a chat button for your own question. Questions carry the block's numbered lines and the last two answers on it, so they make sense in any chat. Progress is kept per file.
- **Read this repository** (also `Cmd/Ctrl+Shift+L`). The AI reads the README and core files and returns the big picture: what the project does, its main parts, and a reading order that starts at the entry point. Each file is then walked block by block. When you finish one, *Up next* suggests the next from the reading order and the file's imports; with a free API model set up, it picks between the candidates. *How the files connect* shows the import tree.
- **Read this commit / pull request** (and each row of *Recent changes*). *What the author wrote* sits at the top: a pull request's description with the issues it closes, or a commit's message. The AI reads it too, for the reasons behind the code, and the review summary says where the code and the description differ. The change is split into parts, one per changed spot in a file, with a big one cut into parts of about 20 changed lines. The AI gives the goal of the change, the order to read the parts, and what each part changed and why. The reader shows each part as a diff inside the file: the removed lines in red where they were, the added lines in green. Opening a part explains it **line by line**: what each changed line did before, what it does now, and why. Then *Find bugs* (in the new code, each with the line, a case that shows it and a fix) and *Improve it* (simpler or safer alternatives, or why the code is already a good choice), with *Explain more*, *How to test it*, *Quiz me* and *Write it yourself* under **More**. On a pull request, **reviewers' comments** show on the change they are about, with a link to reply on GitHub, and go along with your questions so the AI doesn't repeat them. The review summary ends with words to post (a review comment, commit message or pull request description) and a button that copies them. Bold line numbers in an explanation open those lines in the reader, and **‹ ›** in the reader's header (or ← →) step through the parts. The parts come in reading order, code before tests, config and docs, and a few small parts are explained in one message. **Summary** at the end lists what Find bugs found and writes a review: what the change does, its risks, a checklist, and a commit message, a pull request description or a review comment. Every question on a project's code opens with a short brief of the project (from its reading map, else its README) and carries its file list, once per walk. The first question on a part or block also brings the files it needs: for a change, the whole file the part is in, and the project files that file imports, each sent once per walk. A line under the question says what Yavar is gathering while it does. When seeing another file would still change the answer, the AI can end with `NEED: path`, at most three; Yavar checks the paths against the project, sends those files in the same chat (never key or `.env` files), and keeps the full answer that follows. It happens once per question. What Yavar asks for *Explain*, *Line by line*, *Find bugs*, *Improve it* and *How to test it* can be edited under *Settings → Prompts → Reading code*, and the same wording is used everywhere those actions appear: on code in the message box, on files from a repository, and in walks.

**Review my changes** (*Open a project folder*, then *Changes*) — the same walk for a project on your computer, before you commit or push. Pick *Not committed yet* (the files on disk against your last commit) or *Not pushed yet* (since your branch left the one you push to, your local commits included). Yavar reads `.git` itself, since an extension can't run git: new files count unless `.gitignore` leaves them out, and key and `.env` files are never read. Lockfiles, generated and vendored code and binary files are left out and named; a change with more than 40 parts has its busiest files' parts joined. Tick **Let me explain each change first** to say in one sentence what a change does before Yavar explains it: it answers with only what you left out or got wrong, and pressing a point marks its lines. *Just explain it* skips one.
- **Local folders.** *Open a project folder* (start page, ⋯, or **+ → Files from a folder**) lists the folders you have opened before, or asks for a new one. A project has two tabs, *Reading* and *Changes*, and nothing is sent until you start one. Everything above works on it: the reader, walkthroughs, the reading map. `node_modules`, `.git`, build output and secret files (`.env`, keys) are never listed, and nothing leaves your machine except the files you send.
- **Pick several files, send one message.** **+ → Files from this repository** opens a picker. The files go to the chat as **one Markdown pack** with a map of the repo, and one tap asks for *Explain*, *Line by line*, *How it fits*, *Find bugs*, *Improve it* or *Quiz me*. **+ Imports** adds the repo files the selected ones import (JS/TS, Python, Java, Kotlin, Scala, Go, Rust, C/C++, C#, Swift, Ruby, PHP, CSS). The search box looks at names, and *Search inside the files* at their text. Read marks (✓) and a token estimate show what you have read and when a pack is too big for a free plan.
- **Works on any branch or tag**, including names with slashes. File contents come from `raw.githubusercontent.com`, and the tree is one API call per repo, asked again after half an hour, so the 60 requests/hour anonymous limit is rarely reached. A token in Settings lifts it further and opens private repos.

When a walkthrough, reading map or plan comes back in a form Yavar can't read, it asks again before showing an error: the same chat once more, then another chat site (Gemini first), then the free API models, never the paid one. If the chat page shows its own error (for example Gemini's *Something went wrong (1060)*), Yavar moves on at once and the final error quotes it. Your chosen chat is loaded back afterwards.

**Ideas** (the start page with no page open, and **⋯** once it is gone) — new ideas instead of the first generic ones. Type what you want ideas for: the chat first searches the web widely (what exists, other fields, constraints, failures), then makes ideas with six named methods (borrowing from a distant field, reversing assumptions, resolving the trade-off people accept, combining two findings, first principles, extreme users), each citing what it builds on. You pick the ones worth developing; it states what the ideas are for and picks criteria to match (novelty only when originality is the point), checks each against what already exists, rules out the ones that fail a gate such as data you can get or a test you can run, ranks the rest, and works out the best three: how they work, a test for this week, and the riskiest assumption. The wording of each round can be edited in Settings → Prompts.

**IELTS practice** (off by default) — five steps on the article in your tab, from its thesis to a Task 2 paragraph. You write each step first; the chat gives feedback after. Turn it on and edit its prompts under *Settings → Labs*.

**Add to Morfia** (off by default: *Settings → Labs*) — adds the article in your tab to Morfia, a separate practice app running on your computer, in one click. Connect once with the code from Morfia's Settings. Morfia fetches and cleans the article itself, so select a passage first only if you want Morfia to open there.

**Answers inside Yavar**: every answer streams into the conversation as the AI writes it. Code blocks get Copy, each answer has Copy, Ask again and Save, and the composer asks follow-ups in the same chat. *Open in chat* shows the real chat whenever you want it (API answers have no chat page, so they offer *Ask* the chat site instead).

**Asking on.** Write the next question while an answer is still coming and press Enter: it goes when that answer is done. **↑** in an empty message box brings back your last question with what was attached, **Esc** stops an answer, and a new conversation can be undone.

**When a chat can't answer**, Yavar says why: a usage limit in the site's own words, a sign-in it wants, or a page that didn't open. From there you can ask again, show the chat, or let another AI take over the conversation. **■** stops the site's answer too and keeps what was written.

**Private chats for Yavar's work** (on by default): these requests, walks and reviews run in a temporary chat, so they don't fill your chat history: `chatgpt.com/?temporary-chat=true`, Claude's incognito chat, or Gemini's *Temporary chat* button. Follow-ups continue in the same temporary chat. Save the answers you want to keep. Turn it off under *Settings → Everyday* to keep everything in your normal history.

**Model APIs**: choose **API** in the model menu to answer through model APIs instead of a chat site. Yavar tries a local OpenAI-compatible gateway first (OmniRoute, Ollama), then the OpenRouter free models you tick in *Settings → Models*, then one paid model if you set one. A model that is busy, rate-limited or silent is skipped, and each answer names the model that wrote it. The paid model has a monthly limit ($3 by default): a paid answer shows what it cost, Settings shows this month's total, and at the limit Yavar uses only the free models until the next month. Keys stay on this device.

**Sheets**: reading and the Library each fill the panel. ✕ or Esc goes back to the Yavar view.

**Library** — one place for what you keep, with two tabs. *Saved answers*: capture the AI's last answer and keep it, searchable; answers saved while reading a repo are tagged with it (click the tag to see everything about that repo), and **Ctrl/Cmd+Shift+S** saves the chat's latest answer. *Notes*: a scratchpad for your own words, which the notes shortcut opens and **→ Notes** on any answer adds to. The export button writes the whole Library, answers and notes, to one Markdown file. **Backup** (*Settings → Data & access*): one file with your answers, notes, reading progress and settings, never keys or tokens. Restoring adds to what is there.

**Light & dark** — the sidebar and Settings follow your OS theme, matching the chat sites.

### Keyboard shortcuts

Chrome commands (rebind at `chrome://extensions/shortcuts`):

| Shortcut (Mac / Win) | Action |
|----------------------|--------|
| `Cmd+Shift+Y` / `Alt+Shift+Y` | Open Yavar |
| `Cmd+Shift+I` / `Alt+Shift+S` | Pick an element or area of the page (attached to your message) |
| `Cmd+Shift+L` / `Ctrl+Shift+L` | Read the GitHub repository in your tab |
| `Cmd+Shift+O` / `Alt+Shift+N` | Open or close Notes |

These are the defaults for a new install. Chrome keeps the bindings of an existing install; change them at `chrome://extensions/shortcuts`.

In the chat view:

| Shortcut | Action |
|----------|--------|
| `Ctrl+Shift+S` | Save the AI's last answer to history |

## AI platforms supported

| Platform | URL | Auto-support |
|----------|-----|--------------|
| ChatGPT | `https://chatgpt.com` | ✅ |
| Claude | `https://claude.ai` | ✅ |
| Gemini | `https://gemini.google.com` | ✅ |

## Browser support

| Browser | How Yavar opens |
|---------|-----------------|
| Chrome, Edge, Brave (Windows / macOS / Linux) | Side panel (toolbar icon or the *Open Yavar* shortcut) |
| Opera, Opera GX | Opera's left sidebar (click the Yavar icon there), or the toolbar icon, which opens Yavar as a slim window docked to the right |
| Other Chromium browsers without a side panel | The same docked window |

## Installation

1. Go to `chrome://extensions/`
2. Enable **Developer mode** (toggle in the top-right)
3. Click **Load unpacked**
4. Select the `Yavar-Extension` folder

No build step needed — reload the extension to pick up changes.

## Project structure

```
Yavar-Extension/
├── src/
│   ├── content.js        # Content script: floating menu + text selection
│   ├── background.js     # Service worker (lifecycle, screenshot, routing)
│   ├── sidepanel.js      # The sidebar: setup, start page, thread, menus
│   ├── panel/            # Its features, one module each: chat, answers, repo,
│   │                     #   context, walk, journey, review, composer,
│   │                     #   tab, capture, history, notes, labs, sheets,
│   │                     #   focus, resume, explainfirst
│   ├── reader.js         # The reader tab: a file with its lines highlighted, editable when local
│   ├── ai-bridge.js      # Auto-submit / auto-paste / answer capture on AI platforms
│   ├── options.js        # Settings page (models, prompts, token, shortcuts)
│   └── utils/
│       ├── github.js     # URLs, file packs, line citations, imports
│       ├── walkthrough.js # A file split into blocks; typing comparison; quizzes;
│       │                  #   moving blocks after an edit
│       ├── journey.js    # The reading map and what to read next
│       ├── changes.js    # A commit or PR diff split into parts
│       ├── explainfirst.js # Explain it first: checking your sentence against a change
│       ├── git.js        # Review my changes: reading .git, and diffs against the files on disk
│       ├── intents.js    # Every question Yavar asks, written once (explain, find bugs…)
│       ├── json.js       # Reading JSON out of an AI reply
│       ├── coach.js      # IELTS practice: the five steps and their prompts
│       ├── material.js   # Add to Morfia: the article, sent to Morfia's bridge
│       ├── llm.js        # Model APIs: local gateway, OpenRouter, the monthly budget
│       ├── markdown.js   # Rendering answers
│       ├── codeEditor.js # The code editor (CodeMirror), loaded the first time you write
│       ├── states.js     # Loading, empty and failed: one look, always a way on
│       ├── backup.js     # What a backup holds, and joining it to what's here
│       ├── html.js       # Escaping text for HTML
│       ├── idb.js        # IndexedDB store for local folder handles
│       ├── commands.js   # Keyboard shortcut handlers
│       ├── template-core.js # Prompt templates: defaults + {{variable}} expansion
│       │                    #   (classic script, shared by content script and pages)
│       ├── templates.js  # ES-module wrapper around template-core for extension pages
│       ├── frameRules.js # Lets the chat sites load in the sidebar (see below)
│       ├── models.js     # Built-in chat models, shared by the panel and Settings
│       └── contextMenu.js
├── lib/
│   └── codemirror/       # CodeMirror (notes, code boxes, reader)
├── styles/               # tokens.css: colours, type, space, shape, for every page
├── tests/                # node:test unit tests
├── scripts/              # check.mjs (static checks)
├── sidepanel.html
├── reader.html
├── options.html
└── manifest.json
```

## Permissions & privacy

Yavar asks for broad permissions to do its job. Here's what they are and why:

- **`<all_urls>`** — the floating text-selection menu needs to run on every page. This is the widest possible ask; you can review exactly what the content script does in `src/content.js`.
- **Declarative Net Request (frame headers)** — ChatGPT, Claude, and Gemini send `X-Frame-Options` / `Content-Security-Policy` headers that stop them loading in an iframe. Yavar removes those headers **only for frames loaded by Yavar itself**: one session rule for Chrome's side panel (`tabIds: [-1]`, the ID Chrome gives requests that don't belong to a tab) and one for Yavar's own pages elsewhere, such as Opera's sidebar or the docked window (`initiatorDomains: [<extension id>]`). Both apply only to the chat sites plus any custom models you add. Your normal tabs keep the sites' full headers, and other websites can't use Yavar to frame your logged-in chats. See `src/utils/frameRules.js`.
- **Talking to the chat frame** — the in-chat helper (`src/ai-bridge.js`) only accepts instructions from the Yavar sidebar's own origin and only sends answers back to it.

## Configuration

Settings live on the options page (`options.html`, or **⋯ → Settings** in Yavar); it has a page each for everyday choices, models and APIs, prompts, and data and access; prompt templates are on its **Prompts** tab, and the extras that are off by default (IELTS practice, Add to Morfia) on **Labs**. Shortcuts are changed at `chrome://extensions/shortcuts`.

## Development

This is a vanilla JavaScript (MV3) extension with no bundler. Edit source files, then reload from `chrome://extensions/`.

```bash
npm test          # unit tests (node:test, no install needed)
npm run check     # manifest + referenced files + syntax
npm run e2e       # browser journeys: Yavar in Chromium, real git repositories
```

The journeys in `tests/e2e/` need `npm install` and `npx playwright install chromium` once (or `YAVAR_E2E_CHROME` pointing at a Chromium). `chat.e2e.mjs` runs Yavar's in-chat script against pages shaped like ChatGPT, Claude and Gemini (`fakechat.mjs`); the others stand in for the chat, which refuses headless browsers. CI runs all three on every push and pull request.

- **Content scripts:** Browser DevTools → Console
- **Background worker:** `chrome://extensions/` → "Inspect views: background page"
- **Sidebar:** right-click the sidebar → Inspect

## License

MIT — see [LICENSE](LICENSE).