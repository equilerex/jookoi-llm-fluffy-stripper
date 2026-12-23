/**
 * Secret and PII redaction, run on the input before any compressor sees it.
 * Patterns are a hand-picked subset derived from gitleaks (MIT) plus emails.
 */
interface Rule {
  kind: string;
  pattern: RegExp;
  /** keep capture group 1 (a prefix such as "Authorization: Bearer ") */ keepPrefix?: boolean;
}

const RULES: Rule[] = [
  {
    kind: 'private-key',
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  { kind: 'aws-key', pattern: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z2-7]{16}\b/g },
  {
    kind: 'github-token',
    pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
  },
  { kind: 'slack-token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: 'stripe-key', pattern: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { kind: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  // Anthropic, OpenAI and similar. The digit check keeps long CSS class names out.
  { kind: 'llm-api-key', pattern: /\bsk-(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{20,}/g },
  { kind: 'npm-token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { kind: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{5,}\b/g },
  {
    kind: 'auth-header',
    pattern: /(\bAuthorization["']?\s*[:=]\s*["']?(?:Bearer|Basic|Token)\s+)[^\s"']+/gi,
    keepPrefix: true,
  },
  { kind: 'cookie', pattern: /(\b(?:Set-)?Cookie:\s*)[^\r\n]+/gi, keepPrefix: true },
  { kind: 'url-credentials', pattern: /(:\/\/[^/\s:@]+:)[^/\s@]+(?=@)/g, keepPrefix: true },
  {
    kind: 'secret-assignment',
    pattern:
      /(\b(?:api[_-]?key|apikey|secret|password|passwd|(?:access|refresh|auth|id)[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?)[^\s"',;&]{8,}/gi,
    keepPrefix: true,
  },
  { kind: 'email', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
];

export interface RedactResult {
  text: string;
  count: number;
  kinds: string[];
}

export function redactSecrets(text: string): RedactResult {
  let count = 0;
  const kinds = new Set<string>();
  let out = text;
  for (const rule of RULES) {
    out = out.replace(rule.pattern, (...args) => {
      count++;
      kinds.add(rule.kind);
      const prefix = rule.keepPrefix ? String(args[1]) : '';
      return prefix + '<redacted:' + rule.kind + '>';
    });
  }
  return { text: out, count, kinds: [...kinds] };
}

/** The text as the cleaners see it when secrets are hidden. */
export const hideSecretsIn = (text: string): string => redactSecrets(text).text;
