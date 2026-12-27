// GitHub helpers for the Repo Reader: URL parsing, file filters, import
// resolution, reading order and "pack" building. Pure functions (no chrome.*,
// no fetch) so they can be unit-tested; network code lives in the side panel.

import { intentText } from './intents.js';

const RESERVED_OWNERS = new Set(['settings', 'notifications', 'orgs', 'features', 'marketplace',
  'explore', 'topics', 'sponsors', 'about', 'pricing', 'enterprise', 'login', 'join', 'search',
  'new', 'codespaces', 'apps', 'collections', 'events', 'trending', 'dashboard', 'pulls', 'issues']);

// Parse a github.com URL into what the reader needs.
//   kind: 'repo' | 'tree' | 'blob' | 'pull' | 'commit' | 'compare' | 'issue' | 'other'
//   rest: path segments after blob/ or tree/ (ref + path; the split between
//         them is ambiguous when a branch name has slashes, see refCandidates)
//   lines: { start, end } from a #L10-L25 fragment
export function parseGitHubUrl(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.hostname !== 'github.com') return null;
  const seg = u.pathname.split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
  if (seg.length < 2 || RESERVED_OWNERS.has(seg[0].toLowerCase())) return null;

  const [owner, rawRepo, section, ...rest] = seg;
  const repo = rawRepo.replace(/\.git$/, '');
  const out = { owner, repo, kind: 'repo', rest: [], lines: null };

  const lm = u.hash.match(/^#L(\d+)(?:C\d+)?(?:-L(\d+))?/);
  if (lm) {
    const a = Number(lm[1]);
    const b = Number(lm[2] || lm[1]);
    out.lines = { start: Math.min(a, b), end: Math.max(a, b) };
  }

  if ((section === 'blob' || section === 'tree') && rest.length) {
    out.kind = section;
    out.rest = rest;
  } else if (section === 'pull' && /^\d+$/.test(rest[0] || '') && /^(commits|changes|files)$/.test(rest[1] || '') && /^[0-9a-f]{7,40}$/i.test(rest[2] || '')) {
    // One commit opened inside a pull request
    out.kind = 'commit';
    out.sha = rest[2];
  } else if (section === 'pull' && /^\d+$/.test(rest[0] || '')) {
    out.kind = 'pull';
    out.number = Number(rest[0]);
  } else if (section === 'commit' && /^[0-9a-f]{7,40}$/i.test(rest[0] || '')) {
    out.kind = 'commit';
    out.sha = rest[0];
  } else if (section === 'issues' && /^\d+$/.test(rest[0] || '')) {
    out.kind = 'issue';
    out.number = Number(rest[0]);
  } else if (section === 'compare' && /^[^:]+?\.\.\.?[^:.][^:]*$/.test(rest.join('/'))) {
    // Two branches, tags or commits of this repository (a fork's has a ":")
    out.kind = 'compare';
    const [, base, head] = /^(.+?)\.\.\.?(.+)$/.exec(rest.join('/'));
    Object.assign(out, { base, head });
  } else if (section) {
    out.kind = 'other';
  }
  return out;
}

// How a change on GitHub is named, stored and fetched, or null for a page
// that isn't one. `moves`: it can gain commits, so it's compared when reopened.
export function changeOf({ kind, sha = '', number, base, head }) {
  const short = sha.slice(0, 7);
  if (kind === 'pull') {
    return { read: `Read pull request #${number}`, label: `Pull request #${number}`, what: `pull request #${number}`, moves: true,
      ref: `refs/pull/${number}/head`, id: `pr-${number}`, name: `pr-${number}`, page: `pull/${number}`, api: `pulls/${number}` };
  }
  if (kind === 'commit') {
    return { read: 'Read this commit', label: `Commit ${short}`, what: `commit ${short}`, moves: false,
      ref: sha, id: sha, name: short, page: `commit/${sha}`, api: `commits/${sha}` };
  }
  if (kind === 'compare') {
    const spec = `${base}...${head}`;
    return { read: `Read what ${head} changes`, label: `${base} → ${head}`, what: `the changes from \`${base}\` to \`${head}\``, moves: true,
      ref: head, id: `cmp-${spec}`, name: head, page: `compare/${encodePath(spec)}`, api: `compare/${encodePath(spec)}` };
  }
  return null;
}

// Possible { ref, path } splits of blob/tree segments, shortest ref first.
// "main/src/a.js" → main + src/a.js, then main/src + a.js, …
export function refCandidates(rest, maxRefParts = 4) {
  const out = [];
  for (let i = 1; i <= Math.min(maxRefParts, rest.length); i++) {
    out.push({ ref: rest.slice(0, i).join('/'), path: rest.slice(i).join('/') });
  }
  return out;
}

// Encode each segment of a slash-separated path (keeps the slashes)
export const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

export function rawFileUrl(owner, repo, ref, path) {
  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodePath(ref)}/${encodePath(path)}`;
}

// Files GitHub shows rendered (a preview), where line links do nothing
// unless the page is asked for the source with ?plain=1
const RENDERED_EXT = /\.(md|markdown|mdx|rst|adoc|asciidoc|ipynb|svg|csv|tsv|geojson|topojson)$/i;

// The file's page on github.com, with lines highlighted by GitHub itself
// (#L12-L30). "HEAD" works as the ref and means the default branch.
export function blobUrl(owner, repo, ref, path, lines = null) {
  const hash = !lines ? '' : `#L${lines.start}` + (lines.end > lines.start ? `-L${lines.end}` : '');
  const plain = hash && RENDERED_EXT.test(path) ? '?plain=1' : '';
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${encodePath(ref)}/${encodePath(path)}${plain}${hash}`;
}

// Read a file reference out of the text of an inline code span in an
// answer: "src/a.js", "src/a.js:12", "src/a.js:12-30", "src/a.js#L12-L30",
// "src/a.js (lines 12-30)". A partial path ("a.js", "utils/a.js") counts
// only when exactly one file in the tree ends with it.
// Returns { path, lines } or null.
export function parseFileRef(text, fileSet) {
  const m = String(text || '').trim().match(
    /^(.+?)(?:#L(\d+)(?:-L?(\d+))?|:L?(\d+)(?:\s*[-–]\s*L?(\d+))?|\s+\((?:lines?|L)\s*(\d+)(?:\s*[-–]\s*(\d+))?\))?$/i);
  if (!m) return null;
  const want = m[1].replace(/^\.?\//, '');
  if (!want || want.length > 300 || !/^[\w.@+\-/ ]+$/.test(want) || want.endsWith('/')) return null;
  let path = fileSet.has(want) ? want : null;
  if (!path) {
    const hits = [];
    for (const p of fileSet) if (p.endsWith('/' + want) && hits.push(p) > 1) break;
    if (hits.length !== 1) return null;
    path = hits[0];
  }
  const a = Number(m[2] || m[4] || m[6]);
  const b = Number(m[3] || m[5] || m[7] || a);
  const lines = a ? { start: Math.min(a, b), end: Math.max(a, b) } : null;
  return { path, lines };
}

// Files that are useless (or harmful) to paste into a chat.
const BINARY_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tiff', 'psd', 'svgz',
  'mp3', 'mp4', 'mov', 'avi', 'webm', 'wav', 'ogg', 'flac', 'pdf', 'zip', 'gz', 'tgz', 'bz2', 'xz',
  '7z', 'rar', 'jar', 'war', 'class', 'exe', 'dll', 'so', 'dylib', 'bin', 'o', 'a', 'wasm', 'pyc',
  'woff', 'woff2', 'ttf', 'otf', 'eot', 'db', 'sqlite', 'pkl', 'npy', 'npz', 'onnx', 'pt', 'h5',
  'ckpt', 'safetensors', 'parquet', 'xlsx', 'xls', 'docx', 'pptx', 'keystore', 'jks', 'p12']);
const NOISE_NAMES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'poetry.lock',
  'Cargo.lock', 'composer.lock', 'Gemfile.lock', 'go.sum', 'uv.lock', 'bun.lockb', '.DS_Store']);
const NOISE_DIRS = ['node_modules/', 'vendor/', 'dist/', 'build/', '.git/', '__pycache__/', '.next/', 'coverage/'];

export function isBinaryPath(path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  return BINARY_EXT.has(ext);
}

// Readable = worth sending to the AI (text, not a lockfile/minified/vendored blob)
export function isReadablePath(path) {
  const name = path.split('/').pop();
  if (isBinaryPath(path) || NOISE_NAMES.has(name)) return false;
  if (/\.min\.(js|css)$|\.map$/i.test(name)) return false;
  const p = path + '/';
  return !NOISE_DIRS.some(d => p.startsWith(d) || p.includes('/' + d));
}

// Beside the project's own code: tests anywhere, and examples, docs, scripts
// and tool settings near the top. (Deeper, "example" is often part of a Java
// package: com/example/shop.)
export function isSidePath(path) {
  const name = path.split('/').pop();
  return /(^|\/)(tests?|__tests__|test-d|testdata|testing|specs?|e2e|fixtures?|mocks?|__mocks__|testFixtures)\//i.test(path) ||
    /(^|\/)\.[^/]+\//.test(path) ||
    /^([^/]+\/)?(examples?|docs?|documentation|benchmarks?|scripts?|samples?|stubs|config-stubs)\//i.test(path) || /^(hack|tools?|ci)\//.test(path) ||
    /([._-](test|tests|spec)\.\w+$)|^test_|^conftest\.py$/i.test(name) || /[a-z]Tests?\.\w+$/.test(name);
}

export const isCodePath = (path) =>
  /\.([cm]?[jt]sx?|vue|svelte|astro|py|go|rs|java|kts?|scala|groovy|rb|php|cs|fs|c|h|cc|cpp|hpp|m|mm|swift|dart|lua|ex|exs|erl|hs|clj|pl|r|jl|zig|sh|sql|html?|s?css|less|erb|twig)$/i.test(path);

// Rough token estimate (~4 chars/token for code and English).
export function estimateTokens(chars) {
  return Math.ceil((chars || 0) / 4);
}

export function formatCount(n) {
  if (n < 1000) return String(n);
  return (n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, '') + 'k';
}

export function langFromPath(path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  const map = {
    py: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', ts: 'typescript',
    tsx: 'tsx', go: 'go', rs: 'rust', rb: 'ruby', php: 'php', java: 'java', kt: 'kotlin', c: 'c',
    h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp', swift: 'swift', dart: 'dart',
    sh: 'bash', bash: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml', json: 'json', md: 'markdown',
    html: 'html', vue: 'vue', svelte: 'svelte', css: 'css', scss: 'scss', sql: 'sql', toml: 'toml',
    lua: 'lua', r: 'r', scala: 'scala', ex: 'elixir', exs: 'elixir', zig: 'zig'
  };
  return map[ext] || '';
}

// Pull the lines [start, end] (1-based, inclusive) out of a file.
export function sliceLines(content, start, end) {
  const lines = content.split('\n');
  const s = Math.max(1, start);
  const e = Math.min(lines.length, end);
  return lines.slice(s - 1, e).join('\n');
}

// ---- Imports ----

// Module specifiers a file imports (only the ones that could be repo files).
export function extractImports(content, path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  const specs = new Set();
  const add = s => { if (s) specs.add(s.trim()); };

  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'vue', 'svelte'].includes(ext)) {
    for (const m of content.matchAll(/\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)) add(m[1]);
    for (const m of content.matchAll(/\bexport\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/g)) add(m[1]);
    for (const m of content.matchAll(/\b(?:require|import)\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1]);
  } else if (ext === 'py') {
    for (const m of content.matchAll(/^\s*from\s+([.\w]+)\s+import\s+([\w, ()*]+)/gm)) {
      add(m[1]);
      // "from . import utils" / "from pkg import mod" may name submodules
      for (const name of m[2].replace(/[()]/g, '').split(',').map(s => s.trim().split(/\s+/)[0])) {
        if (name && name !== '*') add(m[1].endsWith('.') ? m[1] + name : m[1] + '.' + name);
      }
    }
    for (const m of content.matchAll(/^\s*import\s+([\w.]+(?:\s*,\s*[\w.]+)*)/gm)) {
      m[1].split(',').forEach(s => add(s.trim()));
    }
  } else if (['css', 'scss', 'less'].includes(ext)) {
    for (const m of content.matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/g)) add(m[1]);
  } else if (['c', 'h', 'cpp', 'cc', 'hpp'].includes(ext)) {
    for (const m of content.matchAll(/#include\s+"([^"]+)"/g)) add(m[1]);
  } else if (ext === 'rs') {
    for (const m of content.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) add('mod:' + m[1]);
    for (const m of content.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?use\s+((?:crate|super|self)\b[^;]*);/gm)) rustPaths(m[1]).forEach(u => add('use:' + u));
  } else if (['java', 'kt', 'kts', 'scala', 'groovy'].includes(ext)) {
    for (const m of content.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+)/gm)) add(m[1]);
    typeNames(content).forEach(n => add('type:' + n));
  } else if (ext === 'cs' || ext === 'swift') {
    // Neither names the files it uses: only their types
    typeNames(content).forEach(n => add('type:' + n));
  } else if (ext === 'go') {
    for (const m of content.matchAll(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)) add(m[1]);
    for (const m of content.matchAll(/^\s*import\s*\(([^)]*)\)/gm)) {
      for (const q of m[1].matchAll(/^\s*(?:[\w.]+\s+)?"([^"]+)"/gm)) add(q[1]);
    }
  } else if (ext === 'rb') {
    for (const m of content.matchAll(/^\s*require_relative\s*\(?\s*['"]([^'"]+)['"]/gm)) add('./' + m[1]);
    for (const m of content.matchAll(/^\s*require\s*\(?\s*['"]([^'"]+)['"]/gm)) add(m[1]);
  } else if (ext === 'php') {
    for (const m of content.matchAll(/^\s*use\s+(?:function\s+|const\s+)?\\?([\w\\]+)(?:\{([^}]*)\})?/gm)) {
      if (m[2]) m[2].split(',').forEach(n => add(m[1] + n.trim().split(/\s/)[0]));
      else add(m[1]);
    }
    for (const m of content.matchAll(/\b(?:require|include)(?:_once)?\b[^;'"]*['"]([^'"]+\.php)['"]/g)) add('./' + m[1].replace(/^\//, ''));
    typeNames(content).forEach(n => add('type:' + n));
  }
  return [...specs];
}

// "crate::{a::{b, c}, d as e}" is crate::a::b, crate::a::c and crate::d
function rustPaths(use) {
  const out = [];
  const outer = [''];
  let path = '';
  const end = () => { if (path) out.push(outer.at(-1) + path); path = ''; };
  for (const t of use.match(/[\w:]+|[{},]/g) || []) {
    if (t === '{') { outer.push(outer.at(-1) + path); path = ''; }
    else if (t === '}') { end(); if (outer.length > 1) outer.pop(); }
    else if (t === ',') end();
    else path = path || t;   // what follows "as" is only its name here
  }
  end();
  return out;
}

// The capitalised names a file uses, outside its comments and strings
function typeNames(content) {
  const code = content.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, ' ');
  return new Set(code.match(/\b[A-Z]\w+\b/g) || []);
}

// Files by name and by folder, made once per project
const fileIndexes = new WeakMap();
function fileIndex(fileSet) {
  let index = fileIndexes.get(fileSet);
  if (!index) {
    index = { names: new Map(), dirs: new Map() };
    const put = (map, key, p) => (map.has(key) ? map.get(key).push(p) : map.set(key, [p]));
    for (const p of fileSet) {
      const cut = p.lastIndexOf('/');
      put(index.names, p.slice(cut + 1), p);
      put(index.dirs, cut < 0 ? '' : p.slice(0, cut), p);
    }
    fileIndexes.set(fileSet, index);
  }
  return index;
}

// The definitions in a file, as [{ line, kind, name }], for a long file whose
// later part is not sent. shortcut: Python and the JS/TS family only (regexes,
// not a parser; nested JS functions are missed); other languages return [], add
// them here when a long file in one needs it.
export function fileOutline(content, path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  const found = [];
  const add = (i, kind, name) => found.push({ line: i + 1, kind, name });
  const lines = content.split('\n');
  if (ext === 'py') {
    lines.forEach((l, i) => {
      const m = /^\s*(?:async\s+)?(def|class)\s+(\w+)/.exec(l);
      if (m) add(i, m[1], m[2]);
    });
  } else if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx'].includes(ext)) {
    lines.forEach((l, i) => {
      let m = /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(function|class)\s*\*?\s*(\w+)/.exec(l);
      if (m) return add(i, m[1], m[2]);
      m = /^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=]+)?=>/.exec(l);
      if (m) add(i, 'function', m[1]);
    });
  }
  return found;
}

function joinPath(dir, rel) {
  const parts = dir ? dir.split('/') : [];
  for (const p of rel.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.' && p !== '') parts.push(p);
  }
  return parts.join('/');
}

// Map import specifiers to files that exist in the repo tree. `repo`: the
// repository's name, which Go puts in the paths of its own packages.
export function resolveImports(specs, fromPath, fileSet, repo = '') {
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
  const ext = (fromPath.split('.').pop() || '').toLowerCase();
  const found = new Set();
  const tryPaths = (base, suffixes) => {
    for (const s of suffixes) {
      const p = base + s;
      if (fileSet.has(p)) { found.add(p); return true; }
    }
    return false;
  };
  const JS_SUFFIXES = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte',
    '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];

  // The one file whose path ends with these names ("org/shop/Cart.java"),
  // wherever the project keeps its source; several matches are no match
  const bySuffix = (tail) => {
    const hits = (fileIndex(fileSet).names.get(tail.split('/').pop()) || []).filter(p => p === tail || p.endsWith('/' + tail));
    if (hits.length === 1) found.add(hits[0]);
    return hits.length === 1;
  };

  for (const spec of specs) {
    if (spec.startsWith('type:')) {
      // A type is in the file of its name: beside this one (Java and Kotlin
      // import nothing from their own package), or anywhere for C# and Swift
      const file = `${spec.slice(5)}.${ext}`;
      if (!tryPaths(joinPath(dir, file), ['']) && (ext === 'cs' || ext === 'swift')) bySuffix(file);
    } else if (['java', 'kt', 'kts', 'scala', 'groovy'].includes(ext)) {
      // a.b.Cart, or something inside it (a.b.Cart.Item, a static import)
      const names = spec.split('.');
      for (let n = names.length; n >= Math.max(2, names.length - 2); n--) {
        const base = names.slice(0, n).join('/');
        if (['java', 'kt', 'scala', 'groovy'].some(e => bySuffix(`${base}.${e}`))) break;
      }
    } else if (ext === 'go') {
      // "github.com/owner/repo/render" is the folder render/. Only the path
      // of this repository counts: other libraries have a render/ too.
      const names = spec.split('/');
      const at = repo ? names.indexOf(repo) : -1;
      if (at < 1) continue;
      const folder = names.slice(at + 1).filter((n, i) => i || !/^v\d+$/.test(n)).join('/');
      const { dirs } = fileIndex(fileSet);
      const files = (dirs.get(folder) || []).filter(p => p.endsWith('.go') && !p.endsWith('_test.go') && !p.endsWith('/doc.go'));
      // shortcut: a package is a folder, so the file named like it stands for
      // it, else its first three; the names used would tell which it is
      const main = files.find(p => p.split('/').pop() === `${folder.split('/').pop()}.go`);
      (main ? [main] : files.sort().slice(0, 3)).forEach(p => found.add(p));
    } else if (ext === 'rb' && !spec.startsWith('.')) {
      ['lib/', '', 'app/'].some(root => tryPaths(root + spec, ['.rb']));
    } else if (ext === 'rb') {
      tryPaths(joinPath(dir, spec), ['.rb', '']);
    } else if (ext === 'php' && !spec.startsWith('.')) {
      // App\Models\User is app/Models/User.php: the namespace's own start is
      // named in composer.json, so it is dropped until one file fits
      const names = spec.split('\\').filter(Boolean);
      for (let i = 0; i < names.length - 1; i++) if (bySuffix(names.slice(i).join('/') + '.php')) break;
    } else if (spec.startsWith('use:')) {
      const names = spec.slice(4).split('::').filter(Boolean);
      const cut = `/${fromPath}`.lastIndexOf('/src/');
      const crate = cut < 0 ? '' : fromPath.slice(0, cut + 3);
      // A module's children are beside mod.rs, main.rs and lib.rs, else in its own folder
      let base = /(^|\/)(mod|main|lib)\.rs$/.test(fromPath) ? dir : fromPath.replace(/\.rs$/, '');
      while (/^(crate|self|super)$/.test(names[0])) {
        const word = names.shift();
        if (word === 'crate') base = crate;
        if (word === 'super') base = base.includes('/') ? base.slice(0, base.lastIndexOf('/')) : '';
      }
      for (let n = names.length; n > 0; n--) if (tryPaths(joinPath(base, names.slice(0, n).join('/')), ['.rs', '/mod.rs'])) break;
    } else if (ext === 'py') {
      // Relative: leading dots climb packages; absolute: try from root and src/
      const dots = spec.match(/^\.*/)[0].length;
      const mod = spec.slice(dots).replace(/\./g, '/');
      let bases;
      if (dots) {
        let base = dir;
        for (let i = 1; i < dots; i++) base = base.includes('/') ? base.slice(0, base.lastIndexOf('/')) : '';
        bases = [joinPath(base, mod)];
      } else {
        bases = [mod, 'src/' + mod, joinPath(dir, mod)];
      }
      for (const b of bases) if (b && tryPaths(b, ['.py', '/__init__.py'])) break;
    } else if (spec.startsWith('mod:')) {
      const name = spec.slice(4);
      tryPaths(joinPath(dir, name), ['.rs', '/mod.rs']);
    } else if (spec.startsWith('.') || spec.startsWith('/')) {
      const base = spec.startsWith('/') ? spec.slice(1) : joinPath(dir, spec);
      // TypeScript written as ESM imports its own .ts files as "./x.js"
      if (!tryPaths(base, JS_SUFFIXES.concat(['.css', '.scss', '.h', '.hpp'])) && /\.(m|c)?jsx?$/.test(base)) {
        tryPaths(base.replace(/\.(m|c)?js(x?)$/, ''), ['.ts', '.tsx', '.mts', '.cts']);
      }
    } else if (spec.startsWith('@/') || spec.startsWith('~/')) {
      // Common alias for src/
      tryPaths('src/' + spec.slice(2), JS_SUFFIXES);
    } else if (['c', 'h', 'cpp', 'cc', 'hpp'].includes(ext)) {
      tryPaths(joinPath(dir, spec), ['']) || tryPaths(spec, ['']) || tryPaths('include/' + spec, ['']);
    }
  }
  found.delete(fromPath);
  return [...found];
}

// ---- Reading order ----

// A short "start here" list: docs, manifests, then likely entry points.
export function suggestStartFiles(paths, limit = 6) {
  const depth = p => p.split('/').length;
  // Nothing deeper than three levels is ever suggested, and counting is cheap
  const files = paths.filter(p => depth(p) <= 3 && isReadablePath(p));
  const byName = (re, maxDepth = 1) => files.filter(p => depth(p) <= maxDepth && re.test(p.split('/').pop()));

  const picks = [];
  const push = list => list.forEach(p => { if (!picks.includes(p)) picks.push(p); });

  push(byName(/^readme(\.\w+)?$/i).slice(0, 1));
  push(byName(/^(package\.json|pyproject\.toml|cargo\.toml|go\.mod|pom\.xml|build\.gradle(\.kts)?|composer\.json|gemfile|requirements\.txt|setup\.py|manifest\.json)$/i).slice(0, 1));
  push(byName(/^(architecture|contributing|design)\.md$/i, 2).slice(0, 1));

  const entryRe = /^(main|index|app|server|cli|__main__|lib|mod|program|manage|background)\.(py|js|ts|tsx|jsx|go|rs|java|kt|rb|php|cs|swift|dart|mjs)$/i;
  const entries = files
    .filter(p => entryRe.test(p.split('/').pop()) && !isSidePath(p) && !/^config\//i.test(p))
    .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b));
  push(entries.slice(0, 3));

  return picks.slice(0, limit);
}

// ---- Prompts & packing ----

export const READ_MODES = [
  { id: 'explain', label: 'Explain', hint: 'What it does and how it works' },
  { id: 'lines',   label: 'Line by line', hint: 'Walk through the code slowly' },
  { id: 'fit',     label: 'How it fits', hint: 'Its role in the whole repo' },
  { id: 'bugs',    label: 'Find bugs', hint: 'Bugs, risks, edge cases' },
  { id: 'better',  label: 'Improve it', hint: 'Simpler or safer alternatives' },
  { id: 'quiz',    label: 'Quiz me', hint: 'Test your understanding' },
  { id: 'add',     label: 'Just add', hint: 'Attach without a question' }
];

// Asks for references that parseFileRef can read, so the panel can turn
// them into links that open the file at those lines
export const CITE_RULE = 'When you refer to code, cite it as `path/to/file.ext:START-END` in backticks, ' +
  'using the full path from the repository and the line numbers shown in the code.';

// A reading mode is an intent (utils/intents.js) asked about files, with
// the user's edits; '' for "Just add"
export function readingPrompt(mode, { what, repo }, edits = {}) {
  if (!READ_MODES.some(m => m.id === mode && m.id !== 'add')) return '';
  return `I'm reading ${what}${repo ? ` from the ${repo} repository` : ''}. ${intentText(edits, mode)}\n\n${CITE_RULE}`;
}

// Compact tree outline for the pack header: every directory that contains a
// selected file is expanded one level; everything else is summarised.
// `expandAll` opens every directory (the project's file list for a question).
export function outlineTree(paths, selected, maxLines = 120, expandAll = false) {
  const keepDirs = new Set(['']);
  for (const s of expandAll ? paths : selected) {
    const parts = s.split('/');
    for (let i = 1; i < parts.length; i++) keepDirs.add(parts.slice(0, i).join('/'));
  }
  const lines = [];
  const children = new Map();
  for (const p of paths) {
    const parts = p.split('/');
    for (let i = 0; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      const self = parts.slice(0, i + 1).join('/');
      if (!children.has(parent)) children.set(parent, new Map());
      children.get(parent).set(self, i < parts.length - 1);
    }
  }
  const selectedSet = new Set(selected);
  const walk = (dir, depth) => {
    const kids = [...(children.get(dir) || new Map())].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
    for (const [path, isDir] of kids) {
      if (lines.length >= maxLines) return;
      const name = path.split('/').pop();
      const mark = selectedSet.has(path) ? '  ← included' : '';
      lines.push('  '.repeat(depth) + (isDir ? name + '/' : name) + mark);
      if (isDir && keepDirs.has(path)) walk(path, depth + 1);
    }
  };
  walk('', 0);
  if (lines.length >= maxLines) lines.push('  …');
  return lines.join('\n');
}

// A file's content in a Markdown code fence (a longer fence if the content
// itself contains ```). Each line starts with its number in the file
// ("12│ "), so the AI can cite exact lines instead of counting.
export function fencedFile({ path, content, lines }) {
  const fence = content.includes('```') ? '~~~~' : '```';
  const rows = content.replace(/\n$/, '').split('\n');
  const first = lines?.start || 1;
  const width = String(first + rows.length - 1).length;
  const body = rows.map((l, i) => `${String(first + i).padStart(width)}│${l ? ' ' + l : ''}`).join('\n');
  return `${fence}${langFromPath(path)}\n${body}\n${fence}`;
}

// ---- Files the AI asks for ----
// A question on a project's code carries its file list and this rule; an
// answer that ends with NEED lines gets those files sent back, once.

export const NEED_RULE = 'If seeing another file of this project would change your answer (where a function comes from, ' +
  'what calls this code), end your reply with one line per file, `NEED: path/to/file`, using paths from the project files ' +
  'listed (at most 3). I will send them and you can give the full answer. Leave the lines out if you have what you need.';

// The files an answer asks for with NEED lines, as real paths of the
// project (a partial path counts when only one file ends with it). Files
// that may hold secrets and unreadable ones are never sent.
export function neededFiles(text, fileSet, max = 3) {
  const out = [];
  for (const m of String(text || '').matchAll(/^\W*NEED:\s*`?([^`\s]+)`?/gim)) {
    const path = parseFileRef(m[1], fileSet)?.path;
    if (path && !out.includes(path) && !isSecretPath(path) && isReadablePath(path)) out.push(path);
    if (out.length >= max) break;
  }
  return out;
}

export const LINE_NUMBER_NOTE = 'Each line of code starts with its line number and "│"; the numbers are not part of the code.';

// One Markdown document holding several files, so a single chat message (and
// a single attachment) carries them all.
export function buildPack({ owner, repo, ref, files, treePaths = [] }) {
  const name = owner ? `${owner}/${repo}` : repo;   // local folders have no owner
  const head = `# ${name}${ref ? ' @ ' + ref : ''}: ${files.length} file${files.length === 1 ? '' : 's'}\n\n${LINE_NUMBER_NOTE}\n`;
  const map = treePaths.length
    ? `\n## Repository map\n\n\`\`\`\n${outlineTree(treePaths, files.map(f => f.path))}\n\`\`\`\n`
    : '';
  const body = files.map(f => {
    const range = f.lines ? ` (lines ${f.lines.start}-${f.lines.end})` : '';
    return `\n## ${f.path}${range}\n\n${fencedFile(f)}\n`;
  }).join('');
  return head + map + body;
}

// ---- Recent changes & READMEs ----

function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
}

// Parse github.com/<o>/<r>/commits/<ref>.atom (no API quota) into
// [{ sha, title, author, date, url }].
export function parseCommitsAtom(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const pick = re => (e.match(re) || [])[1] || '';
    const url = decodeXml(pick(/<link[^>]*href="([^"]+)"/));
    const sha = (pick(/Commit\/([0-9a-f]{7,40})/) || (url.match(/\/commit\/([0-9a-f]{7,40})/) || [])[1] || '');
    const title = decodeXml(pick(/<title[^>]*>([\s\S]*?)<\/title>/)).trim().split('\n')[0].trim();
    if (!sha || !title) continue;
    out.push({
      sha, title, url,
      author: decodeXml(pick(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/)).trim(),
      date: pick(/<updated>([^<]+)<\/updated>/).trim()
    });
  }
  return out;
}

// Same shape from the REST API's /commits response.
export function commitsFromApi(list) {
  return (Array.isArray(list) ? list : []).map(c => ({
    sha: c.sha,
    title: String(c.commit?.message || '').split('\n')[0],
    author: c.commit?.author?.name || c.author?.login || '',
    date: c.commit?.author?.date || '',
    url: c.html_url || ''
  })).filter(c => c.sha && c.title);
}

export function timeAgo(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  const units = [['y', 31536000], ['mo', 2592000], ['d', 86400], ['h', 3600], ['m', 60]];
  for (const [u, n] of units) if (s >= n) return `${Math.floor(s / n)}${u} ago`;
  return 'just now';
}

// Directories not worth walking in a local folder (huge, generated, or private)
export const LOCAL_SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out',
  '.next', '.nuxt', '.cache', '.parcel-cache', 'coverage', '__pycache__', '.venv', 'venv', 'env',
  '.tox', '.mypy_cache', '.pytest_cache', '.idea', '.vscode', 'target', 'vendor', '.gradle', 'Pods', '.terraform']);

// Files that may hold secrets: never list them from a local folder
export function isSecretPath(path) {
  const name = path.split('/').pop().toLowerCase();
  if (/\.(pem|key|p8|p12|pfx|ppk|der|jks|keystore|kdbx)$/.test(name) || /^id_(rsa|dsa|ecdsa|ed25519)$/.test(name)) return true;
  // A template to copy (.env.example, secrets.sample.yml) holds no secret
  if (/(^|[._-])(example|sample|template|dist)([._-]|$)/.test(name)) return false;
  return /^\.env(rc|\.[\w.-]+)?$/.test(name) || /^[\w.-]+\.env$/.test(name) ||
    /^\.(npmrc|pypirc|netrc|pgpass|htpasswd|git-credentials)$/.test(name) ||
    /\.(tfvars|tfstate)(\.(json|backup))?$/.test(name) ||
    // Settings files that hold passwords, not code named after them (secrets.py)
    /^(credentials|secrets?)$/.test(name) || /^([\w-]+[._-])?(credentials|secrets?)([._-][\w-]+)?\.(json|ya?ml|toml|ini|cfg|conf|properties|xml|csv|txt)$/.test(name) ||
    /^client_secret.*\.json$/.test(name) || /(^|[._-])service[._-]?account.*\.json$/.test(name) ||
    /^application(-[\w-]+)?\.(properties|ya?ml)$/.test(name) ||
    /(^|\/)\.(aws|kube|docker)\/config(\.json)?$/i.test(path);
}
