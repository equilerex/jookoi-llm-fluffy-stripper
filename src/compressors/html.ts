import type { Options } from '../core/types';
import { truncate } from '../core/util';

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'LINK', 'META', 'IFRAME', 'TEMPLATE', 'CANVAS', 'HEAD', 'OBJECT', 'EMBED', 'PATH']);
/** Page chrome: dropped when the document has no <main>/<article> to extract instead. */
const CHROME = new Set(['NAV', 'FOOTER', 'ASIDE']);
const UNWRAP = new Set(['DIV', 'SPAN', 'FONT']);
const KEEP_EMPTY = new Set(['IMG', 'INPUT']);
const KEEP_EMPTY_IF_ATTRS = new Set(['A', 'BUTTON', 'TEXTAREA', 'SELECT']);
const KEEP_ATTRS = ['id', 'href', 'src', 'alt', 'title', 'aria-label', 'role', 'type', 'name', 'value', 'placeholder', 'for', 'data-testid', 'data-test', 'data-cy', 'disabled', 'checked', 'action', 'method'];
const BLOCK = new Set(['P', 'DIV', 'LI', 'TR', 'UL', 'OL', 'TABLE', 'BR', 'HEADER', 'FOOTER', 'NAV', 'MAIN', 'SECTION', 'ARTICLE', 'FORM', 'PRE', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

interface Item { sig: string; text: string }

function isHidden(el: Element): boolean {
  return el.hasAttribute('hidden')
    || el.getAttribute('aria-hidden') === 'true'
    || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(el.getAttribute('style') ?? '');
}

function attrString(el: Element, o: Options): string {
  let s = '';
  for (const a of KEEP_ATTRS) {
    if (!el.hasAttribute(a)) continue;
    let v = el.getAttribute(a) ?? '';
    if ((a === 'href' || a === 'src') && /^(javascript:|data:)/i.test(v)) continue;
    if (a === 'href' && v === '#') continue;
    v = truncate(v, 80);
    s += v === '' ? ' ' + a : ' ' + a + '="' + v.replace(/"/g, '&quot;') + '"';
  }
  if (o.keepClass && typeof el.className === 'string' && el.className.trim()) {
    s += ' class="' + truncate(el.className.trim().replace(/\s+/g, ' '), 60) + '"';
  }
  return s;
}

function collapseRuns(items: Item[]): Item[] {
  const out: Item[] = [];
  for (let i = 0; i < items.length;) {
    let j = i;
    while (j < items.length && items[j].sig === items[i].sig && items[i].sig !== '#t') j++;
    const run = j - i;
    if (run > 3) {
      out.push(items[i], items[i + 1]);
      const pad = /^\s*/.exec(items[i].text)![0];
      out.push({ sig: '#c', text: pad + '<!-- … ' + (run - 2) + ' more similar -->' });
      i = j;
    } else {
      out.push(items[i]);
      i++;
    }
  }
  return out;
}

function renderNode(node: Node, depth: number, o: Options, dropChrome: boolean): Item[] {
  const pad = '  '.repeat(depth);
  if (node.nodeType === 3) {
    const t = (node.nodeValue ?? '').replace(/\s+/g, ' ').trim();
    return t ? [{ sig: '#t', text: pad + truncate(t, o.maxLen) }] : [];
  }
  if (node.nodeType !== 1) return [];
  const el = node as Element;
  const tag = el.nodeName.toUpperCase();
  if (SKIP.has(tag) || isHidden(el) || (dropChrome && CHROME.has(tag))) return [];
  const name = tag.toLowerCase();
  const attrs = attrString(el, o);
  const unwrap = UNWRAP.has(tag) && attrs === '';
  const childDepth = unwrap ? depth : depth + 1;
  let kids: Item[] = [];
  el.childNodes.forEach((c) => { kids.push(...renderNode(c, childDepth, o, dropChrome)); });
  kids = collapseRuns(kids);
  if (unwrap) return kids;
  const sig = name + '|' + attrs.replace(/="[^"]*"/g, '');
  if (!kids.length) {
    if (KEEP_EMPTY.has(tag) || (attrs && KEEP_EMPTY_IF_ATTRS.has(tag))) return [{ sig, text: pad + '<' + name + attrs + '>' }];
    return [];
  }
  if (kids.length === 1 && kids[0].sig === '#t') {
    return [{ sig, text: pad + '<' + name + attrs + '>' + kids[0].text.trim() + '</' + name + '>' }];
  }
  return [{ sig, text: pad + '<' + name + attrs + '>\n' + kids.map((k) => k.text).join('\n') + '\n' + pad + '</' + name + '>' }];
}

function htmlToText(root: Node, o: Options, dropChrome: boolean): string {
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === 3) { out += (n.nodeValue ?? '').replace(/\s+/g, ' '); return; }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    const tag = el.nodeName.toUpperCase();
    if (SKIP.has(tag) || isHidden(el) || (dropChrome && CHROME.has(tag))) return;
    const block = BLOCK.has(tag);
    if (block) out += '\n';
    if (/^H[1-6]$/.test(tag)) out += '#'.repeat(Number(tag[1])) + ' ';
    if (tag === 'LI') out += '- ';
    el.childNodes.forEach(walk);
    if (tag === 'A') {
      const href = el.getAttribute('href');
      if (href && href !== '#' && !/^javascript:/i.test(href)) out += ' (' + truncate(href, 80) + ')';
    }
    if (tag === 'TD' || tag === 'TH') out += ' | ';
    if (block) out += '\n';
  };
  walk(root);
  const lines = out.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return lines.filter((l, i) => l !== lines[i - 1]).map((l) => truncate(l, o.maxLen)).join('\n');
}

/** Drop indentation and newlines; keep one space only where two text runs would fuse. */
export function minifyMarkup(s: string): string {
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean);
  let out = '';
  lines.forEach((l, i) => {
    if (i > 0 && !out.endsWith('>') && !l.startsWith('<')) out += ' ';
    out += l;
  });
  return out;
}

export function cleanHtml(text: string, o: Options): string {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const title = (doc.title ?? '').trim();
  // Optional main-content heuristic (Headroom uses trafilatura; this is the cheap rule-based version).
  const main = o.mainOnly ? doc.querySelector('main, [role="main"], article') : null;
  const root: Node = main ?? doc.body;
  const dropChrome = o.mainOnly && !main;
  const body = o.textOnly
    ? htmlToText(root, o, dropChrome)
    : collapseRuns(main
      ? renderNode(main, 0, o, dropChrome)
      : Array.from(doc.body.childNodes).flatMap((c) => renderNode(c, 0, o, dropChrome))).map((i) => i.text).join('\n');
  const result = (title ? '<title>' + title + '</title>\n' : '') + body;
  return o.compact && !o.textOnly ? minifyMarkup(result) : result;
}
