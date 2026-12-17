// Redaction (T-39): nothing secret leaves the process in a log line, a
// metric label, an error report or the admin health page. Two passes:
//
// - by key: a field whose name says it holds a secret (token, secret,
//   password, authorization, cookie, api key, dsn, session, csrf, signature,
//   credential, private key) is replaced whole;
// - by value: inside any string, emails, bearer tokens, Anthropic/OpenAI/
//   Stripe-style keys, JWTs, AWS access key ids, secrets in URL query strings
//   and userinfo, and long random-looking strings (32+ base64url or hex
//   characters, which is how every BuildParty token looks) are masked.
//
// Party ids (`p_` + 12 characters) and member ids stay: they are not secrets
// and every log line needs them.

export const REDACTED = "[redacted]";
export const EMAIL = "[email]";

const SECRET_KEY = /(^|[_-]|[a-z](?=[A-Z]))(token|secret|passw(or)?d|pass|pwd|authorization|auth|cookie|set-cookie|api[_-]?key|apikey|dsn|session|sessionid|csrf|signature|sig|credential|credentials|private[_-]?key|access[_-]?key|client[_-]?secret)s?$/i;
const SECRET_KEY_EXACT = new Set(["authorization", "cookie", "set-cookie", "x-csrf-token", "x-api-key", "proxy-authorization", "x-sentry-auth"]);

/** True when a field with this name should never be printed. */
export function isSecretKey(key: string): boolean {
  const k = key.toLowerCase();
  if (SECRET_KEY_EXACT.has(k)) return true;
  if (/(session|token|secret|csrf)[_-]?ids?$/i.test(key)) return true;
  // memberId, partyId, hostId, taskId... are ids, not secrets.
  if (/(^|[_-])(id|ids)$/i.test(key) || /[a-z]Ids?$/.test(key)) return false;
  return SECRET_KEY.test(key);
}

const PATTERNS: [RegExp, string | ((m: string, ...g: string[]) => string)][] = [
  // URL userinfo: https://user:pass@host
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, `$1${REDACTED}@`],
  // Secrets in query strings and form bodies: ?token=..., &key=..., sentry_key=...
  [/([?&;](?:[a-z0-9_-]*?(?:token|secret|key|password|pass|sig|signature|code|auth|session|dsn|csrf)[a-z0-9_-]*))=([^&#\s"']+)/gi, `$1=${REDACTED}`],
  // Authorization headers in text.
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}/g, `$1 ${REDACTED}`],
  // Provider keys: sk-ant-..., sk-..., pk_live_..., rk_..., ghp_..., github_pat_..., xox?-...
  [/\b(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{16,}|(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abposr]-[A-Za-z0-9-]{10,})\b/g, REDACTED],
  // JWTs.
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, REDACTED],
  // AWS / R2 access key ids.
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, REDACTED],
  // Emails.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, EMAIL],
  // Long random-looking strings: invite, host and member tokens, session ids, hex secrets.
  // Needs a digit and a letter so plain long words and paths are kept.
  // 40+ characters (a 32-byte base64url token is 43) always; 32+ when it mixes digits and letters.
  [/(?<![A-Za-z0-9_.-])[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-])/g, REDACTED],
  [/(?<![A-Za-z0-9_.-])(?=[A-Za-z0-9_-]{32,}(?![A-Za-z0-9_-]))(?=[A-Za-z_-]*[0-9])(?=[0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}/g, REDACTED],
];

/** Masks secrets inside one string. */
export function redactString(s: string): string {
  let out = s;
  for (const [re, by] of PATTERNS) out = out.replace(re, by as string);
  return out;
}

/** A URL or path with its query secrets masked (for access logs). */
export function redactUrl(url: string): string {
  return redactString(url);
}

/**
 * A deep copy with secrets masked. Errors become `{name, message, stack}`;
 * cycles become "[cycle]"; depth is capped at 8 and arrays at 100 items.
 */
export function redact<T>(value: T, depth = 0, seen: WeakSet<object> = new WeakSet()): T {
  if (typeof value === "string") return redactString(value) as T;
  if (value === null || typeof value !== "object") {
    if (typeof value === "bigint") return String(value) as T;
    if (typeof value === "function" || typeof value === "symbol") return undefined as T;
    return value;
  }
  if (seen.has(value as object)) return "[cycle]" as T;
  if (depth >= 8) return "[deep]" as T;
  seen.add(value as object);
  try {
    if (value instanceof Error) {
      const e: Record<string, unknown> = { name: value.name, message: redactString(value.message) };
      if (value.stack) e.stack = redactString(value.stack);
      const code = (value as { code?: unknown }).code;
      if (typeof code === "string" || typeof code === "number") e.code = code;
      if (value.cause !== undefined) e.cause = redact(value.cause, depth + 1, seen);
      return e as T;
    }
    if (value instanceof Date) return value.toISOString() as T;
    if (Array.isArray(value)) return value.slice(0, 100).map((v) => redact(v, depth + 1, seen)) as T;
    if (value instanceof Map) return redact(Object.fromEntries(value), depth, seen) as T;
    if (value instanceof Set) return redact([...value], depth, seen) as T;
    if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return `[${(value as ArrayBufferView).byteLength} bytes]` as T;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKey(k)) out[k] = v === undefined || v === null || v === "" ? v : REDACTED;
      else {
        const r = redact(v, depth + 1, seen);
        if (r !== undefined) out[k] = r;
      }
    }
    return out as T;
  } finally {
    seen.delete(value as object);
  }
}
