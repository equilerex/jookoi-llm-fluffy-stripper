import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startApp } from '../src/app';
import { countOf, sizeChange } from '../src/engine';

/** The page as a user meets it: index.html, the panels and the engine together. */

const page = readFileSync('index.html', 'utf8');
const HTML = readFileSync('test/samples/html-blog.html', 'utf8');
const element = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const shown = (id: string) => !element(id).closest('[hidden]');
const outputText = () => element('outputEditor').querySelector('.cm-content')!.textContent ?? '';
const labels = (id: string) => [...element(id).querySelectorAll('label')].map((l) => l.textContent);
const clipboard = { readText: vi.fn(), writeText: vi.fn() };

async function paste(text: string): Promise<void> {
  clipboard.readText.mockResolvedValue(text);
  element('paste').click();
  await settled();
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 60));
async function choose(id: string, value: string): Promise<void> {
  const host = element(id);
  if (host instanceof HTMLSelectElement) {
    host.value = value;
    host.dispatchEvent(new Event('change'));
  } else host.querySelector<HTMLInputElement>(`[value="${value}"]`)!.click();
  await settled();
}

// jsdom has no layout, CodeMirror measures text.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = new DOMParser().parseFromString(page, 'text/html').body.innerHTML;
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  clipboard.writeText.mockReset().mockResolvedValue(undefined);
  startApp();
});

describe('states', () => {
  it('empty: no controls, nothing to copy, a sample to try', async () => {
    expect(shown('controls')).toBe(false);
    expect(element<HTMLButtonElement>('copy').disabled).toBe(true);
    element('sample').click();
    await settled();
    expect(element<HTMLSelectElement>('type').selectedOptions[0]!.textContent).toBe('Auto: HTML');
    expect(outputText()).toContain('# Fluffy pancakes');
    expect(outputText()).toContain('Write to <redacted:email>');
    expect(element('report').textContent).toContain('1 secret hidden');
  });
  it('the sample shows Markdown without changing the remembered output', async () => {
    element('sample').click();
    await settled();
    await choose('levels', 'hard');
    expect(element('outputs').querySelector<HTMLInputElement>(':checked')!.value).toBe('markdown');
    await paste(HTML);
    expect(element('outputs').querySelector<HTMLInputElement>(':checked')!.value).toBe('html');
    expect(element('levels').querySelector<HTMLInputElement>(':checked')!.value).toBe('hard');
  });
  it('done: type, outputs, hint and report', async () => {
    await paste(HTML);
    expect(element<HTMLSelectElement>('type').selectedOptions[0]!.textContent).toBe('Auto: HTML');
    expect(labels('outputs')).toEqual(['HTML', 'Markdown', 'Plain text']);
    expect(element('levelHint').textContent).toContain('repeated rows');
    expect(element('report').textContent).toMatch(
      /\d+% smaller.*tokens.*Removed: .*3 repeated items/,
    );
  });
  it('wrong type: says so, offers the fix, blocks Copy', async () => {
    await paste(HTML);
    await choose('type', 'json');
    expect(element('wrongTypeText').textContent).toBe('This looks like HTML, not JSON.');
    expect(shown('controls')).toBe(false);
    expect(element<HTMLButtonElement>('copy').disabled).toBe(true);
    element('fixType').click();
    await settled();
    expect(shown('wrongType')).toBe(false);
    expect(outputText()).toContain('How imports work');
  });
  it('failed: gives the reason', async () => {
    await paste('just some words here');
    await choose('type', 'code');
    await choose('outputs', 'interfaces');
    expect(shown('emptyOutput')).toBe(true);
    expect(element('emptyText').textContent).not.toBe('');
    expect(shown('outputs')).toBe(true);
  });
  it('nothing to remove: offers the next level', async () => {
    await paste('id,total\n1,2\n3,4\n5,6');
    expect(element('report').textContent).toContain('Nothing to remove');
    expect(element('nextLevel').textContent).toBe('Try Hard');
    element('nextLevel').click();
    await settled();
    expect(element('levels').querySelector<HTMLInputElement>('[value=hard]')!.checked).toBe(true);
    expect(shown('nextLevel')).toBe(false);
  });
  it('a conversion has no levels and no token limit', async () => {
    await paste('{"a": 1, "b": [1, 2, 3]}');
    await choose('outputs', 'interfaces');
    expect(outputText()).toContain('interface');
    expect(shown('levelField')).toBe(false);
    expect(shown('tokenLimitField')).toBe(false);
  });
  it('mixed: names the parts and hides Get', async () => {
    await paste(readFileSync('test/samples/mixed-api-and-console.txt', 'utf8'));
    expect(element<HTMLSelectElement>('type').selectedOptions[0]!.textContent).toMatch(
      /^Auto: Mixed \(.*JSON.*\)$/,
    );
    expect(shown('outputField')).toBe(false);
  });
});

describe('actions', () => {
  it('Show removed is offered only when the format stays the same', async () => {
    expect(shown('showRemoved')).toBe(false);
    await paste(HTML);
    expect(shown('showRemoved')).toBe(true);
    element('showRemoved').click();
    expect(shown('outputEditor')).toBe(false);
    await choose('outputs', 'markdown');
    expect(shown('showRemoved')).toBe(false);
    expect(shown('outputEditor')).toBe(true);
  });
  it('Copy writes the text on screen', async () => {
    await paste(HTML);
    await choose('outputs', 'markdown');
    element('copy').click();
    await settled();
    expect(clipboard.writeText.mock.calls[0]![0]).toContain('# How imports work');
    expect(element('copy').textContent).toBe('Copied');
  });
  it('a blocked clipboard leads to the keyboard', async () => {
    clipboard.readText.mockRejectedValue(new Error('denied'));
    element('paste').click();
    await settled();
    expect(element('sourceMessage').textContent).toContain('Ctrl+V');
  });
  it('Clear returns to Auto and the empty state', async () => {
    await paste(HTML);
    await choose('type', 'text');
    element('clear').click();
    await settled();
    expect(element<HTMLSelectElement>('type').value).toBe('auto');
    expect(shown('controls')).toBe(false);
  });
  it('fine-tune counts changes and resets', async () => {
    await paste(HTML);
    element('typeSettings').querySelector<HTMLInputElement>('input')!.click();
    element('hideSecrets').click();
    await settled();
    expect(element('fineTuneTitle').textContent).toBe('Fine-tune (2 changed)');
    element('resetSettings').click();
    await settled();
    expect(element('fineTuneTitle').textContent).toBe('Fine-tune');
    expect(element<HTMLInputElement>('hideSecrets').checked).toBe(true);
  });
  it('output and level are remembered per type, the type and the text are not', async () => {
    await paste(HTML);
    await choose('outputs', 'markdown');
    await choose('levels', 'light');
    const stored = JSON.stringify({ ...localStorage });
    expect(stored).not.toContain('imports');
    document.body.innerHTML = new DOMParser().parseFromString(page, 'text/html').body.innerHTML;
    startApp();
    expect(element<HTMLSelectElement>('type').value).toBe('auto');
    await paste(HTML);
    expect(element('outputs').querySelector<HTMLInputElement>(':checked')!.value).toBe('markdown');
    expect(element('levels').querySelector<HTMLInputElement>(':checked')!.value).toBe('light');
  });
  it('damaged stored preferences are ignored', async () => {
    localStorage.setItem('fluff-preferences', '{"html":{"output":"nope","level":7},"x":1}');
    document.body.innerHTML = new DOMParser().parseFromString(page, 'text/html').body.innerHTML;
    startApp();
    await paste(HTML);
    expect(element('outputs').querySelector<HTMLInputElement>(':checked')!.value).toBe('html');
  });
});

describe('report wording', () => {
  it('counts and percentages', () => {
    expect(countOf(1, 'secret')).toBe('1 secret');
    expect(countOf(2, 'image address')).toBe('2 image addresses');
    expect(countOf(3, 'long text (cut)')).toBe('3 long texts (cut)');
    expect(sizeChange(100, 40)).toBe('60% smaller');
    expect(sizeChange(1000, 999)).toBe('Less than 1% smaller');
    expect(sizeChange(100, 130)).toBe('30% longer');
  });
});
