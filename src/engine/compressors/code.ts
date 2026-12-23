import type { Options } from '../core/types';
import { dropBlankLines } from '../core/lossless';
import { isLight, matchesAnyPin, splitLines } from '../core/util';

interface Range {
  start: number;
  end: number;
  replacement: string;
}
// Babel nodes are walked generically, so a loose shape is enough here.
interface AstNode {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}
const isNode = (v: unknown): v is AstNode =>
  !!v && typeof v === 'object' && typeof (v as AstNode).type === 'string';

const MAX_BODY_LINES = 5;
const bodyLimit = (options: Options) => Math.max(2, Math.floor(MAX_BODY_LINES * options.bias));

/** What replaces a body: its size, the calls in it, and any line with a keep term. */
function summarise(body: string, calls: string[], options: Options): string {
  const lines = splitLines(body);
  const pinned = lines.slice(1, -1).filter((line) => matchesAnyPin(line, options.pins));
  const more = calls.length > 5 ? ' +' + (calls.length - 5) + ' more' : '';
  const note =
    '/* ' +
    lines.length +
    ' lines' +
    (calls.length ? '; calls: ' + calls.slice(0, 5).join(', ') + more : '') +
    ' */';
  options.report?.('code line', lines.length - pinned.length);
  return pinned.length ? '{ ' + note + '\n' + pinned.join('\n') + '\n}' : '{ ' + note + ' }';
}

function calleeNames(node: unknown, found: Set<string>): void {
  if (Array.isArray(node)) {
    node.forEach((n) => calleeNames(n, found));
    return;
  }
  if (!isNode(node)) return;
  if (node.type === 'CallExpression') {
    const callee = node['callee'] as AstNode;
    if (callee.type === 'Identifier') found.add(String(callee['name']));
    else if (
      callee.type === 'MemberExpression' &&
      isNode(callee['property']) &&
      callee['property'].type === 'Identifier'
    )
      found.add(String(callee['property']['name']));
  }
  for (const key of Object.keys(node)) if (key !== 'loc') calleeNames(node[key], found);
}

function collectBodies(node: unknown, source: string, ranges: Range[], options: Options): void {
  if (Array.isArray(node)) {
    node.forEach((n) => collectBodies(n, source, ranges, options));
    return;
  }
  if (!isNode(node)) return;
  const body = node['body'];
  const isFn =
    /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ClassMethod|ClassPrivateMethod|ObjectMethod)$/.test(
      node.type,
    );
  if (isFn && isNode(body) && body.type === 'BlockStatement') {
    const text = source.slice(body.start, body.end);
    const lineCount = splitLines(text).length;
    if (lineCount > bodyLimit(options) + 2) {
      const calls = new Set<string>();
      calleeNames(body['body'], calls);
      ranges.push({
        start: body.start,
        end: body.end,
        replacement: summarise(text, [...calls].sort(), options),
      });
      return; // do not descend into an elided body
    }
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'extra') continue;
    collectBodies(node[key], source, ranges, options);
  }
}

/** JS/TS skeleton: keep imports, signatures and types, replace long function bodies with a summary. */
async function jsSkeleton(text: string, options: Options): Promise<string> {
  const { parse } = await import('@babel/parser');
  const ast = parse(text, {
    sourceType: 'unambiguous',
    plugins: ['typescript', 'jsx'],
    errorRecovery: true,
  }) as unknown as { program: AstNode };
  const ranges: Range[] = [];
  collectBodies(ast.program, text, ranges, options);
  return replaceRanges(text, ranges);
}

function replaceRanges(text: string, ranges: Range[]): string {
  let out = text;
  for (const r of ranges.sort((a, b) => b.start - a.start))
    out = out.slice(0, r.start) + r.replacement + out.slice(r.end);
  return out;
}

/** Python skeleton: keep def/class lines, decorators and the docstring's first line; elide long bodies. */
function pythonSkeleton(text: string, options: Options): string {
  const lines = splitLines(text);
  const limit = bodyLimit(options);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    out.push(line);
    const m = /^(\s*)(?:async\s+)?def\s/.exec(line);
    if (!m) continue;
    let sigEnd = i;
    while (!/:\s*(#.*)?$/.test(lines[sigEnd]!) && sigEnd < lines.length - 1) {
      sigEnd++;
      out.push(lines[sigEnd]!);
    }
    const indent = (m[1] ?? '').length;
    let end = sigEnd + 1;
    while (
      end < lines.length &&
      (lines[end]!.trim() === '' || lines[end]!.length - lines[end]!.trimStart().length > indent)
    )
      end++;
    const body = lines.slice(sigEnd + 1, end);
    if (body.filter((b) => b.trim()).length > limit) {
      const doc = body.find((b) => b.trim());
      if (doc && /^\s*(?:"""|''')/.test(doc))
        out.push(
          doc.replace(/(?:"""|''')\s*$/, '') +
            (/(?:"""|''')\s*$/.test(doc) && doc.trim().length > 3 ? '' : ' ...'),
        );
      const filled = body.filter((b) => b.trim());
      const pinned = filled.filter((b) => b !== doc && matchesAnyPin(b, options.pins));
      out.push(' '.repeat(indent + 4) + '# … ' + filled.length + ' lines', ...pinned);
      options.report?.('code line', filled.length - pinned.length);
      i = end - 1;
    } else {
      i = sigEnd;
    }
  }
  return out.join('\n');
}

const CONTROL =
  /^\s*(?:\}\s*)?(?:if|else|for|foreach|while|switch|match|loop|try|catch|do|select)\b/;

/** Index after the brace that closes the one at `open`. Skips strings and comments. */
function closingBrace(text: string, open: number): number {
  const token = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])'|`[^`]*`|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[{}]/g;
  token.lastIndex = open;
  let depth = 0;
  for (let match = token.exec(text); match; match = token.exec(text)) {
    if (match[0] === '{') depth++;
    else if (match[0] === '}' && --depth === 0) return token.lastIndex;
  }
  return -1;
}

/** Go, Java, C#, Rust and similar: a line with `(…)` that ends in `{` starts a function body. */
function braceSkeleton(text: string, options: Options): string {
  const ranges: Range[] = [];
  let skipTo = 0;
  for (const match of text.matchAll(/^.*\).*\{[ \t]*\r?$/gm)) {
    if (match.index < skipTo || CONTROL.test(match[0])) continue;
    const start = match.index + match[0].lastIndexOf('{');
    const end = closingBrace(text, start);
    if (end < 0) continue;
    const body = text.slice(start, end);
    if (splitLines(body).length <= bodyLimit(options) + 2) continue;
    ranges.push({ start, end, replacement: summarise(body, [], options) });
    skipTo = end;
  }
  return replaceRanges(text, ranges);
}

const PYTHON = /^\s*(?:def |class |import |from \w+ import|@\w+)/m;

async function skeleton(text: string, options: Options): Promise<string> {
  if (PYTHON.test(text) && !/[{};]\s*$/m.test(text)) return pythonSkeleton(text, options);
  try {
    return await jsSkeleton(text, options);
  } catch {
    return braceSkeleton(text, options); // not JavaScript or TypeScript
  }
}

/** Light keeps all code. Normal and Hard replace function bodies, Hard also the short ones. */
export async function codeSkeleton(text: string, options: Options): Promise<string> {
  const outline = isLight(options.bias) ? text : await skeleton(text, options);
  const tidy = dropBlankLines(outline);
  if (tidy.count) options.report?.('blank line', tidy.count);
  return tidy.text;
}
