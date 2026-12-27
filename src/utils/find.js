// Asking a whole project a question: which files could answer it. The AI is
// shown the project's file list and names the ones it needs; its answer is
// then written from those files. Pure functions (tested).

import { outlineTree, parseFileRef, neededFiles, isReadablePath, isSecretPath, NEED_RULE, CITE_RULE } from './github.js';

const COMMON = new Set(('the and for are was were what where when which who why how does did with from this that these those into ' +
  'your you can could should would have has had not but its it\'s is in of on to do about there their they them then than ' +
  'file files code project repo repository function work works working used use uses using explain show find tell').split(' '));

// The words of a question that could be in a path, without common endings
// ("retries" and "retrying" both look for "retr")
export function questionWords(question) {
  const words = String(question || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]{3,}/g) || [];
  return [...new Set(words.filter(w => !COMMON.has(w)).map(w => (w.length > 5 ? w.replace(/(ations?|ing|ies|ied|ed|es|s|y)$/, '') : w)))];
}

// Paths that share words with the question, best first: a word in the file's
// own name counts more than one in its folders
export function likelyFiles(paths, question, max = 30) {
  const words = questionWords(question);
  const score = (p) => {
    const low = p.toLowerCase();
    const name = low.split('/').pop();
    return words.reduce((n, w) => n + (name.includes(w) ? 3 : low.includes(w) ? 1 : 0), 0);
  };
  return paths.map(p => [p, score(p)]).filter(([, s]) => s)
    .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, max).map(([p]) => p);
}

// The project's files as the finder sees them: all of them, or for a big
// project its folders plus the files whose names match the question
export function fileList(paths, question, maxLines = 500) {
  const readable = paths.filter(p => isReadablePath(p) && !isSecretPath(p));
  const whole = outlineTree(readable, [], maxLines, true);
  if (!whole.endsWith('\n  …')) return whole;
  const near = likelyFiles(readable, question, 60);
  return outlineTree(readable, near, maxLines).replaceAll('  ← included', '') +
    (near.length ? `\n\nFiles whose paths match the question:\n${near.join('\n')}` : '');
}

// What searchFiles (utils/search.js) found, as the finder sees it
export function textMatches(hits) {
  return hits.length ? `\n\nFiles whose text matches the question, with lines from them:\n` +
    hits.map(h => [h.path, ...h.lines.map(l => `    ${l.n}: ${l.text.replaceAll('```', "'''")}`)].join('\n')).join('\n') : '';
}

export const MAX_FOUND = 6;

export function finderPrompt({ repo, brief = '', list, question }) {
  return `I have a question about the code of ${repo}.${brief ? `\n\n${brief}` : ''}\n\nThe project's files:\n\`\`\`\n${list}\n\`\`\`\n\n` +
    `My question: ${question}\n\n` +
    `Don't answer it yet. Which files do you need to read to answer it from the code itself? Reply with only those files, ` +
    `the most useful first, at most ${MAX_FOUND}, one per line as \`NEED: path/to/file\`, using paths from the list. I will send them.`;
}

// The files a finder's reply names, as real paths. Some models leave out
// "NEED:" and just list paths; with none at all, the files a search
// found (`hits`), or names that match the question.
export function foundFiles(reply, fileSet, question, hits = []) {
  const asked = neededFiles(reply, fileSet, MAX_FOUND);
  if (asked.length) return asked;
  const listed = [];
  for (const line of String(reply || '').split('\n')) {
    const path = parseFileRef(line.replace(/^[\s\-*\d.)]+/, '').replace(/`/g, '').split(/\s/)[0], fileSet)?.path;
    if (path && !listed.includes(path) && isReadablePath(path) && !isSecretPath(path)) listed.push(path);
  }
  if (listed.length) return listed.slice(0, MAX_FOUND);
  if (hits.length) return hits.slice(0, 4);
  return likelyFiles([...fileSet].filter(p => isReadablePath(p) && !isSecretPath(p)), question, 4);
}

// For a later question in a chat that has files already: what a search found
// near the top of its list, and files named like the question, that the chat
// hasn't got (`has(path)`). None when the best ones are there already.
export function moreFiles(hits, paths, question, has, max = 3) {
  const best = hits.length ? hits.filter(h => h.score >= hits[0].score * 0.5).map(h => h.path) : likelyFiles(paths, question, max);
  return best.slice(0, max).filter(p => isReadablePath(p) && !isSecretPath(p) && !has(p));
}

// The question itself, once its files are attached (`fname`), or a follow-up
// in a chat that has files already (`more`: these are added to them)
export function answerPrompt({ repo, question, fname = '', paths = [], more = false }) {
  const files = fname ? `The attached "${fname}" has ${more ? 'more files that may help' : 'the files that should answer it'}: ${paths.map(p => `\`${p}\``).join(', ')}.\n\n` : '';
  return `My question about the code of ${repo}: ${question}\n\n${files}` +
    `Answer it from the code: the direct answer first, in a sentence or two, then how the code does it, step by step. ` +
    `If the files don't show it, say so rather than guess.\n\n${CITE_RULE}\n\n${NEED_RULE}`;
}

// What an issue asks about the code
export const ISSUE_ASK = 'Explain what this issue asks for in plain words. Then find where in the code it comes from: ' +
  'the files and lines involved and what causes it. Then say what you would change, the smallest change first, and how to check that it works.';
