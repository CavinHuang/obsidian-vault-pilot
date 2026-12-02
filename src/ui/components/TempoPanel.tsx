import { uiAction } from "../../utils/uiAction";
import { Notice, TFile } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type VaultPilotPlugin from "../../main";
import {
  TempoBucket,
  TempoCycle,
  TempoPriority,
  TempoProject,
  TempoTask,
  TempoTaskStatus,
} from "../../settings/types";
import { TaskCategory, TaskScanResult, VaultTask } from "../../core/TaskService";
import { FileMitItem } from "../../core/MitFileService";
import { FocusTimerState } from "../../core/FocusTimer";
import { TempoCounts } from "../../core/TempoService";
import { Icon } from "./Icon";

export interface TempoPanelProps {
  plugin: VaultPilotPlugin;
  refreshSignal: number;
  onOpenFile: (path: string, line?: number) => void;
  embedded?: boolean;
}

type TempoViewSelection =
  | { kind: "bucket"; bucket: TempoBucket }
  | { kind: "project"; projectId: string }
  | { kind: "cycle"; cycleId: string }
  | { kind: "done" }
  | { kind: "vault-radar" };

const BUCKET_LIST: { id: TempoBucket; label: string; icon: string; desc: string }[] = [
  { id: "inbox", label: "收集箱", icon: "inbox", desc: "先收集再整理，保持大脑清空" },
  { id: "today", label: "今天", icon: "sun", desc: "聚焦今日最关键的意图与任务" },
  { id: "upcoming", label: "接下来", icon: "calendar", desc: "已排入近期日程的推进事项" },
  { id: "anytime", label: "随时可做", icon: "layers", desc: "无硬截止日，有空即可推进" },
  { id: "someday", label: "将来也许", icon: "sparkles", desc: "长期想法与低优先级储备" },
  { id: "waiting", label: "等待依赖", icon: "clock", desc: "等待他人反馈或前置条件" },
];

const BUCKET_LABELS: Record<TempoBucket, string> = {
  inbox: "收集箱",
  today: "今天",
  upcoming: "接下来",
  anytime: "随时可做",
  someday: "将来也许",
  waiting: "等待依赖",
};

const TASK_CAT_LABELS: Record<"all" | TaskCategory, string> = {
  all: "全部",
  work: "工作",
  lume: "Lume",
  content: "公众号",
  daily: "日常",
  other: "其他",
};

const PROJECT_COLORS = [
  "#5264d8",
  "#22a06b",
  "#7c5dfa",
  "#d97706",
  "#e05252",
  "#0ea5e9",
];

const PRIORITY_LABELS: Record<TempoPriority, string> = {
  0: "无优先级",
  1: "低 · P3",
  2: "高 · P2",
  3: "紧急 · P1",
};

const TempoLogoSvg: React.FC = () => (
  <svg width="16" height="16" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <circle cx="10" cy="10" r="7.5" stroke="currentColor" strokeWidth="1.75" opacity="0.32" />
    <path
      d="M10 2.5A7.5 7.5 0 0 1 17.5 10"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
    />
    <circle cx="10" cy="10" r="2.6" fill="currentColor" />
  </svg>
);

const StatusRingSvg: React.FC<{ status: TempoTaskStatus }> = ({ status }) => {
  if (status === "done") {
    return (
      <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7.5" fill="currentColor" />
        <path
          d="M5.7 9.2L7.9 11.4L12.5 6.8"
          stroke="#ffffff"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (status === "in_progress") {
    return (
      <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle cx="9" cy="9" r="7" stroke="currentColor" strokeWidth="1.65" />
        <path d="M9 4.5A4.5 4.5 0 0 1 9 13.5Z" fill="currentColor" />
      </svg>
    );
  }
  if (status === "waiting") {
    return (
      <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <circle
          cx="9"
          cy="9"
          r="7"
          stroke="var(--vp-warn)"
          strokeWidth="1.6"
          strokeDasharray="3 2"
        />
        <path
          d="M9 5.8V9.2L11.4 10.6"
          stroke="var(--vp-warn)"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <circle cx="9" cy="9" r="7" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
};

const PrioritySignalSvg: React.FC<{ priority: TempoPriority }> = ({ priority }) => (
  <svg width="14" height="12" viewBox="0 0 14 12" fill="none" aria-hidden="true">
    <rect
      x="1"
      y="7.5"
      width="2.6"
      height="3.5"
      rx="0.9"
      fill="currentColor"
      opacity={priority >= 1 ? 1 : 0.24}
    />
    <rect
      x="5.6"
      y="4.5"
      width="2.6"
      height="6.5"
      rx="0.9"
      fill="currentColor"
      opacity={priority >= 2 ? 1 : 0.24}
    />
    <rect
      x="10.2"
      y="1.5"
      width="2.6"
      height="9.5"
      rx="0.9"
      fill="currentColor"
      opacity={priority >= 3 ? 1 : 0.24}
    />
  </svg>
);

export const TempoPanel: React.FC<TempoPanelProps> = ({
  plugin,
  refreshSignal,
  onOpenFile,
  embedded = false,
}) => {
  const [view, setView] = useState<TempoViewSelection>({ kind: "bucket", bucket: "today" });
  const [search, setSearch] = useState("");
  const [rev, setRev] = useState(0);

  // Quick-add state
  const [quickTitle, setQuickTitle] = useState("");
  const [quickPriority, setQuickPriority] = useState<TempoPriority>(0);
  const [quickProjectId, setQuickProjectId] = useState<string>("");
  const quickInputRef = useRef<HTMLInputElement | null>(null);

  // Inline project creator state
  const [showProjCreator, setShowProjCreator] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjColor, setNewProjColor] = useState(PROJECT_COLORS[0]);
  const [newProjFolder, setNewProjFolder] = useState("");

  // Expanded inline task detail drawer
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [newSubtaskText, setNewSubtaskText] = useState("");

  // File-backed Today MIT state
  const [mitFilePath, setMitFilePath] = useState<string | null>(null);
  const [mits, setMits] = useState<FileMitItem[]>([]);
  const [yesterdayMits, setYesterdayMits] = useState<FileMitItem[]>([]);
  const [newMitText, setNewMitText] = useState("");

  // Focus timer live subscription
  const [timerState, setTimerState] = useState<FocusTimerState>(() =>
    plugin.focusTimer.getState()
  );

  // Vault Markdown Task Radar state
  const [vaultTasks, setVaultTasks] = useState<TaskScanResult>({
    active: [],
    archived: [],
    doneCount: 0,
  });
  const [radarCat, setRadarCat] = useState<"all" | TaskCategory>("all");
  const [showArchivedRadar, setShowArchivedRadar] = useState(false);

  const allMode = useMemo(
    () =>
      plugin.settings.contextModes.find((m) => m.id === "all") ??
      plugin.settings.contextModes[0],
    [plugin.settings.contextModes]
  );

  useEffect(() => {
    return plugin.focusTimer.subscribe((st) => setTimerState(st));
  }, [plugin.focusTimer]);

  const loadRequestRef = useRef(0);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const loadAll = useCallback(async () => {
    const request = ++loadRequestRef.current;
    try {
      await plugin.tempoService.ensureInitialized();
      const [mitRes, yestRes, taskRes] = await Promise.all([
        plugin.mitFileService.getTodayMits(),
        plugin.mitFileService.getYesterdayPendingMits(),
        plugin.taskService.scanAllTasks(allMode),
      ]);
      // 外部刷新与操作后的重载可并发，过期请求不得覆盖当前结果。
      if (!mountedRef.current || request !== loadRequestRef.current) return;
      setMitFilePath(mitRes.filePath);
      setMits(mitRes.items);
      setYesterdayMits(yestRes);
      setVaultTasks(taskRes);
      setRev((r) => r + 1);
    } catch {
      if (mountedRef.current && request === loadRequestRef.current) new Notice("加载 Tempo 数据失败，请重试");
    }
  }, [plugin.tempoService, plugin.mitFileService, plugin.taskService, allMode]);

  useEffect(() => {
    void loadAll();
  }, [refreshSignal, loadAll]);

  const bumpTempo = () => setRev((r) => r + 1);

  // Tempo 服务原地更新，rev 是查询缓存的显式失效版本。
  const counts: TempoCounts = useMemo(() => { void rev; return plugin.tempoService.getCounts(); }, [plugin, rev]);
  const projects: TempoProject[] = useMemo(() => { void rev; return plugin.tempoService.getProjects(); }, [plugin, rev]);
  const cycles: TempoCycle[] = useMemo(() => { void rev; return plugin.tempoService.getCycles(); }, [plugin, rev]);
  const activeCycle: TempoCycle | null = useMemo(
    () => { void rev; return plugin.tempoService.getActiveCycle(); },
    [plugin, rev]
  );
  const canUndo = useMemo(() => { void rev; return plugin.tempoService.canUndo(); }, [plugin, rev]);

  const projectById = useMemo(() => {
    const map = new Map<string, TempoProject>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const visibleTasks: TempoTask[] = useMemo(() => {
    void rev;
    if (view.kind === "vault-radar") return [];
    if (view.kind === "done") {
      return plugin.tempoService.getFilteredTasks({ kind: "done", search });
    }
    if (view.kind === "project") {
      return plugin.tempoService.getFilteredTasks({
        kind: "project",
        projectId: view.projectId,
        search,
      });
    }
    if (view.kind === "cycle") {
      return plugin.tempoService.getFilteredTasks({
        kind: "cycle",
        cycleId: view.cycleId,
        search,
      });
    }
    return plugin.tempoService.getFilteredTasks({
      kind: "bucket",
      bucket: view.bucket,
      search,
    });
  }, [plugin, view, search, rev]);

  const filteredVaultTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vaultTasks.active.filter((t) => {
      if (radarCat !== "all" && t.category !== radarCat) return false;
      if (q && !`${t.text} ${t.fileName} ${t.projectGroup}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [vaultTasks.active, radarCat, search]);

  // Sync detail drawer draft fields when expanding a task
  const handleToggleExpand = (task: TempoTask) => {
    if (expandedTaskId === task.id) {
      setExpandedTaskId(null);
      return;
    }
    setExpandedTaskId(task.id);
    setDraftTitle(task.title);
    setDraftNotes(task.notes ?? "");
    setNewSubtaskText("");
  };

  // Header & View Metadata
  const viewMeta = useMemo(() => {
    if (view.kind === "bucket") {
      const b = BUCKET_LIST.find((x) => x.id === view.bucket) ?? BUCKET_LIST[1];
      return { title: b.label, desc: b.desc, showBack: false };
    }
    if (view.kind === "project") {
      const p = projectById.get(view.projectId);
      return {
        title: p?.name ?? "项目任务",
        desc: p?.description || (p?.vaultFolder ? `关联目录：${p.vaultFolder}/` : "项目任务清单"),
        showBack: true,
      };
    }
    if (view.kind === "cycle") {
      const c = cycles.find((x) => x.id === view.cycleId);
      return {
        title: c ? `${c.name}${c.status === "active" ? "（当前周期）" : "（已归档）"}` : "周期 Sprint",
        desc: c ? `${c.startDate} ~ ${c.endDate} · 14 天推进周期` : "周期任务跟踪",
        showBack: true,
      };
    }
    if (view.kind === "done") {
      return {
        title: "历史完成记录",
        desc: "所有已完成的 Tempo 任务归档，支持随时取消勾选恢复",
        showBack: true,
      };
    }
    return {
      title: "库内 Markdown 待办",
      desc: "只读扫描全库未完成勾选框；勾选直写原文件，支持一键收入 Tempo 或置顶 MIT",
      showBack: true,
    };
  }, [view, projectById, cycles]);

  // Progress bar stats for current Tempo view
  const progressStats = useMemo(() => {
    void rev;
    if (view.kind === "vault-radar") return null;
    if (view.kind === "project") {
      return plugin.tempoService.getProjectStats(view.projectId);
    }
    if (view.kind === "cycle") {
      const allInCycle = plugin.tempoService.getFilteredTasks({
        kind: "cycle",
        cycleId: view.cycleId,
      });
      const total = allInCycle.length;
      const done = allInCycle.filter((t) => t.status === "done").length;
      return { total, done, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
    }
    if (view.kind === "bucket" && view.bucket === "today") {
      const total = counts.today + counts.todayDone;
      const done = counts.todayDone;
      return { total, done, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
    }
    const total = visibleTasks.length;
    const done = visibleTasks.filter((t) => t.status === "done").length;
    return { total, done, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
  }, [view, counts, visibleTasks, plugin, rev]);

  // Handlers
  const handleQuickAdd = uiAction(async () => {
    const clean = quickTitle.trim();
    if (!clean) return;
    const targetBucket: TempoBucket =
      view.kind === "bucket" ? view.bucket : "today";
    const targetProjectId =
      view.kind === "project" ? view.projectId : quickProjectId || undefined;
    const targetCycleId =
      view.kind === "cycle"
        ? view.cycleId
        : targetBucket === "today" || targetBucket === "upcoming"
        ? activeCycle?.id
        : undefined;

    await plugin.tempoService.addTask({
      title: clean,
      bucket: targetBucket,
      priority: quickPriority,
      projectId: targetProjectId,
      cycleId: targetCycleId,
    });
    if (!mountedRef.current) return;
    // 保存期间继续输入的下一条任务不得被旧请求清空。
    setQuickTitle((current) => current === quickTitle ? "" : current);
    setQuickPriority((current) => current === quickPriority ? 0 : current);
    bumpTempo();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handleCreateProject = uiAction(async () => {
    const clean = newProjName.trim();
    if (!clean) return;
    const proj = await plugin.tempoService.addProject(
      clean,
      newProjColor,
      undefined,
      newProjFolder.trim() || undefined
    );
    if (!mountedRef.current) return;
    setNewProjName((current) => current === newProjName ? "" : current);
    setNewProjFolder((current) => current === newProjFolder ? "" : current);
    setShowProjCreator(false);
    setView({ kind: "project", projectId: proj.id });
    bumpTempo();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handleCreateNextCycle = uiAction(async () => {
    const next = await plugin.tempoService.createNextCycle(true);
    setView({ kind: "cycle", cycleId: next.id });
    bumpTempo();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handleUndo = uiAction(async () => {
    if (await plugin.tempoService.undo()) {
      setExpandedTaskId(null);
      bumpTempo();
    }
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handleFocusTask = uiAction(async (task: TempoTask) => {
    const proj = task.projectId ? projectById.get(task.projectId) : undefined;
    if (task.status === "todo" || task.status === "waiting") {
      await plugin.tempoService.setStatus(task.id, "in_progress");
      bumpTempo();
    }
    plugin.focusTimer.start(task.title, undefined, 25, undefined, proj?.name);
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handlePinTempoToMit = uiAction(async (task: TempoTask) => {
    await plugin.mitFileService.addMit(task.title, task.sourcePath);
    new Notice("已置顶并写入今日日记的「今日意图（MIT）」");
    await loadAll();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  // Today MIT handlers (100% file-backed)
  const handleAddMit = uiAction(async () => {
    if (!newMitText.trim()) return;
    await plugin.mitFileService.addMit(newMitText);
    if (!mountedRef.current) return;
    setNewMitText((current) => current === newMitText ? "" : current);
    await loadAll();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handleToggleMit = uiAction(async (mit: FileMitItem) => {
    const ok = await plugin.mitFileService.toggleMit(mit);
    if (ok && !mit.done) {
      await plugin.telemetryService.trackTaskCompleted();
    }
    await loadAll();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handleRemoveMit = uiAction(async (mit: FileMitItem) => {
    await plugin.mitFileService.removeMit(mit);
    await loadAll();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handleReorderMit = uiAction(async (index: number, delta: -1 | 1) => {
    await plugin.mitFileService.reorderMit(mits, index, delta);
    await loadAll();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  // Vault Markdown Task Radar handlers (read-only text, write-back checkbox only)
  const handleToggleVaultTask = uiAction(async (task: VaultTask) => {
    const ok = await plugin.taskService.toggleTask(task);
    if (ok) {
      await plugin.telemetryService.trackTaskCompleted();
      new Notice(`已完成：${task.text.slice(0, 30)}`);
      await loadAll();
    }
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const handleImportVaultTask = uiAction(async (task: VaultTask) => {
    const res = await plugin.tempoService.importVaultTask(task, "today");
    if (res.duplicate) {
      new Notice("该待办已在 Tempo 中，无需重复收入");
    } else {
      new Notice("已收入 Tempo「今天」清单");
      bumpTempo();
    }
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const expandedTaskRef = useRef(expandedTaskId);
  useEffect(() => {
    expandedTaskRef.current = expandedTaskId;
  }, [expandedTaskId]);
  const handleAddSubtask = uiAction(async (task: TempoTask) => {
    const text = newSubtaskText;
    if (!text.trim()) return;
    await plugin.tempoService.addSubtask(task.id, text);
    if (!mountedRef.current) return;
    // 已切换任务时，旧操作不能清空新任务的草稿。
    if (expandedTaskRef.current === task.id) {
      setNewSubtaskText((current) => current === text ? "" : current);
    }
    bumpTempo();
  }, "Tempo 操作失败，请重试并确认更改已保存");

  const mitDoneCount = mits.filter((m) => m.done).length;
  const timerElapsedPct =
    timerState.running && timerState.totalSec > 0
      ? Math.min(100, Math.round(plugin.focusTimer.getProgressRatio() * 100))
      : 0;

  const activeProject =
    view.kind === "project" ? projectById.get(view.projectId) ?? null : null;

  const getBucketCount = (b: TempoBucket): number => counts[b];

  const getPriorityClass = (p: TempoPriority): string =>
    p === 3 ? "is-p1" : p === 2 ? "is-p2" : p === 1 ? "is-p3" : "";

  const content = (
    <div className="vp-stack-lg">
      {/* 1. Top Tempo Header + Smart Filter Pill Strip */}
      <header className="vp-tempo-header">
        <div className="vp-tempo-header-top">
          <div className="vp-tempo-title-wrap">
            <span className="vp-shell-icon">
              <TempoLogoSvg />
            </span>
            <div className="vp-shell-title-wrap">
              <h2 className="vp-shell-title">VaultPilot Tempo</h2>
              <span className="vp-shell-desc">
                Things 3 清爽结构 × Linear 执行密度 · 与今日 MIT、专注番茄与库待办联动
              </span>
            </div>
          </div>

          <div className="vp-tempo-header-actions">
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              onClick={handleCreateNextCycle}
              title="开启新的 14 天推进周期并顺延未完成任务"
            >
              <Icon name="calendar-plus" size={13} />
              <span>新建周期</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              onClick={handleUndo}
              disabled={!canUndo}
              title="撤销上一步 Tempo 任务或项目操作"
            >
              <Icon name="undo-2" size={13} />
              <span>撤销</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm vp-btn-primary"
              onClick={() => {
                if (view.kind === "vault-radar" || view.kind === "done") {
                  setView({ kind: "bucket", bucket: "today" });
                }
                window.setTimeout(() => quickInputRef.current?.focus(), 0);
              }}
            >
              <Icon name="plus" size={13} />
              <span>新建任务</span>
            </button>
          </div>
        </div>

        <div className="vp-tempo-filter-strip" role="tablist" aria-label="任务视图切换">
          {BUCKET_LIST.map((b) => {
            const isActive = view.kind === "bucket" && view.bucket === b.id;
            return (
              <button
                key={b.id}
                type="button"
                className={`vp-tempo-filter-pill ${isActive ? "is-active" : ""}`}
                onClick={() => setView({ kind: "bucket", bucket: b.id })}
              >
                <Icon name={b.icon} size={12} />
                <span>{b.label}</span>
                <span className="vp-tempo-pill-count vp-num">{getBucketCount(b.id)}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`vp-tempo-filter-pill ${view.kind === "done" ? "is-active" : ""}`}
            onClick={() => setView({ kind: "done" })}
          >
            <Icon name="check-circle-2" size={12} />
            <span>已完成</span>
            <span className="vp-tempo-pill-count vp-num">{counts.done}</span>
          </button>
          {activeProject && (
            <button
              type="button"
              className="vp-tempo-filter-pill is-active"
              onClick={() => setView({ kind: "project", projectId: activeProject.id })}
            >
              <span
                className="vp-tempo-proj-dot"
                style={{ backgroundColor: activeProject.color }}
              />
              <span>{activeProject.name}</span>
              <span className="vp-tempo-pill-count vp-num">
                {plugin.tempoService.getProjectStats(activeProject.id).total}
              </span>
            </button>
          )}
        </div>
      </header>

      {/* 2. 4-Tile Precision KPI Strip */}
      <div className="vp-tempo-kpi-grid">
        <div className="vp-tempo-kpi-card">
          <div className="vp-tempo-kpi-head">
            <span>今日待办</span>
            <Icon name="sun" size={13} className="vp-accent-icon" />
          </div>
          <div className="vp-tempo-kpi-val vp-num">{counts.today}</div>
          <div className="vp-tempo-kpi-sub vp-num">活跃任务总计 {counts.totalActive}</div>
        </div>

        <div className="vp-tempo-kpi-card">
          <div className="vp-tempo-kpi-head">
            <span>进行中</span>
            <Icon name="play-circle" size={13} className="vp-accent-icon" />
          </div>
          <div className="vp-tempo-kpi-val vp-num">{counts.inProgress}</div>
          <div className="vp-tempo-kpi-sub vp-num">
            今日 MIT {mitDoneCount} / {mits.length}
          </div>
        </div>

        <div className="vp-tempo-kpi-card">
          <div className="vp-tempo-kpi-head">
            <span>收集箱</span>
            <Icon name="inbox" size={13} className="vp-muted-icon" />
          </div>
          <div className="vp-tempo-kpi-val vp-num">{counts.inbox}</div>
          <div className="vp-tempo-kpi-sub vp-num">等待依赖 {counts.waiting}</div>
        </div>

        <div className="vp-tempo-kpi-card">
          <div className="vp-tempo-kpi-head">
            <span>今日完成</span>
            <Icon name="check-circle-2" size={13} className="vp-accent-icon" />
          </div>
          <div className="vp-tempo-kpi-val vp-num">{counts.todayDone}</div>
          <div className="vp-tempo-kpi-sub vp-num">历史累计完成 {counts.done}</div>
        </div>
      </div>

      {/* 3. Classic 2-Column Things 3 × Linear Workspace */}
      <div className="vp-tempo-workspace">
        {/* LEFT SIDEBAR */}
        <aside className="vp-tempo-sidebar">
          {/* Group 1: Buckets */}
          <div className="vp-tempo-nav-group">
            <div className="vp-tempo-nav-title">
              <span>待办任务</span>
            </div>
            {BUCKET_LIST.map((b) => {
              const isActive = view.kind === "bucket" && view.bucket === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  className={`vp-tempo-nav-item ${isActive ? "is-active" : ""}`}
                  onClick={() => setView({ kind: "bucket", bucket: b.id })}
                >
                  <Icon name={b.icon} size={13} />
                  <span className="vp-tempo-proj-name">{b.label}</span>
                  <span className="vp-tempo-nav-count vp-num">{getBucketCount(b.id)}</span>
                </button>
              );
            })}
          </div>

          {/* Group 2: Projects */}
          <div className="vp-tempo-nav-group">
            <div className="vp-tempo-nav-title">
              <span>项目</span>
              <button
                type="button"
                className="vp-icon-btn"
                onClick={() => setShowProjCreator((v) => !v)}
                title="新建项目"
              >
                <Icon name={showProjCreator ? "x" : "plus"} size={12} />
              </button>
            </div>

            {showProjCreator && (
              <div className="vp-tempo-inline-creator">
                <input
                  type="text"
                  className="vp-input vp-task-search"
                  placeholder="项目名称…"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCreateProject();
                  }}
                />
                <input
                  type="text"
                  className="vp-input vp-task-search"
                  placeholder="关联目录（可选，如 工作/项目名）"
                  value={newProjFolder}
                  onChange={(e) => setNewProjFolder(e.target.value)}
                />
                <div className="vp-tempo-color-swatches">
                  {PROJECT_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`vp-tempo-color-dot ${newProjColor === color ? "is-active" : ""}`}
                      style={{ backgroundColor: color }}
                      onClick={() => setNewProjColor(color)}
                      title={`选择项目色 ${color}`}
                    />
                  ))}
                </div>
                <div className="vp-card-actions">
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs vp-btn-primary"
                    onClick={handleCreateProject}
                  >
                    创建
                  </button>
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() => setShowProjCreator(false)}
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {projects.map((p) => {
              const isActive = view.kind === "project" && view.projectId === p.id;
              const stats = plugin.tempoService.getProjectStats(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`vp-tempo-proj-item ${isActive ? "is-active" : ""}`}
                  onClick={() => setView({ kind: "project", projectId: p.id })}
                  title={p.description || p.name}
                >
                  <span
                    className="vp-tempo-proj-dot"
                    style={{ backgroundColor: p.color }}
                  />
                  <span className="vp-tempo-proj-name">{p.name}</span>
                  <span className="vp-tempo-proj-pct vp-num">{stats.pct}%</span>
                </button>
              );
            })}
          </div>

          {/* Group 3: Sprint Cycles */}
          <div className="vp-tempo-nav-group">
            <div className="vp-tempo-nav-title">
              <span>周期 SPRINT</span>
              <button
                type="button"
                className="vp-icon-btn"
                onClick={handleCreateNextCycle}
                title="开启下一周期（自动顺延未完成任务）"
              >
                <Icon name="plus" size={12} />
              </button>
            </div>
            {cycles.slice(0, 4).map((c) => {
              const isActive = view.kind === "cycle" && view.cycleId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`vp-tempo-nav-item ${isActive ? "is-active" : ""}`}
                  onClick={() => setView({ kind: "cycle", cycleId: c.id })}
                  title={`${c.startDate} ~ ${c.endDate}`}
                >
                  <Icon name="repeat" size={13} />
                  <span className="vp-tempo-proj-name">{c.name}</span>
                  {c.status === "active" ? (
                    <span className="vp-badge vp-badge-accent">激活</span>
                  ) : (
                    <span className="vp-tempo-nav-count vp-num">{c.startDate.slice(5)}</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Group 4: Archive & Vault Markdown Radar */}
          <div className="vp-tempo-nav-group">
            <div className="vp-tempo-nav-title">
              <span>归档与库雷达</span>
            </div>
            <button
              type="button"
              className={`vp-tempo-nav-item ${view.kind === "done" ? "is-active" : ""}`}
              onClick={() => setView({ kind: "done" })}
            >
              <Icon name="history" size={13} />
              <span className="vp-tempo-proj-name">历史完成记录</span>
              <span className="vp-tempo-nav-count vp-num">{counts.done}</span>
            </button>
            <button
              type="button"
              className={`vp-tempo-nav-item ${view.kind === "vault-radar" ? "is-active" : ""}`}
              onClick={() => setView({ kind: "vault-radar" })}
            >
              <Icon name="file-check-2" size={13} />
              <span className="vp-tempo-proj-name">库内 Markdown 待办</span>
              <span className="vp-tempo-nav-count vp-num">{vaultTasks.active.length}</span>
            </button>
          </div>
        </aside>

        {/* RIGHT MAIN PANE */}
        <main className="vp-tempo-main">
          {/* Main Header */}
          <div className="vp-tempo-main-head">
            <div className="vp-inline-flex">
              {viewMeta.showBack && (
                <button
                  type="button"
                  className="vp-tempo-back-pill"
                  onClick={() => setView({ kind: "bucket", bucket: "today" })}
                >
                  <Icon name="arrow-left" size={12} />
                  <span>今天</span>
                </button>
              )}
              <div className="vp-shell-title-wrap">
                <h3 className="vp-shell-title">
                  <span>{viewMeta.title}</span>
                  <span className="vp-badge vp-num">
                    {view.kind === "vault-radar" ? filteredVaultTasks.length : visibleTasks.length}
                  </span>
                </h3>
                <span className="vp-shell-desc">{viewMeta.desc}</span>
              </div>
            </div>

            <div className="vp-card-actions">
              {view.kind === "cycle" && (
                <button
                  type="button"
                  className="vp-btn vp-btn-xs vp-btn-primary"
                  onClick={handleCreateNextCycle}
                  title="归档当前周期，创建下一周期并顺延未完成任务"
                >
                  <Icon name="corner-down-right" size={12} />
                  <span>滚动结转</span>
                </button>
              )}
              <div className="vp-gov-search-wrap">
                <Icon name="search" size={13} className="vp-muted-icon" />
                <input
                  type="text"
                  className="vp-input vp-task-search"
                  placeholder="搜索任务、项目或路径…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* Progress Bar (for Tempo task views) */}
          {progressStats && (
            <div className="vp-tempo-progress-wrap">
              <div className="vp-card-header">
                <span className="vp-meta vp-num">
                  已完成 {progressStats.done} / {progressStats.total}
                </span>
                <span className="vp-meta vp-num">{progressStats.pct}%</span>
              </div>
              <div className="vp-tempo-progress-track">
                <div
                  className="vp-tempo-progress-fill"
                  style={{ width: `${progressStats.pct}%` }}
                />
              </div>
            </div>
          )}

          {/* Integrated Compact Today MIT Strip (only on Today bucket; 100% file-backed!) */}
          {view.kind === "bucket" && view.bucket === "today" && (
            <section className="vp-tempo-mit-strip">
              <div className="vp-card-header">
                <div>
                  <div className="vp-inline-flex">
                    <Icon name="target" size={14} className="vp-accent-icon" />
                    <strong>今日核心意图（MIT）</strong>
                    <span className="vp-badge vp-badge-accent vp-num">
                      {mitDoneCount} / {mits.length}
                    </span>
                  </div>
                  <span className="vp-card-hint">
                    双向同步至{" "}
                    <a
                      className="vp-inline-file-link"
                      onClick={uiAction(() => plugin.captureService.openOrCreateDailyNote(true), "操作失败，请重试并确认更改已保存")}
                    >
                      {mitFilePath || plugin.captureService.getDailyNotePath()}
                    </a>
                  </span>
                </div>
                <div className="vp-card-actions">
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={uiAction(() =>
                      plugin.openAICopilot({
                        prompt:
                          "请结合我的今日待办与近期项目，帮我提炼今天最重要的 3 条核心意图（MIT）并说明优先级理由。",
                        autoSend: true,
                        attachMit: true,
                      }), "操作失败，请重试并确认更改已保存")
                    }
                    title="由 AI 副驾驶结合待办与项目提炼今日 3 条 MIT"
                  >
                    <Icon name="sparkles" size={11} className="vp-accent-icon" />
                    <span>AI 规划</span>
                  </button>
                  {!timerState.running && (
                    <button
                      type="button"
                      className="vp-btn vp-btn-xs vp-btn-focus"
                      onClick={() => {
                        const firstPending = mits.find((m) => !m.done);
                        plugin.focusTimer.start(
                          firstPending ? firstPending.displayText : "深度专注写作",
                          firstPending?.id,
                          25
                        );
                      }}
                    >
                      <Icon name="play" size={11} />
                      <span>25m 专注</span>
                    </button>
                  )}
                </div>
              </div>

              {timerState.running && (
                <div className="vp-zen-banner">
                  <div className="vp-zen-banner-main">
                    <span className="vp-dot vp-dot-focus" />
                    <span className="vp-timer-clock vp-num">
                      {plugin.focusTimer.formatRemaining()}
                    </span>
                    <span className="vp-row-title">{timerState.label || "深度专注中"}</span>
                    {timerState.zenActive && (
                      <span className="vp-badge vp-badge-focus">沉浸模式</span>
                    )}
                  </div>
                  <div className="vp-zen-banner-actions">
                    <button
                      type="button"
                      className="vp-btn vp-btn-xs"
                      onClick={() => plugin.focusTimer.togglePause()}
                    >
                      <Icon name={timerState.paused ? "play" : "pause"} size={11} />
                      <span>{timerState.paused ? "继续" : "暂停"}</span>
                    </button>
                    <button
                      type="button"
                      className="vp-btn vp-btn-xs"
                      onClick={() => plugin.focusTimer.toggleZenMode()}
                    >
                      <Icon name={timerState.zenActive ? "minimize-2" : "maximize-2"} size={11} />
                      <span>{timerState.zenActive ? "退出沉浸" : "沉浸"}</span>
                    </button>
                    <button
                      type="button"
                      className="vp-btn vp-btn-xs vp-btn-danger"
                      onClick={() => plugin.focusTimer.stop(false)}
                      title="结束本次专注"
                    >
                      <Icon name="square" size={10} />
                    </button>
                  </div>
                  <div className="vp-progress-track vp-progress-xs">
                    <div
                      className="vp-progress-fill is-focus"
                      style={{ width: `${timerElapsedPct}%` }}
                    />
                  </div>
                </div>
              )}

              {yesterdayMits.length > 0 && (
                <div className="vp-rollover-banner">
                  <span className="vp-inline-flex">
                    <Icon name="corner-down-right" size={13} className="vp-accent-icon" />
                    <span>昨日有 {yesterdayMits.length} 件未完成重点，是否顺延至今日？</span>
                  </span>
                  <div className="vp-card-actions">
                    <button
                      type="button"
                      className="vp-btn vp-btn-xs vp-btn-primary"
                      onClick={uiAction(async () => {
                        await plugin.mitFileService.carryOverYesterdayMits(yesterdayMits);
                        new Notice(`已将昨日 ${yesterdayMits.length} 件重点转入今日日记`);
                        await loadAll();
                      }, "操作失败，请重试并确认更改已保存")}
                    >
                      转入今日
                    </button>
                    <button
                      type="button"
                      className="vp-btn vp-btn-xs"
                      onClick={uiAction(async () => {
                        await plugin.mitFileService.dismissYesterdayRollover();
                        setYesterdayMits([]);
                      }, "操作失败，请重试并确认更改已保存")}
                    >
                      忽略
                    </button>
                  </div>
                </div>
              )}

              <div className="vp-mit-add-row">
                <input
                  type="text"
                  className="vp-input vp-task-search"
                  placeholder="写下今天做完就满意的核心意图，回车自动写入今日日记…"
                  value={newMitText}
                  onChange={(e) => setNewMitText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleAddMit();
                  }}
                />
                <button
                  type="button"
                  className="vp-btn vp-btn-xs vp-btn-primary"
                  onClick={handleAddMit}
                >
                  <Icon name="plus" size={12} />
                  <span>写入 MIT</span>
                </button>
              </div>

              {mits.length > 0 && (
                <div className="vp-mit-list">
                  {mits.map((m, idx) => {
                    const isTimingThis = timerState.running && timerState.mitId === m.id;
                    return (
                      <div
                        key={m.id}
                        className={`vp-mit-item ${m.done ? "is-done" : ""} ${
                          isTimingThis ? "is-focusing" : ""
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="vp-mit-check"
                          checked={m.done}
                          onChange={() => void handleToggleMit(m)}
                        />
                        <span className="vp-mit-index vp-num">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span className="vp-mit-text">{m.displayText}</span>
                        <div className="vp-mit-actions">
                          {m.linkedPath && (
                            <button
                              type="button"
                              className="vp-icon-btn"
                              onClick={() => onOpenFile(m.linkedPath!)}
                              title={`打开关联文档：${m.linkedPath}`}
                            >
                              <Icon name="external-link" size={12} />
                            </button>
                          )}
                          {!m.done && (
                            <button
                              type="button"
                              className={`vp-icon-btn ${isTimingThis ? "vp-accent-icon" : ""}`}
                              onClick={() => {
                                if (isTimingThis) plugin.focusTimer.togglePause();
                                else plugin.focusTimer.start(m.displayText, m.id, 25);
                              }}
                              title="开始 / 暂停 25 分钟专注"
                            >
                              <Icon
                                name={isTimingThis && !timerState.paused ? "pause" : "play"}
                                size={12}
                              />
                            </button>
                          )}
                          {idx > 0 && (
                            <button
                              type="button"
                              className="vp-icon-btn"
                              onClick={() => void handleReorderMit(idx, -1)}
                              title="上移优先级"
                            >
                              <Icon name="chevron-up" size={12} />
                            </button>
                          )}
                          {idx < mits.length - 1 && (
                            <button
                              type="button"
                              className="vp-icon-btn"
                              onClick={() => void handleReorderMit(idx, 1)}
                              title="下移优先级"
                            >
                              <Icon name="chevron-down" size={12} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="vp-icon-btn"
                            onClick={() => void handleRemoveMit(m)}
                            title="从今日意图移除"
                          >
                            <Icon name="x" size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* VIEW A: Tempo Native Task Views (Buckets / Projects / Cycles / Done) */}
          {view.kind !== "vault-radar" && (
            <>
              {/* Quick-Add Inline Bar */}
              {view.kind !== "done" && (
                <div className="vp-tempo-quick-add">
                  <Icon name="plus" size={14} className="vp-accent-icon" />
                  <input
                    ref={quickInputRef}
                    type="text"
                    className="vp-tempo-quick-input"
                    placeholder={`快速添加到「${viewMeta.title}」，按 Enter 立即创建…`}
                    value={quickTitle}
                    onChange={(e) => setQuickTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleQuickAdd();
                    }}
                  />
                  <button
                    type="button"
                    className={`vp-tempo-prio-btn ${getPriorityClass(quickPriority)}`}
                    onClick={() => setQuickPriority((((quickPriority + 1) % 4) as TempoPriority))}
                    title={`设置优先级（当前：${PRIORITY_LABELS[quickPriority]}）`}
                  >
                    <PrioritySignalSvg priority={quickPriority} />
                  </button>
                  {view.kind !== "project" && (
                    <select
                      className="vp-select vp-input-sm"
                      value={quickProjectId}
                      onChange={(e) => setQuickProjectId(e.target.value)}
                      title="指定归属项目"
                    >
                      <option value="">无项目</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs vp-btn-primary"
                    onClick={handleQuickAdd}
                    disabled={!quickTitle.trim()}
                  >
                    添加
                  </button>
                </div>
              )}

              {/* High-Density Linear Task List */}
              <div className="vp-tempo-list">
                {visibleTasks.length === 0 ? (
                  <div className="vp-tempo-empty">
                    <Icon name="check-square" size={20} className="vp-muted-icon" />
                    <span>
                      当前「{viewMeta.title}」暂无任务 — 可在上方快速输入，或一键转入库内待办
                    </span>
                    {vaultTasks.active.length > 0 && (
                      <button
                        type="button"
                        className="vp-btn vp-btn-xs vp-btn-primary"
                        onClick={() => setView({ kind: "vault-radar" })}
                      >
                        <Icon name="radar" size={12} />
                        <span className="vp-num">
                          查看库内 {vaultTasks.active.length} 条 Markdown 待办
                        </span>
                      </button>
                    )}
                  </div>
                ) : (
                  visibleTasks.map((t) => {
                    const proj = t.projectId ? projectById.get(t.projectId) : undefined;
                    const isExpanded = expandedTaskId === t.id;
                    const subTotal = t.subtasks?.length ?? 0;
                    const subDone = (t.subtasks ?? []).filter((s) => s.done).length;
                    const statusClass =
                      t.status === "done"
                        ? "is-done"
                        : t.status === "in_progress"
                        ? "is-in-progress"
                        : "";

                    return (
                      <React.Fragment key={t.id}>
                        <div
                          className={`vp-tempo-row ${t.status === "done" ? "is-done" : ""} ${
                            isExpanded ? "is-selected" : ""
                          }`}
                        >
                          <button
                            type="button"
                            className={`vp-tempo-status-btn ${statusClass}`}
                            onClick={uiAction(async () => {
                              await plugin.tempoService.cycleStatus(t.id);
                              bumpTempo();
                            }, "操作失败，请重试并确认更改已保存")}
                            title="点击循环切换状态：待办 -> 进行中 -> 已完成"
                          >
                            <StatusRingSvg status={t.status} />
                          </button>

                          <button
                            type="button"
                            className={`vp-tempo-prio-btn ${getPriorityClass(t.priority)}`}
                            onClick={uiAction(async () => {
                              await plugin.tempoService.cyclePriority(t.id);
                              bumpTempo();
                            }, "操作失败，请重试并确认更改已保存")}
                            title={`优先级：${PRIORITY_LABELS[t.priority]}（点击循环）`}
                          >
                            <PrioritySignalSvg priority={t.priority} />
                          </button>

                          <span
                            className="vp-tempo-row-title"
                            onClick={() => handleToggleExpand(t)}
                            title={t.notes ? `${t.title}\n${t.notes}` : t.title}
                          >
                            {t.title}
                          </span>

                          {subTotal > 0 && (
                            <span className="vp-tempo-subtask-pill vp-num" title="子任务进度">
                              <Icon name="list-checks" size={10} />
                              <span>
                                {subDone}/{subTotal}
                              </span>
                            </span>
                          )}

                          {proj && (
                            <span className="vp-tempo-proj-tag" title={`项目：${proj.name}`}>
                              <span
                                className="vp-tempo-proj-dot"
                                style={{ backgroundColor: proj.color }}
                              />
                              <span>{proj.name}</span>
                            </span>
                          )}

                          {t.dueDate && (
                            <span className="vp-meta vp-num" title="截止日期">
                              {t.dueDate.slice(5)}
                            </span>
                          )}

                          <div className="vp-tempo-row-actions">
                            {t.status !== "done" && (
                              <button
                                type="button"
                                className="vp-icon-btn"
                                onClick={() => void handleFocusTask(t)}
                                title="开始 25 分钟专注（自动标记为进行中）"
                              >
                                <Icon name="play" size={12} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="vp-icon-btn"
                              onClick={() => void handlePinTempoToMit(t)}
                              title="置顶并写入今日核心意图 (MIT)"
                            >
                              <Icon name="pin" size={12} />
                            </button>
                            {t.sourcePath && (
                              <button
                                type="button"
                                className="vp-icon-btn"
                                onClick={() => onOpenFile(t.sourcePath!, t.sourceLine)}
                                title={`打开原 Markdown 笔记：${t.sourcePath}`}
                              >
                                <Icon name="external-link" size={12} />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Inline Expandable Detail Drawer */}
                        {isExpanded && (
                          <div className="vp-tempo-row-detail">
                            <input
                              type="text"
                              className="vp-input"
                              value={draftTitle}
                              onChange={(e) => setDraftTitle(e.target.value)}
                              onBlur={uiAction(async () => {
                                if (draftTitle.trim() && draftTitle.trim() !== t.title) {
                                  await plugin.tempoService.updateTask(t.id, {
                                    title: draftTitle.trim(),
                                  });
                                  bumpTempo();
                                }
                              }, "操作失败，请重试并确认更改已保存")}
                              onKeyDown={uiAction(async (e: React.KeyboardEvent<HTMLInputElement>) => {
                                if (e.key === "Enter" && draftTitle.trim()) {
                                  await plugin.tempoService.updateTask(t.id, {
                                    title: draftTitle.trim(),
                                  });
                                  bumpTempo();
                                }
                              }, "操作失败，请重试并确认更改已保存")}
                            />

                            <textarea
                              className="vp-textarea"
                              rows={2}
                              placeholder="添加补充说明或执行步骤备注…"
                              value={draftNotes}
                              onChange={(e) => setDraftNotes(e.target.value)}
                              onBlur={uiAction(async () => {
                                if ((draftNotes || "") !== (t.notes || "")) {
                                  await plugin.tempoService.updateTask(t.id, {
                                    notes: draftNotes,
                                  });
                                  bumpTempo();
                                }
                              }, "操作失败，请重试并确认更改已保存")}
                            />

                            <div className="vp-tempo-detail-grid">
                              <div className="vp-field">
                                <span className="vp-field-label">清单桶</span>
                                <select
                                  className="vp-select"
                                  value={t.bucket}
                                  onChange={uiAction(async (e: React.ChangeEvent<HTMLSelectElement>) => {
                                    await plugin.tempoService.updateTask(t.id, {
                                      bucket: e.target.value as TempoBucket,
                                    });
                                    bumpTempo();
                                  }, "操作失败，请重试并确认更改已保存")}
                                >
                                  {(Object.keys(BUCKET_LABELS) as TempoBucket[]).map((bk) => (
                                    <option key={bk} value={bk}>
                                      {BUCKET_LABELS[bk]}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="vp-field">
                                <span className="vp-field-label">所属项目</span>
                                <select
                                  className="vp-select"
                                  value={t.projectId ?? ""}
                                  onChange={uiAction(async (e: React.ChangeEvent<HTMLSelectElement>) => {
                                    await plugin.tempoService.updateTask(t.id, {
                                      projectId: e.target.value || undefined,
                                    });
                                    bumpTempo();
                                  }, "操作失败，请重试并确认更改已保存")}
                                >
                                  <option value="">未分配项目</option>
                                  {projects.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="vp-field">
                                <span className="vp-field-label">推进周期</span>
                                <select
                                  className="vp-select"
                                  value={t.cycleId ?? ""}
                                  onChange={uiAction(async (e: React.ChangeEvent<HTMLSelectElement>) => {
                                    await plugin.tempoService.updateTask(t.id, {
                                      cycleId: e.target.value || undefined,
                                    });
                                    bumpTempo();
                                  }, "操作失败，请重试并确认更改已保存")}
                                >
                                  <option value="">不归属周期</option>
                                  {cycles.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name} ({c.startDate.slice(5)})
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="vp-field">
                                <span className="vp-field-label">截止日期</span>
                                <input
                                  type="date"
                                  className="vp-input"
                                  value={t.dueDate ?? ""}
                                  onChange={uiAction(async (e: React.ChangeEvent<HTMLInputElement>) => {
                                    await plugin.tempoService.updateTask(t.id, {
                                      dueDate: e.target.value || undefined,
                                    });
                                    bumpTempo();
                                  }, "操作失败，请重试并确认更改已保存")}
                                />
                              </div>

                              <div className="vp-field">
                                <span className="vp-field-label">优先级</span>
                                <select
                                  className="vp-select"
                                  value={t.priority}
                                  onChange={uiAction(async (e: React.ChangeEvent<HTMLSelectElement>) => {
                                    await plugin.tempoService.updateTask(t.id, {
                                      priority: Number(e.target.value) as TempoPriority,
                                    });
                                    bumpTempo();
                                  }, "操作失败，请重试并确认更改已保存")}
                                >
                                  {([0, 1, 2, 3] as TempoPriority[]).map((p) => (
                                    <option key={p} value={p}>
                                      {PRIORITY_LABELS[p]}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="vp-field">
                                <span className="vp-field-label">执行状态</span>
                                <select
                                  className="vp-select"
                                  value={t.status}
                                  onChange={uiAction(async (e: React.ChangeEvent<HTMLSelectElement>) => {
                                    await plugin.tempoService.setStatus(
                                      t.id,
                                      e.target.value as TempoTaskStatus
                                    );
                                    bumpTempo();
                                  }, "操作失败，请重试并确认更改已保存")}
                                >
                                  <option value="todo">待办</option>
                                  <option value="in_progress">进行中</option>
                                  <option value="waiting">等待依赖</option>
                                  <option value="done">已完成</option>
                                </select>
                              </div>
                            </div>

                            {/* Subtasks */}
                            <div className="vp-tempo-subtask-list">
                              {(t.subtasks ?? []).map((sub) => (
                                <div key={sub.id} className="vp-tempo-subtask-row">
                                  <input
                                    type="checkbox"
                                    className="vp-mit-check"
                                    checked={sub.done}
                                    onChange={uiAction(async () => {
                                      await plugin.tempoService.toggleSubtask(t.id, sub.id);
                                      bumpTempo();
                                    }, "操作失败，请重试并确认更改已保存")}
                                  />
                                  <span
                                    className={`vp-row-title ${sub.done ? "is-done" : ""}`}
                                    style={
                                      sub.done
                                        ? { textDecoration: "line-through", opacity: 0.65 }
                                        : undefined
                                    }
                                  >
                                    {sub.text}
                                  </span>
                                  <button
                                    type="button"
                                    className="vp-icon-btn"
                                    onClick={uiAction(async () => {
                                      await plugin.tempoService.deleteSubtask(t.id, sub.id);
                                      bumpTempo();
                                    }, "操作失败，请重试并确认更改已保存")}
                                    title="删除子任务"
                                  >
                                    <Icon name="x" size={11} />
                                  </button>
                                </div>
                              ))}

                              <div className="vp-mit-add-row">
                                <input
                                  type="text"
                                  className="vp-input vp-task-search"
                                  placeholder="添加子任务，按 Enter 确认…"
                                  value={newSubtaskText}
                                  onChange={(e) => setNewSubtaskText(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") handleAddSubtask(t);
                                  }}
                                />
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs"
                                  onClick={() => {
                                    handleAddSubtask(t);
                                  }}
                                >
                                  <Icon name="plus" size={11} />
                                  <span>子任务</span>
                                </button>
                              </div>
                            </div>

                            <div className="vp-card-header">
                              <div className="vp-card-actions">
                                {t.sourcePath && (
                                  <button
                                    type="button"
                                    className="vp-btn vp-btn-xs"
                                    onClick={() => onOpenFile(t.sourcePath!, t.sourceLine)}
                                  >
                                    <Icon name="external-link" size={11} />
                                    <span>打开来源笔记</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs"
                                  onClick={() => setExpandedTaskId(null)}
                                >
                                  收起
                                </button>
                              </div>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs vp-btn-danger"
                                onClick={uiAction(async () => {
                                  await plugin.tempoService.deleteTask(t.id);
                                  setExpandedTaskId(null);
                                  bumpTempo();
                                }, "操作失败，请重试并确认更改已保存")}
                              >
                                <Icon name="trash-2" size={11} />
                                <span>删除任务</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* VIEW B: Read-Only Vault Markdown Task Radar */}
          {view.kind === "vault-radar" && (
            <div className="vp-stack-lg">
              <div className="vp-filter-row">
                {(["all", "work", "lume", "content", "daily", "other"] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`vp-filter-pill ${radarCat === cat ? "is-active" : ""}`}
                    onClick={() => setRadarCat(cat)}
                  >
                    {TASK_CAT_LABELS[cat]}
                  </button>
                ))}
              </div>

              <div className="vp-tempo-list">
                {filteredVaultTasks.length === 0 ? (
                  <div className="vp-tempo-empty">
                    <Icon name="check-circle-2" size={20} className="vp-accent-icon" />
                    <span>当前筛选下没有未完成的 Markdown 活跃待办</span>
                  </div>
                ) : (
                  filteredVaultTasks.slice(0, 40).map((t) => {
                    const imported = plugin.tempoService.isVaultTaskImported(t.filePath, t.line);
                    return (
                      <div key={t.id} className="vp-tempo-row">
                        <input
                          type="checkbox"
                          className="vp-mit-check"
                          checked={false}
                          onChange={() => void handleToggleVaultTask(t)}
                          title="勾选后直接写回原 Markdown 笔记"
                        />
                        <div className="vp-task-body">
                          <div className="vp-task-text">{t.text}</div>
                          <div className="vp-task-source">
                            <a onClick={() => onOpenFile(t.filePath, t.line)}>
                              {t.projectGroup} · {t.fileName}
                            </a>
                          </div>
                        </div>
                        <div className="vp-card-actions">
                          <button
                            type="button"
                            className={`vp-btn vp-btn-xs ${imported ? "" : "vp-btn-primary"}`}
                            onClick={() => void handleImportVaultTask(t)}
                            disabled={imported}
                            title={imported ? "已收入 Tempo" : "收入 Tempo「今天」清单"}
                          >
                            <Icon name={imported ? "check" : "arrow-down-to-line"} size={11} />
                            <span>{imported ? "已收入" : "收入 Tempo"}</span>
                          </button>
                          <button
                            type="button"
                            className="vp-btn vp-btn-xs"
                            onClick={uiAction(async () => {
                              await plugin.mitFileService.addMit(t.text, t.filePath);
                              new Notice("已置顶并写入今日日记的「今日意图（MIT）」");
                              await loadAll();
                            }, "操作失败，请重试并确认更改已保存")}
                            title="置顶并写入今日核心意图 (MIT)"
                          >
                            <Icon name="pin" size={11} />
                            <span>置顶 MIT</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {vaultTasks.archived.length > 0 && (
                <div className="vp-collapse-block">
                  <button
                    type="button"
                    className="vp-link-btn vp-inline-flex"
                    onClick={() => setShowArchivedRadar((v) => !v)}
                  >
                    <Icon
                      name={showArchivedRadar ? "chevron-down" : "chevron-right"}
                      size={13}
                    />
                    <span>
                      {showArchivedRadar ? "收起" : "展开"}已折叠历史/归档待办（
                      {vaultTasks.archived.length}）
                    </span>
                  </button>
                  {showArchivedRadar && (
                    <div className="vp-archived-list">
                      {vaultTasks.archived.slice(0, 20).map((t) => (
                        <div key={t.id} className="vp-task-item is-muted">
                          <input
                            type="checkbox"
                            className="vp-mit-check"
                            checked={false}
                            onChange={() => void handleToggleVaultTask(t)}
                          />
                          <div className="vp-task-body">
                            <div className="vp-task-text">{t.text}</div>
                            <div className="vp-task-source">
                              <a onClick={() => onOpenFile(t.filePath, t.line)}>
                                {t.filePath}
                              </a>{" "}
                              · {t.archivedReason}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );

  if (embedded) return content;

  const widthClass = `vp-width-${plugin.settings.workbenchWidth || "fluid"}`;
  return <div className={`vp-tempo-root ${widthClass}`}>{content}</div>;
};
