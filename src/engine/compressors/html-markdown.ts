import type { Options } from '../core/types';
import { cleanPage, MARKER_TAG } from './html-dom';

/** Renders cleaned HTML as Markdown, or as plain text when `plain` is set. */

const BLOCK = new Set([
  ...['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BODY', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL'],
  ...['DT', 'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5'],
  ...['H6', 'HEADER', 'HR', 'LEGEND', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION'],
  ...['SUMMARY', 'TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'TD', 'TH', 'UL'],
]);
const LONG_LINK = 100;
/** Holds a `<br>` while other white space is collapsed. */
const LINE_BREAK = '\u0001';

interface Style {
  plain: boolean;
  /** Longer link addresses are dropped, the link text stays. */
  maxLink: number;
  report?: Options['report'];
}

const tagOf = (node: Node) => node.nodeName.toUpperCase();
const isElement = (node: Node): node is Element => node.nodeType === 1;
const isBlock = (el: Element): boolean =>
  BLOCK.has(tagOf(el)) || [...el.children].some((child) => isBlock(child));

function wrap(text: string, mark: string, style: Style): string {
  const inner = text.trim();
  if (style.plain || !inner) return text;
  const before = /^\s/.test(text) ? ' ' : '';
  const after = /\s$/.test(text) ? ' ' : '';
  return before + mark + inner + mark + after;
}

function link(el: Element, style: Style): string {
  const label = inlineChildren(el, style);
  const href = el.getAttribute('href') ?? '';
  if (style.plain || !label.trim() || !href || /^(?:#$|javascript:|data:)/i.test(href))
    return label;
  if (href.length > style.maxLink) {
    style.report?.('link address', 1);
    return label;
  }
  return '[' + label.trim() + '](' + href + ')';
}

/** Form fields have no Markdown form, so they become a short note. */
function control(el: Element, kind: string, style: Style): string {
  const type = el.getAttribute('type');
  if (type === 'hidden') return '';
  const text =
    (kind === 'button' ? inlineChildren(el, { ...style, plain: true }).trim() : '') ||
    ['aria-label', 'placeholder', 'name', 'value', 'id']
      .map((name) => el.getAttribute(name))
      .find(Boolean) ||
    '';
  const label = type && kind === 'input' && type !== 'text' ? type + ' input' : kind;
  return ' [' + label + (text ? ': ' + text : '') + '] ';
}

function inline(node: Node, style: Style): string {
  if (node.nodeType === 3) return node.nodeValue ?? '';
  if (!isElement(node)) return '';
  switch (tagOf(node)) {
    case MARKER_TAG:
      return ' ' + (node.textContent ?? '') + ' ';
    case 'BR':
      return LINE_BREAK;
    case 'A':
      return link(node, style);
    case 'B':
    case 'STRONG':
      return wrap(inlineChildren(node, style), '**', style);
    case 'I':
    case 'EM':
      return wrap(inlineChildren(node, style), '*', style);
    case 'CODE':
    case 'KBD':
    case 'SAMP':
      return wrap(node.textContent ?? '', '`', style);
    case 'IMG': {
      const alt = node.getAttribute('alt')?.trim();
      return alt ? '[image: ' + alt + ']' : '';
    }
    case 'INPUT':
      return control(node, 'input', style);
    case 'TEXTAREA':
      return control(node, 'text area', style);
    case 'BUTTON':
      return control(node, 'button', style);
    case 'SELECT': {
      const options = [...node.querySelectorAll('option, ' + MARKER_TAG)]
        .map((option) => (option.textContent ?? '').trim())
        .filter(Boolean);
      return (
        control(node, 'select', style).trimEnd().slice(0, -1) +
        (options.length ? ' (' + options.join(', ') + ')' : '') +
        '] '
      );
    }
    default:
      // Blocks inside an inline spot, such as a table cell, must not run together.
      return isBlock(node) ? ' ' + inlineChildren(node, style) + ' ' : inlineChildren(node, style);
  }
}

const inlineChildren = (el: Element, style: Style): string =>
  [...el.childNodes].map((child) => inline(child, style)).join('');

const tidy = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(new RegExp(' ?' + LINE_BREAK + ' ?', 'g'), '\n')
    .trim();

function indentRest(text: string, width: number): string {
  return text.replace(/\n(?=[^\n])/g, '\n' + ' '.repeat(width));
}

function list(el: Element, style: Style): string {
  const ordered = tagOf(el) === 'OL';
  let number = Number(el.getAttribute('start') ?? 1) || 1;
  const items: string[] = [];
  for (const child of el.childNodes) {
    if (!isElement(child)) {
      // Template syntax such as `@for (…) {` sits directly in the list.
      const text = tidy(inline(child, style));
      if (text) items.push(text);
      continue;
    }
    const marker = tagOf(child) === MARKER_TAG;
    const text = marker ? (child.textContent ?? '') : blocks(child, style).join('\n');
    if (!text.trim()) continue;
    const bullet = ordered && !marker ? number++ + '. ' : '- ';
    items.push(bullet + indentRest(text, bullet.length));
  }
  return items.join('\n');
}

function table(el: Element, style: Style): string {
  const rows = [...el.querySelectorAll('tr, ' + MARKER_TAG)]
    .filter((row) => tagOf(row) === 'TR' || !row.closest('tr'))
    .map((row) =>
      tagOf(row) === 'TR'
        ? [...row.children].map((cell) =>
            tidy(inlineChildren(cell, style))
              .replace(/\n/g, ' ')
              .replace(/\|/g, style.plain ? '|' : '\\|'),
          )
        : [tidy(row.textContent ?? '').replace(/\|/g, style.plain ? '|' : '\\|')],
    )
    .filter((cells) => cells.some(Boolean));
  const caption = tidy(el.querySelector('caption')?.textContent ?? '');
  if (!rows.length) return caption;
  const columns = Math.max(...rows.map((cells) => cells.length));
  // A table that only does page layout reads better as text.
  if (style.plain || columns < 2)
    return [caption, ...rows.map((cells) => cells.join(' | '))].filter(Boolean).join('\n');
  const line = (cells: string[]) => '|' + cells.join('|') + '|';
  const [header = [], ...rest] = rows;
  const filled = [...header, ...Array<string>(columns - header.length).fill('')];
  const grid = [line(filled), line(Array<string>(columns).fill('-')), ...rest.map(line)].join('\n');
  return caption ? caption + '\n\n' + grid : grid;
}

function codeBlock(el: Element, style: Style): string {
  const code = (el.textContent ?? '').replace(/^\n+|\s+$/g, '');
  if (style.plain || !code) return code;
  const classes =
    (el.getAttribute('class') ?? '') +
    ' ' +
    (el.querySelector('code')?.getAttribute('class') ?? '');
  const language = /\blang(?:uage)?-([\w+-]+)/.exec(classes)?.[1] ?? '';
  const fence = code.includes('```') ? '````' : '```';
  return fence + language + '\n' + code + '\n' + fence;
}

/** The blocks inside an element. Inline content between blocks becomes a block of its own. */
function blocks(parent: Element, style: Style): string[] {
  const out: string[] = [];
  let run = '';
  const flush = () => {
    const text = tidy(run);
    if (text) out.push(text);
    run = '';
  };
  for (const node of parent.childNodes) {
    if (!isElement(node) || !isBlock(node)) {
      run += inline(node, style);
      continue;
    }
    flush();
    const block = renderBlock(node, style);
    if (block.length) out.push(...block);
  }
  flush();
  return out;
}

function renderBlock(el: Element, style: Style): string[] {
  const tag = tagOf(el);
  const heading = /^H([1-6])$/.exec(tag);
  if (heading) {
    const text = tidy(inlineChildren(el, style)).replace(/\n/g, ' ');
    return text ? [(style.plain ? '' : '#'.repeat(Number(heading[1])) + ' ') + text] : [];
  }
  switch (tag) {
    case 'UL':
    case 'OL':
      return [list(el, style)].filter(Boolean);
    case 'TABLE':
      return [table(el, style)].filter(Boolean);
    case 'PRE':
      return [codeBlock(el, style)].filter(Boolean);
    case 'HR':
      return style.plain ? [] : ['---'];
    case 'BLOCKQUOTE': {
      const text = blocks(el, style).join('\n\n');
      return text ? [style.plain ? text : text.replace(/^/gm, '> ').replace(/^> $/gm, '>')] : [];
    }
    case 'TR':
      return [tidy([...el.children].map((cell) => inlineChildren(cell, style)).join(' | '))];
    default:
      return blocks(el, style);
  }
}

function render(text: string, options: Options, plain: boolean): string {
  const { title, root } = cleanPage(text, options);
  const maxLink = options.bias > 1 ? Infinity : options.bias < 0.75 ? 0 : LONG_LINK;
  const style: Style = { plain, maxLink, report: options.report };
  const body = blocks(root, style);
  const needsTitle = title && !root.querySelector('h1');
  if (needsTitle) body.unshift((plain ? '' : '# ') + title);
  return body
    .reduce((out, block, i) => {
      if (i === 0) return block;
      const tight = /^#{1,6} /.test(body[i - 1]!) || /^#{1,6} /.test(block);
      return out + (tight ? '\n' : '\n\n') + block;
    }, '')
    .trim();
}

export const htmlToMarkdown = (text: string, options: Options) => render(text, options, false);
export const htmlToText = (text: string, options: Options) => render(text, options, true);
