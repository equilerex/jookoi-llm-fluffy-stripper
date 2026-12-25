import type { Options } from '../core/types';
import { truncate } from '../core/util';
import { cleanPage, MARKER_TAG } from './html-dom';

const UNWRAP = new Set(['DIV', 'SPAN', 'FONT']);
const KEEP_EMPTY = new Set(['IMG', 'INPUT']);
const KEEP_EMPTY_IF_ATTRS = new Set(['A', 'BUTTON', 'TEXTAREA', 'SELECT']);
const KEEP_ATTRS = [
  ...['id', 'href', 'src', 'alt', 'title', 'aria-label', 'role', 'type', 'name', 'value'],
  ...['placeholder', 'for', 'data-testid', 'data-test', 'data-cy', 'disabled', 'checked'],
  ...['action', 'method'],
];
const LONG_ATTRIBUTE = 80;
const LONG_CLASS = 60;

function attributes(el: Element, options: Options): string {
  const limit = options.bias > 1 ? Infinity : LONG_ATTRIBUTE;
  let out = '';
  let kept = 0;
  for (const name of KEEP_ATTRS) {
    const value = el.getAttribute(name);
    if (value === null) continue;
    if ((name === 'href' || name === 'src') && /^(?:javascript:|data:)/i.test(value)) continue;
    if (name === 'href' && value === '#') continue;
    kept++;
    out +=
      value === '' ? ' ' + name : ` ${name}="${truncate(value, limit).replace(/"/g, '&quot;')}"`;
  }
  const classes = (el.getAttribute('class') ?? '').trim().replace(/\s+/g, ' ');
  if (options.keepClass && classes) {
    kept++;
    out += ` class="${truncate(classes, LONG_CLASS)}"`;
  }
  if (el.attributes.length > kept) options.report?.('attribute', el.attributes.length - kept);
  return out;
}

type Piece = { inline: true; text: string } | { inline: false; lines: string[] };

const INLINE = new Set([
  ...['A', 'ABBR', 'B', 'BUTTON', 'CITE', 'CODE', 'DEL', 'EM', 'I', 'IMG', 'INPUT', 'INS', 'KBD'],
  ...['LABEL', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U'],
  ...['BR', 'VAR'],
]);
/** Elements this short go on one line, such as a table row or a menu item. */
const ONE_LINE = 120;

const isMarkup = (text: string) => /^\s*<[^!]/.test(text);

/** Joins neighbouring inline pieces into lines and keeps blocks apart. */
function toLines(pieces: Piece[]): string[] {
  const out: string[] = [];
  let run = '';
  const flush = () => {
    const text = run.replace(/\s+/g, ' ').trim();
    if (text) out.push(text);
    run = '';
  };
  for (const piece of pieces) {
    if (piece.inline) run += piece.text;
    else {
      flush();
      out.push(...piece.lines);
    }
  }
  flush();
  return out;
}

function renderNode(node: Node, options: Options): Piece[] {
  if (node.nodeType === 3) return [{ inline: true, text: node.nodeValue ?? '' }];
  if (node.nodeType !== 1) return [];
  const el = node as Element;
  const tag = el.nodeName.toUpperCase();
  if (tag === MARKER_TAG) {
    const text = el.textContent ?? '';
    return [{ inline: false, lines: [text.startsWith('[') ? text : '<!-- ' + text + ' -->'] }];
  }
  const name = tag.toLowerCase();
  const attrs = attributes(el, options);
  const open = '<' + name + attrs + '>';
  const close = '</' + name + '>';
  if (tag === 'PRE')
    return [{ inline: false, lines: (open + (el.textContent ?? '') + close).split('\n') }];
  if (tag === 'BR') return [{ inline: true, text: '<br>' }];

  const children = [...el.childNodes].flatMap((child) => renderNode(child, options));
  if (UNWRAP.has(tag) && attrs === '') {
    // A span is part of its sentence. A div ends the line before and after it.
    return tag === 'DIV' ? [{ inline: false, lines: toLines(children) }] : children;
  }
  if (children.every((piece) => piece.inline)) {
    const text = children.map((piece) => (piece.inline ? piece.text : '')).join('');
    if (!text.trim()) {
      const keep = KEEP_EMPTY.has(tag) || (attrs && KEEP_EMPTY_IF_ATTRS.has(tag));
      if (!keep) return [{ inline: true, text: text && ' ' }];
      return [{ inline: true, text: KEEP_EMPTY.has(tag) ? open : open + close }];
    }
    if (INLINE.has(tag)) return [{ inline: true, text: open + text + close }];
    return [{ inline: false, lines: [open + text.replace(/\s+/g, ' ').trim() + close] }];
  }
  const lines = toLines(children);
  if (!lines.length) return [];
  const joined = lines.join('');
  const fitsOneLine =
    joined.length <= ONE_LINE && lines.every((line) => isMarkup(line)) && !/<pre\b/.test(joined);
  if (fitsOneLine) return [{ inline: false, lines: [open + joined + close] }];
  const preformatted = lines.some((line) => line.includes('<pre'));
  const indented = preformatted ? lines : lines.map((line) => ' ' + line);
  return [{ inline: false, lines: [open, ...indented, close] }];
}

/** Drop indentation and newlines. One space stays where two text runs would fuse. */
export function minifyMarkup(markup: string): string {
  const lines = markup
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  let out = '';
  lines.forEach((line, i) => {
    if (i > 0 && !out.endsWith('>') && !line.startsWith('<')) out += ' ';
    out += line;
  });
  return out;
}

export function cleanHtml(text: string, options: Options): string {
  const { title, root } = cleanPage(text, options);
  const nodes = root.nodeName === 'BODY' ? [...root.childNodes] : [root];
  const body = toLines(nodes.flatMap((node) => renderNode(node, options))).join('\n');
  const result = (title ? '<title>' + title + '</title>\n' : '') + body;
  // Minifying would join the lines of preformatted text.
  return options.compact && !/<pre\b/.test(result) ? minifyMarkup(result) : result;
}
