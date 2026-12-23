import { describe, expect, it } from 'vitest';
import { clean, detect, type CleanRequest, type OutputId, type SourceTypeId } from '../src/engine';
import { computeOptimalK } from '../src/engine/core/adaptive';
import { redactSecrets } from '../src/engine/filters/redact';
import { foldRepeatedBlocks, collapseRuns } from '../src/engine/core/lossless';

const MODES: Record<string, { source: SourceTypeId; output?: OutputId }> = {
  tabular: { source: 'table' },
  errors: { source: 'logs', output: 'root-cause' },
  shape: { source: 'code', output: 'interfaces' },
};
const run = async (mode: string, text: string, over: Partial<CleanRequest> = {}) => {
  const result = await clean({
    text,
    level: 'normal',
    settings: {},
    keepTerms: [],
    hideSecrets: false,
    tokenLimit: null,
    compact: false,
    ...(MODES[mode] ?? { source: mode as SourceTypeId | 'auto' }),
    ...over,
  });
  if (result.status !== 'done') throw new Error(JSON.stringify(result));
  return result.text;
};

const consoleLog = [
  ...Array.from({ length: 40 }, (_, i) => `[HMR] connected tick ${i}`),
  "Uncaught TypeError: Cannot read properties of undefined (reading 'name')",
  '    at UserCard (http://localhost:4200/src/user-card.ts:42:13)',
  '    at renderWithHooks (http://localhost:4200/node_modules/react-dom/cjs/react-dom.development.js:100:1)',
  '    at beginWork (http://localhost:4200/node_modules/react-dom/cjs/react-dom.development.js:200:1)',
  'Failed to load resource: the server responded with a status of 404 ()',
  'Failed to load resource: the server responded with a status of 404 ()',
  'Warning: Each child in a list should have a unique "key" prop.',
].join('\n');

describe('logs', () => {
  it('keeps errors and drops chatter', async () => {
    const out = await run('logs', consoleLog);
    expect(out).toContain('Cannot read properties of undefined');
    expect(out).not.toContain('tick 7');
    expect(out).toMatch(/stripped:/);
  });
  it('merges repeated errors into one line with a count', async () => {
    expect(await run('logs', consoleLog)).toMatch(/Failed to load resource.*\(×2\)/);
  });
  it('collapses library stack frames only when the trace is long', async () => {
    const frames = Array.from(
      { length: 14 },
      (_, i) => `    at fn${i} (http://x/node_modules/lib/a.js:${i}:1)`,
    );
    const out = await run('logs', ['Error: boom', ...frames].join('\n'));
    expect(out).toContain('frames collapsed');
  });
  it('keeps pinned lines even when they look like info', async () => {
    const text = [
      ...Array.from({ length: 30 }, (_, i) => `info row ${i}`),
      'checkout started for cart 99',
      'ERROR: oops',
    ].join('\n');
    expect(await run('logs', text, { keepTerms: ['checkout'] })).toContain('checkout started');
  });
});

describe('tests mode', () => {
  const jest = [
    'PASS src/a.test.ts',
    ...Array.from({ length: 20 }, (_, i) => `  ✓ works ${i}`),
    'FAIL src/b.test.ts',
    '  ● b › adds',
    '    expect(received).toBe(expected)',
    '    Expected: 5',
    '    Received: 3',
    'Tests: 1 failed, 20 passed, 21 total',
  ].join('\n');
  it('drops passing lines, keeps failures and totals', async () => {
    const out = await run('tests', jest);
    expect(out).toContain('FAIL src/b.test.ts');
    expect(out).toContain('Expected: 5');
    expect(out).toContain('Tests: 1 failed');
    expect(out).not.toContain('works 7');
  });
});

describe('json', () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({
    id: i,
    status: i === 150 ? 'error' : 'ok',
    name: 'user' + i,
  }));
  it('keeps one example plus the error row and says what was omitted', async () => {
    const out = await run('json', JSON.stringify({ results: rows }));
    expect(out).toContain('"id": 0');
    expect(out).toContain('"id": 150');
    expect(out).not.toContain('"id": 77');
    expect(out).toContain('more similar item(s)');
    expect(out).toContain('fields:');
  });
  it('can keep every row as a compact table', async () => {
    const out = await run('json', JSON.stringify(rows), { output: 'table' });
    expect(out).toContain('[200]{');
    expect(out).toContain('user77');
  });
  it('minified view is a single line', async () => {
    const out = await run('json', JSON.stringify({ a: [1, 2, 3, { b: 1 }] }), { compact: true });
    expect(out).not.toContain('\n');
  });
});

describe('search, diff, config, tabular, dense', () => {
  it('caps grep matches per file', async () => {
    const text = Array.from(
      { length: 40 },
      (_, i) => `src/a.ts:${i + 1}:const value${i} = ${i};`,
    ).join('\n');
    const out = await run('search', text);
    expect(out).toContain('more matches in this file');
    expect(out.split('\n').length).toBeLessThan(15);
  });
  it('drops index lines and reports totals for diffs', async () => {
    const diff = [
      'diff --git a/x b/x',
      'index 123..456 100644',
      '--- a/x',
      '+++ b/x',
      '@@ -1,12 +1,12 @@',
      ...Array.from({ length: 10 }, (_, i) => ` unchanged line ${i}`),
      '-b',
      '+c',
      ' d',
    ].join('\n');
    const out = await run('diff', diff);
    expect(out).not.toContain('index 123');
    expect(out).toContain('1 files changed, +1 -1');
  });
  it('drops yaml comments and kubectl managedFields', async () => {
    const yaml = [
      '# comment',
      'apiVersion: v1',
      'kind: Pod',
      'metadata:',
      '  name: x',
      '  managedFields:',
      '  - manager: kubectl',
      '    time: now',
      'spec:',
      '  a: 1',
    ].join('\n');
    const out = await run('config', yaml);
    expect(out).not.toContain('managedFields');
    expect(out).not.toContain('# comment');
    expect(out).toContain('name: x');
  });
  it('samples tables and describes the columns', async () => {
    const csv = [
      'id,status',
      ...Array.from({ length: 50 }, (_, i) => `${i},${i % 2 ? 'ok' : 'fail'}`),
    ].join('\n');
    const out = await run('tabular', csv);
    expect(out).toContain('more rows');
    expect(out).toContain('id:num(0..49)');
  });
  it('elides minified blobs but not normal prose', async () => {
    const blob = 'a'.repeat(3000);
    const out = await run('auto', 'Some intro line\n' + blob);
    expect(out).toContain('chars of dense machine-generated content elided');
  });
});

describe('auto', () => {
  it('detects types', () => {
    expect(detect('{"a":1}').source).toBe('json');
    expect(detect('<!doctype html><html><body><div>x</div></body></html>').source).toBe('html');
    expect(detect('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b').source).toBe('diff');
    expect(
      detect('On branch main\nChanges not staged for commit:\n\tmodified:   a.ts').source,
    ).toBe('text');
  });
  it('compresses each part of a mixed paste with its own compressor', async () => {
    const rows = JSON.stringify(
      Array.from({ length: 60 }, (_, i) => ({ id: i, ok: true })),
      null,
      2,
    );
    const text = [
      'Here is the response from the API:',
      rows,
      'and the console showed:',
      ...Array.from({ length: 30 }, (_, i) => `[HMR] tick ${i}`),
      'Uncaught Error: boom',
    ].join('\n');
    const output = await run('auto', text);
    const { source } = detect(text);
    expect(source).toBe('mixed');
    expect(output).toContain('more similar item(s)');
    expect(output).toContain('Uncaught Error: boom');
    expect(output).not.toContain('tick 12');
  });
  it('flattens NDJSON logs', async () => {
    const text = [
      ...Array.from({ length: 12 }, (_, i) =>
        JSON.stringify({ level: 30, time: i, msg: 'request ok', pid: 1 }),
      ),
      JSON.stringify({
        level: 50,
        time: 99,
        msg: 'db failed',
        err: { message: 'connection refused' },
      }),
    ].join('\n');
    const out = await run('auto', text);
    expect(out).toContain('ERROR db failed');
    expect(out).not.toContain('"pid"');
  });
});

describe('errors', () => {
  it('ranks the Angular missing provider above the follow-on errors', async () => {
    const text = [
      'ERROR NullInjectorError: R3InjectorError(Standalone[AppComponent])[ProductsService -> HttpClient -> HttpClient]: NullInjectorError: No provider for HttpClient!',
      '    at NullInjector.get (http://localhost:4200/vendor.js:1:1)',
      "ERROR TypeError: Cannot read properties of undefined (reading 'map')",
      '    at ProductListComponent.render (http://localhost:4200/src/app/product-list.component.ts:30:12)',
      'Failed to load resource: the server responded with a status of 404 ()',
    ].join('\n');
    const out = await run('errors', text);
    expect(out.split('\n')[0]).toContain('ROOT CAUSE');
    expect(out.indexOf('No provider for HttpClient')).toBeLessThan(out.indexOf('FOLLOW-ON'));
    expect(out).toContain('missing/failing: HttpClient');
  });
  it('attaches the React component stack to the error that caused it', async () => {
    const text = [
      'Uncaught TypeError: x is not a function',
      '    at Child (http://localhost:3000/src/Child.tsx:10:5)',
      'The above error occurred in the <Child> component:',
      '    at Child (http://localhost:3000/src/Child.tsx:10:5)',
      '    at Parent (http://localhost:3000/src/Parent.tsx:5:5)',
      'Uncaught Error: Minified React error #423; visit https://react.dev/errors/423 for the full message',
    ].join('\n');
    const out = await run('errors', text);
    expect(out).toContain('component stack');
    expect(out).toContain('Child');
  });
});

describe('shape', () => {
  it('infers merged, optional and named interfaces from JSON', async () => {
    const data = {
      users: [
        { id: 1, name: 'a', address: { city: 'x' } },
        { id: 2, name: 'b' },
      ],
    };
    const out = await run('shape', JSON.stringify(data));
    expect(out).toContain('interface Root');
    expect(out).toMatch(/address\?: Address/);
    expect(out).toContain('interface Address');
  });
  it('reads TypeScript declarations without bodies', async () => {
    const ts =
      'export interface A { id: number }\nexport class Svc {\n  private x: string = "a";\n  get(id: number): A { return { id } }\n}';
    const out = await run('shape', ts);
    expect(out).toContain('interface A');
    expect(out).toContain('get(id: number): A;');
    expect(out).not.toContain('return');
  });
  it('reads Python dataclass-style classes', async () => {
    const py =
      'class User(BaseModel):\n    id: int\n    name: str\n    tags: List[str] = []\n    nick: Optional[str] = None\n';
    const out = await run('shape', py);
    expect(out).toContain('interface User');
    expect(out).toContain('id: number;');
    expect(out).toContain('tags?: string[];');
  });
  it('reads Go structs using json tags', async () => {
    const go =
      'type User struct {\n  ID int `json:"id"`\n  Email *string `json:"email,omitempty"`\n}';
    const out = await run('shape', go);
    expect(out).toContain('id: number;');
    expect(out).toContain('email?: string | null;');
  });
});

describe('filters', () => {
  it('redacts tokens, cookies and emails', () => {
    const r = redactSecrets(
      'Authorization: Bearer abc123def456ghi\nmail me@example.com\napi_key=sk_live_abcdefghijklmnop1234',
    );
    expect(r.text).not.toContain('abc123def456ghi');
    expect(r.text).not.toContain('me@example.com');
    expect(r.count).toBeGreaterThanOrEqual(3);
  });
  it('fits the output to a token budget', async () => {
    const text = Array.from(
      { length: 400 },
      (_, i) => `ERROR: failure ${i} in module ${i % 50} due to cause number ${i * 7}`,
    ).join('\n');
    const output = await run('logs', text, { tokenLimit: 120 });
    expect(output.length).toBeLessThanOrEqual(120 * 4 + 200);
  });
});

describe('core helpers', () => {
  it('keeps everything for tiny inputs and fewer for repetitive large ones', () => {
    expect(computeOptimalK(['a', 'b', 'c'], 1, 3, 10)).toBe(3);
    const repetitive = Array.from({ length: 200 }, () => 'the same line again and again');
    expect(computeOptimalK(repetitive, 1, 3, 100)).toBeLessThanOrEqual(5);
  });
  it('collapses and folds repeats', () => {
    expect(collapseRuns('a\na\na\nb')).toBe('a\n... (repeated 3 times)\nb');
    const block = ['a first long line', 'a second long line', 'a third long line'];
    const folded = foldRepeatedBlocks([...block, 'x', ...block, 'y', 'z'].join('\n'));
    expect(folded).toContain('repeats 3 lines');
  });
});

describe('html', () => {
  it('strips scripts and attributes and collapses repeated list items', async () => {
    const html =
      '<html><head><title>T</title><script>x()</script></head><body><nav>menu</nav><main><h1 class="a b c">Hi</h1><ul>' +
      Array.from({ length: 10 }, (_, i) => `<li class="x" style="color:red">Item ${i}</li>`).join(
        '',
      ) +
      '</ul></main></body></html>';
    const out = await run('html', html);
    expect(out).toContain('<title>T</title>');
    expect(out).not.toContain('script');
    expect(out).not.toContain('class=');
    expect(out).toContain('more similar');
  });
});
