import { App, normalizePath, Notice, TFile } from "obsidian";
import { VaultPilotSettings } from "../settings/types";
import { AuditEngine } from "../governance/AuditEngine";
import { scanSecretsLocally } from "../governance/SecretScanner";
import { isSensitiveNote } from "../ai/SecretFilter";
import { formatDate } from "../utils/dates";
import { ensureFolderExists, getTopLevelFolder } from "../utils/paths";

export type SecretCategory = "api-key" | "account" | "2fa" | "server-db" | "other";

export interface SecretCategoryMeta {
  id: SecretCategory;
  label: string;
  icon: string;
  fileName: string;
}

export const SECRET_CATEGORY_META: Record<SecretCategory, SecretCategoryMeta> = {
  "api-key": {
    id: "api-key",
    label: "AI / API 密钥",
    icon: "key-round",
    fileName: "AI与API密钥.md",
  },
  account: {
    id: "account",
    label: "邮箱与网站账号",
    icon: "user-check",
    fileName: "网站与邮箱账号.md",
  },
  "2fa": {
    id: "2fa",
    label: "2FA / 二步验证",
    icon: "shield-check",
    fileName: "二步验证与2FA.md",
  },
  "server-db": {
    id: "server-db",
    label: "服务器 / 数据库",
    icon: "server",
    fileName: "服务器与数据库.md",
  },
  other: {
    id: "other",
    label: "其他密钥与授权码",
    icon: "lock",
    fileName: "其他密钥与授权码.md",
  },
};

export const SECRET_CATEGORY_ORDER: SecretCategory[] = [
  "api-key",
  "account",
  "2fa",
  "server-db",
  "other",
];

export interface VaultCredentialEntry {
  id: string;
  category: SecretCategory;
  service: string;
  account?: string;
  secret: string;
  secretMasked: string;
  extraUrl?: string;
  notes?: string;
  sourcePath: string;
  line: number;
  managed: boolean;
}

export interface ScatteredSecretFile {
  path: string;
  name: string;
  findingCount: number;
  kinds: string[];
  size: number;
  mtime: number;
}

export interface AddCredentialInput {
  category: SecretCategory;
  service: string;
  account?: string;
  secret: string;
  extraUrl?: string;
  notes?: string;
}

const MANAGED_FILE_CATEGORY_MAP = new Map<string, SecretCategory>(
  SECRET_CATEGORY_ORDER.map((cat) => [SECRET_CATEGORY_META[cat].fileName.toLowerCase(), cat])
);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeTableCell(raw?: string): string {
  if (!raw) return "";
  return raw.replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function unescapeTableCell(raw: string): string {
  return raw.replace(/\\\|/g, "|").trim();
}

function stripInlineCodeTicks(raw: string): string {
  const t = raw.trim();
  if (t.length >= 2 && t.startsWith("`") && t.endsWith("`")) {
    return t.slice(1, -1).trim();
  }
  return t;
}

export function maskSecretValue(raw: string): string {
  const s = raw.trim();
  if (!s) return "••••••••";
  if (s.length <= 6) return "••••••••";
  if (s.length <= 12) return `${s.slice(0, 2)}••••••${s.slice(-2)}`;
  return `${s.slice(0, 4)}••••••${s.slice(-4)}`;
}

function hashEntryId(parts: string[]): string {
  const s = parts.join("|");
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return `cred_${Math.abs(h).toString(36)}`;
}

function inferApiKeyService(token: string, heading: string, fileBase: string): string {
  if (heading) return heading;
  if (/^sk-ant-/i.test(token)) return "Anthropic Claude";
  if (/^sk-proj-/i.test(token)) return "OpenAI";
  if (/^AIza/.test(token)) return "Google / Gemini";
  if (/^GOCSPX-/.test(token)) return "Google OAuth";
  if (/^(?:ghp|gho|github_pat)_/i.test(token)) return "GitHub";
  if (/^(?:AKIA|ASIA)/.test(token)) return "AWS";
  if (/^xox[baprs]-/i.test(token)) return "Slack";
  if (/^sk-/i.test(token)) return fileBase || "AI / OpenAI 兼容 API";
  return fileBase || "API 密钥";
}

function inferCategoryFromLabel(label: string, fallback: SecretCategory): SecretCategory {
  const lower = label.toLowerCase();
  if (/2fa|totp|otp|二步|验证/.test(lower)) return "2fa";
  if (/db|postgres|mysql|mongo|redis|amqp|ssh|server|服务器|数据库/.test(lower)) return "server-db";
  if (/api|token|key|pat|密钥|秘钥|私钥|ak|sk/.test(lower)) return "api-key";
  if (/pass|pwd|账号|密码|登录|邮箱|mail/.test(lower)) return "account";
  return fallback;
}

function inferServiceFromEmail(email: string, heading: string, fileBase: string): string {
  if (heading) return heading;
  const atIdx = email.indexOf("@");
  if (atIdx > 0) {
    const domain = email.slice(atIdx + 1).trim();
    if (domain) return domain;
  }
  return fileBase || "网站账号";
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (trimmed[i] === "|") {
      cells.push(unescapeTableCell(cur));
      cur = "";
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(unescapeTableCell(cur));
  return cells;
}

export function parseCredentialsFromMarkdown(
  content: string,
  sourcePath: string,
  defaultCategory?: SecretCategory,
  isManagedFile = false
): VaultCredentialEntry[] {
  const normPath = normalizePath(sourcePath);
  const fileName = normPath.split("/").pop() ?? normPath;
  const fileBase = fileName.replace(/\.md$/i, "");
  const inferredFileCat =
    defaultCategory ?? MANAGED_FILE_CATEGORY_MAP.get(fileName.toLowerCase());
  const entries: VaultCredentialEntry[] = [];

  const lines = content.split(/\r?\n/);
  let inFrontmatter = lines[0]?.trim() === "---";
  let currentHeading = "";
  let inManagedTable = false;

  const dbUriRe =
    /\b((?:postgres|postgresql|mysql|mariadb|mongodb\+srv|mongodb|redis|rediss|amqp|amqps|mssql):\/\/)([^:\s/@]+):([^@\s"'`]+)@([^\s"'`<>)\]]+)/i;
  const otpRe = /(otpauth:\/\/[^\s"'`<>)\]]+|https?:\/\/(?:[^\s/]*2fa[^\s/]*|[^\s/]*totp[^\s/]*)[^\s"'`<>)\]]*)/i;
  const apiKeyRe =
    /\b(sk-ant-[A-Za-z0-9_-]{12,}|sk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{14,}|AIza[0-9A-Za-z_-]{20,}|GOCSPX-[A-Za-z0-9_-]{12,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[0-9A-Za-z-]{10,})\b/;
  const kvRe =
    /^(?:[-*+]\s+)?[*`"'\[]*((?:(?:[A-Za-z0-9_-]+[_-])?(?:password|passwd|pwd|api[_-]?key|secret(?:[_-]?key)?|app[_-]?secret|access[_-]?(?:key|token)|private[_-]?key|client[_-]?secret|auth[_-]?token|bot[_-]?token|api[_-]?token|totp(?:[_-]?secret)?|2fa(?:[_-]?secret)?)|[\u4e00-\u9fa5A-Za-z0-9_-]{0,16}(?:密码|口令|密钥|秘钥|私钥|授权码)))[*`"'\]]*\s*[:：=]\s*["'`]?([^\r\n"'`]+?)["'`]?$/i;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    const lineNo = i + 1;

    if (i === 0 && inFrontmatter) continue;
    if (inFrontmatter) {
      if (line === "---") inFrontmatter = false;
      continue;
    }

    if (!line || line === "---") {
      inManagedTable = false;
      continue;
    }

    // Track headings for service inference
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      currentHeading = headingMatch[1].replace(/[*`]/g, "").trim();
      inManagedTable = false;
      continue;
    }

    // 1. Structured Markdown table rows: | 服务 | 账号 | 密钥/密码 | 链接/2FA | 备注 |
    if (line.startsWith("|") && line.endsWith("|")) {
      const cells = splitMarkdownTableRow(line);
      if (cells.length >= 3) {
        // Header or separator row
        if (cells.every((c) => /^:?-+:?$/.test(c.trim()))) {
          inManagedTable = true;
          continue;
        }
        if (
          /^(服务|名称|平台|service)$/i.test(cells[0]) &&
          /账号|用户|account|密钥|密码|secret/i.test(`${cells[1]} ${cells[2]}`)
        ) {
          inManagedTable = true;
          continue;
        }

        if (inManagedTable || isManagedFile || inferredFileCat) {
          const service = cells[0] || currentHeading || fileBase;
          const account = cells[1] || undefined;
          const secret = stripInlineCodeTicks(cells[2] ?? "");
          const extraUrl = cells[3] || undefined;
          const notes = cells[4] || undefined;
          if (secret) {
            const cat = inferredFileCat ?? inferCategoryFromLabel(`${service} ${notes ?? ""}`, "other");
            entries.push({
              id: hashEntryId([normPath, String(lineNo), cat, service, secret]),
              category: cat,
              service,
              account,
              secret,
              secretMasked: maskSecretValue(secret),
              extraUrl,
              notes,
              sourcePath: normPath,
              line: lineNo,
              managed: true,
            });
          }
          continue;
        }
      }
    } else {
      inManagedTable = false;
    }

    // Skip placeholders already redacted
    if (line.includes("[已屏蔽敏感凭证]") || line.includes("[REDACTED_BY_VAULTPILOT]")) {
      continue;
    }

    // 2. Database / Server Connection URIs
    const dbMatch = line.match(dbUriRe);
    if (dbMatch) {
      const proto = dbMatch[1].replace("://", "").toUpperCase();
      const user = dbMatch[2];
      const pass = dbMatch[3];
      const host = dbMatch[4];
      entries.push({
        id: hashEntryId([normPath, String(lineNo), "server-db", host, pass]),
        category: "server-db",
        service: currentHeading || `${proto} · ${host.split("/")[0]}`,
        account: user,
        secret: pass,
        secretMasked: maskSecretValue(pass),
        extraUrl: `${dbMatch[1]}${user}:••••@${host}`,
        notes: undefined,
        sourcePath: normPath,
        line: lineNo,
        managed: isManagedFile,
      });
      continue;
    }

    // 3. Delimiter account lines: email----pass----2faUrl or user----pass
    if (/----+/.test(line)) {
      const cleanedLine = line.replace(/^[-*+]\s+/, "");
      const parts = cleanedLine
        .split(/\s*----+\s*/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length >= 2 && parts[1].length >= 4) {
        const account = parts[0];
        const secret = parts[1];
        const rest = parts.slice(2);
        const urlPart = rest.find((r) => /^https?:\/\/|^otpauth:\/\//i.test(r));
        const notesPart = rest.filter((r) => r !== urlPart).join(" · ") || undefined;
        const cat: SecretCategory =
          inferredFileCat ?? (urlPart && /2fa|totp|otpauth/i.test(urlPart) && !account.includes("@") ? "2fa" : "account");
        entries.push({
          id: hashEntryId([normPath, String(lineNo), cat, account, secret]),
          category: cat,
          service: inferServiceFromEmail(account, currentHeading, fileBase),
          account,
          secret,
          secretMasked: maskSecretValue(secret),
          extraUrl: urlPart,
          notes: notesPart,
          sourcePath: normPath,
          line: lineNo,
          managed: isManagedFile,
        });
        continue;
      }
    }

    // 4. Non-table email | password line
    const emailPipeMatch = line
      .replace(/^[-*+]\s+/, "")
      .match(/^([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\s*\|\s*([^\s|]{4,})(?:\s*\|\s*(.+))?$/);
    if (emailPipeMatch) {
      const account = emailPipeMatch[1];
      const secret = emailPipeMatch[2];
      const extra = emailPipeMatch[3]?.trim();
      const extraUrl = extra && /^https?:\/\/|^otpauth:\/\//i.test(extra) ? extra : undefined;
      const notes = extra && extra !== extraUrl ? extra : undefined;
      entries.push({
        id: hashEntryId([normPath, String(lineNo), "account", account, secret]),
        category: inferredFileCat ?? "account",
        service: inferServiceFromEmail(account, currentHeading, fileBase),
        account,
        secret,
        secretMasked: maskSecretValue(secret),
        extraUrl,
        notes,
        sourcePath: normPath,
        line: lineNo,
        managed: isManagedFile,
      });
      continue;
    }

    // 5. Known API keys / tokens
    const keyMatch = line.match(apiKeyRe);
    if (keyMatch) {
      const token = keyMatch[1];
      const prefixLabel = line
        .slice(0, keyMatch.index ?? 0)
        .replace(/^[-*+]\s+/, "")
        .replace(/[:：=\s"'`]+$/, "")
        .trim();
      const service =
        prefixLabel && prefixLabel.length <= 36
          ? prefixLabel
          : inferApiKeyService(token, currentHeading, fileBase);
      entries.push({
        id: hashEntryId([normPath, String(lineNo), "api-key", service, token]),
        category: inferredFileCat ?? "api-key",
        service,
        secret: token,
        secretMasked: maskSecretValue(token),
        sourcePath: normPath,
        line: lineNo,
        managed: isManagedFile,
      });
      continue;
    }

    // 6. Standalone 2FA / TOTP links
    const otpMatch = line.match(otpRe);
    if (otpMatch) {
      const link = otpMatch[1];
      const secretParam = link.match(/[?&]secret=([A-Z2-7=]+)/i)?.[1] ?? link.split("#")[1] ?? link;
      entries.push({
        id: hashEntryId([normPath, String(lineNo), "2fa", link]),
        category: "2fa",
        service: currentHeading || fileBase || "2FA 二步验证",
        secret: secretParam,
        secretMasked: maskSecretValue(secretParam),
        extraUrl: link,
        sourcePath: normPath,
        line: lineNo,
        managed: isManagedFile,
      });
      continue;
    }

    // 7. Generic KV credential lines (`密码：...`, `password=...`, `DB_PASSWORD=...`)
    const kvMatch = line.match(kvRe);
    if (kvMatch) {
      const label = kvMatch[1].trim();
      const val = stripInlineCodeTicks(kvMatch[2].trim());
      if (val.length >= 4) {
        const cat = inferredFileCat ?? inferCategoryFromLabel(label, "other");
        entries.push({
          id: hashEntryId([normPath, String(lineNo), cat, label, val]),
          category: cat,
          service: currentHeading ? `${currentHeading} · ${label}` : label,
          secret: val,
          secretMasked: maskSecretValue(val),
          sourcePath: normPath,
          line: lineNo,
          managed: isManagedFile,
        });
      }
    }
  }

  return entries;
}

export class SecretVaultService {
  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings,
    private auditEngine: AuditEngine
  ) {}

  getVaultFolder(): string {
    return normalizePath(this.getSettings().secretVaultFolder?.trim() || "00-凭证保险箱");
  }

  getBackupFolder(): string {
    return normalizePath(`${this.getVaultFolder()}/原始备份`);
  }

  getRemotelySaveIgnorePattern(): string {
    return `^${escapeRegExp(this.getVaultFolder())}/`;
  }

  private isManagedCategoryFile(file: TFile): SecretCategory | undefined {
    const folder = this.getVaultFolder();
    const norm = normalizePath(file.path);
    if (!norm.startsWith(`${folder}/`)) return undefined;
    const rel = norm.slice(folder.length + 1);
    if (rel.includes("/")) return undefined;
    return MANAGED_FILE_CATEGORY_MAP.get(rel.toLowerCase());
  }

  async scanVaultCredentials(): Promise<VaultCredentialEntry[]> {
    const folder = this.getVaultFolder();
    const prefix = `${folder}/`;
    const backupPrefix = `${this.getBackupFolder()}/`;

    const vaultFiles = this.app.vault
      .getMarkdownFiles()
      .filter((f) => {
        const p = normalizePath(f.path);
        return p.startsWith(prefix) && !p.startsWith(backupPrefix);
      })
      .sort((a, b) => a.path.localeCompare(b.path));

    const allEntries: VaultCredentialEntry[] = [];
    for (const file of vaultFiles) {
      const content = await this.app.vault.cachedRead(file);
      const managedCat = this.isManagedCategoryFile(file);
      const parsed = parseCredentialsFromMarkdown(
        content,
        file.path,
        managedCat,
        Boolean(managedCat)
      );
      allEntries.push(...parsed);
    }

    return allEntries.sort((a, b) => {
      if (a.managed !== b.managed) return a.managed ? -1 : 1;
      const catDiff =
        SECRET_CATEGORY_ORDER.indexOf(a.category) - SECRET_CATEGORY_ORDER.indexOf(b.category);
      if (catDiff !== 0) return catDiff;
      return a.service.localeCompare(b.service);
    });
  }

  async scanScatteredFiles(): Promise<ScatteredSecretFile[]> {
    const s = this.getSettings();
    const vaultPrefix = `${this.getVaultFolder()}/`;
    const archivePrefix = `${normalizePath(s.archiveFolder || "99-归档")}/`;
    const wbPrefix = `${normalizePath(s.workbenchFolder || "_workbench")}/`;
    const ignoreSet = new Set((s.secretIgnorePaths ?? []).map((p) => normalizePath(p)));
    const archiveRoleFolders = new Set<string>(
      Object.entries(s.folderRoles ?? {})
        .filter(([, role]) => role === "archive")
        .map(([k]) => normalizePath(k))
    );

    const isExcluded = (normPath: string): boolean => {
      if (
        normPath.startsWith(vaultPrefix) ||
        normPath.startsWith(archivePrefix) ||
        normPath.startsWith("99-归档/") ||
        normPath.startsWith(wbPrefix) ||
        normPath.startsWith("_workbench/") ||
        ignoreSet.has(normPath)
      ) {
        return true;
      }
      const top = getTopLevelFolder(normPath);
      return Boolean(top && archiveRoleFolders.has(top));
    };

    const findings = await scanSecretsLocally(this.app, s);
    const byPath = new Map<string, { count: number; kinds: Set<string> }>();

    for (const f of findings) {
      const norm = normalizePath(f.filePath);
      if (isExcluded(norm)) continue;
      let rec = byPath.get(norm);
      if (!rec) {
        rec = { count: 0, kinds: new Set<string>() };
        byPath.set(norm, rec);
      }
      rec.count++;
      rec.kinds.add(f.kind);
    }

    // Also detect sensitive-named/tagged notes outside the vault
    for (const file of this.app.vault.getMarkdownFiles()) {
      const norm = normalizePath(file.path);
      if (isExcluded(norm)) continue;
      if (isSensitiveNote(this.app, file, s) && !byPath.has(norm)) {
        byPath.set(norm, { count: 1, kinds: new Set(["敏感命名/标签笔记"]) });
      }
    }

    const result: ScatteredSecretFile[] = [];
    for (const [normPath, rec] of byPath.entries()) {
      const file = this.app.vault.getAbstractFileByPath(normPath);
      if (!(file instanceof TFile)) continue;
      result.push({
        path: normPath,
        name: file.name,
        findingCount: rec.count,
        kinds: Array.from(rec.kinds),
        size: file.stat.size,
        mtime: file.stat.mtime,
      });
    }

    return result.sort((a, b) => b.findingCount - a.findingCount || b.mtime - a.mtime);
  }

  private async appendRowToCategoryFile(input: AddCredentialInput): Promise<TFile> {
    const folder = this.getVaultFolder();
    const meta = SECRET_CATEGORY_META[input.category];
    await ensureFolderExists(this.app, folder);

    const targetPath = normalizePath(`${folder}/${meta.fileName}`);
    const row = `| ${escapeTableCell(input.service)} | ${escapeTableCell(
      input.account
    )} | \`${escapeTableCell(input.secret)}\` | ${escapeTableCell(
      input.extraUrl
    )} | ${escapeTableCell(input.notes)} |`;

    const existing = this.app.vault.getAbstractFileByPath(targetPath);
    if (existing instanceof TFile) {
      const prev = await this.app.vault.read(existing);
      const needsNewline = prev.length > 0 && !prev.endsWith("\n");
      const hasTableHeader = prev.includes("| 服务 | 账号 | 密钥/密码 |");
      const addition = hasTableHeader
        ? `${needsNewline ? "\n" : ""}${row}\n`
        : `${needsNewline ? "\n\n" : "\n"}| 服务 | 账号 | 密钥/密码 | 链接/2FA | 备注 |\n| --- | --- | --- | --- | --- |\n${row}\n`;
      await this.app.vault.append(existing, addition);
      return existing;
    }

    const today = formatDate();
    const doc = [
      "---",
      `title: ${meta.label}`,
      "sensitive: true",
      "secret_vault: true",
      `updated: ${today}`,
      "tags:",
      "  - secret",
      "  - 凭证保险箱",
      "---",
      "",
      `# ${meta.label}`,
      "",
      "> 仅限本地存储：本目录已被 VaultPilot AI 出站防火墙 100% 屏蔽，严禁发送至任何 AI 模型。",
      "",
      "| 服务 | 账号 | 密钥/密码 | 链接/2FA | 备注 |",
      "| --- | --- | --- | --- | --- |",
      row,
      "",
    ].join("\n");

    return this.app.vault.create(targetPath, doc);
  }

  async addCredentialEntry(input: AddCredentialInput): Promise<TFile> {
    const file = await this.appendRowToCategoryFile(input);
    new Notice(`已安全保存凭证至 ${file.path}`);
    return file;
  }

  async moveFileToSecretVault(sourcePath: string): Promise<string | null> {
    return this.auditEngine.moveFileSafely(sourcePath, this.getVaultFolder());
  }

  async consolidateToStructuredFiles(
    sourcePaths?: string[]
  ): Promise<{ entriesImported: number; filesWritten: string[]; backedUpSources: number }> {
    const folder = this.getVaultFolder();
    const prefix = `${folder}/`;
    const backupFolder = this.getBackupFolder();
    const backupPrefix = `${backupFolder}/`;

    // Determine source files to consolidate
    let targetFiles: TFile[] = [];
    if (sourcePaths && sourcePaths.length > 0) {
      for (const raw of sourcePaths) {
        const f = this.app.vault.getAbstractFileByPath(normalizePath(raw));
        if (f instanceof TFile && f.extension === "md" && !this.isManagedCategoryFile(f)) {
          targetFiles.push(f);
        }
      }
    } else {
      targetFiles = this.app.vault.getMarkdownFiles().filter((f) => {
        const p = normalizePath(f.path);
        return p.startsWith(prefix) && !p.startsWith(backupPrefix) && !this.isManagedCategoryFile(f);
      });
    }

    if (targetFiles.length === 0) {
      new Notice("当前没有待整理的非结构化凭证笔记");
      return { entriesImported: 0, filesWritten: [], backedUpSources: 0 };
    }

    // Build deduplication set from existing managed files
    const existingEntries = (await this.scanVaultCredentials()).filter((e) => e.managed);
    const dedupSet = new Set<string>(
      existingEntries.map((e) => `${e.category}|${e.secret.trim()}`)
    );

    let entriesImported = 0;
    const writtenSet = new Set<string>();
    let backedUpSources = 0;

    for (const file of targetFiles) {
      const content = await this.app.vault.cachedRead(file);
      const parsed = parseCredentialsFromMarkdown(content, file.path, undefined, false);
      if (parsed.length === 0) continue;

      for (const item of parsed) {
        const key = `${item.category}|${item.secret.trim()}`;
        if (dedupSet.has(key)) continue;
        dedupSet.add(key);

        const writtenFile = await this.appendRowToCategoryFile({
          category: item.category,
          service: item.service,
          account: item.account,
          secret: item.secret,
          extraUrl: item.extraUrl,
          notes: item.notes ? `${item.notes}（来源：${file.basename}）` : `来源：${file.basename}`,
        });
        writtenSet.add(normalizePath(writtenFile.path));
        entriesImported++;
      }

      // Non-destructive backup of original source file into `${secretVaultFolder}/原始备份/`
      const moved = await this.auditEngine.moveFileSafely(file.path, backupFolder);
      if (moved) backedUpSources++;
    }

    const filesWritten = Array.from(writtenSet);
    new Notice(
      entriesImported > 0
        ? `已整理 ${entriesImported} 条凭证至 ${filesWritten.length} 个分类清单，${backedUpSources} 篇原文件已备份至 原始备份/`
        : `未发现新增凭证，${backedUpSources > 0 ? `已备份 ${backedUpSources} 篇原文件` : "所有凭证已存在"}`
    );

    return { entriesImported, filesWritten, backedUpSources };
  }
}
