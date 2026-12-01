import { App, normalizePath, TFile } from "obsidian";
import { VaultPilotSettings } from "../settings/types";
import { AuditReport } from "../governance/AuditEngine";
import { daysAgo } from "../utils/dates";

export type MicroTriageKind = "trash-empty" | "suggest-links" | "smart-triage" | "add-frontmatter";

export interface MicroTriageAction {
  id: string;
  kind: MicroTriageKind;
  title: string;
  detail: string;
  ctaLabel: string;
  targetPath?: string;
  batchPaths?: string[];
}

export interface RecentMemoItem {
  id: string;
  date: string;
  time: string;
  text: string;
  filePath: string;
}

export class MicroTriageService {
  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings
  ) {}

  buildDailyMicroTasks(report: AuditReport | null, limit = 2): MicroTriageAction[] {
    if (!report) return [];
    const items: MicroTriageAction[] = [];

    // 1. Empty 0B files
    const emptyFiles = report.inboxIssues.filter((i) => i.flags.includes("empty"));
    if (emptyFiles.length > 0) {
      items.push({
        id: "mt_empty",
        kind: "trash-empty",
        title: `清理 ${emptyFiles.length} 篇空白文件`,
        detail: emptyFiles.slice(0, 2).map((e) => e.name).join("、"),
        ctaLabel: "一键移入回收站",
        batchPaths: emptyFiles.map((e) => e.path),
      });
    }

    // 2. Recently edited note without any outgoing WikiLinks
    const now = Date.now();
    const resolved = this.app.metadataCache.resolvedLinks;
    const recentUnlinked = this.app.vault
      .getMarkdownFiles()
      .filter((f) => {
        const p = normalizePath(f.path);
        if (daysAgo(f.stat.mtime, now) > 14 || f.stat.size < 200) return false;
        if (p.startsWith("_workbench/") || p.startsWith("日常/") || p.startsWith("随手记/")) return false;
        const outCount = Object.keys(resolved[p] ?? {}).length;
        return outCount === 0;
      })
      .sort((a, b) => b.stat.mtime - a.stat.mtime)[0];

    if (recentUnlinked && items.length < limit) {
      items.push({
        id: `mt_links_${recentUnlinked.path}`,
        kind: "suggest-links",
        title: `为近期笔记建立双链`,
        detail: `${recentUnlinked.basename} 目前 0 条外链`,
        ctaLabel: "推荐双链",
        targetPath: normalizePath(recentUnlinked.path),
      });
    }

    // 3. Loose root markdown file needing triage
    const looseRoot = report.inboxIssues.find(
      (i) => i.extension === "md" && !i.flags.includes("empty")
    );
    if (looseRoot && items.length < limit) {
      items.push({
        id: `mt_triage_${looseRoot.path}`,
        kind: "smart-triage",
        title: `归档根目录散落笔记`,
        detail: `${looseRoot.name} → 建议 ${looseRoot.suggestedFolder}/`,
        ctaLabel: "整理归档",
        targetPath: looseRoot.path,
      });
    }

    // 4. Recently active note missing frontmatter
    const missingFm = report.missingFrontmatterFiles[0];
    if (missingFm && items.length < limit) {
      items.push({
        id: `mt_fm_${missingFm.path}`,
        kind: "add-frontmatter",
        title: `补全近期笔记元数据`,
        detail: missingFm.path,
        ctaLabel: "补全属性",
        targetPath: missingFm.path,
      });
    }

    return items.slice(0, limit);
  }

  async getRecentMemos(limit = 4): Promise<RecentMemoItem[]> {
    const memoFolder = normalizePath(this.getSettings().memoFolder);
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => normalizePath(f.path).startsWith(`${memoFolder}/`))
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .slice(0, 3);

    const out: RecentMemoItem[] = [];
    for (const f of files) {
      const text = await this.app.vault.cachedRead(f);
      const lines = text.split(/\r?\n/).reverse();
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith("#") || line === "---") continue;
        const m = line.match(/^[-*]\s+(?:(\d{1,2}:\d{2})\s+)?(.+)$/);
        const body = m ? m[2].trim() : line;
        const time = m?.[1] || "";
        if (!body) continue;
        out.push({
          id: `${f.path}:${out.length}`,
          date: f.basename,
          time,
          text: body,
          filePath: normalizePath(f.path),
        });
        if (out.length >= limit) return out;
      }
    }
    return out;
  }
}
