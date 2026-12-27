// Ideas: a creative search in rounds, so the chat cannot jump to the first
// generic ideas. It scans widely, then makes ideas with named methods people
// have used to find new ones, then (after you pick) checks them against what
// exists and deepens the best. One chat holds every round; a step marked
// `auto` runs straight after the one before, without waiting for you.
// Pure (tested); the panel's side is startIdeas/ideasSend in panel/labs.js.

export const IDEA_STEPS = [
  {
    id: 'scan', name: 'Scan', ask: 'What do you want ideas for?',
    body: `I want genuinely new ideas for: {{text}}

Before any ideas, research widely. Search the web across at least five different angles: what already exists and how well it works, adjacent and distant fields that face a similar problem, the hard constraints (cost, physics, law, habits), attempts that failed and why, and recent shifts that open new options.

Reply with numbered findings (F1, F2…), one or two sentences each, with the source. No ideas yet.`
  },
  {
    id: 'diverge', name: 'Diverge', auto: true,
    body: `Now make ideas with these methods, 2 or 3 ideas each:
1. Distant analogy: borrow how a far-away field or nature solves a similar problem.
2. Reverse the assumptions: list what everyone takes for granted here, flip one each time.
3. Contradiction (TRIZ): name the trade-off people accept, and find a way to get both sides.
4. Combine: join two unrelated findings into one idea.
5. First principles: rebuild from the basic need, ignoring how it is done today.
6. Extreme user: design for the most demanding or unusual user, then bring it back.

Number the ideas (I1, I2…). For each: one sentence, the method, and the findings it builds on. Leave out the generic ones, anything a quick search would find in the first results, and, if the topic asks for something original, anything your research showed already exists.`
  },
  {
    id: 'critique', name: 'Critique', ask: 'Which ideas or directions should I develop? (numbers or words)',
    body: `Develop these: {{text}}

First say in one line what these ideas are for (read it from the topic: a portfolio piece, a product, research, a work fix, something personal), and pick the 4 or 5 criteria that matter for that purpose. Novelty is one only when originality is the point; for most purposes it is not, and "someone already did it" is then useful (what to reuse, what to beat), not a reason to drop an idea.

For each idea, search the web to check whether it, or something close, already exists, and say what you found. Then split your criteria in two: gates that rule an idea out if it fails (data or tools you can actually get, it can be tested or built at the size you have, it can fail without wasting the effort), and rankers that only order the survivors. Score each idea 1-5 on every criterion, one line of reasoning each. Drop the ones that fail a gate and say why. Keep at most five.`
  },
  {
    id: 'deepen', name: 'Deepen', auto: true,
    body: `Take the three strongest that survived. For each:
- How it works, concretely, in a short paragraph.
- What makes it non-obvious: why people haven't done it.
- A first test I could run within a week, and what result would tell me to continue.
- The riskiest assumption, and how to check it cheaply.`
  }
];

// Settings stores only the rounds a user changed (chrome.storage.sync, key
// `ideas`: { prompts: { [stepId]: body } }), so an improved default still
// reaches every round nobody edited.
export const IDEAS_KEY = 'ideas';

// The rounds with a user's edits applied; `edited` marks the ones changed
export function ideaSteps(edits = {}) {
  return IDEA_STEPS.map(s => (typeof edits[s.id] === 'string' && edits[s.id].trim()
    ? { ...s, body: edits[s.id], edited: true } : { ...s, edited: false }));
}

// A round you answer must carry what you typed; a round that runs on its own needs none
export const lacksText = (step, body) => !step.auto && !/\{\{\s*text\s*\}\}/.test(body);

// `second`: the chat that runs beside the open one ('auto', 'off' or a model id)
export async function loadIdeas() {
  const { [IDEAS_KEY]: saved } = await chrome.storage.sync.get(IDEAS_KEY);
  return { prompts: saved?.prompts || {}, second: saved?.second || 'auto' };
}

// The prompt for one step, with what you typed in place of {{text}}
export function ideasPrompt(step, text = '') {
  // A function, so a $ in what you typed is not read as a replacement pattern
  return step.body.replace(/\{\{\s*text\s*\}\}/g, () => String(text).trim());
}

// Two chats (panel/labs.js ideasBoth): both scan, both make ideas with the
// other's findings, each reviews the other's ideas once, and the open chat
// (A) merges the two sides. Each chat has its own conversation, so a prompt
// carries only what that chat hasn't seen: the other chat's answer.

// The chat that runs beside the open one: a built-in chat (custom models have
// no bridge to read answers with), enabled, not the open one
export function pickSecond(models, homeId, choice = 'auto') {
  if (choice === 'off') return null;
  const ok = models.filter(m => m.enabled && !m.custom && m.id !== homeId);
  return (choice === 'auto' ? ok[0] : ok.find(m => m.id === choice)) || null;
}

// An answer pasted into the other chat, cut so the message box takes it
export const CLIP_CHARS = 12000;
export function clip(text) {
  const t = String(text || '').trim();
  return t.length > CLIP_CHARS ? t.slice(0, CLIP_CHARS) + '\n[… the rest was cut]' : t;
}

// The ideas round in one chat, with what the other chat's scan found.
// `letter` (A or B) keeps the two sides' numbers apart.
export function withFindings(body, otherFindings, letter) {
  return `Another assistant researched the same topic separately and found these. Use them alongside your own findings:

${clip(otherFindings)}

${body}

Number your ideas ${letter}1, ${letter}2… instead of I1, I2….`;
}

// One chat reviews the other's ideas, once
export function exchangePrompt(otherIdeas, letter) {
  return `Another assistant made these ideas on the same topic, without seeing yours:

${clip(otherIdeas)}

Review them as a demanding critic:
1. The three weakest, and why each is weak (generic, already exists, won't work).
2. What it missed: angles or findings none of its ideas use.
3. Three new ideas it was unlikely to think of, numbered ${letter}X1, ${letter}X2, ${letter}X3, each one sentence with the method or finding it builds on.`;
}

// The open chat (A) merges both sides into the list you pick from.
// `otherReview` is null when the other chat's review didn't arrive.
export function mergePrompt(otherIdeas, otherReview) {
  return `Here is the other assistant's side. Its ideas (B1…):

${clip(otherIdeas)}
${otherReview ? `
Its review of your ideas, with its own new ones (BX1…):

${clip(otherReview)}
` : ''}
Merge both sides (your ideas A…, your new ones AX…, its ideas B…${otherReview ? ' and its new ones BX…' : ''}) into one list numbered I1, I2…:
- Join ideas that are the same at heart; keep the clearer wording.
- Leave out ideas a review showed to be weak, and name them in one line at the end.
- Tag each idea: [both] if both sides had it, [only A], [only B], or [from critique] for AX and BX ideas.
- First the ideas only one side had that the other side's review did not knock down; [both] ideas last, since two assistants landing on the same idea suggests it is obvious.

For each: its I number, one sentence, the tag, and the numbers it came from (e.g. A3, B5).`;
}
