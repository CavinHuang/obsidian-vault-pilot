import { App, normalizePath, TFile } from "obsidian";
import { VaultPilotSettings } from "../settings/types";

export const AI_SECRET_PLACEHOLDER = "[已屏蔽敏感凭证]";

export interface SanitizeResult {
  sanitized: string;
  redactedCount: number;
  kinds: string[];
}

const DEFAULT_SENSITIVE_PATHS = new Set<string>([
  "日常/账号.md",
  "未命名.md",
  "备忘.md",
]);

const SENSITIVE_PATH_KEYWORDS = [
  "账号",
  "密码",
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "api-key",
  "api_key",
  "credential",
  "keychain",
  "私钥",
  "密钥",
  "秘钥",
  "口令",
];

const SENSITIVE_FILE_EXT_RE = /\.(env|pem|key|p12|pfx|jks|kdbx)$/i;
const DOT_ENV_RE = /(^|\/)\.env(\.[^/]+)?$/i;

const SENSITIVE_TAGS = new Set<string>([
  "sensitive",
  "secret",
  "private-key",
  "密码",
  "账号",
]);

function normalizePathSafe(raw: string): string {
  return normalizePath(raw.replace(/\\/g, "/").replace(/^\.?\//, ""));
}

export function isSensitiveFilePath(
  rawPath: string,
  settings?: VaultPilotSettings
): boolean {
  const norm = normalizePathSafe(rawPath);
  if (!norm) return false;

  const vaultFolder = normalizePathSafe(settings?.secretVaultFolder || "00-凭证保险箱");
  if (
    (vaultFolder && (norm === vaultFolder || norm.startsWith(`${vaultFolder}/`))) ||
    norm === "00-凭证保险箱" ||
    norm.startsWith("00-凭证保险箱/")
  ) {
    return true;
  }

  if (DEFAULT_SENSITIVE_PATHS.has(norm)) return true;

  if (settings?.secretIgnorePaths) {
    for (const p of settings.secretIgnorePaths) {
      if (normalizePathSafe(p) === norm) return true;
    }
  }

  if (SENSITIVE_FILE_EXT_RE.test(norm) || DOT_ENV_RE.test(norm)) {
    return true;
  }

  const lower = norm.toLowerCase();
  for (const kw of SENSITIVE_PATH_KEYWORDS) {
    if (lower.includes(kw)) return true;
  }

  return false;
}

export function isSensitiveNote(
  app: App,
  file: TFile,
  settings?: VaultPilotSettings
): boolean {
  if (isSensitiveFilePath(file.path, settings)) return true;

  const cache = app.metadataCache.getFileCache(file);
  const fm = cache?.frontmatter;
  if (fm) {
    if (
      fm.sensitive === true ||
      fm.sensitive === "true" ||
      fm.secret === true ||
      fm.secret === "true" ||
      fm.private === true ||
      fm.private === "true"
    ) {
      return true;
    }

    const fmTags = fm.tags;
    const tagList: string[] = Array.isArray(fmTags)
      ? fmTags.map((t) => String(t))
      : typeof fmTags === "string"
      ? fmTags.split(/[,\s]+/)
      : [];
    for (const raw of tagList) {
      const clean = raw.replace(/^#/, "").trim().toLowerCase();
      if (SENSITIVE_TAGS.has(clean)) return true;
    }
  }

  if (cache?.tags) {
    for (const t of cache.tags) {
      const clean = t.tag.replace(/^#/, "").trim().toLowerCase();
      if (SENSITIVE_TAGS.has(clean)) return true;
    }
  }

  return false;
}

export function sanitizeTextForAI(text: string): SanitizeResult {
  if (!text) {
    return { sanitized: text, redactedCount: 0, kinds: [] };
  }

  let out = text;
  let count = 0;
  const kindSet = new Set<string>();

  const record = (kind: string) => {
    count++;
    kindSet.add(kind);
  };

  // 1. Multi-line PEM Private Key blocks (and unclosed PEM headers)
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    () => {
      record("PEM 私钥");
      return AI_SECRET_PLACEHOLDER;
    }
  );
  out = out.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[^\r\n]*/g, () => {
    record("PEM 私钥");
    return AI_SECRET_PLACEHOLDER;
  });

  // 2. Connection strings with embedded passwords (postgres://user:pass@host, redis://, etc.)
  out = out.replace(
    /\b((?:postgres|postgresql|mysql|mariadb|mongodb\+srv|mongodb|redis|rediss|amqp|amqps|mssql|ftp|sftp):\/\/[^:\s/@]+:)([^@\s"'`]+)(@)/gi,
    (_m: string, prefix: string, secretVal: string, at: string) => {
      if (secretVal.includes(AI_SECRET_PLACEHOLDER)) return `${prefix}${secretVal}${at}`;
      record("数据库连接密码");
      return `${prefix}${AI_SECRET_PLACEHOLDER}${at}`;
    }
  );

  // 3. 2FA / TOTP links & otpauth URIs
  out = out.replace(/otpauth:\/\/[^\s"'`<>)\]]+/gi, () => {
    record("2FA/TOTP 密钥");
    return AI_SECRET_PLACEHOLDER;
  });
  out = out.replace(
    /https?:\/\/(?:[^\s/]*2fa[^\s/]*|[^\s/]*totp[^\s/]*)[^\s"'`<>)\]]*/gi,
    () => {
      record("2FA 链接");
      return AI_SECRET_PLACEHOLDER;
    }
  );

  // 4. Known API keys, cloud keys, tokens, JWTs & Authorization headers
  const directTokenPatterns: { kind: string; re: RegExp }[] = [
    { kind: "Anthropic API Key", re: /\bsk-ant-[A-Za-z0-9_-]{12,}\b/g },
    { kind: "OpenAI/API Key", re: /\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g },
    { kind: "Google API Key", re: /\bAIza[0-9A-Za-z_-]{20,}\b/g },
    { kind: "Google OAuth Secret", re: /\bGOCSPX-[A-Za-z0-9_-]{12,}\b/g },
    { kind: "GitHub Token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g },
    { kind: "GitHub PAT", re: /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g },
    { kind: "AWS Access Key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
    { kind: "Slack Token", re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g },
    { kind: "Minisign 私钥", re: /dW50cnVzdGVkIGNvbW1lbnQ6[A-Za-z0-9+/=]{16,}/g },
    { kind: "JWT Token", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  ];

  for (const pat of directTokenPatterns) {
    out = out.replace(pat.re, () => {
      record(pat.kind);
      return AI_SECRET_PLACEHOLDER;
    });
  }

  out = out.replace(
    /\b(Authorization\s*:\s*(?:Bearer|Basic|Token)\s+)([A-Za-z0-9._~+/=-]{10,})/gi,
    (_m: string, prefix: string, val: string) => {
      if (val.includes(AI_SECRET_PLACEHOLDER)) return `${prefix}${val}`;
      record("Authorization 凭证");
      return `${prefix}${AI_SECRET_PLACEHOLDER}`;
    }
  );

  out = out.replace(
    /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{14,})/gi,
    (_m: string, prefix: string, val: string) => {
      if (val.includes(AI_SECRET_PLACEHOLDER)) return `${prefix}${val}`;
      record("Bearer Token");
      return `${prefix}${AI_SECRET_PLACEHOLDER}`;
    }
  );

  // 5. Key-value credential assignments (English & Chinese, including compound & env prefixes)
  // Matches e.g. `password=...`, `DB_PASSWORD=...`, `OPENAI_API_KEY=...`, `REDIS_SECRET=...`,
  // `密码：...`, `登录密码：...`, `邮箱密码：...`, `WiFi密码：...`, `访问密钥：...`
  out = out.replace(
    /(^|[\s,;`"'(*【\[])((?:(?:[A-Za-z0-9_-]+[_-])?(?:password|passwd|pwd|api[_-]?key|secret(?:[_-]?key)?|app[_-]?secret|access[_-]?(?:key|token)|private[_-]?key|client[_-]?secret|auth[_-]?token|bot[_-]?token|api[_-]?token|totp(?:[_-]?secret)?|2fa(?:[_-]?secret)?)|[\u4e00-\u9fa5A-Za-z0-9_-]{0,16}(?:密码|口令|密钥|秘钥|私钥|授权码))[*`"'】\]]*\s*[:：=]\s*["'`]?)([^\r\n\s"'`,;)\]}<>]{4,})(["'`]?)/gim,
    (_m: string, lead: string, keyPart: string, val: string, trail: string) => {
      if (val.includes(AI_SECRET_PLACEHOLDER) || val.includes("REDACTED_BY_VAULTPILOT")) {
        return `${lead}${keyPart}${val}${trail}`;
      }
      record("密钥/密码字段");
      return `${lead}${keyPart}${AI_SECRET_PLACEHOLDER}${trail}`;
    }
  );

  // 6. Account-password delimiter lines (email----pass, email | pass, email / pass, user----pass)
  out = out.replace(
    /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})(\s*(?:----+|---|\||\/)\s*)((?:(?!----)[^\r\n\s|/,;]){4,})/g,
    (_m: string, acct: string, sep: string, val: string) => {
      if (val.includes(AI_SECRET_PLACEHOLDER)) return `${acct}${sep}${val}`;
      record("账号密码行");
      return `${acct}${sep}${AI_SECRET_PLACEHOLDER}`;
    }
  );

  out = out.replace(
    /([A-Za-z0-9._@-]{3,})(\s*----+\s*)((?:(?!----)[^\r\n\s,;]){4,})/g,
    (_m: string, acct: string, sep: string, val: string) => {
      if (val.includes(AI_SECRET_PLACEHOLDER)) return `${acct}${sep}${val}`;
      record("账号密码行");
      return `${acct}${sep}${AI_SECRET_PLACEHOLDER}`;
    }
  );

  return {
    sanitized: out,
    redactedCount: count,
    kinds: Array.from(kindSet),
  };
}
