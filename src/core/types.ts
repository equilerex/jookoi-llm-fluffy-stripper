export type Kind =
  | 'logs' | 'tests' | 'json' | 'search' | 'diff' | 'config' | 'tabular'
  | 'html' | 'code' | 'text' | 'errors';

export interface Options {
  /** Minified view: no indentation or newlines where the format allows it. */
  compact: boolean;
  keepInfo: boolean;
  /** JSON arrays: how many leading items to keep as examples. */
  sample: number;
  /** JSON arrays: 'sample' keeps examples, 'table' keeps every row in a compact table. */
  jsonArrays: 'sample' | 'table';
  maxLen: number;
  textOnly: boolean;
  keepClass: boolean;
  /** HTML: keep only <main>/<article> and drop nav/footer/aside. Off by default because it can drop real content. */
  mainOnly: boolean;
  /** Terms whose matching lines/items/hunks are always kept. */
  pins: string[];
  /** Compression strength: below 1 keeps less, above 1 keeps more. */
  bias: number;
}

export const defaultOptions: Options = {
  compact: false,
  keepInfo: false,
  sample: 1,
  jsonArrays: 'sample',
  maxLen: 200,
  textOnly: false,
  keepClass: false,
  mainOnly: false,
  pins: [],
  bias: 1,
};

export type Compressor = (text: string, options: Options) => string | Promise<string>;
