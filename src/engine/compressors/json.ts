import type { Options } from '../core/types';
import { itemLooksLikeError } from '../core/keywords';
import { isHard, isLight, matchesAnyPin, shorten, truncate } from '../core/util';

/** Drops comments and trailing commas outside strings, as in tsconfig.json. */
function toStrictJson(text: string): string {
  return text
    .replace(
      /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
      (_, string?: string) => string ?? '',
    )
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string?: string) => string ?? '');
}

/** True for a whole text that is JSON, comments and trailing commas allowed. */
export function isJsonWithComments(text: string): boolean {
  if (!/^\s*(?:[[{]|\/[/*])/.test(text)) return false;
  const strict = toStrictJson(text).trim();
  if (!/^[[{]/.test(strict)) return false;
  try {
    JSON.parse(strict);
    return true;
  } catch {
    return false;
  }
}

export function parseLoose(text: string): unknown {
  const original = text.trim();
  try {
    return JSON.parse(original);
  } catch {
    /* try again without comments */
  }
  const t = toStrictJson(original);
  try {
    return JSON.parse(t);
  } catch {
    /* fall through to extraction */
  }
  // Concatenated objects: {..} {..}  ->  [..]
  const start = t.search(/[[{]/);
  if (start < 0) throw new Error('No JSON found in input');
  const close = t[start] === '{' ? '}' : ']';
  return JSON.parse(t.slice(start, t.lastIndexOf(close) + 1));
}

/** Marks a number that JavaScript cannot hold exactly, such as a 19 digit id. */
const EXACT = '\u0001';

/** Parses JSON and keeps the digits of long numbers, for output only. */
export function parseExact(text: string): unknown {
  const marked = text.replace(
    /("(?:\\.|[^"\\])*")|(-?\d[\d.]{15,}(?:[eE][+-]?\d+)?)/g,
    (_, string?: string, digits = '') =>
      string ?? (String(Number(digits)) === digits ? digits : '"\\u0001' + digits + '"'),
  );
  try {
    return parseLoose(marked);
  } catch {
    return parseLoose(text);
  }
}

type JsonObject = Record<string, unknown>;
const isObject = (v: unknown): v is JsonObject =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

interface ShowOptions {
  sample: number;
  maxLen: number;
  depth: number;
  keys: number;
  compact: boolean;
  jsonArrays: 'sample' | 'table';
  pins: string[];
  bias: number;
  report?: Options['report'];
}

function shapeSignature(x: unknown): string {
  if (isObject(x)) return Object.keys(x).sort().join(',');
  return Array.isArray(x) ? 'array' : typeof x;
}

function numericOutliers(arr: unknown[], limit: number): number[] {
  const objects = arr.filter(isObject);
  if (objects.length < 8) return [];
  const scored: { index: number; z: number }[] = [];
  const numericKeys = Object.keys(objects[0]!)
    .filter((k) => typeof objects[0]![k] === 'number')
    .slice(0, 8);
  for (const key of numericKeys) {
    const values = arr.map((x) =>
      isObject(x) && typeof x[key] === 'number' ? (x[key] as number) : NaN,
    );
    const finite = values.filter((v) => !Number.isNaN(v));
    const mean = finite.reduce((a, b) => a + b, 0) / finite.length;
    const sd = Math.sqrt(
      finite.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, finite.length - 1),
    );
    if (!sd) continue;
    values.forEach((v, index) => {
      if (!Number.isNaN(v) && Math.abs(v - mean) > 2 * sd)
        scored.push({ index, z: Math.abs(v - mean) / sd });
    });
  }
  return scored
    .sort((a, b) => b.z - a.z)
    .slice(0, limit)
    .map((s) => s.index);
}

/** Rows whose low-cardinality string value is rare (e.g. one `status: "failed"` among 500 `"ok"`). */
function rareValueItems(arr: unknown[], limit: number): number[] {
  const objects = arr.filter(isObject);
  if (objects.length < 10) return [];
  const found: number[] = [];
  for (const key of Object.keys(objects[0]!).slice(0, 12)) {
    const counts = new Map<string, number>();
    arr.forEach((x) => {
      if (isObject(x) && typeof x[key] === 'string')
        counts.set(x[key] as string, (counts.get(x[key] as string) ?? 0) + 1);
    });
    if (counts.size < 2 || counts.size > 10) continue;
    arr.forEach((x, i) => {
      if (
        isObject(x) &&
        typeof x[key] === 'string' &&
        (counts.get(x[key] as string) ?? 0) / arr.length < 0.1
      )
        found.push(i);
    });
  }
  return found.slice(0, limit);
}

/** Indices of the list items to show: examples, errors, unusual rows and rows with a keep term. */
export function pickIndices(
  arr: unknown[],
  o: Pick<ShowOptions, 'sample' | 'bias' | 'pins'>,
): number[] {
  if (isLight(o.bias)) return arr.map((_, i) => i);
  const allPrimitive = arr.every((x) => x === null || typeof x !== 'object');
  // A list of plain values is short per item, so more of them fit.
  const sample = allPrimitive
    ? Math.max(isHard(o.bias) ? 5 : 20, o.sample)
    : Math.max(1, Math.floor(o.sample * o.bias));
  if (arr.length <= sample + 2) return arr.map((_, i) => i);
  const keep = new Set<number>();
  for (let i = 0; i < sample; i++) keep.add(i);
  if (sample > 1) keep.add(arr.length - 1);

  const seen = new Set<string>(arr.slice(0, sample).map(shapeSignature));
  let shapes = 0;
  let errors = 0;
  for (let i = sample; i < arr.length; i++) {
    const sig = shapeSignature(arr[i]);
    if (!seen.has(sig) && shapes < 3) {
      keep.add(i);
      seen.add(sig);
      shapes++;
    }
    if (!allPrimitive && errors < 3 && itemLooksLikeError(arr[i])) {
      keep.add(i);
      errors++;
    }
    if (o.pins.length && matchesAnyPin(JSON.stringify(arr[i]), o.pins)) keep.add(i);
  }
  if (!allPrimitive) {
    numericOutliers(arr, 2).forEach((i) => keep.add(i));
    rareValueItems(arr, 3).forEach((i) => keep.add(i));
  }
  return [...keep].sort((a, b) => a - b);
}

function describeFields(arr: unknown[]): string {
  const objects = arr.filter(isObject);
  if (!objects.length) return '';
  const keys = new Map<string, number>();
  objects.forEach((x) => Object.keys(x).forEach((k) => keys.set(k, (keys.get(k) ?? 0) + 1)));
  const parts: string[] = [];
  for (const [key, count] of [...keys].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    const values = objects.map((x) => x[key]).filter((v) => v !== undefined);
    const types = [
      ...new Set(values.map((v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v))),
    ];
    let label = key + (count < objects.length ? '?' : '') + ':' + types.join('|');
    const strings = values.filter((v): v is string => typeof v === 'string');
    const distinct = [...new Set(strings)];
    if (strings.length >= 5 && distinct.length <= 5 && distinct.length < strings.length / 2) {
      label = key + ':' + distinct.map((d) => JSON.stringify(truncate(d, 20))).join('|');
    }
    const numbers = values.filter((v): v is number => typeof v === 'number');
    if (numbers.length >= 5)
      label += '(' + Math.min(...numbers) + '..' + Math.max(...numbers) + ')';
    parts.push(label);
  }
  return parts.join(', ');
}

// ───────────── lossless csv-schema table (Headroom smart_crusher/compaction) ─────────────

type ColumnType = 'bool' | 'int' | 'float' | 'string' | 'json';

function valueType(v: unknown): ColumnType {
  if (typeof v === 'boolean') return 'bool';
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'float';
  if (typeof v === 'string') return 'string';
  return 'json';
}

function csvCell(v: unknown, type: ColumnType): string {
  if (v === undefined) return '';
  if (v === null) return 'null';
  if (type === 'json') return csvQuote(JSON.stringify(v));
  if (typeof v === 'string') {
    return v === '' || v === 'null' || /[",\r\n]/.test(v) ? csvQuote(v) : v;
  }
  return String(v);
}

const csvQuote = (s: string) => '"' + s.replace(/"/g, '""') + '"';

export function renderTable(arr: unknown[], minSavings = 0.15, total = arr.length): string | null {
  if (arr.length < 2 || !arr.every(isObject)) return null;
  const rows = arr as JsonObject[];

  // Flatten one level of uniform nested objects (<= 6 inner keys) into parent.child columns.
  const flatRows: JsonObject[] = rows.map((r) => ({ ...r }));
  for (const key of Object.keys(rows[0]!)) {
    const nested = rows.map((r) => r[key]).filter((v) => v !== undefined);
    if (!nested.length || !nested.every(isObject)) continue;
    const innerKeys = new Set<string>();
    nested.forEach((v) => Object.keys(v as JsonObject).forEach((k) => innerKeys.add(k)));
    if (innerKeys.size > 6 || innerKeys.size === 0) continue;
    flatRows.forEach((r, i) => {
      const inner = rows[i]![key];
      delete r[key];
      if (isObject(inner))
        innerKeys.forEach((k) => {
          if (k in inner) r[key + '.' + k] = inner[k];
        });
    });
  }

  const freq = new Map<string, number>();
  flatRows.forEach((r) => Object.keys(r).forEach((k) => freq.set(k, (freq.get(k) ?? 0) + 1)));
  const columns = [...freq].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const core = columns.filter(([, c]) => c >= Math.ceil(0.8 * rows.length)).length;
  if (!core || core / columns.length < 0.6) return null;

  const types = columns.map(([key]) => {
    const present = flatRows.map((r) => r[key]).filter((v) => v !== undefined && v !== null);
    const set = new Set(present.map(valueType));
    let type: ColumnType =
      set.size === 1
        ? ([...set][0] ?? 'json')
        : set.size === 2 && set.has('int') && set.has('float')
          ? 'float'
          : 'json';
    if (!set.size) type = 'json';
    const nullable = flatRows.some((r) => r[key] === undefined || r[key] === null);
    return type + (nullable ? '?' : '');
  });
  const header =
    '[' + total + ']{' + columns.map(([key], i) => key + ':' + types[i]).join(',') + '}';
  const body = flatRows.map((r) =>
    columns
      .map(([key], i) => csvCell(r[key], (types[i] ?? '').replace('?', '') as ColumnType))
      .join(','),
  );
  const rendered = [header, ...body].join('\n').replaceAll(EXACT, '');
  const original = JSON.stringify(arr).length;
  return 1 - rendered.length / original >= minSavings ? rendered : null;
}

// ───────────── serialiser ─────────────

/** Lists and objects this short go on one line. */
const ONE_LINE = 100;

/**
 * Many keys with values of the same shape are a list in disguise, for example users by id.
 * Hard shortens any long object.
 */
function pickKeys(obj: JsonObject, o: ShowOptions): string[] {
  const keys = Object.keys(obj);
  if (isLight(o.bias) || keys.length <= o.keys) return keys;
  const isMap =
    keys.every((k) => isObject(obj[k])) &&
    new Set(keys.map((k) => shapeSignature(obj[k]))).size <= 3;
  if (!isMap && !isHard(o.bias)) return keys;
  const shown = isMap ? 5 : o.keys;
  return keys.filter(
    (k, i) => i < shown || (o.pins.length && matchesAnyPin(k + JSON.stringify(obj[k]), o.pins)),
  );
}

function showString(v: string, o: ShowOptions): string {
  if (v.startsWith(EXACT)) return v.slice(1);
  const cut = shorten(v, o.maxLen, o.pins);
  if (cut !== v) o.report?.('long text (cut)', 1);
  return JSON.stringify(cut);
}

function show(v: unknown, depth: number, o: ShowOptions): string {
  if (typeof v === 'string') return showString(v, o);
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  const c = o.compact;
  const pad = c ? '' : '  '.repeat(depth + 1);
  const end = c ? '' : '  '.repeat(depth);
  const nl = c ? '' : '\n';
  const comment = (s: string) => (c ? '/*' + s + '*/' : '// ' + s);
  const wrap = (open: string, parts: string[], close: string, cut: boolean) => {
    const flat = parts.map((part) => part.trimStart()).join(', ');
    return !c && !cut && flat.length <= ONE_LINE && !flat.includes('\n')
      ? open + flat + close
      : open + nl + parts.join(',' + nl) + nl + end + close;
  };

  if (Array.isArray(v)) {
    if (!v.length) return '[]';
    if (depth >= o.depth) return '[…' + v.length + ']';
    if (o.jsonArrays === 'table' && v.length >= 3) {
      // Hard keeps a sample of the rows. Light and Normal keep them all.
      const rows = isHard(o.bias) ? pickIndices(v, { ...o, sample: 10 }) : v.map((_, i) => i);
      const cells = rows.map((i) => shortenValues(v[i], o));
      const table = renderTable(cells, 0.15, v.length);
      if (table) {
        const left = v.length - rows.length;
        if (left) o.report?.('list item', left);
        const lines = table.split('\n');
        if (left) lines.push('… ' + left + ' more rows');
        return lines.map((l, i) => (i === 0 ? l : pad + l)).join('\n');
      }
    }
    const idx = pickIndices(v, o);
    const parts = idx.map((i) => pad + show(v[i], depth + 1, o));
    const omitted = v.length - idx.length;
    if (omitted) {
      o.report?.('list item', omitted);
      const fields = describeFields(v);
      parts.push(
        pad +
          comment(
            '… ' +
              omitted +
              ' more similar item(s), ' +
              v.length +
              ' total' +
              (fields ? '; fields: ' + fields : ''),
          ),
      );
    }
    return wrap('[', parts, ']', omitted > 0);
  }

  const keys = Object.keys(v as object);
  if (!keys.length) return '{}';
  if (depth >= o.depth) return '{…' + keys.length + ' keys}';
  const obj = v as JsonObject;
  const shownKeys = pickKeys(obj, o);
  const left = keys.length - shownKeys.length;
  const parts = shownKeys.map(
    (k) => pad + JSON.stringify(k) + (c ? ':' : ': ') + show(obj[k], depth + 1, o),
  );
  if (left) {
    parts.push(pad + comment('… ' + left + ' more keys'));
    o.report?.('key', left);
  }
  return wrap('{', parts, '}', left > 0);
}

function shortenValues(row: unknown, o: ShowOptions): unknown {
  if (!isObject(row)) return row;
  return Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k,
      typeof v === 'string' ? shorten(v, o.maxLen, o.pins) : v,
    ]),
  );
}

export function trimJsonValue(value: unknown, options: Options): string {
  return show(value, 0, {
    sample: options.sample,
    maxLen: options.maxLen,
    depth: isLight(options.bias) ? Infinity : 10,
    keys: 40,
    compact: options.compact,
    jsonArrays: options.jsonArrays,
    pins: options.pins,
    bias: options.bias,
    report: options.report,
  });
}

export function trimJson(text: string, options: Options): string {
  return trimJsonValue(parseExact(text), options);
}
