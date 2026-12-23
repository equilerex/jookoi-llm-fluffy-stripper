import { cleanHtml } from '../compressors/html';
import { htmlToMarkdown, htmlToText } from '../compressors/html-markdown';
import { interfacesOutput } from './interfaces-output';
import { shareOf, type SourceType } from './source-type';

const LEADING_NOISE = /^(?:\s|<!--[\s\S]*?-->)+/;
/** Angular, Handlebars and Jinja control lines before the first tag. */
const LEADING_TEMPLATE_LINES = /^(?:(?:@|\{\{|\{%|\})[^\n]*\n\s*)+/;
const DOCUMENT_START = /^<(?:!doctype html|html)\b/i;
const XML_START = /^<\?xml\b/i;
const TAG = /<\/?[a-z][\w:-]*(?:\s(?:"[^"]*"|'[^']*'|[^<>"'])*)?\/?>/gi;
const TAG_LINE = /<\/?[a-z][\w:-]*(?:[\s/>]|$)/i;

const withoutLeadingNoise = (text: string) => text.replace(LEADING_NOISE, '');
const hasTag = (text: string) => text.search(TAG) >= 0;

export const html: SourceType = {
  id: 'html',
  label: 'HTML / XML',
  detect(sample) {
    const start = withoutLeadingNoise(sample.trimmed);
    if (DOCUMENT_START.test(start) || XML_START.test(start)) return 0.98;
    const tags = sample.trimmed.slice(0, 20000).match(TAG)?.length ?? 0;
    if (tags < 2) return 0;
    const lineShare = shareOf(sample, (line) => TAG_LINE.test(line));
    // Text that merely contains tags, such as JSX or prose, does not start with one.
    return /^<[a-z]/i.test(start.replace(LEADING_TEMPLATE_LINES, ''))
      ? 0.55 + 0.4 * lineShare
      : 0.4 * lineShare;
  },
  canRead: hasTag,
  outputs: [
    { id: 'html', label: 'HTML', run: cleanHtml },
    { id: 'markdown', label: 'Markdown', run: htmlToMarkdown },
    { id: 'text', label: 'Plain text', run: htmlToText },
    { ...interfacesOutput, availableFor: (text) => XML_START.test(withoutLeadingNoise(text)) },
  ],
  settings: [
    { id: 'mainOnly', label: 'Main content only', defaultValue: false },
    { id: 'keepClasses', label: 'Keep CSS classes', defaultValue: false, outputs: ['html'] },
  ],
  // The cleaner has its own limit for long paragraphs at Hard.
  textLimit: { light: Infinity, normal: Infinity, hard: Infinity },
  levelHints: {
    light: 'Removes scripts, styles, hidden elements and styling attributes. All text stays.',
    normal: 'Light, plus repeated rows such as menu items become one line.',
    hard: 'Normal, plus menus, sidebars and footers go and long paragraphs are cut.',
  },
};
