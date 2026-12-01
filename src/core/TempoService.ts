import { normalizePath, Notice } from "obsidian";
import {
  TempoBucket,
  TempoCycle,
  TempoPriority,
  TempoProject,
  TempoStoreData,
  TempoSubtask,
  TempoTask,
  TempoTaskStatus,
  VaultPilotSettings,
} from "../settings/types";
import { VaultTask } from "./TaskService";
import { formatDate } from "../utils/dates";
import { shortRandomId } from "../utils/paths";

export interface AddTempoTaskInput {
  title: string;
  notes?: string;
  status?: TempoTaskStatus;
  bucket?: TempoBucket;
  priority?: TempoPriority;
  projectId?: string;
  cycleId?: string;
  dueDate?: string;
  scheduledDate?: string;
  tags?: string[];
  sourcePath?: string;
  sourceLine?: number;
}

export interface TempoCounts {
  inbox: number;
  today: number;
  upcoming: number;
  anytime: number;
  someday: number;
  waiting: number;
  done: number;
  inProgress: number;
  todayDone: number;
  totalActive: number;
}

export interface TempoTaskFilter {
  kind: "bucket" | "project" | "cycle" | "archive" | "done";
  bucket?: TempoBucket;
  projectId?: string;
  cycleId?: string;
  search?: string;
}

export interface TempoProjectStats {
  total: number;
  done: number;
  pct: number;
}

const MAX_UNDO_STEPS = 25;

function addDaysToDateStr(baseDate: Date, days: number): string {
  return formatDate(new Date(baseDate.getTime() + days * 86400000));
}

export class TempoService {
  private undoStack: string[] = [];

  constructor(
    private getSettings: () => VaultPilotSettings,
    private saveSettings: () => Promise<void>,
    private onTaskCompleted?: () => Promise<void>
  ) {}

  private getStore(): TempoStoreData {
    const s = this.getSettings();
    if (!s.tempo) {
      s.tempo = { tasks: [], projects: [], cycles: [] };
    }
    if (!Array.isArray(s.tempo.tasks)) s.tempo.tasks = [];
    if (!Array.isArray(s.tempo.projects)) s.tempo.projects = [];
    if (!Array.isArray(s.tempo.cycles)) s.tempo.cycles = [];
    return s.tempo;
  }

  private pushUndoSnapshot(): void {
    const snap = JSON.stringify(this.getStore());
    this.undoStack.push(snap);
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  async undo(): Promise<boolean> {
    const snap = this.undoStack.pop();
    if (!snap) {
      new Notice("暂无可撤销的 Tempo 操作");
      return false;
    }
    try {
      const parsed = JSON.parse(snap) as TempoStoreData;
      this.getSettings().tempo = {
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        cycles: Array.isArray(parsed.cycles) ? parsed.cycles : [],
      };
      await this.saveSettings();
      new Notice("已撤销上一步 Tempo 操作");
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Initializes 4 default VaultPilot projects and active 14-day Cycle 1 when empty.
   * NEVER writes any fake tasks — keeps user task list 100% clean.
   */
  async ensureInitialized(): Promise<boolean> {
    const store = this.getStore();
    let changed = false;
    const nowIso = new Date().toISOString();

    if (store.projects.length === 0) {
      store.projects = [
        {
          id: "proj_ai_contract",
          name: "AI 合同助手",
          color: "#5264d8",
          description: "核心工程研发、方案评审与迭代",
          vaultFolder: "工作/AI合同助手",
          createdAt: nowIso,
        },
        {
          id: "proj_mason_builds",
          name: "Mason Builds",
          color: "#22a06b",
          description: "公众号选题池、写作与排版发布",
          vaultFolder: "公众号/Mason Builds",
          createdAt: nowIso,
        },
        {
          id: "proj_vaultpilot",
          name: "VaultPilot",
          color: "#7c5dfa",
          description: "Obsidian 知识工作台与插件演进",
          vaultFolder: "工作",
          createdAt: nowIso,
        },
        {
          id: "proj_knowledge",
          name: "知识沉淀",
          color: "#d97706",
          description: "深度阅读、读书笔记与方法论复盘",
          vaultFolder: "读书笔记",
          createdAt: nowIso,
        },
      ];
      changed = true;
    }

    if (store.cycles.length === 0) {
      const today = new Date();
      store.cycles = [
        {
          id: shortRandomId("cyc"),
          name: "Cycle 1",
          number: 1,
          startDate: formatDate(today),
          endDate: addDaysToDateStr(today, 13),
          status: "active",
        },
      ];
      changed = true;
    }

    if (changed) {
      await this.saveSettings();
    }
    return changed;
  }

  // =========================================================================
  // Tasks CRUD & State Machine
  // =========================================================================
  async addTask(input: AddTempoTaskInput): Promise<TempoTask> {
    await this.ensureInitialized();
    const title = input.title.trim();
    if (!title) {
      throw new Error("任务标题不能为空");
    }

    this.pushUndoSnapshot();
    const store = this.getStore();
    const nowIso = new Date().toISOString();
    const bucket: TempoBucket = input.bucket ?? "inbox";
    const status: TempoTaskStatus =
      input.status ?? (bucket === "waiting" ? "waiting" : "todo");
    const activeCycle = this.getActiveCycle();
    const cycleId =
      input.cycleId !== undefined
        ? input.cycleId || undefined
        : bucket === "today" || bucket === "upcoming"
        ? activeCycle?.id
        : undefined;

    const task: TempoTask = {
      id: shortRandomId("tsk"),
      title,
      notes: input.notes?.trim() || undefined,
      status,
      bucket,
      priority: input.priority ?? 0,
      projectId: input.projectId || undefined,
      cycleId,
      dueDate: input.dueDate || undefined,
      scheduledDate: input.scheduledDate || undefined,
      tags: Array.isArray(input.tags)
        ? input.tags.map((t) => t.replace(/^#/, "").trim()).filter(Boolean)
        : [],
      subtasks: [],
      sourcePath: input.sourcePath ? normalizePath(input.sourcePath) : undefined,
      sourceLine: input.sourceLine,
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: status === "done" ? formatDate() : undefined,
      archived: false,
    };

    store.tasks.unshift(task);
    await this.saveSettings();

    if (status === "done") {
      await this.onTaskCompleted?.();
    }
    return task;
  }

  async updateTask(
    id: string,
    patch: Partial<Omit<TempoTask, "id" | "createdAt">>
  ): Promise<TempoTask | null> {
    const store = this.getStore();
    const task = store.tasks.find((t) => t.id === id);
    if (!task) return null;

    this.pushUndoSnapshot();
    const wasDone = task.status === "done";

    if (patch.title !== undefined) {
      const clean = patch.title.trim();
      if (clean) task.title = clean;
    }
    if (patch.notes !== undefined) task.notes = patch.notes?.trim() || undefined;
    if (patch.bucket !== undefined) {
      task.bucket = patch.bucket;
      if (patch.bucket === "waiting" && patch.status === undefined && task.status !== "done") {
        task.status = "waiting";
      } else if (patch.bucket !== "waiting" && task.status === "waiting" && patch.status === undefined) {
        task.status = "todo";
      }
    }
    if (patch.status !== undefined) {
      task.status = patch.status;
      if (patch.status === "waiting") {
        task.bucket = "waiting";
      }
      if (patch.status === "done") {
        task.completedAt = formatDate();
      } else {
        task.completedAt = undefined;
      }
    }
    if (patch.priority !== undefined) task.priority = patch.priority;
    if (patch.projectId !== undefined) task.projectId = patch.projectId || undefined;
    if (patch.cycleId !== undefined) task.cycleId = patch.cycleId || undefined;
    if (patch.dueDate !== undefined) task.dueDate = patch.dueDate || undefined;
    if (patch.scheduledDate !== undefined) task.scheduledDate = patch.scheduledDate || undefined;
    if (patch.tags !== undefined) {
      task.tags = patch.tags.map((t) => t.replace(/^#/, "").trim()).filter(Boolean);
    }
    if (patch.subtasks !== undefined) task.subtasks = patch.subtasks;
    if (patch.archived !== undefined) task.archived = patch.archived;

    task.updatedAt = new Date().toISOString();
    await this.saveSettings();

    if (!wasDone && task.status === "done") {
      await this.onTaskCompleted?.();
    }
    return task;
  }

  async deleteTask(id: string): Promise<boolean> {
    const store = this.getStore();
    const idx = store.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return false;

    this.pushUndoSnapshot();
    store.tasks.splice(idx, 1);
    await this.saveSettings();
    return true;
  }

  async setStatus(id: string, status: TempoTaskStatus): Promise<TempoTask | null> {
    return this.updateTask(id, { status });
  }

  async cycleStatus(id: string): Promise<TempoTask | null> {
    const task = this.getTaskById(id);
    if (!task) return null;
    const next: TempoTaskStatus =
      task.status === "todo" || task.status === "waiting"
        ? "in_progress"
        : task.status === "in_progress"
        ? "done"
        : "todo";
    return this.setStatus(id, next);
  }

  async cyclePriority(id: string): Promise<TempoTask | null> {
    const task = this.getTaskById(id);
    if (!task) return null;
    const next = (((task.priority ?? 0) + 1) % 4) as TempoPriority;
    return this.updateTask(id, { priority: next });
  }

  // =========================================================================
  // Subtasks
  // =========================================================================
  async addSubtask(taskId: string, text: string): Promise<TempoSubtask | null> {
    const clean = text.trim();
    if (!clean) return null;
    const store = this.getStore();
    const task = store.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    this.pushUndoSnapshot();
    const sub: TempoSubtask = {
      id: shortRandomId("sub"),
      text: clean,
      done: false,
    };
    task.subtasks = [...(task.subtasks ?? []), sub];
    task.updatedAt = new Date().toISOString();
    await this.saveSettings();
    return sub;
  }

  async toggleSubtask(taskId: string, subId: string): Promise<boolean> {
    const store = this.getStore();
    const task = store.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const sub = (task.subtasks ?? []).find((s) => s.id === subId);
    if (!sub) return false;

    this.pushUndoSnapshot();
    sub.done = !sub.done;
    task.updatedAt = new Date().toISOString();
    await this.saveSettings();
    return true;
  }

  async deleteSubtask(taskId: string, subId: string): Promise<boolean> {
    const store = this.getStore();
    const task = store.tasks.find((t) => t.id === taskId);
    if (!task) return false;
    const before = (task.subtasks ?? []).length;
    const next = (task.subtasks ?? []).filter((s) => s.id !== subId);
    if (next.length === before) return false;

    this.pushUndoSnapshot();
    task.subtasks = next;
    task.updatedAt = new Date().toISOString();
    await this.saveSettings();
    return true;
  }

  // =========================================================================
  // Projects
  // =========================================================================
  async addProject(
    name: string,
    color: string,
    description?: string,
    vaultFolder?: string
  ): Promise<TempoProject> {
    await this.ensureInitialized();
    const cleanName = name.trim();
    if (!cleanName) throw new Error("项目名称不能为空");

    this.pushUndoSnapshot();
    const store = this.getStore();
    const proj: TempoProject = {
      id: shortRandomId("proj"),
      name: cleanName,
      color: color.trim() || "#5264d8",
      description: description?.trim() || undefined,
      vaultFolder: vaultFolder?.trim() ? normalizePath(vaultFolder.trim()) : undefined,
      archived: false,
      createdAt: new Date().toISOString(),
    };
    store.projects.push(proj);
    await this.saveSettings();
    return proj;
  }

  async updateProject(
    id: string,
    patch: Partial<Omit<TempoProject, "id" | "createdAt">>
  ): Promise<TempoProject | null> {
    const store = this.getStore();
    const proj = store.projects.find((p) => p.id === id);
    if (!proj) return null;

    this.pushUndoSnapshot();
    if (patch.name !== undefined && patch.name.trim()) proj.name = patch.name.trim();
    if (patch.color !== undefined && patch.color.trim()) proj.color = patch.color.trim();
    if (patch.description !== undefined) proj.description = patch.description?.trim() || undefined;
    if (patch.vaultFolder !== undefined) {
      proj.vaultFolder = patch.vaultFolder?.trim()
        ? normalizePath(patch.vaultFolder.trim())
        : undefined;
    }
    if (patch.archived !== undefined) proj.archived = patch.archived;

    await this.saveSettings();
    return proj;
  }

  async deleteProject(id: string): Promise<boolean> {
    const store = this.getStore();
    const idx = store.projects.findIndex((p) => p.id === id);
    if (idx === -1) return false;

    this.pushUndoSnapshot();
    store.projects.splice(idx, 1);
    for (const t of store.tasks) {
      if (t.projectId === id) t.projectId = undefined;
    }
    await this.saveSettings();
    return true;
  }

  getProjectStats(projectId: string): TempoProjectStats {
    const tasks = this.getStore().tasks.filter(
      (t) => !t.archived && t.projectId === projectId
    );
    const total = tasks.length;
    const done = tasks.filter((t) => t.status === "done").length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, pct };
  }

  // =========================================================================
  // 14-Day Sprint Cycles
  // =========================================================================
  getCycles(): TempoCycle[] {
    return [...this.getStore().cycles].sort((a, b) => b.number - a.number);
  }

  getActiveCycle(): TempoCycle | null {
    const cycles = this.getStore().cycles;
    return cycles.find((c) => c.status === "active") ?? cycles[cycles.length - 1] ?? null;
  }

  async createNextCycle(rolloverIncomplete: boolean): Promise<TempoCycle> {
    await this.ensureInitialized();
    this.pushUndoSnapshot();
    const store = this.getStore();
    const prevActive = store.cycles.filter((c) => c.status === "active");
    const prevIds = new Set(prevActive.map((c) => c.id));
    let maxNum = 0;

    for (const c of store.cycles) {
      if (c.number > maxNum) maxNum = c.number;
      if (c.status === "active") c.status = "completed";
    }

    const nextNum = maxNum + 1;
    const today = new Date();
    const nextCycle: TempoCycle = {
      id: shortRandomId("cyc"),
      name: `Cycle ${nextNum}`,
      number: nextNum,
      startDate: formatDate(today),
      endDate: addDaysToDateStr(today, 13),
      status: "active",
    };
    store.cycles.push(nextCycle);

    let rolled = 0;
    if (rolloverIncomplete && prevIds.size > 0) {
      for (const t of store.tasks) {
        if (!t.archived && t.status !== "done" && t.cycleId && prevIds.has(t.cycleId)) {
          t.cycleId = nextCycle.id;
          t.updatedAt = new Date().toISOString();
          rolled++;
        }
      }
    }

    await this.saveSettings();
    new Notice(
      rolled > 0
        ? `已开启 ${nextCycle.name}（顺延结转 ${rolled} 项未完成任务）`
        : `已开启新周期 ${nextCycle.name}（${nextCycle.startDate} ~ ${nextCycle.endDate}）`
    );
    return nextCycle;
  }

  // =========================================================================
  // Vault Task Bridge
  // =========================================================================
  isVaultTaskImported(sourcePath: string, sourceLine: number): boolean {
    const norm = normalizePath(sourcePath);
    return this.getStore().tasks.some(
      (t) => t.sourcePath === norm && t.sourceLine === sourceLine
    );
  }

  private inferProjectIdForVaultPath(filePath: string): string | undefined {
    const norm = normalizePath(filePath);
    const projects = this.getStore().projects
      .filter((p) => !p.archived && p.vaultFolder)
      .sort((a, b) => (b.vaultFolder?.length ?? 0) - (a.vaultFolder?.length ?? 0));

    for (const p of projects) {
      const folder = normalizePath(p.vaultFolder!);
      if (norm === folder || norm.startsWith(`${folder}/`)) {
        return p.id;
      }
    }
    return undefined;
  }

  async importVaultTask(
    task: VaultTask,
    bucket: TempoBucket = "inbox",
    projectId?: string
  ): Promise<{ task: TempoTask; duplicate: boolean }> {
    await this.ensureInitialized();
    const normPath = normalizePath(task.filePath);
    const existing = this.getStore().tasks.find(
      (t) => t.sourcePath === normPath && t.sourceLine === task.line
    );
    if (existing) {
      return { task: existing, duplicate: true };
    }

    const resolvedProjectId = projectId ?? this.inferProjectIdForVaultPath(normPath);
    const created = await this.addTask({
      title: task.text,
      bucket,
      projectId: resolvedProjectId,
      status: task.done ? "done" : bucket === "waiting" ? "waiting" : "todo",
      sourcePath: normPath,
      sourceLine: task.line,
      tags: task.category && task.category !== "other" ? [task.category] : [],
    });
    return { task: created, duplicate: false };
  }

  // =========================================================================
  // Queries
  // =========================================================================
  getProjects(includeArchived = false): TempoProject[] {
    const list = this.getStore().projects;
    return includeArchived ? [...list] : list.filter((p) => !p.archived);
  }

  getTaskById(id: string): TempoTask | null {
    return this.getStore().tasks.find((t) => t.id === id) ?? null;
  }

  getCounts(): TempoCounts {
    const tasks = this.getStore().tasks.filter((t) => !t.archived);
    const todayStr = formatDate();

    const counts: TempoCounts = {
      inbox: 0,
      today: 0,
      upcoming: 0,
      anytime: 0,
      someday: 0,
      waiting: 0,
      done: 0,
      inProgress: 0,
      todayDone: 0,
      totalActive: 0,
    };

    for (const t of tasks) {
      if (t.status === "done") {
        counts.done++;
        if (t.completedAt === todayStr) counts.todayDone++;
        continue;
      }
      counts.totalActive++;
      if (t.status === "in_progress") counts.inProgress++;

      if (t.status === "waiting" || t.bucket === "waiting") counts.waiting++;
      else if (t.bucket === "inbox") counts.inbox++;
      else if (t.bucket === "today") counts.today++;
      else if (t.bucket === "upcoming") counts.upcoming++;
      else if (t.bucket === "anytime") counts.anytime++;
      else if (t.bucket === "someday") counts.someday++;
    }

    return counts;
  }

  getFilteredTasks(filter: TempoTaskFilter): TempoTask[] {
    const all = this.getStore().tasks;
    const q = filter.search?.trim().toLowerCase() ?? "";

    let items: TempoTask[];
    switch (filter.kind) {
      case "archive":
        items = all.filter((t) => Boolean(t.archived));
        break;
      case "done":
        items = all.filter((t) => !t.archived && t.status === "done");
        break;
      case "project":
        items = all.filter((t) => !t.archived && t.projectId === filter.projectId);
        break;
      case "cycle": {
        const targetCycle = filter.cycleId ?? this.getActiveCycle()?.id;
        items = all.filter((t) => !t.archived && t.cycleId === targetCycle);
        break;
      }
      case "bucket":
      default: {
        const b = filter.bucket ?? "today";
        items = all.filter((t) => {
          if (t.archived) return false;
          if (b === "waiting") return t.status === "waiting" || (t.status !== "done" && t.bucket === "waiting");
          if (t.status === "done") return false;
          return t.bucket === b;
        });
        break;
      }
    }

    if (q) {
      const projMap = new Map(this.getStore().projects.map((p) => [p.id, p.name.toLowerCase()]));
      items = items.filter((t) => {
        const projName = t.projectId ? projMap.get(t.projectId) ?? "" : "";
        const hay = `${t.title} ${t.notes ?? ""} ${t.tags.join(" ")} ${projName} ${t.sourcePath ?? ""}`.toLowerCase();
        return hay.includes(q);
      });
    }

    const statusOrder = (s: TempoTaskStatus): number =>
      s === "in_progress" ? 0 : s === "todo" ? 1 : s === "waiting" ? 2 : 3;

    return [...items].sort((a, b) => {
      const stDiff = statusOrder(a.status) - statusOrder(b.status);
      if (stDiff !== 0) return stDiff;
      const pDiff = (b.priority ?? 0) - (a.priority ?? 0);
      if (pDiff !== 0) return pDiff;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
        return a.dueDate.localeCompare(b.dueDate);
      }
      if (a.dueDate && !b.dueDate) return -1;
      if (!a.dueDate && b.dueDate) return 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }
}
