import type { Options } from '../core/types';

/**
 * Unminify / deobfuscate / format.
 *  1. Obfuscated or bundled code goes through webcrack (unpack bundles, undo obfuscator.io string
 *     arrays, unminify). Loaded from jsDelivr on first use, version pinned.
 *  2. Optional Wakaru "smart rename" gives mangled identifiers readable names. Also from jsDelivr.
 *  3. Prettier (bundled, language plugins lazy-loaded) formats the result.
 * The network is touched only when step 1 or 2 actually runs; if a load fails the step is skipped
 * and the output says so.
 */

const WEBCRACK_URL = 'https://cdn.jsdelivr.net/npm/webcrack@2.16.0/+esm';
const WAKARU_URL = 'https://cdn.jsdelivr.net/npm/@wakaru/unminify@0.2.2/+esm';

export type Language = 'js' | 'ts' | 'css' | 'html' | 'json' | 'yaml' | 'unknown';

export function detectLanguage(code: string): Language {
  const t = code.trim();
  if (/^[[{]/.test(t)) {
    try {
      JSON.parse(t);
      return 'json';
    } catch {
      /* maybe JS */
    }
  }
  if (/^<!doctype html|^<html|^<[a-z][\w-]*[\s>]/i.test(t)) return 'html';
  if (
    /(?:^|\})\s*[.#@]?[\w-]+(?:\s*[>+~,.#:[\]=\w-]+)*\s*\{[^{}]*:[^{}]*;?[^{}]*\}/.test(t) &&
    !/\b(?:function|const|let|var|=>|import|class)\b/.test(t)
  )
    return 'css';
  if (
    /\b(?:interface|enum|namespace)\s+\w+|:\s*(?:string|number|boolean|void|any)\b|<\w+>\(/.test(t)
  )
    return 'ts';
  if (/\b(?:function|const|let|var|import|export|class|=>)\b/.test(t)) return 'js';
  if (/^[\w.-]+:\s/m.test(t)) return 'yaml';
  return 'unknown';
}

export interface Suspicion {
  minified: boolean;
  obfuscated: boolean;
  bundled: boolean;
}

export function inspectCode(code: string): Suspicion {
  const lines = code.split('\n');
  const avgLine = code.length / Math.max(1, lines.length);
  const hexNames = (code.match(/\b_0x[0-9a-f]{3,6}\b/g) ?? []).length;
  const shortIdents = (code.match(/\b(?:var|let|const|function)\s+[a-zA-Z_$]{1,2}\b/g) ?? [])
    .length;
  return {
    minified: avgLine > 200 || (lines.length < 5 && code.length > 800),
    obfuscated:
      hexNames > 20 ||
      /\bparseInt\([^)]*\)\s*\/\s*0x/.test(code) ||
      /while\s*\(\s*!!\[\]\s*\)/.test(code),
    bundled: /__webpack_require__|webpackChunk|browserify/.test(code) && shortIdents > 5,
  };
}

/** Run a string of code in a sandboxed, origin-less iframe; webcrack uses this to evaluate string-array decoders. */
function iframeSandbox(code: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.style.display = 'none';
    const id = Math.random().toString(36).slice(2);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('sandbox timeout'));
    }, 8000);
    const onMessage = (event: MessageEvent) => {
      if (event.data?.id !== id) return;
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.result);
    };
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      frame.remove();
    };
    window.addEventListener('message', onMessage);
    frame.srcdoc =
      '<script>try{const r=(0,eval)(' +
      JSON.stringify(code) +
      ');parent.postMessage({id:' +
      JSON.stringify(id) +
      ',result:r},"*")}catch(e){parent.postMessage({id:' +
      JSON.stringify(id) +
      ',error:String(e)},"*")}<\/script>';
    document.body.appendChild(frame);
  });
}

async function prettify(code: string, language: Language): Promise<string> {
  const prettier = await import('prettier/standalone');
  const estree = (await import('prettier/plugins/estree')).default;
  const babel = (await import('prettier/plugins/babel')).default;
  const options = { printWidth: 100 };
  switch (language) {
    case 'html': {
      const html = (await import('prettier/plugins/html')).default;
      const css = (await import('prettier/plugins/postcss')).default;
      return prettier.format(code, {
        ...options,
        parser: 'html',
        plugins: [html, estree, babel, css],
      });
    }
    case 'css': {
      const css = (await import('prettier/plugins/postcss')).default;
      return prettier.format(code, { ...options, parser: 'css', plugins: [css] });
    }
    case 'yaml': {
      const yaml = (await import('prettier/plugins/yaml')).default;
      return prettier.format(code, { ...options, parser: 'yaml', plugins: [yaml] });
    }
    case 'json':
      return prettier.format(code, { ...options, parser: 'json', plugins: [babel, estree] });
    default:
      return prettier.format(code, {
        ...options,
        parser: language === 'ts' ? 'babel-ts' : 'babel',
        plugins: [babel, estree],
      });
  }
}

type Webcrack = (code: string, options: object) => Promise<{ code: string }>;
type WakaruRun = (file: { source: string; path: string }) => Promise<{ code: string }>;

async function loadWebcrack(): Promise<Webcrack> {
  const mod = (await import(/* @vite-ignore */ WEBCRACK_URL)) as {
    webcrack?: Webcrack;
    default?: { webcrack?: Webcrack };
  };
  const fn = mod.webcrack ?? mod.default?.webcrack;
  if (!fn) throw new Error('webcrack export not found');
  return fn;
}

async function loadWakaru(): Promise<WakaruRun> {
  const mod = (await import(/* @vite-ignore */ WAKARU_URL)) as {
    runDefaultTransformationRules?: WakaruRun;
    default?: { runDefaultTransformationRules?: WakaruRun };
  };
  const fn = mod.runDefaultTransformationRules ?? mod.default?.runDefaultTransformationRules;
  if (!fn) throw new Error('wakaru export not found');
  return fn;
}

export interface DeobfuscateOptions {
  smartRename: boolean;
}
export interface DeobfuscateResult {
  code: string;
  steps: string[];
}

export async function deobfuscate(
  code: string,
  opts: DeobfuscateOptions,
): Promise<DeobfuscateResult> {
  const steps: string[] = [];
  let current = code;
  const language = detectLanguage(code);
  const isScript = language === 'js' || language === 'ts' || language === 'unknown';
  const suspicion = isScript ? inspectCode(code) : null;
  if (suspicion?.minified) steps.push('minified input');

  if (suspicion && (suspicion.obfuscated || suspicion.bundled)) {
    try {
      const webcrack = await loadWebcrack();
      const result = await webcrack(current, {
        unpack: true,
        deobfuscate: true,
        unminify: true,
        jsx: true,
        mangle: false,
        sandbox: iframeSandbox,
      });
      current = result.code;
      steps.push(
        'webcrack: ' +
          [suspicion.obfuscated && 'deobfuscated', suspicion.bundled && 'unpacked bundle']
            .filter(Boolean)
            .join(' + '),
      );
    } catch (e) {
      steps.push('webcrack could not run (' + (e as Error).message + '); skipped');
    }
  }

  if (opts.smartRename && isScript) {
    try {
      const run = await loadWakaru();
      const result = await run({ source: current, path: 'input.js' });
      current = result.code;
      steps.push('wakaru: renamed mangled identifiers');
    } catch (e) {
      steps.push('wakaru could not run (' + (e as Error).message + '); skipped smart rename');
    }
  }

  try {
    const target = language === 'unknown' ? 'js' : language;
    current = await prettify(current, target);
    steps.push('prettier: formatted as ' + target);
  } catch (e) {
    steps.push(
      'prettier could not parse the input (' +
        String((e as Error).message).split('\n')[0] +
        '); returned unformatted',
    );
  }
  return { code: current, steps };
}

export async function runDeobfuscate(
  text: string,
  options: Options & { smartRename?: boolean },
): Promise<string> {
  const { code, steps } = await deobfuscate(text, { smartRename: !!options.smartRename });
  return code.replace(/\s+$/, '') + '\n\n/* ' + steps.join(' | ') + ' */';
}
