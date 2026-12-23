/** Signal keyword tables, taken from Headroom's signals/keyword_detector.rs. */
export const ERROR_WORDS = [
  'error',
  'exception',
  'fail',
  'failed',
  'failure',
  'fatal',
  'critical',
  'crash',
  'panic',
  'abort',
  'timeout',
  'denied',
  'rejected',
];
export const WARNING_WORDS = ['warn', 'warning'];
export const IMPORTANCE_WORDS = ['important', 'note', 'todo', 'fixme', 'hack', 'xxx', 'bug', 'fix'];
// `token` is deliberately absent: it matches every mention of LLM tokens.
export const SECURITY_WORDS = ['security', 'auth', 'password', 'secret'];

const wordRegex = (words: string[]) => new RegExp('\\b(?:' + words.join('|') + ')\\b', 'i');

export const ERROR_RX = wordRegex(ERROR_WORDS);
export const WARNING_RX = wordRegex(WARNING_WORDS);
export const IMPORTANCE_RX = wordRegex(IMPORTANCE_WORDS);
export const SECURITY_RX = wordRegex(SECURITY_WORDS);

/** Substring match on lowercased JSON, as Headroom's SmartCrusher does for array items. */
const ITEM_ERROR_SUBSTRINGS = [
  'error',
  'exception',
  'failed',
  'failure',
  'critical',
  'fatal',
  'crash',
  'panic',
  'abort',
  'timeout',
  'denied',
  'rejected',
];

export function itemLooksLikeError(item: unknown): boolean {
  const text = JSON.stringify(item);
  if (!text) return false;
  // "error": null / false / "" is the absence of an error, not an error.
  const cleaned = text.replace(
    /"[\w-]*(?:error|errors|exception)[\w-]*"\s*:\s*(?:null|false|""|\[\]|\{\})/gi,
    '',
  );
  const lower = cleaned.toLowerCase();
  return ITEM_ERROR_SUBSTRINGS.some((w) => lower.includes(w));
}
