import './style.css';
import { createEditor } from './ui/editor';
import { createDiffPanel, type DiffPanel } from './ui/diff';
import { runPipeline, type ModeId, type PipelineOptions } from './core/pipeline';
import { defaultOptions } from './core/types';
import { estimateTokens } from './core/util';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface ModeInfo {
  id: ModeId;
  label: string;
  hint: string;
  /** Settings (data-opt values in index.html) that apply to this mode. */
  options: string[];
}

const HTML_OPTIONS = ['textOnly', 'keepClass', 'mainOnly'];
const MODES: ModeInfo[] = [
  { id: 'auto', label: 'Auto-detect', hint: 'Not sure, or a mix? Looks at what you pasted and picks the cleaner. A paste with logs, JSON and code blocks is split and each part is cleaned on its own.', options: ['keepInfo', 'jsonArrays', 'sample', ...HTML_OPTIONS, 'maxLen'] },
  { id: 'logs', label: 'Console / error log', hint: 'Keeps errors, warnings and stack traces. Merges repeated errors into one line with a count, drops timestamps and info chatter, collapses library stack frames.', options: ['keepInfo', 'maxLen'] },
  { id: 'tests', label: 'Test results', hint: 'Drops passing tests. Keeps failures with their details, plus the totals line.', options: ['keepInfo', 'maxLen'] },
  { id: 'json', label: 'JSON', hint: 'Long lists keep a few examples plus error rows and unusual rows, and the rest are summarised by their fields. Long strings are shortened.', options: ['jsonArrays', 'sample', 'maxLen'] },
  { id: 'html', label: 'HTML', hint: 'Removes scripts, styles, hidden elements and most attributes, drops empty wrapper tags, and collapses repeated items such as list rows.', options: [...HTML_OPTIONS, 'maxLen'] },
  { id: 'search', label: 'Search results (grep)', hint: 'file:line:text output. Caps the matches kept per file and keeps lines that look like errors.', options: ['maxLen'] },
  { id: 'diff', label: 'Git diff', hint: 'Keeps the changed lines with a little context, drops index lines, and limits very large diffs.', options: [] },
  { id: 'config', label: 'Config (YAML / TOML / INI)', hint: 'Removes comments and blank lines, folds repeated blocks, and drops bookkeeping fields from kubectl output.', options: [] },
  { id: 'tabular', label: 'CSV / table', hint: 'Keeps the header and a few rows, then describes the columns of the rest.', options: ['jsonArrays'] },
  { id: 'text', label: 'Plain text', hint: 'Keeps the most informative sentences, drops near-duplicates.', options: [] },
  { id: 'code', label: 'Code outline', hint: 'JavaScript, TypeScript and Python. Keeps imports and signatures, replaces long function bodies with a one-line summary.', options: [] },
  { id: 'errors', label: 'Frontend errors', hint: 'For a pile of console errors (Angular, React, Vue). Works out the most likely root cause and lists the rest as follow-on errors.', options: [] },
  { id: 'shape', label: '→ TypeScript interfaces', hint: 'Turns data (JSON, YAML, XML, CSV...) or declarations (TS, Python, Go, Java, SQL, GraphQL...) into TypeScript interfaces.', options: [] },
  { id: 'deobfuscate', label: 'Format / deobfuscate code', hint: 'Re-indents minified code with Prettier. Obfuscated or bundled JavaScript is unpacked first with webcrack (needs internet).', options: ['smartRename'] },
];
const MODE_BY_ID = new Map(MODES.map((m) => [m.id, m]));
/** Tools whose output does not change with the minified toggle, so they run once. */
const SINGLE_RUN = new Set<ModeId>(['deobfuscate']);

let mode: ModeId = 'auto';
try { mode = (localStorage.getItem('fluff-mode') as ModeId) || 'auto'; } catch { /* storage unavailable */ }
if (!MODE_BY_ID.has(mode)) mode = 'auto';
let view: 'readable' | 'min' = 'readable';
let readable = '';
let minified = '';
let diffPanel: DiffPanel | null = null;
let sequence = 0;

const input = createEditor($('inputHost'), { onChange: () => schedule() });
const output = createEditor($('outputHost'), { readOnly: true });

const chipHost = $('modes');
MODES.forEach((m) => {
  const b = document.createElement('button');
  b.className = 'btn';
  b.textContent = m.label;
  b.dataset.mode = m.id;
  b.title = m.hint;
  b.onclick = () => setMode(m.id);
  chipHost.appendChild(b);
});

function setMode(next: ModeId): void {
  mode = next;
  try { localStorage.setItem('fluff-mode', next); } catch { /* ignore */ }
  void render();
}

function readOptions(compact: boolean): PipelineOptions {
  const pins = $<HTMLInputElement>('pins').value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const budget = Number($<HTMLInputElement>('budget').value);
  return {
    ...defaultOptions,
    compact,
    pins,
    keepInfo: $<HTMLInputElement>('keepInfo').checked,
    sample: Number($<HTMLInputElement>('sample').value) || 1,
    jsonArrays: $<HTMLSelectElement>('jsonArrays').value as 'sample' | 'table',
    textOnly: $<HTMLInputElement>('textOnly').checked,
    keepClass: $<HTMLInputElement>('keepClass').checked,
    mainOnly: $<HTMLInputElement>('mainOnly').checked,
    maxLen: Number($<HTMLInputElement>('maxLen').value) || 200,
    redact: $<HTMLInputElement>('redact').checked,
    budgetTokens: budget > 0 ? budget : null,
    smartRename: $<HTMLInputElement>('smartRename').checked,
  };
}

const fmt = (n: number) => n.toLocaleString();

async function process(text: string, compact: boolean) {
  try {
    return await runPipeline(mode, text, readOptions(compact));
  } catch (e) {
    return { output: 'Error: ' + (e as Error).message, detected: '', notes: [] as string[] };
  }
}

function showModeUi(): void {
  const info = MODE_BY_ID.get(mode)!;
  chipHost.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.mode === mode)));
  $('modeHint').textContent = info.hint;
  document.querySelectorAll<HTMLElement>('#modeOptions label').forEach((l) => { l.hidden = !info.options.includes(l.dataset.opt ?? ''); });
  $('viewReadable').setAttribute('aria-pressed', String(view === 'readable'));
  $('viewMin').setAttribute('aria-pressed', String(view === 'min'));
}

async function render(): Promise<void> {
  const mine = ++sequence;
  const text = input.get();
  showModeUi();

  const first = await process(text, false);
  const second = SINGLE_RUN.has(mode) ? first : await process(text, true);
  if (mine !== sequence) return; // a newer render started while this one was running

  readable = first.output;
  minified = second.output;
  output.set(view === 'readable' ? readable : minified);

  const before = estimateTokens(text);
  const after = estimateTokens(minified);
  const detected = mode === 'auto' && first.detected ? 'detected as ' + first.detected + ' · ' : '';
  $('inStats').textContent = text ? fmt(text.length) + ' chars · ~' + fmt(before) + ' tokens' : '';
  $('outStats').textContent = text
    ? detected + 'readable ~' + fmt(estimateTokens(readable)) + ' · minified ~' + fmt(after) + ' tokens · ' + (before ? Math.max(0, Math.round((1 - after / before) * 100)) : 0) + '% smaller'
    : '';
  $('notes').textContent = first.notes.join(' · ');
}

let timer: number | undefined;
function schedule(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => { void render(); }, 200);
}
['pins', 'budget', 'keepInfo', 'jsonArrays', 'sample', 'textOnly', 'keepClass', 'mainOnly', 'maxLen', 'redact', 'smartRename']
  .forEach((id) => $(id).addEventListener('input', schedule));

$('viewReadable').onclick = () => { view = 'readable'; output.set(readable); showModeUi(); };
$('viewMin').onclick = () => { view = 'min'; output.set(minified); showModeUi(); };

async function writeClipboard(value: string): Promise<void> {
  try { await navigator.clipboard.writeText(value); } catch {
    const t = document.createElement('textarea');
    t.value = value;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
}

function flash(button: HTMLElement, message: string): void {
  const original = button.dataset.label ?? (button.dataset.label = button.textContent ?? '');
  button.textContent = message;
  setTimeout(() => { button.textContent = original; }, 1400);
}

$('copy').onclick = async () => { await writeClipboard(view === 'readable' ? readable : minified); flash($('copy'), 'Copied'); };
$('copyMin').onclick = async () => { await writeClipboard(minified); flash($('copyMin'), 'Copied'); };

// Read the clipboard, clean and minify it, write it back. Falls back to the paste box if reads are blocked.
$('clipMin').onclick = async () => {
  const button = $('clipMin');
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch { text = input.get(); }
  if (!text.trim()) { flash(button, 'Clipboard empty'); return; }
  const result = await process(text, true);
  if (result.output.startsWith('Error: ')) { input.set(text); flash(button, 'Failed, see result'); return; }
  await writeClipboard(result.output);
  input.set(text);
  const saved = Math.max(0, Math.round((1 - estimateTokens(result.output) / estimateTokens(text)) * 100));
  flash(button, 'Clipboard cleaned, ' + saved + '% smaller');
};

const panel = $<HTMLDetailsElement>('diffPanel');
async function ensureDiff(): Promise<DiffPanel> {
  if (!diffPanel) diffPanel = await createDiffPanel($('diffHost'));
  return diffPanel;
}
panel.addEventListener('toggle', () => { if (panel.open) void ensureDiff(); });
$('diffUse').onclick = async () => { (await ensureDiff()).setTexts(input.get(), view === 'readable' ? readable : minified); panel.open = true; };
$('diffClear').onclick = async () => { (await ensureDiff()).clear(); };

void render();
