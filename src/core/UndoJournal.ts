import { App, Notice, TFile } from "obsidian";
import { UndoEntry, VaultPilotSettings } from "../settings/types";
import { ensureFolderExists } from "../utils/paths";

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
    return this.undoById(entries[0].id);
  }

  async undoById(id: string): Promise<boolean> {
    const settings = this.getSettings();
    const idx = settings.undoJournal.findIndex((e) => e.id === id);
    if (idx === -1) return false;
    const entry = settings.undoJournal[idx];

    try {
      if ((entry.action === "move" || entry.action === "rename") && entry.fromPath && entry.toPath) {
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
      } else if (entry.action === "frontmatter" && entry.fromPath && entry.previousContent !== undefined) {
        const file = this.app.vault.getAbstractFileByPath(entry.fromPath);
        if (!(file instanceof TFile)) {
          new Notice(`无法撤销：找不到文件 ${entry.fromPath}`);
          return false;
        }
        await this.app.vault.modify(file, entry.previousContent);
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
