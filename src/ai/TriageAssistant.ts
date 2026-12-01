import { App, normalizePath, Notice, TFile } from "obsidian";
import { VaultPilotSettings } from "../settings/types";
import { AuditEngine } from "../governance/AuditEngine";
import { AIProvider } from "./AIProvider";
import { sanitizeFileName } from "../utils/paths";

export interface TriageProposal {
  sourcePath: string;
  suggestedTitle: string;
  suggestedFolder: string;
  suggestedTags: string[];
  summary: string;
  usedAI: boolean;
}

export class TriageAssistant {
  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings,
    private ai: AIProvider,
    private auditEngine: AuditEngine
  ) {}

  async proposeForFile(file: TFile, useAI = true): Promise<TriageProposal> {
    const s = this.getSettings();
    const content = await this.app.vault.cachedRead(file);
    const defaultFolder = this.auditEngine.suggestFolderForFile(file);
    const headingMatch = content.match(/^#\s+(.+)$/m);
    const fallbackTitle =
      /未命名|Untitled/i.test(file.basename) && headingMatch
        ? sanitizeFileName(headingMatch[1])
        : file.basename;

    const fallback: TriageProposal = {
      sourcePath: normalizePath(file.path),
      suggestedTitle: fallbackTitle,
      suggestedFolder: defaultFolder,
      suggestedTags: [defaultFolder.split("/")[0] || "笔记"],
      summary: content.replace(/^---[\s\S]*?---/, "").trim().slice(0, 120).replace(/\r?\n/g, " "),
      usedAI: false,
    };

    if (!useAI || !this.ai.isConfigured()) {
      return fallback;
    }

    try {
      const roleSummary = Object.entries(s.folderRoles)
        .map(([k, v]) => `${k}(${v})`)
        .join(", ");
      const reply = await this.ai.complete(
        "你是 Obsidian 知识库整理助手。根据笔记内容与现有目录结构，返回严格 JSON：{\"title\":\"简洁标准文件名(无.md)\",\"folder\":\"目标目录相对路径\",\"tags\":[\"标签1\",\"标签2\"],\"summary\":\"一句话摘要\"}。不要输出其他说明文字。",
        `现有目录及角色：${roleSummary}\n当前文件路径：${file.path}\n内容片段：\n${content.slice(0, 2200)}`
      );
      const match = reply.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        return {
          sourcePath: normalizePath(file.path),
          suggestedTitle: sanitizeFileName(String(parsed.title || fallback.suggestedTitle)),
          suggestedFolder: normalizePath(String(parsed.folder || fallback.suggestedFolder)),
          suggestedTags: Array.isArray(parsed.tags)
            ? parsed.tags.map((t: unknown) => String(t).replace(/^#/, "")).slice(0, 5)
            : fallback.suggestedTags,
          summary: String(parsed.summary || fallback.summary),
          usedAI: true,
        };
      }
    } catch (err) {
      console.warn("[VaultPilot] AI triage fallback:", err);
    }

    return fallback;
  }

  async applyProposal(proposal: TriageProposal): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(proposal.sourcePath);
    if (!(file instanceof TFile)) return;

    await this.app.fileManager.processFrontMatter(file, (fm) => {
      fm.title = proposal.suggestedTitle;
      fm.area = proposal.suggestedFolder.split("/")[0] || "笔记";
      fm.summary = proposal.summary;
      fm.tags = proposal.suggestedTags;
      fm.updated = new Date().toISOString().slice(0, 10);
    });

    const newFileName = `${sanitizeFileName(proposal.suggestedTitle)}.md`;
    await this.auditEngine.moveFileSafely(file.path, proposal.suggestedFolder, newFileName);
    new Notice(`已完成整理归档：${proposal.suggestedFolder}/${newFileName}`);
  }
}
