import { App, normalizePath, Notice, TFile } from "obsidian";
import { VaultPilotSettings } from "../settings/types";
import { TaskService } from "../core/TaskService";
import { PipelineService } from "../core/PipelineService";
import { AuditEngine } from "../governance/AuditEngine";
import { AIProvider } from "./AIProvider";
import { daysAgo, formatDate, getIsoWeekLabel } from "../utils/dates";
import { ensureFolderExists } from "../utils/paths";

export class DigestGenerator {
  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings,
    private taskService: TaskService,
    private pipelineService: PipelineService,
    private auditEngine: AuditEngine,
    private ai: AIProvider
  ) {}

  async generateWeeklyDigest(useAI = false): Promise<TFile> {
    const s = this.getSettings();
    const weekLabel = getIsoWeekLabel();
    const today = formatDate();
    const now = Date.now();

    const recentFiles = this.app.vault
      .getMarkdownFiles()
      .filter((f) => daysAgo(f.stat.mtime, now) <= 7 && !normalizePath(f.path).startsWith("_workbench/"))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);

    const [tasks, audit] = await Promise.all([
      this.taskService.scanAllTasks(),
      this.auditEngine.runFullAudit(),
    ]);
    const pipeline = this.pipelineService.getPipelineSummary();

    let aiSummaryBlock = "";
    if (useAI && this.ai.isConfigured()) {
      try {
        const prompt = [
          `本周(${weekLabel})共更新 ${recentFiles.length} 篇笔记，前 15 篇：`,
          recentFiles.slice(0, 15).map((f) => `- ${f.path}`).join("\n"),
          `当前活跃待办 ${tasks.active.length} 条，已完成累计 ${tasks.doneCount} 条。`,
          `公众号 ${pipeline.accountName}：候选 ${pipeline.stageCounts.candidate}，排期/写作/审稿 ${pipeline.activeArticles.length}，已发布 ${pipeline.stageCounts.published}。`,
          `知识库健康度：${audit.healthScore}/100，根目录待整理 ${audit.inboxIssues.length}，重复组 ${audit.duplicates.length}，敏感凭证提醒 ${audit.secrets.length}。`,
        ].join("\n");

        aiSummaryBlock = await this.ai.complete(
          "你是高效的个人知识管理教练。请根据本周数据写出 3 段精炼复盘：1) 本周进展亮点；2) 下周最值得聚焦的 3 件事；3) 一条具体的 Obsidian 库维护建议。使用中文 Markdown 列表。",
          prompt
        );
      } catch (err) {
        console.warn("[VaultPilot] AI weekly digest failed, continuing without AI:", err);
      }
    }

    const folder = normalizePath(`${s.dailyNoteFolder.split("/")[0] || "日常"}/复盘`);
    await ensureFolderExists(this.app, folder);
    const targetPath = `${folder}/${weekLabel}.md`;

    const md = [
      "---",
      `title: ${weekLabel} 周度复盘`,
      "type: weekly-review",
      `created: ${today}`,
      `health_score: ${audit.healthScore}`,
      "tags:",
      "  - 复盘",
      "  - 周报",
      "---",
      "",
      `# ${weekLabel} 周度工作台复盘`,
      "",
      `> 生成日期：${today} · 知识库健康度：**${audit.healthScore}/100**`,
      "",
      "## 1. 本周活跃产出",
      "",
      `近 7 天共更新 **${recentFiles.length}** 篇笔记：`,
      "",
      ...recentFiles.slice(0, 20).map((f) => `- [[${normalizePath(f.path).replace(/\.md$/, "")}|${f.basename}]]`),
      "",
      "## 2. 公众号管线快照（Mason Builds）",
      "",
      `- 候选池：**${pipeline.stageCounts.candidate}** · 推进中：**${pipeline.activeArticles.length}** · 已发布：**${pipeline.stageCounts.published}**`,
      ...pipeline.activeArticles.map((a) => `- [${a.stage}] [[${a.filePath.replace(/\.md$/, "")}|${a.title}]]`),
      "",
      "## 3. 活跃待办与推进",
      "",
      `- 当前活跃未完成待办：**${tasks.active.length}** 条（已自动屏蔽 ${tasks.archived.length} 条历史归档待办）`,
      ...tasks.active.slice(0, 10).map((t) => `- [ ] ${t.text} *(来自 [[${t.filePath.replace(/\.md$/, "")}|${t.fileName}]])*`),
      "",
      "## 4. 库治理体检摘要",
      "",
      `- 根目录/未命名待清理：**${audit.inboxIssues.length}** 项`,
      `- 重复文档组：**${audit.duplicates.length}** 组`,
      `- 敏感凭证安全提醒：**${audit.secrets.length}** 处`,
      `- Frontmatter 覆盖率：**${Math.round(audit.frontmatterRatio * 100)}%** · 双链覆盖率：**${Math.round(audit.wikiLinkRatio * 100)}%**`,
      "",
      ...(aiSummaryBlock ? ["## 5. AI 复盘与下周建议", "", aiSummaryBlock, ""] : []),
      "## 下周三件最重要的事",
      "",
      "1. ",
      "2. ",
      "3. ",
      "",
    ].join("\n");

    const existing = this.app.vault.getAbstractFileByPath(targetPath);
    let file: TFile;
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, md);
      file = existing;
    } else {
      file = await this.app.vault.create(targetPath, md);
    }

    await this.app.workspace.getLeaf(false).openFile(file);
    new Notice(`已生成周度复盘：${targetPath}`);
    return file;
  }
}
