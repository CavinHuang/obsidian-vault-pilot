import { App, normalizePath, Notice, TFile } from "obsidian";
import { CaptureTypeId, VaultPilotSettings } from "../settings/types";
import { formatDate, formatTime, formatWeekdayZh, getYesterdayDateStr } from "../utils/dates";
import { ensureFolderExists, getUniqueFilePath, sanitizeFileName, shortRandomId } from "../utils/paths";

export interface CaptureRequest {
  type: CaptureTypeId;
  title?: string;
  content: string;
  url?: string;
  subFolder?: string;
  column?: string;
  score?: number;
  openAfter?: boolean;
}

export class CaptureService {
  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings
  ) {}

  getDailyNotePath(dateStr: string = formatDate()): string {
    const folder = normalizePath(this.getSettings().dailyNoteFolder);
    return folder ? `${folder}/${dateStr}.md` : `${dateStr}.md`;
  }

  async openOrCreateDailyNote(openInLeaf: boolean = true): Promise<TFile> {
    const settings = this.getSettings();
    const today = formatDate();
    const targetPath = this.getDailyNotePath(today);
    let file = this.app.vault.getAbstractFileByPath(targetPath);

    if (!(file instanceof TFile)) {
      await ensureFolderExists(this.app, settings.dailyNoteFolder);
      const rolloverTasks = settings.dailyNoteRollover
        ? await this.collectYesterdayUnfinishedTasks()
        : [];
      const rolloverBlock =
        rolloverTasks.length > 0
          ? rolloverTasks.join("\n")
          : "- [ ] ";

      const template = [
        "---",
        `date: ${today}`,
        "type: daily",
        "tags:",
        "  - 日记",
        "---",
        "",
        `# ${today} ${formatWeekdayZh()}`,
        "",
        "## 今日意图（MIT）",
        "",
        "1. ",
        "",
        "## 今日任务",
        "",
        rolloverBlock,
        "",
        "## 随手记",
        "",
        "",
        "## 今日复盘",
        "",
        "- 今日完成：",
        "- 明日最关键一件事：",
        "",
      ].join("\n");

      file = await this.app.vault.create(targetPath, template);
      new Notice(
        rolloverTasks.length > 0
          ? `已创建今日日记（滚存昨日 ${rolloverTasks.length} 条未完成任务）`
          : `已创建今日日记：${targetPath}`
      );
    }

    if (openInLeaf && file instanceof TFile) {
      await this.app.workspace.getLeaf(false).openFile(file);
    }
    return file as TFile;
  }

  private async collectYesterdayUnfinishedTasks(): Promise<string[]> {
    const yest = getYesterdayDateStr();
    const candidates = [this.getDailyNotePath(yest), `${yest}.md`];
    for (const p of candidates) {
      const f = this.app.vault.getAbstractFileByPath(normalizePath(p));
      if (f instanceof TFile) {
        const text = await this.app.vault.read(f);
        const lines = text.split(/\r?\n/);
        const tasks = lines
          .filter((l) => /^\s*[-*]\s+\[ \]\s+\S/.test(l))
          .map((l) => l.trim());
        if (tasks.length > 0) return tasks;
      }
    }
    return [];
  }

  previewTargetPath(req: CaptureRequest): string {
    const settings = this.getSettings();
    const today = formatDate();
    const cleanTitle = sanitizeFileName(req.title || req.content.slice(0, 32) || "新记录");

    switch (req.type) {
      case "todo":
        return this.getDailyNotePath(today);
      case "memo":
        return normalizePath(`${settings.memoFolder}/${today}.md`);
      case "idea":
        return normalizePath(`${settings.contentRootFolder}/选题/${today}-${cleanTitle}.md`);
      case "work": {
        const sub = req.subFolder ? `/${sanitizeFileName(req.subFolder)}` : "";
        return normalizePath(`${settings.workFolder}${sub}/${today}-${cleanTitle}.md`);
      }
      case "clip":
        return normalizePath(`${settings.clipFolder}/${today}-${cleanTitle}.md`);
    }
  }

  async capture(req: CaptureRequest): Promise<TFile> {
    const settings = this.getSettings();
    const today = formatDate();
    const time = formatTime();
    const body = req.content.trim();
    let file: TFile;

    if (req.type === "todo") {
      file = await this.openOrCreateDailyNote(false);
      const current = await this.app.vault.read(file);
      const taskLine = `- [ ] ${body}`;
      const marker = "## 今日任务";
      if (current.includes(marker)) {
        const updated = current.replace(marker, `${marker}\n\n${taskLine}`);
        await this.app.vault.modify(file, updated);
      } else if (current.includes("## ✅ 今日任务")) {
        const updated = current.replace("## ✅ 今日任务", `## ✅ 今日任务\n\n${taskLine}`);
        await this.app.vault.modify(file, updated);
      } else {
        await this.app.vault.append(file, `\n${taskLine}\n`);
      }
      new Notice(`已添加待办到 ${file.path}`);
    } else if (req.type === "memo") {
      await ensureFolderExists(this.app, settings.memoFolder);
      const path = normalizePath(`${settings.memoFolder}/${today}.md`);
      const existing = this.app.vault.getAbstractFileByPath(path);
      const line = `- ${time} ${body}`;
      if (existing instanceof TFile) {
        await this.app.vault.append(existing, `\n${line}`);
        file = existing;
      } else {
        file = await this.app.vault.create(path, `${line}\n`);
      }
      new Notice(`已记录随手记到 ${file.path}`);
    } else if (req.type === "idea") {
      const folder = normalizePath(`${settings.contentRootFolder}/选题`);
      await ensureFolderExists(this.app, folder);
      const title = (req.title || body.split(/\r?\n/)[0]).trim();
      const target = await getUniqueFilePath(
        this.app,
        `${folder}/${today}-${sanitizeFileName(title)}.md`
      );
      const nowIso = new Date().toISOString();
      const md = [
        "---",
        `id: ${shortRandomId("t")}`,
        `title: ${title}`,
        "status: candidate",
        "source: manual",
        `score: ${req.score ?? 82}`,
        "tags: []",
        "revision: 1",
        `created: ${nowIso}`,
        `updated: ${nowIso}`,
        `栏目: ${req.column || "Agent Inside"}`,
        `角度: ${body.slice(0, 80).replace(/\r?\n/g, " ")}`,
        "优先级: ★★",
        "---",
        "",
        body,
        req.url ? `\n\n参考链接：${req.url}\n` : "",
      ].join("\n");
      file = await this.app.vault.create(target, md);
      new Notice(`已新建 Mason Builds 选题：${file.basename}`);
    } else if (req.type === "work") {
      const folder = normalizePath(
        req.subFolder ? `${settings.workFolder}/${req.subFolder}` : settings.workFolder
      );
      await ensureFolderExists(this.app, folder);
      const title = (req.title || body.split(/\r?\n/)[0]).trim();
      const target = await getUniqueFilePath(
        this.app,
        `${folder}/${today}-${sanitizeFileName(title)}.md`
      );
      const md = [
        "---",
        `title: ${title}`,
        "type: work",
        `project: ${req.subFolder || "通用"}`,
        "status: active",
        `created: ${today}`,
        `updated: ${today}`,
        "tags:",
        "  - 工作",
        "---",
        "",
        `# ${title}`,
        "",
        body,
        "",
      ].join("\n");
      file = await this.app.vault.create(target, md);
      new Notice(`已创建工作文档：${file.path}`);
    } else {
      await ensureFolderExists(this.app, settings.clipFolder);
      const title = (req.title || body.split(/\r?\n/)[0]).trim();
      const target = await getUniqueFilePath(
        this.app,
        `${settings.clipFolder}/${today}-${sanitizeFileName(title)}.md`
      );
      const md = [
        "---",
        `title: ${title}`,
        "type: clip",
        "status: unread",
        `url: ${req.url || ""}`,
        `created: ${today}`,
        "tags:",
        "  - 剪藏",
        "---",
        "",
        `# ${title}`,
        "",
        req.url ? `> 来源：${req.url}\n` : "",
        body,
        "",
      ].join("\n");
      file = await this.app.vault.create(target, md);
      new Notice(`已保存剪藏：${file.path}`);
    }

    if (req.openAfter) {
      await this.app.workspace.getLeaf(false).openFile(file);
    }
    return file;
  }
}
