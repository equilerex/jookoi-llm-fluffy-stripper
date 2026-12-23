import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  clean,
  detect,
  SOURCE_TYPES,
  type CleanRequest,
  type Level,
  type SourceTypeId,
} from '../src/engine';

/** Files are named `<source type>-<what it shows>.<ext>`. */
const FOLDER = 'test/samples/';
const samples = readdirSync(FOLDER).map((name) => ({
  name,
  type: name.split(/[-.]/)[0] as SourceTypeId | 'mixed',
  text: readFileSync(FOLDER + name, 'utf8'),
}));
const sample = (name: string) => samples.find((s) => s.name === name)!.text;
const ofType = (type: string) => samples.filter((s) => s.type === type);

const request = (text: string, over: Partial<CleanRequest> = {}): CleanRequest => ({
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
async function done(text: string, over: Partial<CleanRequest> = {}) {
  const result = await clean(request(text, over));
  if (result.status !== 'done') throw new Error('expected done, got ' + JSON.stringify(result));
  return result;
}
const headings = (text: string) => text.match(/^#{1,6} .+$/gm) ?? [];

describe('detection', () => {
  it.each(samples)('$name', ({ text, type }) => {
    expect(detect(text).source).toBe(type);
  });
  it('covers every source type with a sample', () => {
    const covered = new Set(samples.map((s) => s.type));
    expect(SOURCE_TYPES.map((t) => t.id).filter((id) => !covered.has(id))).toEqual([]);
  });
  it('keeps git status as it is', async () => {
    const status = 'On branch main\nChanges not staged for commit:\n\tmodified:   a.ts\n';
    expect((await done(status)).text).toBe(status);
  });
});

describe('every type', () => {
  it.each(samples)('$name gets shorter or says why not', async ({ text }) => {
    for (const level of ['light', 'normal', 'hard'] as Level[]) {
      const result = await done(text, { level });
      if (result.unchanged) expect(result.text).toBe(text);
      else expect(result.text.length).toBeLessThan(text.length);
    }
  });
  it('shortens HTML and markdown samples at the default level', async () => {
    for (const { name, text } of [...ofType('html'), ...ofType('markdown')]) {
      expect((await done(text)).unchanged, name).toBe(false);
    }
  });
});

describe('settings', () => {
  const declared = SOURCE_TYPES.flatMap((type) =>
    type.settings
      .filter((setting) => setting.id !== 'smartRename') // needs the network
      .map((setting) => ({ source: type.id, setting })),
  );
  it.each(declared)('$source: $setting.id changes a result', async ({ source, setting }) => {
    const value = typeof setting.defaultValue === 'number' ? 5 : !setting.defaultValue;
    const changes = await Promise.all(
      ofType(source).map(async ({ text }) => {
        const before = await done(text, { source });
        const after = await done(text, { source, settings: { [setting.id]: value } });
        return before.text !== after.text;
      }),
    );
    expect(changes).toContain(true);
  });
});

describe('wrong or failing choices', () => {
  it.each(['json', 'diff', 'code', 'search', 'config'] as SourceTypeId[])(
    'HTML read as %s is reported, not returned unchanged',
    async (source) => {
      const result = await clean(request(sample('html-list.html'), { source }));
      expect(result.status).toBe('wrong-type');
    },
  );
  it('a manual type that can read the text is used', async () => {
    const result = await done(sample('markdown-article.md'), { source: 'text' });
    expect(result.source).toBe('text');
  });
  it('a conversion that finds nothing gives a reason', async () => {
    const result = await clean(
      request('just some words here', { source: 'code', output: 'interfaces' }),
    );
    expect(result).toMatchObject({ status: 'failed' });
  });
  it('empty text is its own state', async () => {
    expect(await clean(request('  \n'))).toEqual({ status: 'empty' });
  });
});

describe('content that must survive', () => {
  it('markdown keeps every heading', async () => {
    for (const { name, text } of ofType('markdown')) {
      const result = await done(text, { level: 'hard' });
      for (const heading of headings(text)) expect(result.text, name).toContain(heading);
    }
  });
  it('markdown code blocks are untouched', async () => {
    const text =
      '# A\n\n## B\n\n```yaml\na:   1\n\n\n<!-- keep -->\n```\n\n\n\n<!-- drop -->\ntext\n';
    const result = await done(text);
    expect(result.text).toContain('a:   1\n\n\n<!-- keep -->');
    expect(result.text).not.toContain('drop');
    expect(result.removed).toEqual([{ what: 'comment', count: 1 }]);
  });
  it('HTML paragraphs are not cut at the default level', async () => {
    const result = await done(sample('html-article.html'));
    expect(result.text).not.toContain('…[+');
    expect(result.removed).toContainEqual({ what: 'script', count: 1 });
  });
  it('a failing log root cause is reported even when it is longer', async () => {
    const result = await done(sample('logs-angular.log'), { output: 'root-cause' });
    expect(result.text).toContain('ROOT CAUSE');
  });
});

/** Words with how often they occur. */
function wordCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of text.match(/[\p{L}\p{N}]+/gu) ?? [])
    counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}
const missingWords = (source: string, result: string) => {
  const found = wordCounts(result);
  return [...wordCounts(source)].filter(([word, n]) => (found.get(word) ?? 0) < n).map(([w]) => w);
};
function visibleText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc
    .querySelectorAll('script, style, svg, [hidden], [aria-hidden=true]')
    .forEach((el) => el.remove());
  // Without a space, neighbouring elements would read as one word.
  doc.body.querySelectorAll('*').forEach((el) => el.before(' '));
  return doc.body.textContent ?? '';
}

describe('Light keeps every visible word', () => {
  it.each(ofType('markdown'))('$name', async ({ text }) => {
    const source = text
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<img[^>]*shields\.io[^>]*>/g, '')
      .replace(/\[!\[[^\]]*\]\([^)]*shields\.io[^)]*\)\]\([^)]*\)/g, '');
    expect(missingWords(source, (await done(text, { level: 'light' })).text)).toEqual([]);
  });
  it.each(ofType('html').filter((s) => s.name !== 'html-table-rows.html'))(
    '$name in every output',
    async ({ text }) => {
      for (const output of ['html', 'markdown', 'text'] as const) {
        const result = await done(text, { level: 'light', output });
        expect(missingWords(visibleText(text), result.text), output).toEqual([]);
      }
    },
  );
});

describe('markdown levels', () => {
  const guide = sample('markdown-guide.md');

  it('each level is shorter than the one before', async () => {
    const [light, normal, hard] = await Promise.all(
      (['light', 'normal', 'hard'] as const).map((level) => done(guide, { level })),
    );
    expect(normal!.text.length).toBeLessThan(light!.text.length);
    expect(hard!.text.length).toBeLessThan(normal!.text.length);
  });
  it('Normal keeps sentences and lists, and marks what it cut', async () => {
    const { text, removed } = await done(guide);
    expect(text).toMatch(/^# Import guide/);
    expect(text).toContain('Most people hardly notice them.');
    expect(text).toContain('[image: Screen with a progress banner]');
    expect(text).toContain('- Error code E13');
    expect(text).toContain('[the FAQ](/faq)');
    expect(text).toMatch(/… 14 more rows/);
    expect(text).toMatch(/… \d+ lines removed/);
    expect(removed.map((r) => r.what)).toEqual(
      expect.arrayContaining(['frontmatter block', 'badge', 'comment', 'table row', 'code line']),
    );
  });
  it('Hard keeps the first sentence and rules', async () => {
    const { text } = await done(guide, { level: 'hard' });
    expect(text).toContain('This guide explains how imports work.');
    expect(text).toContain('You must keep the file under 50 MB.');
    expect(text).not.toContain('Most people hardly notice them.');
    expect(text).not.toContain('/faq');
  });
  it('keep terms survive Hard', async () => {
    const { text } = await done(guide, {
      level: 'hard',
      keepTerms: ['most people', 'step 30', 'Plan 20', 'E13'],
    });
    for (const kept of ['Most people hardly', 'step 30', 'Plan 20', 'Error code E13'])
      expect(text).toContain(kept);
  });
  it('plain text has no markup', async () => {
    const { text } = await done(guide, { output: 'text' });
    expect(text).not.toMatch(/^#|\*\*|\]\(/m);
    expect(text).toContain('Open the import page.');
  });
});

describe('HTML outputs', () => {
  const blog = sample('html-blog.html');

  it('markdown keeps the structure', async () => {
    const { text } = await done(blog, { output: 'markdown' });
    for (const part of [
      '# How imports work',
      '**bold claim** and a [link](/faq)',
      '## Limits\n|Plan|Rows|\n|-|-|\n|Free|1,000|\n|Team|50\\|000|',
      '```bash\nnpm run import\n  --file a.csv\n```',
      '1. Pick a file\n   - CSV\n   - JSON\n2. Press start',
      '> It just works.',
      '[image: Chart of import times]',
      '[email input: mail]',
      '[button: Subscribe]',
    ])
      expect(text).toContain(part);
    expect(text).not.toContain('secret draft');
  });
  it('plain text does not escape table cells', async () => {
    expect((await done(blog, { output: 'text' })).text).toContain('Team | 50|000');
  });
  it('Normal never collapses paragraphs, and names collapsed menu items', async () => {
    const { text } = await done(blog);
    expect(text).toContain('The fourth one matters a lot.');
    expect(text).toContain('… 3 more similar: Customers, Reports, Settings');
  });
  it('Hard drops menus and footers', async () => {
    const { text } = await done(blog, { level: 'hard' });
    expect(text).not.toContain('Orders');
    expect(text).not.toContain('Contact us');
  });
  it('keep terms survive in every output', async () => {
    for (const output of ['html', 'markdown', 'text'] as const) {
      const result = await done(sample('html-list.html'), { output, keepTerms: ['Item 7'] });
      expect(result.text.split('… ')[0], output).toContain('Item 7');
      const hard = await done(blog, { output, level: 'hard', keepTerms: ['contact'] });
      expect(hard.text, output).toContain('Contact us');
    }
  });
  it('long minified HTML keeps its content', async () => {
    const page = '<main>' + '<section><h2>Head</h2><p>Unbroken</p></section>'.repeat(3) + '</main>';
    const big = page.replace('Unbroken', 'x'.repeat(3000) + 'END');
    expect((await done(big)).text).toContain('END');
  });
  it('sentences with inline tags stay on one line', async () => {
    expect((await done(blog)).text).toContain(
      'has a <strong>bold claim</strong> and a <a href="/faq">link</a>.</p>',
    );
  });
  it('template syntax inside a list is kept', async () => {
    const template =
      '<ul class="feed">@for (item of feedItems; track item.id) {<li class="row"><b>{{ item.name }}</b></li>}</ul>';
    for (const output of ['html', 'markdown', 'text'] as const)
      expect((await done(template, { source: 'html', output })).text).toContain('feedItems');
  });
  it('neighbouring labels do not run together', async () => {
    const row = '<div class="tag"><span class="a">news</span><span class="b">48</span></div>';
    for (const output of ['html', 'markdown', 'text'] as const)
      expect((await done(row, { source: 'html', output })).text).toContain('news 48');
  });
  it('table rows without a table are kept', async () => {
    expect((await done(sample('html-table-rows.html'))).text).toContain('<td>Team</td>');
  });
  it('a token limit tightens the result before cutting it', async () => {
    const { text, cutToFit } = await done(blog, { output: 'markdown', tokenLimit: 180 });
    expect(cutToFit).toBe(false);
    expect(text).toContain('# How imports work');
  });
});
