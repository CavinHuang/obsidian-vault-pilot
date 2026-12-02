import { App, Notice, TFile } from "obsidian";
import { UndoEntry, VaultPilotSettings } from "../settings/types";
import { ensureFolderExists } from "../utils/paths";

function isJournalPath(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 &&
    !/^(?:[/\\]|[A-Za-z]:)/.test(value) && !value.includes("\0") &&
    !value.split(/[/\\]/).some((part) => part === "." || part === "..");
}

export class UndoJournal {
  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings,
    private saveSettings: () => Promise<void>
  ) {}

  async record(entry: Omit<UndoEntry, "id" | "timestamp">): Promise<void> {
    const settings = this.getSettings();
    const item: UndoEntry = {
      id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    const safeEntry: UndoEntry =
      item.previousContent && item.previousContent.length > 16384
        ? { ...item, previousContent: undefined }
        : item;
    settings.undoJournal = [safeEntry, ...settings.undoJournal]
      .slice(0, 20)
      .map((entry, idx) => {
        if (idx >= 5 && entry.previousContent !== undefined) {
          const { previousContent: _dropped, ...rest } = entry;
          return rest;
        }
        return entry;
      });
    await this.saveSettings();
  }

  getEntries(): UndoEntry[] {
    return this.getSettings().undoJournal;
  }

  async undoLatest(): Promise<boolean> {
    const entries = this.getEntries();
    if (entries.length === 0) {
      new Notice("没有可撤销的治理操作");
      return false;
    }
    const latest = entries[0];
    if (!latest || typeof latest.id !== "string" || !latest.id) {
      new Notice("无法撤销：最新记录格式无效，记录已保留");
      return false;
    }
    return this.undoById(latest.id);
  }

  async undoById(id: string): Promise<boolean> {
    const settings = this.getSettings();
    const idx = settings.undoJournal.findIndex((e) => e?.id === id);
    if (idx === -1) return false;
    const entry = settings.undoJournal[idx];

    try {
      if (entry.action === "move" || entry.action === "rename") {
        // 路径缺失或损坏时不能落入“空操作成功”，也不得创建恢复目录。
        if (!isJournalPath(entry.fromPath) || !isJournalPath(entry.toPath)) {
          new Notice("无法撤销：移动或重命名记录的路径缺失或无效，记录已保留");
          return false;
        }
        const current = this.app.vault.getAbstractFileByPath(entry.toPath);
        if (!current) {
          new Notice(`无法撤销：找不到文件 ${entry.toPath}`);
          return false;
        }
        const parentIdx = entry.fromPath.lastIndexOf("/");
        if (parentIdx > 0) {
          await ensureFolderExists(this.app, entry.fromPath.slice(0, parentIdx));
        }
        await this.app.fileManager.renameFile(current, entry.fromPath);
      } else if (entry.action === "frontmatter") {
        if (!isJournalPath(entry.fromPath)) {
          new Notice("无法撤销：正文恢复记录的文件路径缺失或无效，记录已保留");
          return false;
        }
        // record 会裁剪大正文和较旧备份；空字符串是有效备份，缺失备份则不能恢复。
        if (typeof entry.previousContent !== "string") {
          new Notice("无法撤销：历史正文备份缺失或损坏（旧备份可能已被裁剪），记录已保留");
          return false;
        }
        const file = this.app.vault.getAbstractFileByPath(entry.fromPath);
        if (!(file instanceof TFile)) {
          new Notice(`无法撤销：找不到文件 ${entry.fromPath}`);
          return false;
        }
        await this.app.vault.modify(file, entry.previousContent);
      } else {
        new Notice("无法撤销：记录的操作类型不受支持，记录已保留");
        return false;
      }

      settings.undoJournal.splice(idx, 1);
      await this.saveSettings();
      new Notice(`已撤销：${entry.description}`);
      return true;
    } catch (err) {
      console.error("[VaultPilot] Undo failed:", err);
      new Notice(`撤销失败：${String(err)}`);
      return false;
    }
  }
}
