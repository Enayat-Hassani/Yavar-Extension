// A backup carries what you made with Yavar (saved answers, notes, and how
// far you'd read), next to your settings. Never keys, tokens, what was spent,
// or which projects may be sent to another service: those belong to a device.
// Restoring adds: nothing that is already here is replaced or lost.

const READING = /^(walk|journey|readMarks):./;
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// `all`: everything in chrome.storage.local
export function collect(all) {
  return Object.fromEntries(Object.entries(all).filter(([k]) =>
    k === 'yavarHistory' || k === 'yavarNotes' || k === 'readingNow' || READING.test(k)));
}

const text = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : '');

// An answer from a file: only the fields Yavar knows, as the types it expects
function answer(e, i) {
  if (!plain(e) || typeof e.answer !== 'string' || !e.answer.trim()) return null;
  const ts = Number.isFinite(e.ts) ? e.ts : 0;
  return { ...e, id: /^[\w-]{1,80}$/.test(e.id) ? String(e.id) : `r${ts}-${i}`, ts,
    prompt: text(e.prompt, 1e5), platform: text(e.platform), topic: text(e.topic) };
}

// What to store so that a backup's data joins what's here.
// → { patch, answers, notes, readings }: how many of each are new
export function merge(here, incoming) {
  const patch = {};
  const data = plain(incoming) ? incoming : {};

  const mine = Array.isArray(here.yavarHistory) ? here.yavarHistory : [];
  const ids = new Set(mine.map(e => e.id));
  const added = [];
  for (const e of (Array.isArray(data.yavarHistory) ? data.yavarHistory : []).map(answer)) {
    if (!e || ids.has(e.id)) continue;
    ids.add(e.id);
    added.push(e);
  }
  if (added.length) patch.yavarHistory = [...mine, ...added].sort((a, b) => (b.ts || 0) - (a.ts || 0));

  // Notes are one text: the backup's go below yours, unless they're in it
  const was = here.yavarNotes || '';
  const notes = typeof data.yavarNotes === 'string' ? data.yavarNotes : '';
  const newNotes = !!notes.trim() && !was.includes(notes.trim());
  if (newNotes) patch.yavarNotes = was.trim() ? `${was.trimEnd()}\n\n---\n\n${notes}` : notes;

  let readings = 0;
  for (const [k, v] of Object.entries(data)) {
    if (!READING.test(k)) continue;
    if (k.startsWith('readMarks:')) {
      const have = Array.isArray(here[k]) ? here[k] : [];
      const more = (Array.isArray(v) ? v : []).filter(p => typeof p === 'string' && !have.includes(p));
      if (more.length) patch[k] = [...have, ...more].slice(-2000);
    } else if (!here[k] && plain(v)) {
      patch[k] = v;
      readings++;
    }
  }

  // "Continue reading" only offers walks that are there to continue
  const list = Array.isArray(here.readingNow) ? here.readingNow : [];
  const known = new Set(list.map(r => r.id));
  const more = (Array.isArray(data.readingNow) ? data.readingNow : []).filter(r =>
    plain(r) && typeof r.id === 'string' && typeof r.name === 'string' && patch[r.id] && !known.has(r.id));
  if (more.length) patch.readingNow = [...list, ...more].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 12);

  return { patch, answers: added.length, notes: newNotes, readings };
}

// "12 answers, your notes and 3 readings"
export function summary({ answers, notes, readings }) {
  const parts = [answers && `${answers} answer${answers === 1 ? '' : 's'}`, notes && 'your notes',
    readings && `${readings} reading${readings === 1 ? '' : 's'}`].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] || '';
}
