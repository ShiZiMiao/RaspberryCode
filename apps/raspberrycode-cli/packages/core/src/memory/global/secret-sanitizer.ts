export interface SecretRedactionResult {
  text: string;
  redacted: boolean;
  patterns: string[];
}

const SECRET_PATTERNS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: "aws-access-key", pattern: /\bAKIA[0-9A-Z]{16}\b/gu },
  { name: "github-token", pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/gu },
  { name: "openai-key", pattern: /\bsk-[A-Za-z0-9]{20,}\b/gu },
  { name: "anthropic-key", pattern: /\bsk-ant-[A-Za-z0-9-]{20,}\b/gu },
  { name: "slack-token", pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/gu },
  { name: "jwt", pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gu },
  {
    name: "private-key",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/gu,
  },
  {
    name: "connection-string",
    pattern: /\b(?:postgres|postgresql|mysql|mongodb|redis|amqp):\/\/[^:\s/]+:[^@\s/]+@/gu,
  },
  {
    name: "bearer-token",
    pattern: /\bAuthorization:\s*Bearer\s+[A-Za-z0-9._-]{10,}/giu,
  },
  {
    name: "secret-assignment",
    pattern:
      /\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)\s*[:=]\s*['"]?[^\s'"]{8,}/giu,
  },
];

const HIGH_ENTROPY_TOKEN = /\b[A-Za-z0-9+/=_-]{32,}\b/gu;

export function redactSecrets(text: string): SecretRedactionResult {
  const patterns = new Set<string>();
  let result = text;

  for (const { name, pattern } of SECRET_PATTERNS) {
    result = result.replace(pattern, () => {
      patterns.add(name);
      return "[REDACTED]";
    });
  }

  result = result.replace(HIGH_ENTROPY_TOKEN, (token) => {
    if (!isHighEntropyToken(token)) return token;
    patterns.add("high-entropy-token");
    return "[REDACTED]";
  });

  return {
    text: result,
    redacted: patterns.size > 0,
    patterns: [...patterns],
  };
}

function isHighEntropyToken(token: string): boolean {
  if (token.length < 32) return false;
  if (!/[A-Z]/u.test(token) || !/[a-z]/u.test(token) || !/[0-9]/u.test(token)) return false;
  if (/^[a-z0-9-]+$/u.test(token)) return false;
  const unique = new Set(token).size;
  return unique / token.length > 0.5;
}
