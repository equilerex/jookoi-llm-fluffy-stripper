import { marked, type Token, type Tokens } from 'marked';
import type { Options } from '../core/types';
import { matchesAnyPin, splitLines } from '../core/util';

/**
 * Works on blocks from the `marked` lexer. Every token carries its exact source in `raw`, so
 * whatever a level does not touch is copied, not re-written.
 */

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const COMMENT = /<!--[\s\S]*?-->/g;
const BADGE =
  /shields\.io|badgen\.net|badge\.fury\.io|\/badges?[/.]|codecov\.io|travis-ci|\/workflows\/[^)\s]*\.svg/i;
const KNOWN_TAG =
  /<\/?(?:a|abbr|b|big|br|center|details|div|em|font|h[1-6]|hr|i|img|kbd|li|ol|p|picture|small|source|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|u|ul)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^<>"'])*>/gi;

const LONG_LINK = 100;
const LONG_CODE_LINES = 40;
const LONG_TABLE_ROWS = 15;
const LONG_LIST_ITEMS = 10;
/** Share of a paragraph that Hard may keep besides its first sentence. */
const KEPT_SHARE = 0.5;
/** Words that carry a rule or a problem make a sentence worth keeping. */
const SALIENCE: [RegExp, number][] = [
  [/\b(?:must|never|always|required|do not|don't|cannot|can't|warning|important)\b/i, 3],
  [/\b(?:error|fails?|failed|breaks?|deprecated|default|limit|because)\b/i, 2],
  [/`/, 1],
  [/\d/, 1],
];
const salience = (sentence: string) =>
  SALIENCE.reduce((sum, [pattern, points]) => sum + (pattern.test(sentence) ? points : 0), 0);

export interface MarkdownOptions extends Options {
  keepFrontmatter: boolean;
  keepLinks: boolean;
}

interface Context {
  options: MarkdownOptions;
  /** Collapses long blocks. Normal and Hard. */
  collapse: boolean;
  /** Drops less important sentences and list items. Hard only. */
  condense: boolean;
}

const report = (context: Context, what: string, count = 1) => {
  if (count > 0) context.options.report?.(what, count);
};
const isPinned = (text: string, context: Context) => matchesAnyPin(text, context.options.pins);
/** How many of `count` to show, fewer when the token limit asks for it. */
const scaled = (count: number, context: Context) =>
  Math.max(2, Math.round(count * Math.min(1, context.options.bias)));

// ───────────── inline ─────────────

function cleanImage(token: Tokens.Image, context: Context): string {
  if (BADGE.test(token.href)) {
    report(context, 'badge');
    return '';
  }
  if (!context.collapse || context.options.keepLinks) return token.raw;
  report(context, 'image address');
  return token.text ? '[image: ' + token.text + ']' : '';
}

function cleanLink(token: Tokens.Link, context: Context): string {
  const label = cleanInline(token.tokens, context);
  if (!label.trim()) return '';
  const inner = token.raw.startsWith('[') ? token.raw.replace(token.text, () => label) : token.raw;
  const isBare = token.text === token.href;
  if (isBare || context.options.keepLinks || !context.collapse) return inner;
  if (!context.condense && token.href.length <= LONG_LINK) return inner;
  report(context, 'link address');
  return label;
}

/** Tags that only format, such as `<p align="center">`, go. Their text and images stay. */
function cleanHtmlTags(html: string, context: Context): string {
  const withoutBadges = html.replace(/<img\b[^>]*>/gi, (tag) => {
    if (BADGE.test(tag)) {
      report(context, 'badge');
      return '';
    }
    if (!context.collapse) return tag;
    const alt = /\balt="([^"]*)"/i.exec(tag)?.[1];
    report(context, 'image address');
    return alt ? '[image: ' + alt + ']' : '';
  });
  if (!context.collapse) return withoutBadges;
  report(context, 'HTML tag', withoutBadges.match(KNOWN_TAG)?.length ?? 0);
  return withoutBadges.replace(/<br\s*\/?>/gi, '\n').replace(KNOWN_TAG, '');
}

function cleanHtml(raw: string, context: Context): string {
  report(context, 'comment', raw.match(COMMENT)?.length ?? 0);
  return cleanHtmlTags(raw.replace(COMMENT, ''), context);
}

function cleanInlineToken(token: Token, context: Context): string {
  switch (token.type) {
    case 'image':
      return cleanImage(token as Tokens.Image, context);
    case 'link':
      return cleanLink(token as Tokens.Link, context);
    case 'html':
      return cleanHtml(token.raw, context);
    case 'codespan':
    case 'escape':
      return token.raw;
    default: {
      const children = 'tokens' in token ? token.tokens : undefined;
      return children?.length ? replaceChildren(token.raw, children, context) : token.raw;
    }
  }
}

/** Rebuilds `raw` with its children cleaned. Whatever lies between them (`**`, `> `) is kept. */
function replaceChildren(raw: string, children: Token[], context: Context): string {
  let out = '';
  let cursor = 0;
  for (const child of children) {
    const at = raw.indexOf(child.raw, cursor);
    if (at < 0) return raw;
    out += raw.slice(cursor, at) + cleanInlineToken(child, context);
    cursor = at + child.raw.length;
  }
  return out + raw.slice(cursor);
}

const cleanInline = (tokens: Token[], context: Context): string =>
  tokens.map((token) => cleanInlineToken(token, context)).join('');

// ───────────── blocks ─────────────

/** Sentences of a paragraph. Splits only in plain text, so bold text and links stay whole. */
function sentences(tokens: Token[], context: Context): string[] {
  const out: string[] = [''];
  for (const token of tokens) {
    const text = cleanInlineToken(token, context);
    if (token.type !== 'text') {
      out[out.length - 1] += text;
      continue;
    }
    const [first = '', ...rest] = text.split(/(?<=[.!?][)"']?\s+)(?=\S)/);
    out[out.length - 1] += first;
    out.push(...rest);
  }
  return out.filter((sentence) => sentence.trim());
}

function cleanParagraph(token: Tokens.Paragraph | Tokens.Text, context: Context): string {
  const children = token.tokens;
  if (!children?.length) return token.raw.trimEnd();
  if (!context.condense) return cleanInline(children, context);
  const all = sentences(children, context);
  if (all.length < 2) return all.join('');
  const length = all.join('').length;
  // Halved again when the token limit asks for less than Hard does.
  const allowed = length * KEPT_SHARE * Math.min(1, context.options.bias * 2);
  const keep = new Set(all.flatMap((s, i) => (i === 0 || isPinned(s, context) ? [i] : [])));
  let used = [...keep].reduce((sum, i) => sum + all[i]!.length, 0);
  const ranked = all
    .map((sentence, i) => ({ i, score: salience(sentence), length: sentence.length }))
    .filter(({ i, score }) => score > 0 && !keep.has(i))
    .sort((a, b) => b.score - a.score || a.i - b.i);
  for (const { i, length: size } of ranked) {
    if (used + size > allowed) continue;
    keep.add(i);
    used += size;
  }
  report(context, 'sentence', all.length - keep.size);
  const kept = all.filter((_, i) => keep.has(i)).join('');
  return keep.size < all.length ? kept.trimEnd() + ' […]' : kept;
}

function cleanCode(token: Tokens.Code, context: Context): string {
  const raw = token.raw.replace(/\s+$/, '');
  const lines = splitLines(raw);
  if (!context.collapse || lines.length <= LONG_CODE_LINES) return raw;
  const head = scaled(context.condense ? 12 : 24, context);
  const tail = scaled(context.condense ? 4 : 8, context);
  const middle = lines.slice(head, -tail);
  const pinned = middle.filter((line) => isPinned(line, context));
  report(context, 'code line', middle.length - pinned.length);
  return [
    ...lines.slice(0, head),
    '… ' + (middle.length - pinned.length) + ' lines removed',
    ...pinned,
    ...lines.slice(-tail),
  ].join('\n');
}

const DELIMITERS = { left: ':-', right: '-:', center: ':-:' };

function cleanTable(token: Tokens.Table, context: Context): string {
  const row = (cells: Tokens.TableCell[]) =>
    '|' +
    cells
      .map((cell) =>
        cleanInline(cell.tokens, context)
          .trim()
          .replace(/(?<!\\)\|/g, '\\|'),
      )
      .join('|') +
    '|';
  const delimiter = '|' + token.align.map((a) => (a ? DELIMITERS[a] : '-')).join('|') + '|';
  const cellText = (cells: Tokens.TableCell[]) => cells.map((cell) => cell.text).join(' ');
  let rows = token.rows;
  const footer: string[] = [];
  if (context.collapse && rows.length > LONG_TABLE_ROWS) {
    const show = scaled(context.condense ? 5 : 10, context);
    rows = rows.filter((cells, i) => i < show || isPinned(cellText(cells), context));
    const removed = token.rows.length - rows.length;
    report(context, 'table row', removed);
    footer.push('|… ' + removed + ' more rows|');
  }
  return [row(token.header), delimiter, ...rows.map(row), ...footer].join('\n');
}

function cleanList(token: Tokens.List, context: Context): string {
  let items = token.items;
  let marker = '';
  if (context.condense && items.length > LONG_LIST_ITEMS) {
    const show = scaled(LONG_LIST_ITEMS, context);
    items = items.filter((item, i) => i < show || isPinned(item.text, context));
    const removed = token.items.length - items.length;
    report(context, 'list item', removed);
    marker = removed ? '\n- … ' + removed + ' more' : '';
  }
  return (
    items
      .map((item) => {
        const bullet =
          /^\s*(?:[-*+]|\d+[.)])[ \t]*(?:\[[ xX]\][ \t]+)?/.exec(item.raw)?.[0] ?? '- ';
        const indent = ' '.repeat(/^\s*(?:[-*+]|\d+[.)])[ \t]?/.exec(bullet)?.[0].length ?? 2);
        const body = joinBlocks(
          item.tokens.filter((child) => child.type !== 'checkbox'),
          context,
          true,
        );
        return bullet + splitLines(body).join('\n' + indent);
      })
      .join('\n')
      // Blank lines inside an item carry no indentation.
      .replace(/^[ \t]+$/gm, '') + marker
  );
}

function cleanBlock(token: Token, context: Context): string {
  switch (token.type) {
    case 'space':
      return '';
    case 'code':
      return cleanCode(token as Tokens.Code, context);
    case 'table':
      return cleanTable(token as Tokens.Table, context);
    case 'list':
      return cleanList(token as Tokens.List, context);
    case 'html':
      return cleanHtml(token.raw, context)
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');
    case 'blockquote':
      return splitLines(joinBlocks((token as Tokens.Blockquote).tokens, context))
        .map((line) => ('> ' + line).trimEnd())
        .join('\n');
    case 'heading': {
      const heading = token as Tokens.Heading;
      return '#'.repeat(heading.depth) + ' ' + cleanInline(heading.tokens, context).trim();
    }
    case 'paragraph':
    case 'text':
      return cleanParagraph(token as Tokens.Paragraph, context).trim();
    default:
      return token.raw.trim();
  }
}

/** One blank line between blocks. None next to a heading, where markdown does not need it. */
function joinBlocks(tokens: Token[], context: Context, inItem = false): string {
  let out = '';
  let previous: Token | null = null;
  for (const token of tokens) {
    const block = cleanBlock(token, context);
    if (!block.trim()) continue;
    if (previous) {
      const tight =
        previous.type === 'heading' ||
        (token.type === 'heading' && previous.type !== 'html') ||
        (inItem && token.type === 'list');
      out += tight ? '\n' : '\n\n';
    }
    out += block;
    previous = token;
  }
  return out;
}

function cleanFrontmatter(raw: string, body: string, fields: string, context: Context): string {
  if (!context.collapse || context.options.keepFrontmatter) return raw.trimEnd() + '\n';
  report(context, 'frontmatter block');
  const kept = splitLines(fields).filter((line) => isPinned(line, context));
  const title = /^title:\s*["']?(.+?)["']?\s*$/m.exec(fields)?.[1];
  const heading = title && !/^# \S/m.test(body) ? ['# ' + title] : [];
  return [...heading, ...kept].map((line) => line + '\n').join('');
}

/** Light removes what carries no content, Normal shortens long blocks, Hard drops sentences too. */
export function cleanMarkdown(text: string, options: MarkdownOptions): string {
  const context: Context = { options, collapse: options.bias <= 1, condense: options.bias < 0.75 };
  const source = text.replace(/\r\n/g, '\n').trimStart();
  const match = FRONTMATTER.exec(source);
  const body = match ? source.slice(match[0].length) : source;
  const top = match ? cleanFrontmatter(match[0], body, match[1] ?? '', context) : '';
  return (top + joinBlocks(marked.lexer(body), context)).trim();
}

// ───────────── plain text ─────────────

function plainInline(tokens: Token[]): string {
  return tokens
    .map((token) => {
      if (token.type === 'image') return token['text'] ? '[image: ' + token['text'] + ']' : '';
      if (token.type === 'br') return '\n';
      if (token.type === 'html') return '';
      if ('tokens' in token && token.tokens?.length) return plainInline(token.tokens);
      return 'text' in token ? String(token['text']) : token.raw;
    })
    .join('');
}

function plainBlock(token: Token): string {
  switch (token.type) {
    case 'space':
    case 'hr':
    case 'def':
      return '';
    case 'code':
      return (token as Tokens.Code).text;
    case 'table': {
      const { header, rows } = token as Tokens.Table;
      return [header, ...rows]
        .map((cells) => cells.map((cell) => plainInline(cell.tokens)).join(' | '))
        .join('\n');
    }
    case 'list':
      return (token as Tokens.List).items
        .map((item, i) => {
          const list = token as Tokens.List;
          const bullet = list.ordered ? Number(list.start || 1) + i + '. ' : '- ';
          return bullet + splitLines(plainBlocks(item.tokens, '\n')).join('\n  ');
        })
        .join('\n');
    case 'blockquote':
      return plainBlocks((token as Tokens.Blockquote).tokens);
    case 'html':
      return token.raw.replace(COMMENT, '').replace(KNOWN_TAG, '').trim();
    default:
      return 'tokens' in token && token.tokens ? plainInline(token.tokens) : token.raw.trim();
  }
}

const plainBlocks = (tokens: Token[], separator = '\n\n'): string =>
  tokens.map(plainBlock).filter(Boolean).join(separator);

/** The cleaned document without markup. */
export function markdownToText(text: string, options: MarkdownOptions): string {
  const cleaned = cleanMarkdown(text, options);
  const front = FRONTMATTER.exec(cleaned);
  const body = front ? cleaned.slice(front[0].length) : cleaned;
  return ((front ? front[1] + '\n\n' : '') + plainBlocks(marked.lexer(body))).trim();
}
