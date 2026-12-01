import { normalizePath, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";
import { getProjectGroup } from "../utils/paths";
import { isSensitiveFilePath, isSensitiveNote, sanitizeTextForAI } from "./SecretFilter";

export interface ContextBuildRequest {
  includeActiveNote?: boolean;
  activeFile?: TFile | null;
  attachedPaths?: string[];
  projectFolderOrGroup?: string | null;
  includeMit?: boolean;
  includeMemos?: boolean;
  includeHealth?: boolean;
  maxChars?: number;
}

export interface AttachedContextItem {
  kind: "active" | "file" | "project" | "mit" | "memos" | "health";
  label: string;
  path?: string;
  chars: number;
}

export interface VaultContextBundle {
  contextText: string;
  attachedItems: AttachedContextItem[];
  excludedSensitivePaths: string[];
  redactedCount: number;
  redactedKinds: string[];
  totalChars: number;
}

export class VaultContextBuilder {
  constructor(private plugin: VaultPilotPlugin) {}

  private isExcalidrawFile(file: TFile): boolean {
    if (/\.excalidraw\.md$/i.test(file.path)) return true;
    const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
    return Boolean(fm?.["excalidraw-plugin"]);
  }

  isSensitivePath(rawPath: string): boolean {
    const norm = normalizePath(rawPath);
    if (isSensitiveFilePath(norm, this.plugin.settings)) return true;

    const flagged = this.plugin.lastAuditReport?.secrets ?? [];
    for (const finding of flagged) {
      if (normalizePath(finding.filePath) === norm) return true;
    }

    return false;
  }

  isSensitiveFile(file: TFile): boolean {
    return (
      isSensitiveNote(this.plugin.app, file, this.plugin.settings) ||
      this.isSensitivePath(file.path)
    );
  }

  async build(req: ContextBuildRequest): Promise<VaultContextBundle> {
    const redactEnabled = this.plugin.settings.ai.redactSecrets !== false;
    const maxChars = Math.max(
      2000,
      req.maxChars ?? this.plugin.settings.ai.maxContextChars ?? 24000
    );

    const sections: string[] = [];
    const attachedItems: AttachedContextItem[] = [];
    const excludedSet = new Set<string>();
    const includedPaths = new Set<string>();
    const redactedKindSet = new Set<string>();
    let redactedCount = 0;
    let usedChars = 0;

    const sanitizeSafe = (raw: string): string => {
      if (!redactEnabled) return raw;
      const res = sanitizeTextForAI(raw);
      if (res.redactedCount > 0) {
        redactedCount += res.redactedCount;
        for (const k of res.kinds) redactedKindSet.add(k);
      }
      return res.sanitized;
    };

    const pushSection = (
      header: string,
      body: string,
      item: Omit<AttachedContextItem, "chars">
    ) => {
      const remaining = maxChars - usedChars;
      if (remaining <= 160) return;
      const trimmed = sanitizeSafe(body).trim();
      if (!trimmed) return;
      const clipped =
        trimmed.length > remaining
          ? `${trimmed.slice(0, remaining - 24)}\n…（内容已按上下文上限截断）`
          : trimmed;
      const block = `${header}\n${clipped}`;
      sections.push(block);
      usedChars += block.length;
      attachedItems.push({ ...item, chars: clipped.length });
    };

    const readSafeFile = async (
      file: TFile,
      kind: "active" | "file" | "project",
      perFileCap: number
    ): Promise<void> => {
      const norm = normalizePath(file.path);
      if (includedPaths.has(norm)) return;
      if (this.isExcalidrawFile(file)) return;

      if (redactEnabled && this.isSensitiveFile(file)) {
        excludedSet.add(norm);
        return;
      }

      const raw = await this.plugin.app.vault.cachedRead(file);
      const san = redactEnabled ? sanitizeTextForAI(raw) : { sanitized: raw, redactedCount: 0, kinds: [] };
      if (redactEnabled && san.redactedCount >= 3) {
        // File appears to be a dense credential store — exclude completely
        excludedSet.add(norm);
        return;
      }
      if (san.redactedCount > 0) {
        redactedCount += san.redactedCount;
        for (const k of san.kinds) redactedKindSet.add(k);
      }

      includedPaths.add(norm);
      const snippet = san.sanitized.slice(0, perFileCap);
      const heading =
        kind === "active"
          ? `### 当前打开笔记：${norm}`
          : `### 附带笔记：${norm}`;
      pushSection(heading, snippet, {
        kind,
        label: file.basename,
        path: norm,
      });
    };

    // 1. Active note
    if (req.includeActiveNote) {
      const active = req.activeFile ?? this.plugin.app.workspace.getActiveFile();
      if (active instanceof TFile && active.extension === "md") {
        await readSafeFile(active, "active", Math.min(8000, Math.floor(maxChars * 0.45)));
      }
    }

    // 2. Manually attached notes
    if (req.attachedPaths && req.attachedPaths.length > 0) {
      const perFile = Math.min(
        6000,
        Math.floor(maxChars / Math.max(2, req.attachedPaths.length + 1))
      );
      for (const rawPath of req.attachedPaths) {
        const f = this.plugin.app.vault.getAbstractFileByPath(normalizePath(rawPath));
        if (f instanceof TFile && f.extension === "md") {
          await readSafeFile(f, "file", perFile);
        }
      }
    }

    // 3. Project folder or project group
    if (req.projectFolderOrGroup?.trim()) {
      const rawProj = req.projectFolderOrGroup.trim();
      const folderNorm = normalizePath(rawProj.replace(/\s*\/\s*/g, "/"));
      const projectFiles = this.plugin.app.vault
        .getMarkdownFiles()
        .filter((f) => {
          const p = normalizePath(f.path);
          if (p.startsWith("_workbench/")) return false;
          if (this.isExcalidrawFile(f)) return false;
          return (
            p.startsWith(`${folderNorm}/`) ||
            getProjectGroup(p) === rawProj ||
            getProjectGroup(p).replace(/\s*\/\s*/g, "/") === folderNorm
          );
        })
        .sort((a, b) => b.stat.mtime - a.stat.mtime)
        .slice(0, 8);

      const perFile = Math.min(4000, Math.floor(maxChars / Math.max(3, projectFiles.length + 1)));
      for (const f of projectFiles) {
        await readSafeFile(f, "project", perFile);
      }
    }

    // 4. Today's MIT, active tasks & pulse summary
    if (req.includeMit) {
      const [mitRes, taskRes] = await Promise.all([
        this.plugin.mitFileService.getTodayMits(),
        this.plugin.taskService.scanAllTasks(),
      ]);
      const pulse = this.plugin.telemetryService.buildPulseData(7);

      const lines: string[] = [];
      lines.push(
        `今日进度：写作 ${pulse.today.words} 字，完成任务 ${pulse.today.tasks} 项，专注 ${pulse.today.focusMinutes} 分钟（连续活跃 ${pulse.currentStreak} 天）。`
      );
      if (mitRes.items.length > 0) {
        lines.push("\n今日 MIT（核心意图）：");
        for (const m of mitRes.items) {
          lines.push(`- [${m.done ? "x" : " "}] ${sanitizeSafe(m.displayText)}`);
        }
      } else {
        lines.push("\n今日 MIT：暂未设定。");
      }

      const activeTasks = taskRes.active.slice(0, 18);
      if (activeTasks.length > 0) {
        lines.push(
          `\n当前活跃未完成待办（展示前 ${activeTasks.length} / 共 ${taskRes.active.length} 条）：`
        );
        for (const t of activeTasks) {
          if (redactEnabled && this.isSensitivePath(t.filePath)) {
            excludedSet.add(normalizePath(t.filePath));
            continue;
          }
          lines.push(`- [ ] ${sanitizeSafe(t.text)}（来自 [[${t.fileName}]] · ${t.projectGroup}）`);
        }
      }

      pushSection("### 今日 MIT、活跃待办与脉搏", lines.join("\n"), {
        kind: "mit",
        label: "今日 MIT & 待办",
      });
    }

    // 5. Recent memos
    if (req.includeMemos) {
      const folder = normalizePath(this.plugin.settings.memoFolder);
      const memoFiles = this.plugin.app.vault
        .getMarkdownFiles()
        .filter((f) => normalizePath(f.path).startsWith(`${folder}/`))
        .sort((a, b) => b.basename.localeCompare(a.basename))
        .slice(0, 10);

      const entries: string[] = [];
      for (const f of memoFiles) {
        const norm = normalizePath(f.path);
        if (redactEnabled && this.isSensitiveFile(f)) {
          excludedSet.add(norm);
          continue;
        }
        const raw = await this.plugin.app.vault.cachedRead(f);
        const lines = raw.split(/\r?\n/);
        for (let i = lines.length - 1; i >= 0; i--) {
          const l = lines[i].trim();
          if (!l || l.startsWith("#") || l === "---") continue;
          entries.push(`[${f.basename}] ${sanitizeSafe(l)}`);
          if (entries.length >= 35) break;
        }
        if (entries.length >= 35) break;
      }

      if (entries.length > 0) {
        pushSection("### 近期随手记（Flomo 速记流）", entries.join("\n"), {
          kind: "memos",
          label: `近期随手记 (${entries.length})`,
        });
      }
    }

    // 6. Governance health summary (never exposes secret values)
    if (req.includeHealth) {
      const report =
        this.plugin.lastAuditReport ?? (await this.plugin.auditEngine.runFullAudit());
      const topInbox = report.inboxIssues
        .slice(0, 8)
        .map(
          (i) =>
            `- [[${i.path.replace(/\.md$/, "")}]]：${i.flags.join("/") || "待归档"}（建议归入 ${i.suggestedFolder}）`
        );
      const topDup = report.duplicates
        .slice(0, 6)
        .map((d) => `- ${d.reason}：${d.files.map((f) => f.path).join(" / ")}`);

      const lines = [
        `库体检总分：${report.healthScore}/100（共 ${report.totalMdFiles} 篇 Markdown）`,
        `- 根目录 / 待归档问题：${report.inboxIssues.length} 项`,
        `- 重复 / 相似文档组：${report.duplicates.length} 组`,
        `- 敏感凭证安全提醒：${report.secrets.length} 处（详情已由 Secret Guard 隐藏）`,
        `- 断链数：${report.brokenLinks.length} 处 · 孤岛笔记：${report.orphanCount} 篇`,
        `- Frontmatter 覆盖率：${Math.round(report.frontmatterRatio * 100)}%`,
        `- 双链覆盖率：${Math.round(report.wikiLinkRatio * 100)}%`,
        ...(topInbox.length > 0 ? ["\n待归档代表条目：", ...topInbox] : []),
        ...(topDup.length > 0 ? ["\n重复组代表条目：", ...topDup] : []),
      ];

      pushSection("### 知识库治理体检摘要", lines.join("\n"), {
        kind: "health",
        label: `库体检 (${report.healthScore}分)`,
      });
    }

    return {
      contextText: sections.join("\n\n---\n\n"),
      attachedItems,
      excludedSensitivePaths: Array.from(excludedSet),
      redactedCount,
      redactedKinds: Array.from(redactedKindSet),
      totalChars: usedChars,
    };
  }
}
