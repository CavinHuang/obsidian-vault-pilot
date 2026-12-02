import { uiAction } from "../utils/uiAction";
import { App, Notice } from "obsidian";
import { PomodoroRecord } from "../settings/types";
import { formatTime } from "../utils/dates";

export interface FocusTimerState {
  running: boolean;
  paused: boolean;
  zenActive: boolean;
  mode: "focus" | "break";
  label: string;
  mitId?: string;
  project?: string;
  sessionIndex: number;
  remainingSec: number;
  totalSec: number;
  startedAt: string;
  estimatedEndTime: string;
}

export class FocusTimer {
  private state: FocusTimerState = {
    running: false,
    paused: false,
    zenActive: false,
    mode: "focus",
    label: "",
    sessionIndex: 0,
    remainingSec: 0,
    totalSec: 25 * 60,
    startedAt: "",
    estimatedEndTime: "",
  };
  private intervalId: number | null = null;
  private listeners = new Set<(state: FocusTimerState) => void>();
  private prevLeftCollapsed = false;
  private prevRightCollapsed = false;

  constructor(
    private app: App,
    private shouldAutoZen: () => boolean,
    private onSessionEnd: (record: PomodoroRecord) => Promise<void>
  ) {}

  getState(): FocusTimerState {
    return { ...this.state };
  }

  getProgressRatio(): number {
    if (!this.state.running || this.state.totalSec <= 0) return 0;
    const elapsed = this.state.totalSec - this.state.remainingSec;
    return Math.min(1, Math.max(0, elapsed / this.state.totalSec));
  }

  subscribe(fn: (state: FocusTimerState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = this.getState();
    for (const fn of this.listeners) fn(snap);
  }

  private computeEndTime(secondsFromNow: number): string {
    return formatTime(new Date(Date.now() + Math.max(0, secondsFromNow) * 1000));
  }

  start(
    label: string,
    mitId?: string,
    minutes = 25,
    enterZen?: boolean,
    project?: string
  ): void {
    this.clearTimer();
    const total = Math.max(1, Math.round(minutes * 60));
    const useZen = enterZen ?? this.shouldAutoZen();
    const nextIndex = this.state.sessionIndex + 1;
    this.state = {
      running: true,
      paused: false,
      zenActive: false,
      mode: "focus",
      label,
      mitId,
      project,
      sessionIndex: nextIndex,
      remainingSec: total,
      totalSec: total,
      startedAt: formatTime(),
      estimatedEndTime: this.computeEndTime(total),
    };
    if (useZen) this.enterZenMode();
    this.intervalId = window.setInterval(() => this.tick(), 1000);
    new Notice(`开始专注 ${minutes} 分钟：${label.slice(0, 28)}`);
    this.emit();
  }

  startBreak(minutes = 5): void {
    this.clearTimer();
    this.exitZenMode();
    const total = Math.max(1, Math.round(minutes * 60));
    this.state = {
      running: true,
      paused: false,
      zenActive: false,
      mode: "break",
      label: `短暂休息 ${minutes} 分钟`,
      mitId: undefined,
      project: undefined,
      sessionIndex: this.state.sessionIndex,
      remainingSec: total,
      totalSec: total,
      startedAt: formatTime(),
      estimatedEndTime: this.computeEndTime(total),
    };
    this.intervalId = window.setInterval(() => this.tick(), 1000);
    new Notice(`开始休息 ${minutes} 分钟，放松眼睛与肩颈`);
    this.emit();
  }

  toggleZenMode(): void {
    if (this.state.zenActive) this.exitZenMode();
    else this.enterZenMode();
    this.emit();
  }

  private enterZenMode(): void {
    if (this.state.zenActive) return;
    const ws = this.app.workspace;
    this.prevLeftCollapsed = ws.leftSplit.collapsed;
    this.prevRightCollapsed = ws.rightSplit.collapsed;
    ws.leftSplit.collapse();
    ws.rightSplit.collapse();
    document.body.classList.add("vp-zen-focus");
    this.state.zenActive = true;
  }

  private exitZenMode(): void {
    if (!this.state.zenActive) return;
    const ws = this.app.workspace;
    if (!this.prevLeftCollapsed) ws.leftSplit.expand();
    if (!this.prevRightCollapsed) ws.rightSplit.expand();
    document.body.classList.remove("vp-zen-focus");
    this.state.zenActive = false;
  }

  togglePause(): void {
    if (!this.state.running) return;
    this.state.paused = !this.state.paused;
    if (!this.state.paused) {
      this.state.estimatedEndTime = this.computeEndTime(this.state.remainingSec);
    }
    this.emit();
  }

  stop(completed = false): void {
    const wasRunning = this.state.running;
    const endedAt = formatTime();
    const elapsedMin = Math.max(1, Math.round((this.state.totalSec - this.state.remainingSec) / 60));
    const rec: PomodoroRecord | null = wasRunning
      ? {
          startedAt: this.state.startedAt || endedAt,
          endedAt,
          durationMin: completed ? Math.round(this.state.totalSec / 60) : elapsedMin,
          label: this.state.label,
          project: this.state.project,
          type: this.state.mode,
          completed,
        }
      : null;

    const keepSessionIndex = this.state.sessionIndex;
    this.clearTimer();
    this.exitZenMode();
    this.state = {
      running: false,
      paused: false,
      zenActive: false,
      mode: "focus",
      label: "",
      mitId: undefined,
      project: undefined,
      sessionIndex: keepSessionIndex,
      remainingSec: 0,
      totalSec: 25 * 60,
      startedAt: "",
      estimatedEndTime: "",
    };
    this.emit();

    if (rec) {
      uiAction(() => this.onSessionEnd(rec), "专注记录保存失败，请检查知识脉搏")();
    }
  }

  dispose(): void {
    this.clearTimer();
    this.exitZenMode();
    this.listeners.clear();
  }

  formatRemaining(): string {
    const mins = Math.floor(this.state.remainingSec / 60);
    const secs = this.state.remainingSec % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  private tick(): void {
    if (!this.state.running || this.state.paused) return;
    if (this.state.remainingSec <= 1) {
      const doneLabel = this.state.label;
      const doneMode = this.state.mode;
      const doneMins = Math.round(this.state.totalSec / 60);
      this.stop(true);
      if (doneMode === "break") {
        new Notice("休息结束，准备好开启下一轮专注了吗？", 6000);
      } else {
        new Notice(`专注完成（${doneMins} 分钟）：${doneLabel}，已记入知识脉搏`, 8000);
      }
      return;
    }
    this.state.remainingSec -= 1;
    this.emit();
  }

  private clearTimer(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }
}
