import type { Options } from '../core/types';
import { parseTable } from '../compressors/tabular';
import { splitLines } from '../core/util';

/**
 * "Anything -> interface". Picks the input format, turns data into a merged structural description
 * (unions, optional fields, enums from low-cardinality strings) or reads declarations from source
 * code, and prints TypeScript interfaces.
 */

type Json = unknown;
type JsonObject = Record<string, unknown>;

// ───────────── structural inference ─────────────

interface Desc {
  prims: Set<string>;
  strings: Map<string, number> | null;
  stringCount: number;
  obj: { n: number; props: Map<string, { d: Desc; c: number }> } | null;
  arr: Desc | null;
}

const emptyDesc = (): Desc => ({
  prims: new Set(),
  strings: null,
  stringCount: 0,
  obj: null,
  arr: null,
});

function describe(v: Json): Desc {
  const d = emptyDesc();
  if (v === null) d.prims.add('null');
  else if (Array.isArray(v)) {
    let element: Desc | null = null;
    for (const x of v) element = element ? merge(element, describe(x)) : describe(x);
    d.arr = element ?? emptyDesc();
  } else if (typeof v === 'object') {
    d.obj = { n: 1, props: new Map() };
    for (const [k, val] of Object.entries(v as JsonObject))
      d.obj.props.set(k, { d: describe(val), c: 1 });
  } else if (typeof v === 'string') {
    d.prims.add('string');
    d.strings = new Map([[v, 1]]);
    d.stringCount = 1;
  } else
    d.prims.add(typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'unknown');
  return d;
}

function merge(a: Desc, b: Desc): Desc {
  const out = emptyDesc();
  a.prims.forEach((p) => out.prims.add(p));
  b.prims.forEach((p) => out.prims.add(p));
  if (a.strings || b.strings) {
    out.strings = new Map(a.strings ?? []);
    for (const [k, c] of b.strings ?? []) out.strings.set(k, (out.strings.get(k) ?? 0) + c);
    out.stringCount = a.stringCount + b.stringCount;
    if (out.strings.size > 8) out.strings = new Map([...out.strings].slice(0, 9));
  }
  if (a.obj && b.obj) {
    const props = new Map<string, { d: Desc; c: number }>();
    for (const key of new Set([...a.obj.props.keys(), ...b.obj.props.keys()])) {
      const pa = a.obj.props.get(key);
      const pb = b.obj.props.get(key);
      props.set(key, pa && pb ? { d: merge(pa.d, pb.d), c: pa.c + pb.c } : (pa ?? pb)!);
    }
    out.obj = { n: a.obj.n + b.obj.n, props };
  } else out.obj = a.obj ?? b.obj;
  out.arr = a.arr && b.arr ? merge(a.arr, b.arr) : (a.arr ?? b.arr);
  return out;
}

const pascal = (s: string) =>
  s
    .replace(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, c: string) => c.toUpperCase())
    .replace(/[^A-Za-z0-9]/g, '') || 'Item';
const singular = (s: string) =>
  /ies$/.test(s) ? s.slice(0, -3) + 'y' : /(?:ss|us)$/.test(s) ? s : s.replace(/s$/, '');
const safeKey = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));

class Emitter {
  defs: { name: string; text: string }[] = [];
  private byBody = new Map<string, string>();
  private names = new Set<string>();
  constructor(private compact: boolean) {}

  private uniqueName(base: string): string {
    let name = base;
    for (let i = 2; this.names.has(name); i++) name = base + i;
    this.names.add(name);
    return name;
  }

  type(d: Desc, hint: string): string {
    const parts: string[] = [];
    for (const p of d.prims) {
      if (
        p === 'string' &&
        d.strings &&
        d.strings.size <= 5 &&
        d.stringCount >= 5 &&
        d.strings.size <= d.stringCount / 2
      ) {
        parts.push([...d.strings.keys()].map((s) => JSON.stringify(s)).join(' | '));
      } else parts.push(p);
    }
    if (d.obj) parts.push(this.object(d.obj, hint));
    if (d.arr) {
      const el = this.type(d.arr, singular(hint));
      parts.push(el.includes(' | ') || el.includes('{') ? 'Array<' + el + '>' : el + '[]');
    }
    return parts.length ? parts.join(' | ') : 'unknown';
  }

  private object(o: NonNullable<Desc['obj']>, hint: string): string {
    const nl = this.compact ? '' : '\n';
    const pad = this.compact ? '' : '  ';
    const members = [...o.props].map(
      ([k, p]) =>
        pad +
        safeKey(k) +
        (p.c < o.n ? '?' : '') +
        (this.compact ? ':' : ': ') +
        this.type(p.d, pascal(k)) +
        ';',
    );
    const body = members.length ? '{' + nl + members.join(nl) + nl + '}' : '{}';
    const existing = this.byBody.get(body);
    if (existing) return existing;
    const name = this.uniqueName(pascal(hint));
    this.byBody.set(body, name);
    this.defs.push({ name, text: 'interface ' + name + (this.compact ? '' : ' ') + body });
    return name;
  }

  render(root: Desc, rootName: string): string {
    const expr = this.type(root, rootName);
    const rootIsInterface = this.defs.some((d) => d.name === expr);
    const defs = this.defs.map((d) => d.text);
    // The root interface was created last; list it first.
    if (rootIsInterface) defs.unshift(defs.pop()!);
    else defs.unshift('type ' + rootName + (this.compact ? '=' : ' = ') + expr + ';');
    return defs.join(this.compact ? '' : '\n\n');
  }
}

export function interfacesFromValue(value: Json, compact: boolean, rootName = 'Root'): string {
  return new Emitter(compact).render(describe(value), rootName);
}

// ───────────── input readers ─────────────

interface AstNode {
  type: string;
  start: number;
  end: number;
  [k: string]: unknown;
}
const isNode = (v: unknown): v is AstNode =>
  !!v && typeof v === 'object' && typeof (v as AstNode).type === 'string';

/** JS object literal -> value, without eval. Unknown expressions become null. */
function astToValue(n: unknown): Json {
  if (!isNode(n)) return null;
  switch (n.type) {
    case 'ObjectExpression': {
      const out: JsonObject = {};
      for (const p of n['properties'] as AstNode[]) {
        if (p.type !== 'ObjectProperty') continue;
        const key = p['key'] as AstNode;
        const name =
          key.type === 'Identifier'
            ? String(key['name'])
            : String((key as { value?: unknown }).value);
        out[name] = astToValue(p['value']);
      }
      return out;
    }
    case 'ArrayExpression':
      return (n['elements'] as unknown[]).map(astToValue);
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
      return n['value'] as Json;
    case 'NullLiteral':
      return null;
    case 'TemplateLiteral':
      return (n['quasis'] as { value: { cooked: string } }[])[0]?.value.cooked ?? '';
    case 'UnaryExpression':
      return n['operator'] === '-' ? -(astToValue(n['argument']) as number) : null;
    default:
      return null;
  }
}

async function parseJsLiteral(text: string): Promise<Json> {
  const { parseExpression } = await import('@babel/parser');
  return astToValue(parseExpression(text.trim()));
}

function parseNdjson(text: string): Json[] | null {
  const lines = splitLines(text).filter((l) => l.trim());
  if (lines.length < 2) return null;
  try {
    return lines.map((l) => JSON.parse(l));
  } catch {
    return null;
  }
}

function xmlToValue(el: Element): Json {
  const obj: JsonObject = {};
  for (const a of Array.from(el.attributes)) obj['@' + a.name] = a.value;
  const children = Array.from(el.children);
  const text = Array.from(el.childNodes)
    .filter((n) => n.nodeType === 3)
    .map((n) => n.nodeValue ?? '')
    .join('')
    .trim();
  if (!children.length && !el.attributes.length) return text;
  if (text) obj['#text'] = text;
  const groups = new Map<string, Json[]>();
  children.forEach((c) =>
    groups.set(c.nodeName, [...(groups.get(c.nodeName) ?? []), xmlToValue(c)]),
  );
  groups.forEach((vals, name) => {
    obj[name] = vals.length > 1 ? vals : (vals[0] ?? null);
  });
  return obj;
}

function htmlOutline(text: string): string {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const out: string[] = [];
  const label = (el: Element) =>
    el.tagName.toLowerCase() +
    (el.id ? '#' + el.id : '') +
    (typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.')
      : '') +
    (el.getAttribute('role') ? '[role=' + el.getAttribute('role') + ']' : '');
  const walk = (el: Element, depth: number) => {
    if (depth > 8 || /^(?:script|style|svg|noscript|meta|link)$/i.test(el.tagName)) return;
    const kids = Array.from(el.children);
    for (let i = 0; i < kids.length;) {
      let j = i;
      while (j < kids.length && label(kids[j]!) === label(kids[i]!)) j++;
      const kid = kids[i]!;
      const text = kid.children.length ? '' : (kid.textContent ?? '').trim().slice(0, 40);
      out.push(
        '  '.repeat(depth) +
          label(kid) +
          (j - i > 1 ? ' ×' + (j - i) : '') +
          (text ? ' "' + text + '"' : ''),
      );
      walk(kid, depth + 1);
      i = j;
    }
  };
  walk(doc.body, 0);
  return out.join('\n');
}

// ───────────── source-code readers ─────────────

function mapType(raw: string): string {
  const t = raw.trim().replace(/\s+/g, ' ');
  if (/^\*(.+)$/.test(t)) return mapType(t.slice(1)) + ' | null';
  const generic = /^([\w.]+)<(.+)>$/.exec(t) ?? /^([A-Za-z][\w.]*)\[(.+)\]$/.exec(t);
  if (generic) {
    const outer = generic[1] ?? '';
    const inner = generic[2] ?? '';
    if (
      /^(?:List|Array|Set|Iterable|IEnumerable|ICollection|IList|Vec|HashSet|Sequence|Collection|ArrayList)$/i.test(
        outer,
      )
    )
      return wrapArray(mapType(inner));
    if (/^(?:Optional|Option|Nullable)$/.test(outer)) return mapType(inner) + ' | null';
    if (/^(?:Dict|Map|HashMap|BTreeMap|Mapping|Dictionary|IDictionary)$/i.test(outer)) {
      const [k, v] = splitTopLevel(inner);
      return 'Record<' + mapType(k ?? 'unknown') + ', ' + mapType(v ?? 'unknown') + '>';
    }
    return outer + '<' + splitTopLevel(inner).map(mapType).join(', ') + '>';
  }
  if (t.endsWith('[]')) return wrapArray(mapType(t.slice(0, -2)));
  if (t.startsWith('[]')) return wrapArray(mapType(t.slice(2)));
  if (t.endsWith('?')) return mapType(t.slice(0, -1)) + ' | null';
  const map: Record<string, string> = {
    str: 'string',
    string: 'string',
    String: 'string',
    '&str': 'string',
    char: 'string',
    uuid: 'string',
    UUID: 'string',
    Guid: 'string',
    Date: 'string',
    DateTime: 'string',
    datetime: 'string',
    'time.Time': 'string',
    LocalDate: 'string',
    LocalDateTime: 'string',
    ID: 'string',
    int: 'number',
    Int: 'number',
    float: 'number',
    Float: 'number',
    double: 'number',
    Double: 'number',
    long: 'number',
    Long: 'number',
    short: 'number',
    decimal: 'number',
    Integer: 'number',
    number: 'number',
    i8: 'number',
    i16: 'number',
    i32: 'number',
    i64: 'number',
    u8: 'number',
    u16: 'number',
    u32: 'number',
    u64: 'number',
    f32: 'number',
    f64: 'number',
    usize: 'number',
    int8: 'number',
    int16: 'number',
    int32: 'number',
    int64: 'number',
    uint: 'number',
    uint8: 'number',
    uint16: 'number',
    uint32: 'number',
    uint64: 'number',
    float32: 'number',
    float64: 'number',
    bool: 'boolean',
    boolean: 'boolean',
    Boolean: 'boolean',
    Any: 'any',
    any: 'any',
    object: 'unknown',
    Object: 'unknown',
    'interface{}': 'unknown',
    None: 'null',
    void: 'void',
  };
  return map[t] ?? t;
}

const wrapArray = (t: string) => (t.includes(' | ') ? 'Array<' + t + '>' : t + '[]');

function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '<' || ch === '[' || ch === '(') depth++;
    if (ch === '>' || ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

interface Member {
  name: string;
  type: string;
  optional: boolean;
}
const emitInterface = (name: string, members: Member[], extendsName?: string) =>
  'interface ' +
  name +
  (extendsName ? ' extends ' + extendsName : '') +
  ' {\n' +
  members
    .map((m) => '  ' + safeKey(m['name']) + (m.optional ? '?' : '') + ': ' + m.type + ';')
    .join('\n') +
  '\n}';

function pythonClasses(text: string): string | null {
  const lines = splitLines(text);
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^class\s+(\w+)(?:\(([^)]*)\))?\s*:/.exec(lines[i]!);
    if (!m) continue;
    const members: Member[] = [];
    const enumValues: string[] = [];
    const isEnum = /Enum/.test(m[2] ?? '');
    for (i = i + 1; i < lines.length && (/^\s+/.test(lines[i]!) || !lines[i]!.trim()); i++) {
      const f = /^\s{1,8}(\w+)\s*:\s*([^=#]+?)(?:\s*=\s*(.+?))?\s*(?:#.*)?$/.exec(lines[i]!);
      if (f && !isEnum)
        members.push({
          name: f[1] ?? '',
          type: mapType((f[2] ?? '').replace(/^Optional\[(.+)\]$/, '$1 | None')).replace(
            /\bNone\b/g,
            'null',
          ),
          optional: f[3] !== undefined,
        });
      const e = /^\s{1,8}([A-Z_]\w*)\s*=\s*(['"]?[\w.-]+['"]?)/.exec(lines[i]!);
      if (e && isEnum)
        enumValues.push(
          (e[2] ?? '').startsWith('"') || (e[2] ?? '').startsWith("'")
            ? JSON.stringify((e[2] ?? '').slice(1, -1))
            : (e[2] ?? ''),
        );
    }
    i--;
    const base = (m[2] ?? '')
      .split(',')
      .map((s) => s.trim())
      .find(
        (b) =>
          b &&
          !/^(?:BaseModel|Enum|str|int|object|TypedDict|NamedTuple|Generic.*|ABC|IntEnum|StrEnum)$/.test(
            b,
          ),
      );
    if (isEnum && enumValues.length)
      out.push('type ' + (m[1] ?? '') + ' = ' + enumValues.join(' | ') + ';');
    else if (members.length) out.push(emitInterface(m[1] ?? '', members, base));
  }
  return out.length ? out.join('\n\n') : null;
}

function goStructs(text: string): string | null {
  const out: string[] = [];
  const re = /type\s+(\w+)\s+struct\s*\{([^}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const members: Member[] = [];
    for (const line of splitLines(m[2] ?? '')) {
      const f = /^\s*(\w+)\s+([\w.*[\]{}]+)\s*(?:`([^`]*)`)?/.exec(line);
      if (!f) continue;
      const tag = /json:"([^",]*)(,[^"]*)?"/.exec(f[3] ?? '');
      if (tag && tag[1] === '-') continue;
      members.push({
        name: tag?.[1] || (f[1] ?? ''),
        type: mapType(f[2] ?? ''),
        optional: !!tag?.[2]?.includes('omitempty'),
      });
    }
    if (members.length) out.push(emitInterface(m[1] ?? '', members));
  }
  return out.length ? out.join('\n\n') : null;
}

function rustStructs(text: string): string | null {
  const out: string[] = [];
  const re = /struct\s+(\w+)\s*(?:<[^>]*>)?\s*\{([^}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const members: Member[] = [];
    for (const line of splitLines(m[2] ?? '')) {
      const f = /^\s*(?:pub(?:\([^)]*\))?\s+)?(\w+)\s*:\s*(.+?),?\s*$/.exec(line);
      if (f)
        members.push({
          name: f[1] ?? '',
          type: mapType(f[2] ?? ''),
          optional: /^Option</.test(f[2] ?? ''),
        });
    }
    if (members.length) out.push(emitInterface(m[1] ?? '', members));
  }
  return out.length ? out.join('\n\n') : null;
}

function javaCsharpClasses(text: string): string | null {
  const out: string[] = [];
  const re =
    /(?:class|record|struct|interface)\s+(\w+)(?:<[^>]*>)?(?:\s*(?::|extends|implements)\s*[\w<>,.\s]+?)?\s*\{/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const start = m.index + (m[0] ?? '').length;
    let depth = 1;
    let end = start;
    while (end < text.length && depth) {
      if (text[end] === '{') depth++;
      if (text[end] === '}') depth--;
      end++;
    }
    const body = text.slice(start, end - 1);
    const members: Member[] = [];
    for (const line of splitLines(body)) {
      const prop =
        /^\s*(?:public|private|protected|internal)?\s*(?:static\s+|final\s+|readonly\s+|virtual\s+|override\s+)*([\w<>,[\]?.\s]+?)\s+(\w+)\s*\{\s*get;/.exec(
          line,
        );
      const field =
        /^\s*(?:public|private|protected)\s+(?:static\s+|final\s+|readonly\s+)*([\w<>,[\]?.\s]+?)\s+(\w+)\s*(?:=[^;]*)?;/.exec(
          line,
        );
      const hit = prop ?? field;
      if (hit && !/\(/.test(line.split('{')[0] ?? ''))
        members.push({ name: hit[2] ?? '', type: mapType(hit[1] ?? ''), optional: false });
    }
    if (members.length) out.push(emitInterface(m[1] ?? '', members));
  }
  return out.length ? out.join('\n\n') : null;
}

function graphqlTypes(text: string): string | null {
  const out: string[] = [];
  const enumRe = /enum\s+(\w+)\s*\{([^}]*)\}/g;
  for (let m = enumRe.exec(text); m; m = enumRe.exec(text)) {
    const values = (m[2] ?? '').split(/\s+/).filter((v) => /^\w+$/.test(v));
    if (values.length)
      out.push(
        'type ' + (m[1] ?? '') + ' = ' + values.map((v) => JSON.stringify(v)).join(' | ') + ';',
      );
  }
  const re = /(?:type|input|interface)\s+(\w+)(?:\s+implements\s+[\w&\s]+)?\s*\{([^}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const members: Member[] = [];
    for (const line of splitLines(m[2] ?? '')) {
      const f = /^\s*(\w+)\s*(?:\([^)]*\))?\s*:\s*([\w[\]!]+)/.exec(line);
      if (!f) continue;
      const required = (f[2] ?? '').endsWith('!');
      const base = (f[2] ?? '').replace(/!$/, '');
      const gqlType = (t: string): string =>
        t.startsWith('[') ? wrapArray(gqlType(t.slice(1, -1).replace(/!$/, ''))) : mapType(t);
      members.push({
        name: f[1] ?? '',
        type: gqlType(base) + (required ? '' : ' | null'),
        optional: !required,
      });
    }
    if (members.length) out.push(emitInterface(m[1] ?? '', members));
  }
  return out.length ? out.join('\n\n') : null;
}

function sqlTables(text: string): string | null {
  const out: string[] = [];
  const re =
    /create\s+table\s+(?:if\s+not\s+exists\s+)?[`"[]?([\w.]+)[`"\]]?\s*\(([\s\S]*?)\)\s*(?:engine|;|$)/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const members: Member[] = [];
    for (const line of splitTopLevel(m[2] ?? '')) {
      const f = /^\s*[`"[]?(\w+)[`"\]]?\s+([a-z]+)/i.exec(line);
      if (!f || /^(?:primary|foreign|unique|constraint|key|index|check)$/i.test(f[1] ?? ''))
        continue;
      const t = (f[2] ?? '').toLowerCase();
      const type = /int|numeric|decimal|float|double|real|serial|money/.test(t)
        ? 'number'
        : /bool|bit/.test(t)
          ? 'boolean'
          : /json/.test(t)
            ? 'unknown'
            : 'string';
      const notNull = /not\s+null|primary\s+key/i.test(line);
      members.push({ name: f[1] ?? '', type: notNull ? type : type + ' | null', optional: false });
    }
    if (members.length) out.push(emitInterface(pascal((m[1] ?? '').split('.').pop()!), members));
  }
  return out.length ? out.join('\n\n') : null;
}

async function tsDeclarations(text: string): Promise<string | null> {
  const { parse } = await import('@babel/parser');
  const ast = parse(text, {
    sourceType: 'unambiguous',
    plugins: ['typescript', 'decorators-legacy'],
    errorRecovery: true,
  }) as unknown as { program: { body: AstNode[] } };
  const out: string[] = [];
  const decoratorNames = (n: AstNode) =>
    ((n['decorators'] as AstNode[] | undefined) ?? []).map((d) => {
      const e = d['expression'] as AstNode;
      const callee = e.type === 'CallExpression' ? (e['callee'] as AstNode) : e;
      return '@' + String(callee['name'] ?? '');
    });
  const visit = (node: AstNode, exported: boolean) => {
    const prefix = exported ? 'export ' : '';
    if (/^TS(?:Interface|TypeAlias|Enum)Declaration$/.test(node.type)) {
      out.push(prefix + text.slice(node.start, node.end));
      return;
    }
    if (node.type === 'FunctionDeclaration' && isNode(node['body'])) {
      out.push(prefix + text.slice(node.start, node['body'].start).trim() + ';');
      return;
    }
    if (node.type !== 'ClassDeclaration' || !isNode(node['id'])) return;
    const body = node['body'] as AstNode;
    const header =
      prefix +
      (node['abstract'] ? 'abstract ' : '') +
      'class ' +
      text.slice(node['id'].start, body.start).trim();
    const decorators = decoratorNames(node);
    const members: string[] = [];
    for (const m of body['body'] as AstNode[]) {
      const deco = decoratorNames(m)
        .map((d) => d + '() ')
        .join('');
      if (m.type === 'ClassProperty' || m.type === 'ClassAccessorProperty') {
        const end = isNode(m['typeAnnotation'])
          ? m['typeAnnotation'].end
          : isNode(m['key'])
            ? m['key'].end
            : m.end;
        const start =
          isNode(m['decorators']) ||
          (Array.isArray(m['decorators']) && (m['decorators'] as AstNode[]).length)
            ? (m['decorators'] as AstNode[]).at(-1)!.end
            : m.start;
        members.push('  ' + deco + text.slice(start, end).trim() + ';');
      } else if (/^(?:ClassMethod|TSDeclareMethod|ClassPrivateMethod)$/.test(m.type)) {
        const bodyStart = isNode(m['body']) ? m['body'].start : m.end;
        const start =
          Array.isArray(m['decorators']) && (m['decorators'] as AstNode[]).length
            ? (m['decorators'] as AstNode[]).at(-1)!.end
            : m.start;
        members.push('  ' + deco + text.slice(start, bodyStart).trim().replace(/;$/, '') + ';');
      }
    }
    out.push(
      (decorators.length ? '// ' + decorators.join(' ') + '\n' : '') +
        header +
        ' {\n' +
        members.join('\n') +
        '\n}',
    );
  };
  for (const node of ast.program.body) {
    if (
      (node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration') &&
      isNode(node['declaration'])
    )
      visit(node['declaration'], true);
    else visit(node, false);
  }
  return out.length ? out.join('\n\n') : null;
}

// ───────────── entry point ─────────────

function looksLikeTs(text: string): boolean {
  return (
    /^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type|enum|abstract class|class|function)\s+\w+/m.test(
      text,
    ) && /[{;]/.test(text)
  );
}

export async function extractShape(text: string, options: Options): Promise<string> {
  const compact = options.compact;
  const trimmed = text.trim();
  if (!trimmed) return '';

  // Data first: strict JSON, NDJSON, JS object literal.
  try {
    return interfacesFromValue(JSON.parse(trimmed), compact);
  } catch {
    /* not strict JSON */
  }
  const ndjson = parseNdjson(trimmed);
  if (ndjson) return interfacesFromValue(ndjson, compact);
  if (/^[[{]/.test(trimmed)) {
    try {
      return interfacesFromValue(await parseJsLiteral(trimmed), compact);
    } catch {
      /* not a literal */
    }
  }

  if (
    /^<\?xml/.test(trimmed) ||
    (/^<[A-Za-z]/.test(trimmed) && !/<(?:html|body|div|span|p|ul|a)\b/i.test(trimmed.slice(0, 500)))
  ) {
    const doc = new DOMParser().parseFromString(trimmed, 'text/xml');
    if (!doc.querySelector('parsererror') && doc.documentElement) {
      return interfacesFromValue(
        { [doc.documentElement.nodeName]: xmlToValue(doc.documentElement) },
        compact,
      );
    }
  }
  if (/^<[a-z!]/i.test(trimmed)) return htmlOutline(trimmed);

  const sql = /create\s+table/i.test(trimmed) ? sqlTables(trimmed) : null;
  if (sql) return sql;
  const graphql =
    /^\s*(?:type|input|enum|interface)\s+\w+[^{]*\{[^}]*:\s*[\w[\]!]+/m.test(trimmed) &&
    !/\bfunction\b|=>/.test(trimmed)
      ? graphqlTypes(trimmed)
      : null;
  if (graphql) return graphql;
  if (/^\s*type\s+\w+\s+struct\b/m.test(trimmed)) {
    const r = goStructs(trimmed);
    if (r) return r;
  }
  if (
    /\bstruct\s+\w+[^{]*\{/.test(trimmed) &&
    /\bpub\b|\bfn\b|\bFn\b|:\s*(?:String|Vec|Option|u\d+|i\d+)/.test(trimmed)
  ) {
    const r = rustStructs(trimmed);
    if (r) return r;
  }
  if (/^class\s+\w+.*:\s*$/m.test(trimmed) && !/[{};]\s*$/m.test(trimmed)) {
    const r = pythonClasses(trimmed);
    if (r) return r;
  }
  if (looksLikeTs(trimmed)) {
    try {
      const r = await tsDeclarations(trimmed);
      if (r) return r;
    } catch {
      /* fall through */
    }
  }
  if (/\b(?:class|record|struct|interface)\s+\w+/.test(trimmed) && /\{/.test(trimmed)) {
    const r = javaCsharpClasses(trimmed);
    if (r) return r;
  }

  if (/^\s*\[[\w.-]+\]\s*$/m.test(trimmed) || /^\s*[\w.-]+\s*=\s*\S/m.test(trimmed)) {
    try {
      const { parse } = await import('smol-toml');
      return interfacesFromValue(parse(trimmed), compact);
    } catch {
      /* not TOML */
    }
  }
  const table = parseTable(trimmed);
  if (table) {
    const rows = table.rows.map((r) =>
      Object.fromEntries(
        table.headers.map((h, i) => {
          const cell = r[i] ?? '';
          return [
            h,
            cell === ''
              ? null
              : /^-?\d+(?:\.\d+)?$/.test(cell)
                ? Number(cell)
                : cell === 'true' || cell === 'false'
                  ? cell === 'true'
                  : cell,
          ];
        }),
      ),
    );
    return interfacesFromValue(rows, compact, 'Row');
  }
  try {
    const { parse } = await import('yaml');
    const value = parse(trimmed);
    if (value && typeof value === 'object') return interfacesFromValue(value, compact);
  } catch {
    /* not YAML */
  }
  return '// Could not recognise a data or declaration format in the input.';
}
