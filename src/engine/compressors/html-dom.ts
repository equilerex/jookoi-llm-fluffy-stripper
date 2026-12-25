import type { Options } from '../core/types';
import { matchesAnyPin, truncate } from '../core/util';

/**
 * Parses HTML and removes what the level says. The HTML, Markdown and plain text outputs all
 * render the tree this returns, so they always agree on what was dropped.
 */

/** Stands for something that was removed. Its text says what. */
export const MARKER_TAG = 'FLUFF-MARKER';

const SKIP = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'LINK',
  'META',
  'IFRAME',
  'TEMPLATE',
  'CANVAS',
  'OBJECT',
  'EMBED',
]);
const PAGE_CHROME = new Set(['NAV', 'FOOTER', 'ASIDE']);
/** Text of its own. Four paragraphs in a row are an article, not a repeated row. */
const NEVER_REPEATED = new Set([
  ...['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE', 'BLOCKQUOTE', 'DT', 'DD', 'BR', 'HR'],
  ...['B', 'STRONG', 'I', 'EM', 'CODE', 'SPAN', 'SUB', 'SUP', 'INPUT', 'LABEL'],
  MARKER_TAG,
]);
/** Rows whose children may differ and that still are the same kind of row. */
const ROWS = new Set(['LI', 'TR', 'OPTION', 'A']);

const MIN_RUN = 4;
const SHOWN = 2;
/** Longer items hold content of their own and are not collapsed. */
const MAX_ROW_TEXT = 120;
const MAX_LISTED_TEXT = 200;
const PARAGRAPH_LIMIT = 300;

const textOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

function isHidden(el: Element): boolean {
  return (
    el.hasAttribute('hidden') ||
    el.getAttribute('aria-hidden') === 'true' ||
    /display\s*:\s*none|visibility\s*:\s*hidden/i.test(el.getAttribute('style') ?? '')
  );
}

function createMarker(el: Element, text: string): Element {
  const marker = el.ownerDocument.createElement(MARKER_TAG);
  marker.textContent = text;
  return marker;
}

function parse(text: string): { doc: Document; root: Element } {
  // `<redacted:email>` stands for a hidden secret. Unescaped, the parser reads it as a tag.
  const readable = text.replace(/<(redacted:[\w-]+)>/g, '&lt;$1&gt;');
  const doc = new DOMParser().parseFromString(readable, 'text/html');
  // Outside a table the parser throws away `<tr>` and `<td>`. A template keeps them.
  if (/^(?:\s|<!--[\s\S]*?-->)*<(?:tr|td|th|tbody|thead|tfoot|caption)\b/i.test(text)) {
    const template = doc.createElement('template');
    template.innerHTML = text;
    doc.body.replaceChildren(template.content);
  }
  return { doc, root: doc.body };
}

function removeNoise(root: Element, options: Options, dropChrome: boolean): void {
  const { report, pins } = options;
  for (const el of [...root.querySelectorAll('*')]) {
    if (!root.contains(el)) continue; // inside something already removed
    const tag = el.nodeName.toUpperCase();
    if (SKIP.has(tag)) {
      report?.(tag.toLowerCase(), 1);
      el.remove();
    } else if (isHidden(el) && !matchesAnyPin(textOf(el), pins)) {
      report?.('hidden element', 1);
      el.remove();
    } else if (dropChrome && PAGE_CHROME.has(tag) && !matchesAnyPin(textOf(el), pins)) {
      report?.('navigation block', 1);
      el.remove();
    } else if (tag === 'SVG') {
      const label = (el.getAttribute('aria-label') ?? el.querySelector('title')?.textContent ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      report?.('svg', 1);
      if (label) el.replaceWith(createMarker(el, '[image: ' + label + ']'));
      else el.remove();
    }
  }
}

function signature(el: Element): string {
  const tag = el.nodeName.toUpperCase();
  const children = ROWS.has(tag) ? '' : [...el.children].map((child) => child.nodeName).join();
  return tag + '|' + children;
}

function describeRemoved(items: Element[]): string {
  const texts = items.map(textOf).filter(Boolean);
  const listed = texts.join(', ');
  return (
    '… ' +
    items.length +
    ' more similar' +
    (listed ? ': ' + truncateWords(listed, MAX_LISTED_TEXT) : '')
  );
}

const truncateWords = (text: string, limit: number) =>
  text.length <= limit ? text : text.slice(0, limit).replace(/\S*$/, '').trimEnd() + ' …';

/** Rows such as menu items: the first two stay, the rest become one line that still names them. */
function collapseRepeats(parent: Element, options: Options): void {
  if (parent.nodeName.toUpperCase() === 'PRE') return;
  const children = [...parent.children];
  for (let i = 0; i < children.length;) {
    const first = children[i]!;
    const kind = signature(first);
    let end = i + 1;
    while (
      end < children.length &&
      signature(children[end]!) === kind &&
      !textBetween(children[end]!)
    )
      end++;
    const run = children.slice(i, end);
    const averageText = run.reduce((sum, el) => sum + textOf(el).length, 0) / run.length;
    if (
      run.length >= MIN_RUN &&
      averageText <= MAX_ROW_TEXT &&
      !NEVER_REPEATED.has(first.nodeName.toUpperCase())
    ) {
      const removed = run.slice(SHOWN).filter((el) => !matchesAnyPin(textOf(el), options.pins));
      if (removed.length > 1) {
        const marker = createMarker(first, describeRemoved(removed));
        run.at(-1)!.after(marker);
        removed.forEach((el) => el.remove());
        options.report?.('repeated item', removed.length);
      }
    }
    i = end;
  }
  [...parent.children].forEach((child) => collapseRepeats(child, options));
}

/** Text directly before an element means it is part of a sentence, not a row. */
function textBetween(el: Element): boolean {
  let node = el.previousSibling;
  while (node && node.nodeType !== 1) {
    if (node.nodeType === 3 && node.nodeValue?.trim()) return true;
    node = node.previousSibling;
  }
  return false;
}

function cutLongText(root: Element, limit: number, options: Options): void {
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* text */);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    const parent = node.parentElement;
    if (!parent || parent.closest('pre') || parent.nodeName === MARKER_TAG) continue;
    const value = (node.nodeValue ?? '').replace(/\s+/g, ' ');
    if (value.length <= limit || matchesAnyPin(value, options.pins)) continue;
    node.nodeValue = truncate(value, limit);
    options.report?.('long paragraph (cut)', 1);
  }
}

/** `<span>news</span><span>48</span>` is spaced by CSS. Without styles it would read `news48`. */
function separateNeighbours(root: Element): void {
  for (const el of root.querySelectorAll('span, a, button, label, small, time')) {
    if (el.nextSibling?.nodeType === 1 && !el.closest('pre, code')) el.after(' ');
  }
}

export interface CleanedPage {
  title: string;
  root: Element;
}

export function cleanPage(text: string, options: Options): CleanedPage {
  const { doc, root: body } = parse(text);
  const hard = options.bias < 0.75;
  // The head is never rendered, so what it held is counted here.
  doc.head
    .querySelectorAll('script, style')
    .forEach((el) => options.report?.(el.nodeName.toLowerCase(), 1));
  const main = options.mainOnly ? doc.querySelector('main, [role="main"], article') : null;
  const root = main ?? body;
  removeNoise(root, options, hard || options.mainOnly);
  if (options.bias <= 1) collapseRepeats(root, options);
  separateNeighbours(root);
  const limit = Math.min(
    options.maxLen,
    hard ? Math.round(PARAGRAPH_LIMIT * options.bias * 2) : Infinity,
  );
  if (limit !== Infinity) cutLongText(root, limit, options);
  return { title: (doc.title ?? '').trim(), root };
}
