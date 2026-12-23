import type { SourceTypeId } from '../contract';
import { code } from './code';
import { config } from './config';
import { diff } from './diff';
import { html } from './html';
import { json } from './json';
import { logs } from './logs';
import { markdown } from './markdown';
import { search } from './search';
import type { SourceType } from './source-type';
import { table } from './table';
import { tests } from './tests';
import { text } from './text';

/** Every source type, in the order the UI lists them. A type exists when it is in this list. */
export const SOURCE_TYPES: readonly SourceType[] = [
  html,
  markdown,
  logs,
  tests,
  json,
  code,
  diff,
  search,
  config,
  table,
  text,
];

const BY_ID = new Map(SOURCE_TYPES.map((type) => [type.id, type]));

export function sourceType(id: SourceTypeId): SourceType {
  const type = BY_ID.get(id);
  if (!type) throw new Error('Unknown source type: ' + id);
  return type;
}
