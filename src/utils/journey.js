// "Read this repository": the big picture first (what it does, its parts, a
// reading order), then each file block by block, and after each file a
// suggestion for the next one. Pure functions (tested).

import { jsonCandidates } from './json.js';
import { parseFileRef, isReadablePath, isSidePath, suggestStartFiles } from './github.js';

const SOURCE_EXT = /\.(py|js|mjs|cjs|jsx|ts|tsx|go|rs|rb|php|java|kt|c|h|cpp|cc|hpp|cs|swift|dart|lua|ex|exs|scala|vue|svelte|sh)$/i;
// Files that say nothing about how a project works: written by a tool, or a
// line or two every package has
const FILLER = /(^|\/)(package-info\.java|module-info\.java|__init__\.py|doc\.go|version\.\w+|setup\.py)$|\.(d\.ts|pb\.go|g\.dart|designer\.cs)$|generated|\.blade\.php$|(^|\/)(locales?|migrations|i18n|config)\//i;
const MAIN_FILE = /(^|\/)(\w*Application|Main|Program)\.(java|kt|scala|cs)$/;

// Files that best show how the project works, within a size budget: docs,
// manifest and entry points first, then source files from the folders that
// hold most of the code. A file of some size says more than a tiny one, and
// each further file from the same folder counts for less, so the parts of a
// project are all seen.
export function pickCoreFiles(items, budgetBytes = 120000, maxFiles = 12) {
  const blobs = items.filter(i => i.type === 'blob' && isReadablePath(i.path));
  const size = new Map(blobs.map(b => [b.path, b.size || 0]));
  const picks = [];
  let used = 0;
  const fits = (p) => size.get(p) <= budgetBytes * 0.4 && used + size.get(p) <= budgetBytes;
  const take = (p) => {
    if (picks.includes(p) || picks.length >= maxFiles || !fits(p)) return;
    picks.push(p);
    used += size.get(p);
  };
  suggestStartFiles(blobs.map(b => b.path)).forEach(take);
  const code = blobs.map(b => b.path).filter(p => SOURCE_EXT.test(p) && !FILLER.test(p));
  const own = code.filter(p => !isSidePath(p));
  const dirOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
  const pool = own.length ? own : code.filter(p => !/test|spec/i.test(p));
  const main = pool.find(p => MAIN_FILE.test(p));
  if (main) take(main);

  const weight = new Map();   // how much code each folder holds
  pool.forEach(p => weight.set(dirOf(p), (weight.get(dirOf(p)) || 0) + Math.min(size.get(p), 60000)));
  const taken = new Map();
  picks.forEach(p => taken.set(dirOf(p), (taken.get(dirOf(p)) || 0) + 1));
  const worth = new Map(pool.map(p => [p, (0.05 + Math.min(size.get(p), 12000) / 12000) *
    Math.sqrt(weight.get(dirOf(p)) + 1) / (1 + 0.15 * p.split('/').length)]));
  const left = new Set(pool.filter(p => !picks.includes(p)));
  while (picks.length < maxFiles && left.size) {
    let best = null;
    let most = -1;
    for (const p of left) {
      if (!fits(p)) { left.delete(p); continue; }
      const value = worth.get(p) / (1 + (taken.get(dirOf(p)) || 0));
      if (value > most) { best = p; most = value; }
    }
    if (!best) break;
    take(best);
    left.delete(best);
    taken.set(dirOf(best), (taken.get(dirOf(best)) || 0) + 1);
  }
  return picks;
}

// A project's own writing (README, plans, design notes): summed up in prose
// when it comes up in the reading order, not walked line by line
export function isDocPath(path) {
  return /\.(md|mdx|markdown|txt|rst|adoc)$/i.test(path);
}

// The reading order with the entry at `from` moved to `to`
export function moveInPath(path, from, to) {
  if (from === to || !path[from] || to < 0 || to >= path.length) return path;
  const out = [...path];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

export function journeyPrompt(name, fname) {
  return `The attached "${fname}" has the README and core files of ${name}, starting with a map of the repository. ` +
    `I'm new to this codebase and want to understand it by reading it, starting from the big picture.\n\n` +
    `Reply with ONLY one JSON code block, exactly in this shape:\n` +
    '```json\n' +
    `{"summary": "2-3 sentences: what the project does, for whom, and how it works at the highest level",\n` +
    ` "parts": [{"name": "short name", "role": "one sentence on what this part is responsible for", "files": ["path/in/repo"]}],\n` +
    ` "path": [{"file": "path/in/repo", "why": "one sentence: what I will learn by reading it now"}]}\n` +
    '```\n\n' +
    `- "parts": the 3 to 6 main parts of the project.\n` +
    `- "path": 5 to 10 files in the order to read them. First the project's own documents that explain it ` +
    `(the README, and plans, design or architecture notes in the map), then the code: start where the program ` +
    `starts (the entry point), then follow what it calls, so each file builds on the ones before. ` +
    `Skip config, tests, generated files and documents that don't explain the project (licences, changelogs).\n` +
    `- Use only paths that appear in the repository map.`;
}

// Keep only files that exist (a partial path is matched when it's unique),
// drop repeats. `root` is the repo or folder name, which the AI sometimes
// puts in front of paths ("my-app/src/x.py"). Returns { summary, parts,
// path } or null when the reading order has fewer than two files.
export function parseJourney(text, fileSet, root = '') {
  const str = v => (v == null ? '' : String(v)).trim();
  const known = (f) => {
    const p = str(f).replace(/^`|`$/g, '').replace(/^\.?\//, '');
    const hit = parseFileRef(p, fileSet)?.path;
    if (hit || !root || !p.startsWith(root + '/')) return hit || null;
    return parseFileRef(p.slice(root.length + 1), fileSet)?.path || null;
  };
  for (const obj of jsonCandidates(text)) {
    const order = obj?.path || obj?.reading_order || obj?.files;
    if (!Array.isArray(order)) continue;
    const seen = new Set();
    const path = order
      .map(p => ({ file: known(typeof p === 'string' ? p : p?.file || p?.path), why: str(p?.why || p?.reason) }))
      .filter(p => p.file && !seen.has(p.file) && seen.add(p.file));
    if (path.length < Math.min(2, fileSet.size)) continue;   // a one-file project has a one-file order
    const parts = (Array.isArray(obj.parts) ? obj.parts : [])
      .map(x => ({ name: str(x?.name), role: str(x?.role), files: (Array.isArray(x?.files) ? x.files : []).map(known).filter(Boolean) }))
      .filter(x => x.name);
    return { summary: str(obj.summary), parts, path };
  }
  return null;
}

// Where to go after finishing `current`, best first, without asking any AI:
// the next unread file in the reading order, then unread files that `current`
// imports, then unread files that import it.
// Returns [{ file, reason }].
export function nextCandidates({ path, current, done, imports = [], importedBy = [] }) {
  const out = [];
  const add = (file, reason) => {
    if (file && file !== current && !done.has(file) && !out.some(c => c.file === file)) out.push({ file, reason });
  };
  const order = path.map(p => p.file);
  const at = order.indexOf(current);
  const later = [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))];
  const inOrder = later.find(f => !done.has(f) && f !== current);
  if (inOrder) add(inOrder, path.find(p => p.file === inOrder).why || 'Next in the reading order');
  imports.forEach(f => add(f, `${current.split('/').pop()} uses it`));
  importedBy.forEach(f => add(f, `It uses ${current.split('/').pop()}`));
  return out.slice(0, 4);
}

// A short question for a small model: which of the candidates to read next.
export function nextPrompt({ summary, current, done, candidates }) {
  return `I'm reading a codebase file by file to understand it. ${summary}\n\n` +
    `I just finished \`${current}\`. Already read: ${[...done].map(f => `\`${f}\``).join(', ') || 'nothing else'}.\n\n` +
    `Candidates for what to read next:\n${candidates.map(c => `- \`${c.file}\`: ${c.reason}`).join('\n')}\n\n` +
    `Pick the one that best continues my understanding. Reply with ONLY JSON: {"file": "one of the candidate paths", "why": "one short sentence"}`;
}

// { file, why } when the reply names one of the candidates, else null
export function parseNext(text, candidates) {
  for (const obj of jsonCandidates(text)) {
    const file = String(obj?.file || '').replace(/^`|`$/g, '').trim();
    const hit = candidates.find(c => c.file === file);
    if (hit) return { file: hit.file, why: String(obj.why || '').trim() || hit.reason };
  }
  return null;
}

// How the files connect, as a tree for a narrow panel: each file's children
// are the repo files it imports. Roots are files of the reading order that no
// other file in it imports (the entry points), in reading order. A file shown
// once is marked `repeat` where it appears again, so shared helpers don't
// multiply. `importsOf`: Map(file -> [imported files]).
// Returns [{ file, repeat, children }].
export function connectionTree(order, importsOf, { maxDepth = 3, maxChildren = 8 } = {}) {
  const imported = new Set(order.flatMap(f => importsOf.get(f) || []));
  const roots = order.filter(f => !imported.has(f));
  if (!roots.length && order.length) roots.push(order[0]);   // everything imports everything: start at the top
  const seen = new Set();
  const node = (file, depth) => {
    if (seen.has(file)) return { file, repeat: true, children: [] };
    seen.add(file);
    const kids = depth < maxDepth ? (importsOf.get(file) || []).slice(0, maxChildren) : [];
    return { file, repeat: false, children: kids.map(k => node(k, depth + 1)) };
  };
  const out = roots.map(r => node(r, 0));
  order.filter(f => !seen.has(f)).forEach(f => out.push(node(f, 0)));   // only reachable through a cycle
  return out;
}

// A few lines on the project a question is about, sent with every question
// on its code so answers see the whole and not only the lines in front of
// them: the reading map's overview and parts when the project has been read,
// else the opening of its README. '' when neither is known.
export function projectBrief(journey, readme = '', max = 1400) {
  let text = '';
  if (journey?.summary) {
    const parts = (journey.parts || []).slice(0, 8).map(p =>
      `- ${p.name ? `${p.name}: ` : ''}${p.role || ''}${p.files?.length ? ` (${p.files.slice(0, 4).join(', ')})` : ''}`);
    text = `${journey.summary}${parts.length ? `\nIts main parts:\n${parts.join('\n')}` : ''}`;
  } else if (readme) {
    // The README's first paragraphs of prose: not its title, badges or images
    text = readme.split(/\n\s*\n/)
      .map(b => b.trim())
      .filter(b => b && !/^#/.test(b) && !/^(\[!\[|!\[|<)/.test(b) && !/^[-=*_]{3,}$/.test(b))
      .slice(0, 2).join('\n\n');
  }
  if (!text) return '';
  return `About the project, for context: ${text.length > max ? text.slice(0, max - 1) + '…' : text}`;
}
