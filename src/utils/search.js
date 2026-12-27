// Searching the text of a project's files, so a question finds code whose
// file name says nothing about it. Pure functions (tested).

import { questionWords } from './find.js';
import { isReadablePath, isSecretPath, isSidePath, isCodePath } from './github.js';

// Bigger files are generated or data; bigger projects are searched by name only
export const MAX_FILE = 400000;
export const MAX_PROJECT = 60 * 1024 * 1024;

export const isSearchable = (path, size = 0) => isReadablePath(path) && !isSecretPath(path) && (size || 0) <= MAX_FILE;

// What to look for: the question's words, and the names in it written as
// code (recentFolders, STOP_WATCH, a.b), which count for more
export function searchTerms(question) {
  const names = (String(question || '').match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g) || [])
    .filter(w => /[a-z][A-Z]|_|\w\.\w/.test(w)).map(w => w.toLowerCase());
  const words = questionWords(question).filter(w => !names.includes(w));
  return [...new Set(names)].map(text => ({ text, weight: 3 })).concat(words.map(text => ({ text, weight: 1 }))).slice(0, 30);
}

// files: [[path, text]]. The files that best match, best first, each with the
// lines that show it: [{ path, score, lines: [{ n, text }] }]. A word few
// files have counts more than one most files have; tests, examples and
// anything but code count less.
export function searchFiles(files, question, { max = 20, maxLines = 2 } = {}) {
  const terms = searchTerms(question);
  if (!terms.length || !files.length) return [];
  const found = [];
  const df = terms.map(() => 0);
  for (const [path, text] of files) {
    const low = text.toLowerCase();
    const counts = terms.map(({ text: t }, i) => {
      let n = 0;
      for (let at = low.indexOf(t); at >= 0 && n < 8; at = low.indexOf(t, at + t.length)) n++;
      if (n) df[i]++;
      return n;
    });
    if (counts.some(Boolean)) found.push({ path, text, counts });
  }
  const rare = df.map(n => (n ? Math.log(1 + files.length / n) : 0));
  const scored = found.map(f => {
    const name = f.path.toLowerCase();
    const long = 1 + f.text.length / 60000;   // a long file has every word somewhere
    let score = terms.reduce((sum, t, i) =>
      sum + t.weight * rare[i] * (f.counts[i] / (f.counts[i] + 1.5) / long + (name.includes(t.text) ? 0.6 : 0)), 0);
    score *= 0.4 + 0.6 * f.counts.filter(Boolean).length / terms.length;   // most of the words beats much of one
    if (isSidePath(f.path)) score *= 0.4;
    if (!isCodePath(f.path)) score *= 0.3;
    return { ...f, score };
  }).sort((a, b) => b.score - a.score || a.path.length - b.path.length).slice(0, max);
  return scored.map(({ path, text, score }) => ({ path, score, lines: matchingLines(text, terms, rare, maxLines) }));
}

// The lines with the most of what is looked for, in file order
function matchingLines(text, terms, rare, max) {
  return text.split('\n').map((line, i) => {
    const low = line.toLowerCase();
    return { n: i + 1, text: line.trim().slice(0, 160), score: terms.reduce((s, t, k) => s + (low.includes(t.text) ? t.weight * rare[k] : 0), 0) };
  }).filter(l => l.score).sort((a, b) => b.score - a.score || a.n - b.n).slice(0, max).sort((a, b) => a.n - b.n)
    .map(({ n, text: t }) => ({ n, text: t }));
}

// Files containing exactly what was typed, for the file picker
export function filesWith(files, query, max = 100) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const out = [];
  for (const [path, text] of files) {
    const low = text.toLowerCase();
    const at = low.indexOf(q);
    if (at < 0) continue;
    const start = text.lastIndexOf('\n', at) + 1;
    const end = text.indexOf('\n', at);
    out.push({ path, n: text.slice(0, at).split('\n').length, text: text.slice(start, end < 0 ? undefined : end).trim().slice(0, 160) });
  }
  // The project's code, then the rest
  const rank = (p) => (isSidePath(p) ? 2 : 0) + (isCodePath(p) ? 0 : 1);
  return out.sort((a, b) => rank(a.path) - rank(b.path) || a.path.length - b.path.length).slice(0, max);
}

// The text files of an unpacked .tar as GitHub makes them, its top folder
// taken off: [[path, text]]
export function untarText(bytes) {
  const dec = new TextDecoder();
  const str = (at, len) => {
    const end = bytes.subarray(at, at + len).indexOf(0);
    return dec.decode(bytes.subarray(at, at + (end < 0 ? len : end)));
  };
  const files = [];
  let longPath = '';
  for (let at = 0; at + 512 <= bytes.length && bytes[at];) {
    const size = parseInt(str(at + 124, 12).trim(), 8) || 0;
    const type = String.fromCharCode(bytes[at + 156] || 48);
    const body = bytes.subarray(at + 512, at + 512 + size);
    if (type === 'x') {   // the next file's long name, as "<length> path=<name>\n"
      longPath = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(dec.decode(body))?.[1] || '';
    } else if (type !== 'g') {
      const prefix = str(at + 345, 155);
      const path = (longPath || (prefix ? `${prefix}/` : '') + str(at, 100)).replace(/^[^/]*\//, '');
      longPath = '';
      if (type === '0' && path && isSearchable(path, size)) files.push([path, dec.decode(body)]);
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
