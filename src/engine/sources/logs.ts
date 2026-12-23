import { findRootCause } from '../compressors/errors';
import { cleanLogs, flattenStructuredLogs } from '../compressors/logs';
import { splitLines } from '../core/util';
import { shareOf, type SettingDefinition, type SourceType } from './source-type';

const LOG_LINE: RegExp[] = [
  /\b(?:ERROR|FAIL|FAILED|FATAL|CRITICAL|WARN|WARNING|INFO|DEBUG|TRACE)\b/,
  /^\s*(?:error|warning|fatal|failed to \w+)\b/i,
  /^\s*\[?\d{4}-\d{2}-\d{2}[T ]\d{2}:/,
  /^\s*\[?\d{2}:\d{2}:\d{2}\b/,
  /^\s*\[[A-Za-z][\w.: -]*\] \S/,
  /^npm (?:ERR!|error)|^yarn error|^cargo error/,
  /Traceback \(most recent call last\)/,
  /^\s*\w*(?:Error|Exception): /,
  /^\s*at (?:async )?\S.*:\d+/,
  /^\s*(?:Caused by|panic): /,
  /^\s*(?:Uncaught|Unhandled)\b/,
  /^VM\d+ /,
];
const FRAMEWORK_ERROR =
  /The above error occurred in|An error occurred in the <|Minified React error|\bNG0\d{3,4}\b|R3InjectorError|NullInjectorError|\[Vue warn\]|Hydration failed|There was an error while hydrating/;

export const keepInfoSetting: SettingDefinition = {
  id: 'keepInfo',
  label: 'Keep info and debug lines',
  defaultValue: false,
};

export const logs: SourceType = {
  id: 'logs',
  label: 'Logs / console',
  detect(sample) {
    if (flattenStructuredLogs(splitLines(sample.trimmed)) !== null) return 0.97;
    const share = shareOf(sample, (line) => LOG_LINE.some((pattern) => pattern.test(line)));
    const errorLines = sample.lines.filter((line) => /\b\w*(?:error|exception)\b/i.test(line));
    if (FRAMEWORK_ERROR.test(sample.trimmed) && errorLines.length >= 2 && share >= 0.3) return 0.87;
    return share < 0.1 ? 0 : 0.4 + 0.45 * share;
  },
  outputs: [
    { id: 'log', label: 'Clean log', run: (text, options) => cleanLogs(text, options, false) },
    {
      id: 'root-cause',
      label: 'Root cause first',
      mayGrow: true,
      levelHints: {
        light: 'Names the most likely cause first, then every follow-on error.',
        normal: 'Same as Light. This output is a summary already.',
        hard: 'Names the most likely cause first, then at most five follow-on errors.',
      },
      run: (text, options, messages) => {
        const report = findRootCause(text, options);
        if (report) return report;
        messages.push('Fewer than two different errors were found, so this is the clean log.');
        return cleanLogs(text, options, false);
      },
    },
  ],
  settings: [{ ...keepInfoSetting, outputs: ['log'] }],
  textLimit: { normal: 500, hard: 200 },
  levelHints: {
    light: 'Removes timestamps, colour codes and blank lines. Every message stays.',
    normal:
      'Light, plus info lines go when there are errors, and repeats and long stack traces are collapsed.',
    hard: 'Normal, plus only the most important errors and warnings stay.',
  },
};
