import { App, normalizePath, TFile } from "obsidian";
import { VaultPilotSettings } from "../settings/types";
import { AuditEngine } from "../governance/AuditEngine";
import { AIProvider } from "./AIProvider";
import { isSensitiveNote, sanitizeTextForAI } from "./SecretFilter";
import { getTopLevelFolder, sanitizeFileName } from "../utils/paths";

export interface FilingSuggestion {
  path: string;
  currentFolder: string;
  recommendedFolder: string;
  suggestedTitle?: string;
  suggestedTags: string[];
  confidence: number;
  reason: string;
  alternatives: { folder: string; reason: string }[];
  source: "ai" | "heuristic";
  blockedBySecretGuard?: boolean;
}

function getParentFolder(path: string): string {
  const norm = normalizePath(path);
  const idx = norm.lastIndexOf("/");
  return idx > 0 ? norm.slice(0, idx) : "根目录";
}

function clampConfidence(val: unknown, fallback: number): number {
  const n = Number(val);
  if (Number.isNaN(n)) return fallback;
  const pct = n <= 1 && n > 0 ? Math.round(n * 100) : Math.round(n);
  return Math.min(99, Math.max(30, pct));
}

export class FilingAdvisor {
  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings,
    private aiProvider: AIProvider,
    private auditEngine: AuditEngine
  ) {}

  getVaultFolders(): string[] {
    const s = this.getSettings();
    const archivePrefix = `${normalizePath(s.archiveFolder)}/`;
    const wbPrefix = `${normalizePath(s.workbenchFolder)}/`;
    const folders = new Set<string>();

    // Seed configured core directories
    for (const core of [
      s.dailyNoteFolder,
      s.memoFolder,
      s.clipFolder,
      s.workFolder,
      s.contentRootFolder,
      `${s.contentRootFolder}/选题`,
      `${s.contentRootFolder}/文章`,
      s.readingFolder,
      s.archiveFolder,
    ]) {
      const clean = normalizePath(core || "");
      if (clean) folders.add(clean);
    }

    for (const f of this.app.vault.getFiles()) {
      const p = normalizePath(f.path);
      if (p.startsWith(".") || p.startsWith(wbPrefix) || p.startsWith(archivePrefix)) continue;
      const parts = p.split("/");
      if (parts.length >= 2) {
        folders.add(parts[0]);
      }
      if (parts.length >= 3) {
        folders.add(`${parts[0]}/${parts[1]}`);
      }
    }

    return Array.from(folders)
      .filter((f) => f && !f.startsWith(".") && f !== "附件")
      .sort();
  }

  private buildHeuristicSuggestion(
    file: TFile,
    blockedBySecretGuard = false
  ): FilingSuggestion {
    const s = this.getSettings();
    const normPath = normalizePath(file.path);
    const currentFolder = getParentFolder(normPath);
    const secretVaultFolder = normalizePath(s.secretVaultFolder || "00-凭证保险箱");

    if (blockedBySecretGuard) {
      return {
        path: normPath,
        currentFolder,
        recommendedFolder: secretVaultFolder,
        suggestedTitle: undefined,
        suggestedTags: ["secret", "凭证保险箱"],
        confidence: 96,
        reason:
          "检测到账号/密码/密钥等敏感凭证，已禁止发送正文给 AI，建议安全归集至本地凭证保险箱",
        alternatives: [
          { folder: normalizePath(s.memoFolder), reason: "如仅含普通备忘可暂放随手记" },
          { folder: normalizePath(s.archiveFolder), reason: "如已过期可移入归档目录留存" },
        ],
        source: "heuristic",
        blockedBySecretGuard: true,
      };
    }

    const recommendedFolder = normalizePath(this.auditEngine.suggestFolderForFile(file));
    const top = getTopLevelFolder(recommendedFolder) || recommendedFolder || "笔记";

    const alts: { folder: string; reason: string }[] = [];
    const candidates = [
      { folder: normalizePath(s.memoFolder), reason: "归入日常速记流便于后续整理" },
      { folder: normalizePath(s.workFolder), reason: "归入工作项目区集中管理" },
      { folder: normalizePath(s.readingFolder), reason: "归入深度阅读与读书笔记区" },
      { folder: normalizePath(s.clipFolder), reason: "归入网页剪藏与外部参考区" },
      { folder: normalizePath(s.archiveFolder), reason: "作为历史参考资料归档留存" },
    ];
    for (const c of candidates) {
      if (c.folder && c.folder !== recommendedFolder && alts.length < 2) {
        alts.push(c);
      }
    }

    return {
      path: normPath,
      currentFolder,
      recommendedFolder,
      suggestedTitle: undefined,
      suggestedTags: [top],
      confidence: 72,
      reason: `根据文件名特征与 VaultPilot 路由规则建议归入 ${recommendedFolder}`,
      alternatives: alts,
      source: "heuristic",
      blockedBySecretGuard: false,
    };
  }

  private async readRoutingContext(): Promise<string> {
    const s = this.getSettings();
    const folders = this.getVaultFolders().slice(0, 45);
    const roleLines = Object.entries(s.folderRoles ?? {})
      .map(([k, v]) => `${k}(${v})`)
      .join(", ");

    let agentsHint = "";
    const agentsFile = this.app.vault.getAbstractFileByPath("AGENTS.md");
    if (agentsFile instanceof TFile) {
      try {
        const raw = await this.app.vault.cachedRead(agentsFile);
        agentsHint = sanitizeTextForAI(raw.slice(0, 1200)).sanitized;
      } catch {
        agentsHint = "";
      }
    }

    return [
      `现有主要目录：${folders.join("、")}`,
      `目录角色映射：${roleLines}`,
      ...(agentsHint ? [`根目录 AGENTS.md 路由协议节选：\n${agentsHint}`] : []),
    ].join("\n");
  }

  async suggestForFile(file: TFile, useAI = true): Promise<FilingSuggestion> {
    const s = this.getSettings();
    const redactOn = s.ai.redactSecrets !== false;
    if (redactOn && isSensitiveNote(this.app, file, s)) {
      return this.buildHeuristicSuggestion(file, true);
    }

    const rawContent = await this.app.vault.cachedRead(file);
    const secretCheck = sanitizeTextForAI(rawContent.slice(0, 2500));
    if (redactOn && secretCheck.redactedCount > 0) {
      return this.buildHeuristicSuggestion(file, true);
    }

    const fallback = this.buildHeuristicSuggestion(file, false);
    if (!useAI || !this.aiProvider.isConfigured()) {
      return fallback;
    }

    try {
      const { sanitized } = sanitizeTextForAI(rawContent.slice(0, 1600));
      const cache = this.app.metadataCache.getFileCache(file);
      const headings = (cache?.headings ?? [])
        .slice(0, 8)
        .map((h) => h.heading)
        .join(" / ");
      const fmTitle = String(cache?.frontmatter?.title ?? "");
      const routingCtx = await this.readRoutingContext();

      const systemPrompt = [
        "你是 Obsidian 知识库文档归属顾问。请结合用户的目录结构与笔记内容，推荐最合适的归属目录。",
        "严格输出一个 JSON 对象，不要包含任何 Markdown 代码块或额外解释：",
        '{"recommendedFolder":"相对目录路径(不要以/开头或结尾)","suggestedTitle":"仅当原文件名是未命名或明显不规范时填写简洁中文/英文标题(无.md)，否则留空字符串","suggestedTags":["标签1","标签2"],"confidence":88,"reason":"一句话说明归属理由","alternatives":[{"folder":"备选目录1","reason":"简短理由"},{"folder":"备选目录2","reason":"简短理由"}]}',
      ].join("\n");

      const userPrompt = [
        routingCtx,
        "",
        `待归属文件：${normalizePath(file.path)}`,
        `当前文件名：${file.basename}`,
        fmTitle ? `Frontmatter 标题：${fmTitle}` : "",
        headings ? `文档标题结构：${headings}` : "",
        `正文节选（已脱敏）：\n${sanitized.slice(0, 1200)}`,
      ]
        .filter(Boolean)
        .join("\n");

      const reply = await this.aiProvider.chat([{ role: "user", content: userPrompt }], {
        systemPrompt,
        temperature: 0.2,
      });

      const match = reply.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        const recFolder = normalizePath(
          String(parsed.recommendedFolder || fallback.recommendedFolder).replace(/^\/+|\/+$/g, "")
        );
        const rawTitle = String(parsed.suggestedTitle ?? "").trim();
        const suggestedTitle =
          rawTitle && rawTitle !== file.basename ? sanitizeFileName(rawTitle) : undefined;
        const suggestedTags = Array.isArray(parsed.suggestedTags)
          ? parsed.suggestedTags
              .map((t: unknown) => String(t).replace(/^#/, "").trim())
              .filter(Boolean)
              .slice(0, 5)
          : fallback.suggestedTags;
        const alts = Array.isArray(parsed.alternatives)
          ? parsed.alternatives
              .filter((a: unknown): a is { folder?: string; reason?: string } => Boolean(a && typeof a === "object"))
              .map((a: { folder?: string; reason?: string }) => ({
                folder: normalizePath(String(a.folder ?? "").replace(/^\/+|\/+$/g, "")),
                reason: String(a.reason ?? "备选目录").trim(),
              }))
              .filter((a: { folder: string }) => a.folder && a.folder !== recFolder)
              .slice(0, 2)
          : fallback.alternatives;

        return {
          path: fallback.path,
          currentFolder: fallback.currentFolder,
          recommendedFolder: recFolder || fallback.recommendedFolder,
          suggestedTitle,
          suggestedTags: suggestedTags.length > 0 ? suggestedTags : fallback.suggestedTags,
          confidence: clampConfidence(parsed.confidence, 85),
          reason: String(parsed.reason || fallback.reason).trim(),
          alternatives: alts.length > 0 ? alts : fallback.alternatives,
          source: "ai",
          blockedBySecretGuard: false,
        };
      }
    } catch (err) {
      console.warn("[VaultPilot] FilingAdvisor AI fallback:", err);
    }

    return fallback;
  }

  async suggestBatch(
    files: TFile[],
    useAI = true,
    onProgress?: (done: number, total: number) => void
  ): Promise<FilingSuggestion[]> {
    const s = this.getSettings();
    const total = files.length;
    if (total === 0) return [];

    const results = new Map<string, FilingSuggestion>();
    const safeForAi: TFile[] = [];

    for (const f of files) {
      const redactOn = s.ai.redactSecrets !== false;
      let sensitive = redactOn && isSensitiveNote(this.app, f, s);
      if (!sensitive && redactOn) {
        const preview = await this.app.vault.cachedRead(f);
        if (sanitizeTextForAI(preview.slice(0, 2500)).redactedCount > 0) {
          sensitive = true;
        }
      }
      if (sensitive || !useAI || !this.aiProvider.isConfigured()) {
        results.set(normalizePath(f.path), this.buildHeuristicSuggestion(f, sensitive));
      } else {
        safeForAi.push(f);
      }
    }

    let done = results.size;
    onProgress?.(done, total);

    if (safeForAi.length > 0) {
      const routingCtx = await this.readRoutingContext();
      const batchSize = 8;

      for (let start = 0; start < safeForAi.length; start += batchSize) {
        const batch = safeForAi.slice(start, start + batchSize);
        const itemsText: string[] = [];

        for (let i = 0; i < batch.length; i++) {
          const f = batch[i];
          const raw = await this.app.vault.cachedRead(f);
          const snippet = sanitizeTextForAI(raw.slice(0, 420)).sanitized.replace(/\s+/g, " ");
          itemsText.push(
            `${i + 1}. 路径: ${normalizePath(f.path)} | 标题: ${f.basename} | 摘要: ${snippet.slice(0, 260)}`
          );
        }

        try {
          const reply = await this.aiProvider.chat(
            [
              {
                role: "user",
                content: `${routingCtx}\n\n请为以下 ${batch.length} 篇笔记分别给出归属目录建议：\n${itemsText.join("\n")}`,
              },
            ],
            {
              systemPrompt:
                '你是 Obsidian 知识库批量归属顾问。严格返回 JSON 数组，每项对应输入编号：[{"index":1,"recommendedFolder":"相对目录","suggestedTitle":"","suggestedTags":["标签"],"confidence":88,"reason":"一句话理由"}]。不要输出其他说明文字。',
              temperature: 0.2,
            }
          );

          const jsonMatch = reply.match(/\[[\s\S]*\]/);
          if (jsonMatch) {
            const arr = JSON.parse(jsonMatch[0]);
            if (Array.isArray(arr)) {
              for (const entry of arr) {
                const idx = Number(entry?.index) - 1;
                const file = batch[idx];
                if (!file) continue;
                const fb = this.buildHeuristicSuggestion(file, false);
                const recFolder = normalizePath(
                  String(entry.recommendedFolder || fb.recommendedFolder).replace(/^\/+|\/+$/g, "")
                );
                const rawTitle = String(entry.suggestedTitle ?? "").trim();
                results.set(normalizePath(file.path), {
                  ...fb,
                  recommendedFolder: recFolder || fb.recommendedFolder,
                  suggestedTitle:
                    rawTitle && rawTitle !== file.basename ? sanitizeFileName(rawTitle) : undefined,
                  suggestedTags: Array.isArray(entry.suggestedTags)
                    ? entry.suggestedTags
                        .map((t: unknown) => String(t).replace(/^#/, "").trim())
                        .filter(Boolean)
                        .slice(0, 4)
                    : fb.suggestedTags,
                  confidence: clampConfidence(entry.confidence, 85),
                  reason: String(entry.reason || fb.reason).trim(),
                  source: "ai",
                });
              }
            }
          }
        } catch (err) {
          console.warn("[VaultPilot] FilingAdvisor batch AI fallback:", err);
        }

        // Fill any missing items in this batch with heuristic
        for (const f of batch) {
          const key = normalizePath(f.path);
          if (!results.has(key)) {
            results.set(key, this.buildHeuristicSuggestion(f, false));
          }
        }

        done = Math.min(total, results.size);
        onProgress?.(done, total);
      }
    }

    return files.map((f) => results.get(normalizePath(f.path)) ?? this.buildHeuristicSuggestion(f, false));
  }
}
