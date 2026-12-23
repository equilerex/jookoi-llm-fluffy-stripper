export interface Options {
  /** Minified view: no indentation or newlines where the format allows it. */
  compact: boolean;
  keepInfo: boolean;
  /** JSON arrays: how many leading items to keep as examples. */
  sample: number;
  /** JSON arrays: 'sample' keeps examples, 'table' keeps every row in a compact table. */
  jsonArrays: 'sample' | 'table';
  maxLen: number;
  keepClass: boolean;
  /** HTML: keep only <main>/<article> and drop nav/footer/aside. */
  mainOnly: boolean;
  /** Terms whose matching lines/items/hunks are always kept. */
  pins: string[];
  /** Compression strength: below 1 keeps less, above 1 keeps more. */
  bias: number;
  /** Called by a cleaner for what it removed, for example ('script', 1). */
  report?: (what: string, count: number) => void;
}

export type Compressor = (text: string, options: Options) => string | Promise<string>;
