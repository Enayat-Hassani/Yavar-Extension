// Reading a web page: what you see on it as Markdown, so headings, lists,
// tables and code reach the AI as what they are. Menus, footers, buttons and
// hidden text are left out.
//
// A classic script (no import/export): the manifest loads it before
// content.js, and the panel puts it into a tab opened before Yavar was
// (getPageText in panel/tab.js). One copy for both.

(function () {
  if (globalThis.YavarPageCore) return;

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'OBJECT', 'NAV', 'FOOTER', 'ASIDE', 'FORM',
    'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'DIALOG', 'AUDIO', 'VIDEO']);
  const SKIP_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search', 'dialog', 'menu', 'toolbar']);
  const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'BODY', 'CENTER', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE',
    'HEADER', 'HGROUP', 'MAIN', 'P', 'SECTION', 'SUMMARY', 'TBODY', 'TD', 'TH', 'TR']);

  function skipped(el, root) {
    if (SKIP.has(el.tagName.toUpperCase()) || el.id?.startsWith?.('yavar-')) return true;
    if (el.getAttribute('aria-hidden') === 'true' || SKIP_ROLES.has(el.getAttribute('role'))) return true;
    // A site's header, not an article's own
    if (el.tagName === 'HEADER' && el !== root && !el.closest('article, main, section')) return true;
    const style = getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden';
  }

  const tidy = (t) => t.replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
  const oneLine = (t) => t.replace(/\s+/g, ' ').trim();

  function toMarkdown(root, { plain = false } = {}) {
    const kids = (el) => [...el.childNodes].map(node).join('');
    const block = (t) => (t.trim() ? `\n\n${t.trim()}\n\n` : '');

    function table(el) {
      const rows = [...el.rows].filter(r => r.closest('table') === el);
      const width = Math.max(0, ...rows.map(r => r.cells.length));
      // Laid out with a table, or a single cell or column: read as text
      if (el.querySelector('table') || /^(presentation|none)$/.test(el.getAttribute('role')) || width < 2 || rows.length < 2) return block(kids(el));
      const cells = rows.map(r => Array.from({ length: width }, (_, i) => (r.cells[i] ? oneLine(kids(r.cells[i])) : '')));
      if (plain) return block(cells.map(r => r.filter(Boolean).join(' | ')).join('\n'));
      const line = (r) => `| ${r.map(c => c.replace(/\|/g, '\\|')).join(' | ')} |`;
      const caption = el.caption ? `${oneLine(el.caption.textContent)}\n\n` : '';
      return block(`${caption}${line(cells[0])}\n| ${cells[0].map(() => '---').join(' | ')} |\n${cells.slice(1).map(line).join('\n')}`);
    }

    function list(el) {
      let n = Number(el.getAttribute('start')) || 1;
      return block([...el.children].filter(li => !skipped(li, root)).map((li) => {
        const mark = el.tagName === 'OL' ? `${n++}. ` : '- ';
        const text = tidyBlocks(node(li)).replace(/\n\n(?=\s*(-|\d+\.) )/g, '\n');
        return text && mark + text.replace(/\n(?=.)/g, '\n' + ' '.repeat(mark.length));
      }).filter(Boolean).join('\n'));
    }

    function node(n) {
      if (n.nodeType === Node.TEXT_NODE) return n.data.replace(/\s+/g, ' ');
      if (n.nodeType !== Node.ELEMENT_NODE || skipped(n, root)) return '';
      const tag = n.tagName.toUpperCase();
      if (tag === 'BR') return '\n';
      if (tag === 'HR') return '\n\n';
      if (tag === 'PRE') {
        // The code alone: not a copy button or a language label beside it
        const inner = n.querySelectorAll('code').length === 1 ? n.querySelector('code') : n;
        const extra = [...inner.querySelectorAll('button')].map(x => x.innerText.trim()).filter(Boolean);
        const code = extra.reduce((t, x) => t.replace(new RegExp(`\\n*${x.replace(/[^\w\s]/g, '\\$&')}\\s*$`), ''), inner.innerText || inner.textContent).replace(/\n+$/, '');
        const lang = /(?:language|lang|highlight-source)-([\w+#-]+)/.exec(`${n.className} ${inner.className} ${n.firstElementChild?.className || ''} ${n.parentElement?.className || ''}`)?.[1] || '';
        const fence = code.includes('```') ? '````' : '```';
        // Kept out of the tidying below, which would close up its lines
        return code.trim() ? `\n\n\u0000${kept.push(plain ? code : `${fence}${lang}\n${code}\n${fence}`) - 1}\u0000\n\n` : '';
      }
      if (tag === 'CODE') return plain ? kids(n) : n.textContent.trim() ? `\`${oneLine(n.textContent)}\`` : '';
      if (tag === 'IMG') {
        const alt = oneLine(n.alt || '');
        return alt && !plain && n.width > 60 ? `[Image: ${alt}]` : '';
      }
      if (tag === 'A') {
        const text = kids(n);
        // A heading's own anchor, and badges
        if (/^\s*[#¶§]\s*$/.test(text) || /^\s*(\[Image: [^\]]*\]\s*)+$/.test(text)) return '';
        // An address the AI could name: not a jump in the page, not a tracking link
        if (plain || !text.trim() || /\n/.test(text.trim()) || !/^https?:/.test(n.href) || n.href.length > 160 || n.getAttribute('href').startsWith('#')) return text;
        return `[${oneLine(text)}](${n.href})`;
      }
      if (/^H[1-6]$/.test(tag)) {
        const text = oneLine(kids(n));
        return block(text && (plain ? text : `${'#'.repeat(Math.max(2, Number(tag[1])))} ${text}`));
      }
      if (tag === 'TABLE') return table(n);
      if (tag === 'UL' || tag === 'OL') return list(n);
      if (tag === 'BLOCKQUOTE') return block(plain ? kids(n) : tidyBlocks(kids(n)).replace(/^/gm, '> '));
      return BLOCK.has(tag) || tag === 'LI' ? block(kids(n)) : kids(n);
    }

    const kept = [];
    const tidyBlocks = (t) => t.split(/\n{2,}/).map(tidyKeep).filter(Boolean).join('\n\n');
    // Indents made by nested lists stay; the page's own runs of spaces go
    const tidyKeep = (t) => t.split('\n').map(l => /^ */.exec(l)[0] + tidy(l)).join('\n').replace(/^\n+|\s+$/g, '').replace(/^ (?=\S)/gm, '');
    return tidyBlocks(node(root)).replace(/^( *)(.*)\u0000(\d+)\u0000/gm, (_, pad, before, i) => pad + before + kept[i].replace(/\n(?=.)/g, '\n' + pad));
  }

  // Where the page's own content is. One article is the page's; several are a
  // list or a discussion, so what holds them all is read.
  function contentRoot() {
    const main = document.querySelector('main, [role="main"]');
    const articles = [...(main || document).querySelectorAll('article')].filter(a => !a.parentElement.closest('article'));
    const size = (el) => (el?.innerText || '').trim().length;
    if (articles.length === 1 && size(articles[0]) >= 200) return articles[0];
    return size(main) >= 200 ? main : document.body;
  }

  // { text, title, url, share } of this page, with its title on the first
  // line. `share`: the percent of it read, 100 unless it is over maxChars.
  function readPage(maxChars = 40000, { plain = false } = {}) {
    const root = contentRoot();
    let text = root ? toMarkdown(root, { plain }) : '';
    if (document.title) text = `# ${document.title}\n\n${text}`;
    const share = text.length > maxChars ? Math.max(1, Math.floor(maxChars / text.length * 100)) : 100;
    if (share < 100) text = text.slice(0, maxChars) + '\n… [truncated]';
    return { text, title: document.title, url: location.href, share };
  }

  globalThis.YavarPageCore = { readPage, toMarkdown };
})();
