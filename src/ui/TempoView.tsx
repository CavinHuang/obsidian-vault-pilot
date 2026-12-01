import { ItemView, TFile, WorkspaceLeaf } from "obsidian";
import React, { useEffect, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { FocusTimerState } from "../core/FocusTimer";
import { PulseRidge85Data } from "../core/TelemetryService";
import { TempoPanel } from "./components/TempoPanel";
import { PixelMountainFooter } from "./components/PixelScenery";

export const VIEW_TYPE_TEMPO = "vault-pilot-tempo";

const EMPTY_RIDGE_85: PulseRidge85Data = {
  days: [],
  peakIndex: 0,
  peakDate: "",
  peakScore: 0,
};

interface TempoStandaloneProps {
  plugin: VaultPilotPlugin;
  refreshSignal: number;
}

const TempoStandaloneApp: React.FC<TempoStandaloneProps> = ({ plugin, refreshSignal }) => {
  const [timerState, setTimerState] = useState<FocusTimerState>(() =>
    plugin.focusTimer.getState()
  );
  const [ridge85, setRidge85] = useState<PulseRidge85Data>(EMPTY_RIDGE_85);
  const [todayPomodorosDone, setTodayPomodorosDone] = useState(0);
  const [localRev, setLocalRev] = useState(0);

  useEffect(() => {
    return plugin.focusTimer.subscribe((st) => setTimerState(st));
  }, [plugin.focusTimer]);

  useEffect(() => {
    const analytics = plugin.telemetryService.buildPulseAnalytics("90d", "all");
    setRidge85(analytics.ridge85);
    setTodayPomodorosDone(
      (analytics.overview.today.pomodoros ?? []).filter((p) => p.completed && p.type !== "break")
        .length
    );
  }, [plugin.telemetryService, refreshSignal, localRev]);

  const openFile = async (path: string, line?: number) => {
    const file = plugin.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      const leaf = plugin.app.workspace.getLeaf(false);
      await leaf.openFile(file, line !== undefined ? { eState: { line } } : undefined);
    }
  };

  const focusProgress = timerState.running
    ? plugin.focusTimer.getProgressRatio()
    : Math.min(1, todayPomodorosDone / 8);

  const widthClass = `vp-width-${plugin.settings.workbenchWidth || "fluid"}`;

  return (
    <div className={`vp-root vp-tempo-root ${widthClass}`}>
      <TempoPanel
        plugin={plugin}
        refreshSignal={refreshSignal + localRev}
        onOpenFile={(p, l) => void openFile(p, l)}
        embedded
      />
      {plugin.settings.modules.pixelFooter !== false && (
        <PixelMountainFooter
          plugin={plugin}
          ridge={ridge85}
          focusProgress={focusProgress}
          onStyleChanged={() => setLocalRev((r) => r + 1)}
        />
      )}
    </div>
  );
};

export class TempoView extends ItemView {
  private root: Root | null = null;
  private refreshSignal = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_TEMPO;
  }

  getDisplayText(): string {
    return "Tempo 任务中心";
  }

  getIcon(): string {
    return "check-square";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.render();
  }

  render(): void {
    this.refreshSignal++;
    this.root?.render(
      <TempoStandaloneApp plugin={this.plugin} refreshSignal={this.refreshSignal} />
    );
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}
