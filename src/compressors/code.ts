import type { Options } from '../core/types';
import { splitLines } from '../core/util';

interface Range { start: number; end: number; replacement: string }
// Babel nodes are walked generically, so a loose shape is enough here.
interface AstNode { type: string; start: number; end: number; [key: string]: unknown }
const isNode = (v: unknown): v is AstNode => !!v && typeof v === 'object' && typeof (v as AstNode).type === 'string';

const MAX_BODY_LINES = 5;

function calleeNames(node: unknown, found: Set<string>): void {
  if (Array.isArray(node)) { node.forEach((n) => calleeNames(n, found)); return; }
  if (!isNode(node)) return;
  if (node.type === 'CallExpression') {
    const callee = node.callee as AstNode;
    if (callee.type === 'Identifier') found.add(String(callee.name));
    else if (callee.type === 'MemberExpression' && isNode(callee.property) && callee.property.type === 'Identifier') found.add(String(callee.property.name));
  }
  for (const key of Object.keys(node)) if (key !== 'loc') calleeNames(node[key], found);
}

function collectBodies(node: unknown, source: string, ranges: Range[], limit: number): void {
  if (Array.isArray(node)) { node.forEach((n) => collectBodies(n, source, ranges, limit)); return; }
  if (!isNode(node)) return;
  const body = node.body;
  const isFn = /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ClassMethod|ClassPrivateMethod|ObjectMethod)$/.test(node.type);
  if (isFn && isNode(body) && body.type === 'BlockStatement') {
    const text = source.slice(body.start, body.end);
    const lineCount = splitLines(text).length;
    if (lineCount > limit + 2) {
      const calls = new Set<string>();
      calleeNames(body.body, calls);
      const names = [...calls].sort().slice(0, 5);
      const more = calls.size > 5 ? ' +' + (calls.size - 5) + ' more' : '';
      ranges.push({ start: body.start, end: body.end, replacement: '{ /* ' + lineCount + ' lines' + (names.length ? '; calls: ' + names.join(', ') + more : '') + ' */ }' });
      return; // do not descend into an elided body
    }
  }
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'extra') continue;
    collectBodies(node[key], source, ranges, limit);
  }
}

/** JS/TS skeleton: keep imports, signatures and types, replace long function bodies with a summary. */
async function jsSkeleton(text: string, options: Options): Promise<string> {
  const { parse } = await import('@babel/parser');
  const ast = parse(text, { sourceType: 'unambiguous', plugins: ['typescript', 'jsx'], errorRecovery: true }) as unknown as { program: AstNode };
  const ranges: Range[] = [];
  collectBodies(ast.program, text, ranges, Math.max(2, Math.round(MAX_BODY_LINES * options.bias)));
  let out = text;
  for (const r of ranges.sort((a, b) => b.start - a.start)) out = out.slice(0, r.start) + r.replacement + out.slice(r.end);
  return out;
}

/** Python skeleton: keep def/class lines, decorators and the docstring's first line; elide long bodies. */
function pythonSkeleton(text: string, options: Options): string {
  const lines = splitLines(text);
  const limit = Math.max(2, Math.round(MAX_BODY_LINES * options.bias));
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    out.push(line);
    const m = /^(\s*)(?:async\s+)?def\s/.exec(line);
    if (!m) continue;
    let sigEnd = i;
    while (!/:\s*(#.*)?$/.test(lines[sigEnd]) && sigEnd < lines.length - 1) { sigEnd++; out.push(lines[sigEnd]); }
    const indent = m[1].length;
    let end = sigEnd + 1;
    while (end < lines.length && (lines[end].trim() === '' || lines[end].length - lines[end].trimStart().length > indent)) end++;
    const body = lines.slice(sigEnd + 1, end);
    if (body.filter((b) => b.trim()).length > limit) {
      const doc = body.find((b) => b.trim());
      if (doc && /^\s*(?:"""|''')/.test(doc)) out.push(doc.replace(/(?:"""|''')\s*$/, '') + (/(?:"""|''')\s*$/.test(doc) && doc.trim().length > 3 ? '' : ' ...'));
      out.push(' '.repeat(indent + 4) + '# … ' + body.filter((b) => b.trim()).length + ' lines');
      i = end - 1;
    } else {
      i = sigEnd;
    }
  }
  return out.join('\n');
}

export async function codeSkeleton(text: string, options: Options): Promise<string> {
  if (/^\s*(?:def |class |import |from \w+ import|@\w+)/m.test(text) && !/[{};]\s*$/m.test(text)) return pythonSkeleton(text, options);
  try {
    return await jsSkeleton(text, options);
  } catch {
    return text; // unparseable input is returned as-is rather than damaged
  }
}
