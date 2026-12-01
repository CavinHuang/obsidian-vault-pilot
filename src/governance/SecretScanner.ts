import { App, normalizePath } from "obsidian";
import { VaultPilotSettings } from "../settings/types";

export interface SecretFinding {
  id: string;
  filePath: string;
  line: number;
  kind: string;
  maskedPreview: string;
}

interface SecretPattern {
  kind: string;
  regex: RegExp;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  { kind: "GitHub Token (PAT)", regex: /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { kind: "Google OAuth Client Secret", regex: /\b(GOCSPX-[A-Za-z0-9_-]{12,})\b/g },
  { kind: "OpenAI / DeepSeek API Key", regex: /\b(sk-[A-Za-z0-9_-]{20,})\b/g },
  { kind: "Anthropic API Key", regex: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/g },
  { kind: "AWS Access Key", regex: /\b(AKIA[0-9A-Z]{16})\b/g },
  { kind: "PEM Private Key", regex: /(-----BEGIN [A-Z ]*PRIVATE KEY-----)/g },
  { kind: "Tauri / Minisign Private Key", regex: /(dW50cnVzdGVkIGNvbW1lbnQ6[A-Za-z0-9+/=]{24,})/g },
  { kind: "Bearer / Generic Secret Assignment", regex: /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token)\s*[:=]\s*["']?([A-Za-z0-9_\-]{20,})["']?/gi },
];

export const REDACTED_TOKEN_PLACEHOLDER = "[REDACTED_BY_VAULTPILOT]";

function maskSecret(raw: string): string {
  if (raw.length <= 10) return "****";
  return `${raw.slice(0, 5)}••••${raw.slice(-4)}`;
}

export function redactSecretsInLine(line: string): { changed: boolean; line: string } {
  let updated = line;
  let changed = false;

  for (const pat of SECRET_PATTERNS) {
    const flags = pat.regex.flags.includes("g") ? pat.regex.flags : `${pat.regex.flags}g`;
    const re = new RegExp(pat.regex.source, flags);
    updated = updated.replace(re, (fullMatch: string, group1?: string) => {
      if (fullMatch.includes(REDACTED_TOKEN_PLACEHOLDER)) return fullMatch;
      changed = true;
      if (group1 && fullMatch !== group1) {
        return fullMatch.replace(group1, REDACTED_TOKEN_PLACEHOLDER);
      }
      return REDACTED_TOKEN_PLACEHOLDER;
    });
  }

  return { changed, line: updated };
}

export async function scanSecretsLocally(
  app: App,
  settings: VaultPilotSettings
): Promise<SecretFinding[]> {
  const ignoreSet = new Set(settings.secretIgnorePaths.map((p) => normalizePath(p)));
  const vaultPrefix = `${normalizePath(settings.secretVaultFolder || "00-凭证保险箱")}/`;
  const findings: SecretFinding[] = [];

  for (const file of app.vault.getMarkdownFiles()) {
    const path = normalizePath(file.path);
    if (
      ignoreSet.has(path) ||
      path.startsWith("_workbench/") ||
      path.startsWith(vaultPrefix) ||
      path.startsWith("00-凭证保险箱/")
    ) {
      continue;
    }

    const content = await app.vault.cachedRead(file);
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line || line.length < 12) continue;

      for (const pat of SECRET_PATTERNS) {
        pat.regex.lastIndex = 0;
        const match = pat.regex.exec(line);
        if (match) {
          const matchedVal = match[1] ?? match[0];
          findings.push({
            id: `${path}:${i}:${pat.kind}`,
            filePath: path,
            line: i + 1,
            kind: pat.kind,
            maskedPreview: maskSecret(matchedVal),
          });
          break; // one finding per line is enough
        }
      }
    }
  }

  return findings;
}
