import { App, normalizePath, TFile } from "obsidian";
import { VaultPilotSettings } from "../settings/types";
import { CaptureService } from "./CaptureService";
import { formatDate, getYesterdayDateStr } from "../utils/dates";

export interface FileMitItem {
  id: string;
  text: string;
  displayText: string;
  done: boolean;
  filePath: string;
  line: number;
  linkedPath?: string;
}

const MIT_HEADING_RE = /^##\s+(?:🎯\s*)?今日意图（MIT）\s*$/;
const MIT_TASK_RE = /^(\s*[-*]\s+)\[([ xX])\]\s+(.*)$/;

function extractLinkedPath(text: string): { displayText: string; linkedPath?: string } {
  const m = text.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]\s*$/);
  if (m) {
    const rawTarget = m[1].trim();
    const cleaned = text.replace(/\s*\(\s*\[\[[^\]]+\]\]\s*\)\s*$/, "").replace(/\s*\[\[[^\]]+\]\]\s*$/, "").trim();
    return {
      displayText: cleaned || text,
      linkedPath: rawTarget.endsWith(".md") ? rawTarget : `${rawTarget}.md`,
    };
  }
  return { displayText: text };
}

export class MitFileService {
  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings,
    private saveSettings: () => Promise<void>,
    private captureService: CaptureService
  ) {}

  private findDailyNoteFile(dateStr: string): TFile | null {
    const primary = this.captureService.getDailyNotePath(dateStr);
    const f1 = this.app.vault.getAbstractFileByPath(normalizePath(primary));
    if (f1 instanceof TFile) return f1;
    const f2 = this.app.vault.getAbstractFileByPath(`${dateStr}.md`);
    if (f2 instanceof TFile) return f2;
    return null;
  }

  private parseMitsFromContent(filePath: string, content: string): FileMitItem[] {
    const lines = content.split(/\r?\n/);
    let inSection = false;
    const items: FileMitItem[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (MIT_HEADING_RE.test(line.trim())) {
        inSection = true;
        continue;
      }
      if (inSection && /^##\s+/.test(line.trim())) {
        break;
      }
      if (!inSection) continue;

      const m = line.match(MIT_TASK_RE);
      if (!m) continue;
      const done = m[2].toLowerCase() === "x";
      const rawText = m[3].trim();
      if (!rawText) continue;
      const { displayText, linkedPath } = extractLinkedPath(rawText);
      items.push({
        id: `${filePath}:${i}`,
        text: rawText,
        displayText,
        done,
        filePath,
        line: i,
        linkedPath,
      });
    }
    return items;
  }

  async getTodayMits(): Promise<{ filePath: string | null; items: FileMitItem[] }> {
    const today = formatDate();
    const file = this.findDailyNoteFile(today);
    if (!file) {
      return { filePath: null, items: [] };
    }
    const content = await this.app.vault.cachedRead(file);
    return {
      filePath: normalizePath(file.path),
      items: this.parseMitsFromContent(normalizePath(file.path), content),
    };
  }

  async getYesterdayPendingMits(): Promise<FileMitItem[]> {
    const today = formatDate();
    if (this.getSettings().dismissedMitRolloverDate === today) return [];
    const yest = getYesterdayDateStr();
    const file = this.findDailyNoteFile(yest);
    if (!file) return [];

    const yestContent = await this.app.vault.cachedRead(file);
    const pending = this.parseMitsFromContent(normalizePath(file.path), yestContent).filter(
      (i) => !i.done
    );
    if (pending.length === 0) return [];

    const { items: todayItems } = await this.getTodayMits();
    const todaySet = new Set(todayItems.map((i) => i.displayText.toLowerCase()));
    return pending.filter((p) => !todaySet.has(p.displayText.toLowerCase()));
  }

  async dismissYesterdayRollover(): Promise<void> {
    this.getSettings().dismissedMitRolloverDate = formatDate();
    await this.saveSettings();
  }

  async addMit(text: string, sourcePath?: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;

    const file = await this.captureService.openOrCreateDailyNote(false);
    const content = await this.app.vault.read(file);
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);

    const linkSuffix = sourcePath
      ? ` ([[${normalizePath(sourcePath).replace(/\.md$/, "")}|${sourcePath.split("/").pop()?.replace(/\.md$/, "")}]])`
      : "";
    const newLine = `- [ ] ${trimmed}${linkSuffix}`;

    let headingIdx = lines.findIndex((l) => MIT_HEADING_RE.test(l.trim()));
    if (headingIdx === -1) {
      // Prepend MIT section after H1 or frontmatter
      const insertAt = this.findSectionInsertIndex(lines);
      lines.splice(insertAt, 0, "", "## 今日意图（MIT）", "", newLine, "");
    } else {
      // Find end of MIT section and remove empty placeholder "1. " if present
      let endIdx = lines.length;
      for (let i = headingIdx + 1; i < lines.length; i++) {
        if (/^##\s+/.test(lines[i].trim())) {
          endIdx = i;
          break;
        }
      }
      // Clean placeholder "1. " line if it's empty
      for (let i = headingIdx + 1; i < endIdx; i++) {
        if (/^\s*1\.\s*$/.test(lines[i])) {
          lines.splice(i, 1);
          endIdx--;
          break;
        }
      }
      // Insert right after last MIT task or right after heading + blank line
      let insertAt = endIdx;
      while (insertAt > headingIdx + 1 && lines[insertAt - 1].trim() === "") {
        insertAt--;
      }
      if (insertAt === headingIdx + 1) {
        lines.splice(insertAt, 0, "", newLine);
      } else {
        lines.splice(insertAt, 0, newLine);
      }
    }

    await this.app.vault.modify(file, lines.join(eol));
  }

  async carryOverYesterdayMits(items: FileMitItem[]): Promise<void> {
    for (const item of items) {
      await this.addMit(item.displayText, item.linkedPath);
    }
    await this.dismissYesterdayRollover();
  }

  async toggleMit(mit: FileMitItem): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(mit.filePath);
    if (!(file instanceof TFile)) return false;

    const content = await this.app.vault.read(file);
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);
    if (mit.line < 0 || mit.line >= lines.length) return false;

    const m = lines[mit.line].match(MIT_TASK_RE);
    if (!m) return false;
    const nextMark = m[2].toLowerCase() === "x" ? " " : "x";
    lines[mit.line] = `${m[1]}[${nextMark}] ${m[3]}`;
    await this.app.vault.modify(file, lines.join(eol));
    return true;
  }

  async removeMit(mit: FileMitItem): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(mit.filePath);
    if (!(file instanceof TFile)) return false;

    const content = await this.app.vault.read(file);
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);
    if (mit.line < 0 || mit.line >= lines.length) return false;
    if (!MIT_TASK_RE.test(lines[mit.line])) return false;

    lines.splice(mit.line, 1);
    await this.app.vault.modify(file, lines.join(eol));
    return true;
  }

  async reorderMit(items: FileMitItem[], index: number, delta: -1 | 1): Promise<boolean> {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= items.length) return false;
    const a = items[index];
    const b = items[targetIdx];
    if (a.filePath !== b.filePath) return false;

    const file = this.app.vault.getAbstractFileByPath(a.filePath);
    if (!(file instanceof TFile)) return false;

    const content = await this.app.vault.read(file);
    const eol = content.includes("\r\n") ? "\r\n" : "\n";
    const lines = content.split(/\r?\n/);
    const tmp = lines[a.line];
    lines[a.line] = lines[b.line];
    lines[b.line] = tmp;
    await this.app.vault.modify(file, lines.join(eol));
    return true;
  }

  private findSectionInsertIndex(lines: string[]): number {
    let idx = 0;
    if (lines[0]?.trim() === "---") {
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim() === "---") {
          idx = i + 1;
          break;
        }
      }
    }
    while (idx < lines.length && lines[idx].trim() === "") idx++;
    if (lines[idx]?.startsWith("# ")) idx++;
    return idx;
  }
}
