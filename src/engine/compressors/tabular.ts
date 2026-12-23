import type { Options } from '../core/types';
import { pickIndices, renderTable } from './json';
import { isLight, shorten, splitLines, truncate } from '../core/util';

export type TableFormat = 'csv' | 'markdown' | 'fixed';

/** Minimal RFC 4180 reader: quotes, doubled quotes, embedded newlines. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || (ch === '\r' && text[i + 1] === '\n')) {
      if (ch === '\r') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

export function detectDelimiter(text: string): string {
  const sample = splitLines(text).slice(0, 20).filter(Boolean);
  let best = ',';
  let bestScore = -1;
  for (const d of [',', '\t', ';', '|']) {
    const counts = sample.map((l) => l.split(d).length - 1);
    const mode = counts.sort((a, b) => a - b)[Math.floor(counts.length / 2)] ?? 0;
    const consistency = counts.filter((c) => c === mode).length / counts.length;
    const score = mode > 0 ? consistency * 10 + mode : 0;
    if (score > bestScore) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

export function parseTable(
  text: string,
): { headers: string[]; rows: string[][]; format: TableFormat } | null {
  const lines = splitLines(text).filter((l) => l.trim());
  if (lines.length < 3) return null;
  const sepIndex = lines.findIndex((l) =>
    /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(l),
  );
  if (sepIndex === 1 || (sepIndex > 0 && lines[sepIndex - 1]!.includes('|'))) {
    const cells = (l: string) =>
      l
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
    const headers = cells(lines[sepIndex - 1]!);
    const rows = lines
      .slice(sepIndex + 1)
      .filter((l) => l.includes('|'))
      .map(cells);
    return { headers, rows, format: 'markdown' };
  }
  const delimiter = detectDelimiter(text);
  if (
    (text.match(new RegExp(delimiter === '|' ? '\\|' : delimiter, 'g')) ?? []).length >=
    lines.length
  ) {
    const all = parseDelimited(text, delimiter);
    if (all.length >= 3 && all.every((r) => r.length === all[0]!.length))
      return { headers: all[0]!, rows: all.slice(1), format: 'csv' };
  }
  const split = lines.map((l) => l.trim().split(/\s{2,}/));
  if (
    split.length >= 4 &&
    split[0]!.length >= 2 &&
    split.every((r) => r.length === split[0]!.length)
  ) {
    return { headers: split[0]!, rows: split.slice(1), format: 'fixed' };
  }
  return null;
}

function coerce(cell: string): unknown {
  if (cell === '') return null;
  if (/^-?\d+$/.test(cell) && cell.length < 16 && !/^0\d/.test(cell)) return Number(cell);
  if (/^-?\d*\.\d+$/.test(cell)) return Number(cell);
  if (cell === 'true' || cell === 'false') return cell === 'true';
  return cell;
}

const csvEscape = (c: string) => (/[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c);

function columnSummary(headers: string[], rows: string[][]): string {
  return headers
    .map((h, i) => {
      const values = rows.map((r) => r[i]).filter((v): v is string => v !== undefined && v !== '');
      const numbers = values.map(Number).filter((n) => !Number.isNaN(n));
      if (values.length && numbers.length === values.length)
        return h + ':num(' + Math.min(...numbers) + '..' + Math.max(...numbers) + ')';
      const distinct = [...new Set(values)];
      if (distinct.length <= 5 && values.length >= 5)
        return h + ':' + distinct.map((d) => JSON.stringify(truncate(d, 20))).join('|');
      return h + ':text';
    })
    .join(', ');
}

const SMALL_TABLE = 6;
const EXAMPLE_ROWS = 5;

export function cleanTabular(text: string, options: Options): string {
  const table = parseTable(text);
  if (!table) return text;
  const { headers } = table;
  const rows = table.rows.map((r) => r.map((c) => shorten(c, options.maxLen, options.pins)));
  const asCsv = (rs: string[][]) =>
    [headers, ...rs].map((r) => r.map(csvEscape).join(',')).join('\n');

  if (options.jsonArrays === 'table') {
    const objects = rows.map((r) =>
      Object.fromEntries(headers.map((h, i) => [h, coerce(r[i] ?? '')])),
    );
    return renderTable(objects, -1) ?? asCsv(rows);
  }
  if (isLight(options.bias) || rows.length <= SMALL_TABLE) return asCsv(rows);
  const objects = rows.map((r) =>
    Object.fromEntries(headers.map((h, i) => [h, coerce(r[i] ?? '')])),
  );
  const picked = pickIndices(objects, { ...options, sample: EXAMPLE_ROWS });
  const shown = picked.map((i) => rows[i]!);
  if (shown.length === rows.length) return asCsv(rows);
  options.report?.('row', rows.length - shown.length);
  return (
    asCsv(shown) +
    '\n[' +
    (rows.length - shown.length) +
    ' more rows, ' +
    rows.length +
    ' total; columns: ' +
    columnSummary(headers, rows) +
    ']'
  );
}
