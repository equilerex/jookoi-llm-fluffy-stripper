import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  clean,
  estimateTokens,
  type CleanRequest,
  type Level,
  type SourceTypeId,
} from '../src/engine';

/** Light loses nothing, Normal collapses repeats and routine lines, Hard drops the less important. */

async function done(text: string, over: Partial<CleanRequest> = {}) {
  const result = await clean({
    text,
    source: 'auto',
    level: 'normal',
    settings: {},
    keepTerms: [],
    hideSecrets: false,
    tokenLimit: null,
    compact: false,
    ...over,
  });
  if (result.status !== 'done') throw new Error('expected done, got ' + JSON.stringify(result));
  return result;
}
const times = <T>(n: number, make: (i: number) => T): T[] =>
  Array.from({ length: n }, (_, i) => make(i));

const PLACES = ['cart', 'order', 'invoice', 'refund', 'stock', 'basket', 'parcel', 'voucher'];
const place = (i: number) =>
  PLACES[i % PLACES.length]! + 'Step' + String.fromCharCode(65 + (i % 26));

/** One large paste per type. Each contains `needle` once, in a place that Hard would drop. */
const LARGE: Partial<Record<SourceTypeId, string>> = {
  logs: times(90, (i) =>
    i === 45
      ? '2026-01-02T10:00:45Z INFO needle was here'
      : i % 9
        ? `2026-01-02T10:00:${10 + (i % 50)}Z INFO tick ${i}`
        : `2026-01-02T10:00:${10 + (i % 50)}Z ERROR ${place(i)}: could not save`,
  ).join('\n'),
  tests: [
    'FAIL src/shop.test.ts',
    ...times(30, (i) => (i === 15 ? '  ✓ finds the needle' : `  ✓ works for case ${i}`)),
    ...times(30, (i) => `  ✕ saves the ${place(i)}\n    Expected: ${i}\n    Received: null`),
    'Tests: 30 failed, 30 passed, 60 total',
  ].join('\n'),
  json: JSON.stringify(
    {
      users: times(60, (i) => ({
        id: i,
        name: i === 30 ? 'needle' : 'user' + i,
        note: 'A longer remark about this user. '.repeat(8),
      })),
    },
    null,
    2,
  ),
  code: times(
    12,
    (i) =>
      `/** Saves one ${place(i)}. */\nexport function save${i}(id: number): number {\n\n${times(i % 2 ? 2 : 20, (n) => (i === 6 && n === 10 ? '  const needle = id;' : `  id += step${n}(id);`)).join('\n')}\n  return id;\n}\n`,
  ).join('\n'),
  diff: [
    'diff --git a/package-lock.json b/package-lock.json\nindex 1..2 100644\n--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1,2 +1,30 @@',
    ...times(30, (i) => `+    "lib${i}": "1.0.${i}",`),
    ...times(
      14,
      (i) =>
        `diff --git a/src/f${i}.ts b/src/f${i}.ts\nindex 1${i}..2 100644\n--- a/src/f${i}.ts\n+++ b/src/f${i}.ts\n@@ -1,9 +1,9 @@\n${times(5, (n) => ` const before${n} = ${n};`).join('\n')}\n-old${i}\n+${i === 13 ? 'needle' : 'new' + i}\n const after = 1;`,
    ),
  ].join('\n'),
  search: times(120, (i) =>
    i === 100
      ? 'src/shop/file16.ts:90:  the needle line'
      : `src/shop/file${i % 14}.ts:${i + 1}:    import { ${i % 4 ? place(i) + i : 'shared'} } from './shop';`,
  ).join('\n'),
  config: [
    '# How the shop is deployed',
    'name: shop',
    '',
    'hosts:',
    ...times(30, (i) => (i === 20 ? '  - needle.example.com' : `  - host${i}.example.com`)),
    ...['web', 'worker', 'cron'].flatMap((name) => [
      '',
      `${name}:`,
      '  replicas: 2',
      '  image: shop/app',
      '  memory: 512Mi',
      '  region: north',
    ]),
  ].join('\n'),
  table: [
    '| id | city | total |',
    '|----|------|-------|',
    ...times(60, (i) => `| ${i}   | ${i === 40 ? 'needle' : place(i)}  | ${100 + i}     |`),
  ].join('\n'),
  text: times(
    12,
    (i) =>
      `The ${place(i)} was discussed at length by everyone. It took a while to agree on it all. ${i === 7 ? 'Somebody mentioned a needle in passing there. ' : ''}Then the group went on to ${place(i + 3)} matters.  \n\n\n`,
  ).join(''),
};
const large = Object.entries(LARGE) as [SourceTypeId, string][];

const words = (text: string) => new Set(text.match(/[\p{L}\p{N}]+/gu) ?? []);
const missing = (source: string, result: string) => {
  const found = words(result);
  return [...words(source)].filter((word) => !found.has(word));
};
/** What Light is allowed to remove. */
const withoutNoise = (source: SourceTypeId, text: string) =>
  text
    .replace(source === 'logs' || source === 'tests' ? /^\s*\[?[\d:TZ.,+ -]{8,}\]?\s/gm : /$^/g, '')
    .replace(
      source === 'config' ? /^\s*uid:.*$|^ *managedFields:\n(?: +-? .*\n)*?(?=\w)/gm : /$^/g,
      '',
    )
    .replace(source === 'diff' ? /^index .*$/gm : /$^/g, '')
    .replace(source === 'json' ? /\/\/ .*$|\/\*[\s\S]*?\*\//gm : /$^/g, '');

const FOLDER = 'test/samples/';
const samples = readdirSync(FOLDER)
  .map((name) => ({ name, type: name.split(/[-.]/)[0] as SourceTypeId }))
  .filter(({ type }) => type in LARGE)
  .map(({ name, type }) => ({ name, type, text: readFileSync(FOLDER + name, 'utf8') }));

describe('Light keeps every word', () => {
  it.each(samples)('$name', async ({ type, text }) => {
    const result = await done(text, { source: type, level: 'light' });
    expect(missing(withoutNoise(type, text), result.text)).toEqual([]);
  });
  it.each(large)('large %s', async (source, text) => {
    const result = await done(text, { source, level: 'light' });
    expect(missing(withoutNoise(source, text), result.text)).toEqual([]);
  });
});

describe('every level of a large paste', () => {
  it.each(large)('%s: shorter each time, with counts', async (source, text) => {
    expect((await done(text)).source).toBe(source);
    const [light, normal, hard] = await Promise.all(
      (['light', 'normal', 'hard'] as Level[]).map((level) => done(text, { source, level })),
    );
    expect(light!.text.length).toBeLessThan(text.length);
    if (source === 'text') expect(normal!.text.length).toBeLessThanOrEqual(light!.text.length);
    else expect(normal!.text.length).toBeLessThan(light!.text.length);
    expect(hard!.text.length).toBeLessThan(normal!.text.length);
    expect(hard!.removed.length).toBeGreaterThan(0);
    expect(hard!.removed.every(({ count }) => count > 0)).toBe(true);
  });
  it.each(large)('%s: a keep term survives Hard and a token limit', async (source, text) => {
    const hard = await done(text, { source, level: 'hard' });
    expect(hard.text).not.toContain('needle');
    const kept = await done(text, { source, level: 'hard', keepTerms: ['Needle'] });
    expect(kept.text).toContain('needle');
    const limited = await done(text, { source, keepTerms: ['Needle'], tokenLimit: 150 });
    expect(limited.text).toContain('needle');
    expect(estimateTokens(limited.text)).toBeLessThanOrEqual(150);
  });
});

describe('what Normal keeps', () => {
  it('every different error, and the name of every failing test', async () => {
    const logs = await done(LARGE.logs!);
    const names = new Set(LARGE.logs!.match(/\w+Step\w/g));
    for (const name of names) expect(logs.text).toContain(name);
    const results = await done(
      ['FAIL a.test.ts', ...times(20, (i) => `  ✕ handles case ${i}`), 'Tests: 20 failed'].join(
        '\n',
      ),
    );
    expect(results.text).toContain('handles case 7');
  });
  it('errors behind a timestamp, without the routine lines around them', async () => {
    const { text } = await done(readFileSync(FOLDER + 'logs-server.log', 'utf8'));
    expect(text).toMatch(/^ERROR db timeout.*\(×3\)$/m);
    expect(text).toMatch(/stripped: \d+ other lines/);
  });
  it('HTML keeps the marker of a hidden secret and closes empty links', async () => {
    const page =
      '<main><p>Write to me@shop.example</p><p><a href="/"><svg></svg></a> Home</p></main>';
    const { text } = await done(page, { hideSecrets: true });
    expect(text).toContain('Write to <redacted:email>');
    expect(text).toContain('<a href="/"></a>');
  });
  it('log times are not read as file and line', async () => {
    const log = [
      '[HMR] connected',
      'Uncaught Error: boom',
      ...times(6, (i) => `10:41:0${i} INFO heartbeat`),
      ...times(6, (i) => `2026-01-02T10:41:0${i} INFO beat`),
    ].join('\n');
    const result = await done(log);
    expect(result.source).toBe('logs');
    expect(result.text).not.toMatch(/^10$/m);
  });
  it('every sentence of plain text, once', async () => {
    const note = 'The meeting starts at nine in the morning.';
    const { text, removed } = await done(`${note} Bring the notes.\n\n${note}\nThe end is near.`);
    expect(text.split(note)).toHaveLength(2);
    expect(text).toContain('Bring the notes.');
    expect(text).toContain('The end is near.');
    expect(removed).toEqual([{ what: 'repeated sentence', count: 1 }]);
  });
  it('every changed line, except in generated files', async () => {
    const { text } = await done(LARGE.diff!);
    for (const i of times(13, (n) => n)) expect(text).toContain('+new' + i);
    expect(text).toContain('[generated file, +30 -0 lines not shown]');
  });
  it('all keys of a long object', async () => {
    const dependencies = Object.fromEntries(times(60, (i) => ['lib' + i, '^1.0.' + i]));
    expect((await done(JSON.stringify({ dependencies }, null, 4))).text).toContain('lib59');
  });
});

describe('content that is easy to damage', () => {
  it('long numbers in JSON keep their digits', async () => {
    const source =
      '{\n    "id": 1234567890123456789,\n    "price": 1.50,\n    "text": "9999999999999999999"\n}';
    for (const output of ['json', 'table'] as const) {
      const { text } = await done(source, { output });
      expect(text).toContain('1234567890123456789');
      expect(text).toContain('"9999999999999999999"');
    }
  });
  it('blank lines inside a template string stay', async () => {
    const source = 'const a = 1;\n\n\nconst b = `one\n\n  two`;\n\nexport function f() {}\n';
    expect((await done(source, { source: 'code', level: 'light' })).text).toBe(
      'const a = 1;\nconst b = `one\n\n  two`;\nexport function f() {}',
    );
  });
  it('comments and blank lines inside a YAML text block stay', async () => {
    const source = '# drop me\nname: x\nscript: |\n  # keep me\n\n  echo hi\nother: y\n';
    const { text } = await done(source, { source: 'config' });
    expect(text).toContain('  # keep me\n\n  echo hi\n');
    expect(text).not.toContain('drop me');
  });
  it('YAML keeps its indentation in compact form', async () => {
    const source = '# note\na:\n  b:\n    c: 1\n';
    expect((await done(source, { source: 'config', compact: true })).text).toContain('    c: 1');
  });
  it('Go and Java get an outline', async () => {
    const body = times(12, (i) => `\ttotal += ${i} // }`).join('\n');
    const go = `package main\n\nfunc add(a int) int {\n${body}\n\treturn total\n}\n\nfunc tiny() {}\n`;
    const { text } = await done(go, { source: 'code' });
    expect(text).toBe('package main\nfunc add(a int) int { /* 15 lines */ }\nfunc tiny() {}');
  });
  it('a diff without git headers is read', async () => {
    const body = times(12, (i) => ` same ${i}`).join('\n');
    const plain = `--- a.txt\n+++ b.txt\n@@ -1,13 +1,13 @@\n${body}\n-old\n+new\n--- c.txt\n+++ d.txt\n@@ -1 +1 @@\n-x\n+y\n`;
    const { text } = await done(plain, { source: 'diff' });
    expect(text).toContain('+new');
    expect(text).toContain('+++ d.txt');
    expect(text).toContain('[2 files changed, +2 -2 lines');
    expect(text).not.toContain('same 3');
  });
});
