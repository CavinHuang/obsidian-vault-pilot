import { ItemView, TFile, WorkspaceLeaf } from "obsidian";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { HeroBannerPreset, WorkbenchWidthPreset } from "../settings/types";
import { FocusTimerState } from "../core/FocusTimer";
import { PipelineSummary } from "../core/PipelineService";
import { PulseRidge85Data } from "../core/TelemetryService";
import { PipelineBoard } from "./components/PipelineBoard";
import { GovernancePanel, GovernanceTabId } from "./components/GovernancePanel";
import { PulsePanel } from "./components/PulsePanel";
import { TempoPanel } from "./components/TempoPanel";
import { PixelLighthouseHero, PixelMountainFooter } from "./components/PixelScenery";
import { Icon } from "./components/Icon";

export const VIEW_TYPE_WORKBENCH = "vault-pilot-workbench";

export type WorkbenchSubView = "pulse" | "focus" | "pipeline" | "governance";

interface WorkbenchProps {
  plugin: VaultPilotPlugin;
  subView: WorkbenchSubView;
  govTab: GovernanceTabId;
  govTabSignal: number;
  refreshSignal: number;
  onSubViewChange: (v: WorkbenchSubView, govTab?: GovernanceTabId) => void;
}

const EMPTY_RIDGE_85: PulseRidge85Data = {
  days: [],
  peakIndex: 0,
  peakDate: "",
  peakScore: 0,
};

const WorkbenchApp: React.FC<WorkbenchProps> = ({
  plugin,
  subView,
  govTab,
  govTabSignal,
  refreshSignal,
  onSubViewChange,
}) => {
  const settings = plugin.settings;
  const [heroCompact, setHeroCompact] = useState(settings.heroCompact);
  const [heroAutoByTime, setHeroAutoByTime] = useState(settings.heroAutoByTime);
  const [selectedBannerPath, setSelectedBannerPath] = useState(settings.bannerImagePath);
  const [workbenchWidth, setWorkbenchWidth] = useState<WorkbenchWidthPreset>(
    settings.workbenchWidth || "fluid"
  );

  // Focus timer state (drives PixelMountainFooter sailboat live)
  const [timerState, setTimerState] = useState<FocusTimerState>(() =>
    plugin.focusTimer.getState()
  );

  // Pipeline, Security badge & Footer Telemetry Ridge
  const [pipeline, setPipeline] = useState<PipelineSummary>(() =>
    plugin.pipelineService.getPipelineSummary()
  );
  const [secretCount, setSecretCount] = useState<number>(plugin.lastSecretCount);
  const [ridge85, setRidge85] = useState<PulseRidge85Data>(EMPTY_RIDGE_85);
  const [todayPomodorosDone, setTodayPomodorosDone] = useState(0);
  const [loading, setLoading] = useState(false);
  const [localRefresh, setLocalRefresh] = useState(0);

  useEffect(() => {
    return plugin.focusTimer.subscribe((st) => setTimerState(st));
  }, [plugin.focusTimer]);

  useEffect(() => {
    setHeroAutoByTime(settings.heroAutoByTime);
    setSelectedBannerPath(settings.bannerImagePath);
    setHeroCompact(settings.heroCompact);
    setWorkbenchWidth(settings.workbenchWidth || "fluid");
  }, [
    settings.heroAutoByTime,
    settings.bannerImagePath,
    settings.heroCompact,
    settings.workbenchWidth,
    refreshSignal,
  ]);

  const availableHeroes = useMemo(() => {
    // Vault 文件集合可原地变化，外部刷新必须重新解析封面。
    void refreshSignal;
    const result: (HeroBannerPreset & { resourceUrl: string })[] = [];
    const seen = new Set<string>();

    for (const preset of settings.heroPresets) {
      const f = plugin.app.vault.getAbstractFileByPath(preset.path);
      if (f instanceof TFile) {
        seen.add(preset.path);
        result.push({ ...preset, resourceUrl: plugin.app.vault.getResourcePath(f) });
      }
    }

    const imageExts = new Set(["jpg", "jpeg", "png", "webp"]);
    for (const f of plugin.app.vault.getFiles()) {
      if (
        f.path.startsWith("附件/") &&
        imageExts.has(f.extension.toLowerCase()) &&
        /^hero[-_]/i.test(f.basename) &&
        !seen.has(f.path)
      ) {
        seen.add(f.path);
        result.push({
          id: f.basename,
          label: f.basename.replace(/^hero[-_]/i, ""),
          path: f.path,
          position: "center 48%",
          resourceUrl: plugin.app.vault.getResourcePath(f),
        });
      }
    }
    return result;
  }, [plugin.app.vault, settings.heroPresets, refreshSignal]);

  const activeHero = useMemo(() => {
    if (availableHeroes.length === 0) return null;
    if (heroAutoByTime) {
      const h = new Date().getHours();
      const slot: HeroBannerPreset["timeSlot"] =
        h >= 5 && h < 11
          ? "morning"
          : h >= 11 && h < 16
          ? "afternoon"
          : h >= 16 && h < 19
          ? "evening"
          : "night";
      const match = availableHeroes.find((x) => x.timeSlot === slot);
      if (match) return match;
    }
    const exact = availableHeroes.find((x) => x.path === selectedBannerPath);
    if (exact) return exact;
    const directUrl = plugin.resolveImageResourceUrl(selectedBannerPath);
    if (directUrl) {
      return {
        id: "custom-banner",
        label: "自定义封面",
        path: selectedBannerPath,
        position: `center ${settings.readingTheme.heroFocalY ?? 48}%`,
        resourceUrl: directUrl,
      };
    }
    return availableHeroes[0];
  }, [
    availableHeroes,
    heroAutoByTime,
    selectedBannerPath,
    plugin,
    settings.readingTheme.heroFocalY,
  ]);

  const loadData = useCallback((bumpLocal = false) => {
    setLoading(true);
    try {
      setPipeline(plugin.pipelineService.getPipelineSummary());
      setSecretCount(plugin.lastSecretCount);
      const analytics = plugin.telemetryService.buildPulseAnalytics("90d", "all");
      setRidge85(analytics.ridge85);
      setTodayPomodorosDone(
        (analytics.overview.today.pomodoros ?? []).filter((p) => p.completed && p.type !== "break")
          .length
      );
      setWorkbenchWidth(plugin.settings.workbenchWidth || "fluid");
      if (bumpLocal) {
        setLocalRefresh((r) => r + 1);
      }
    } finally {
      setLoading(false);
    }
  }, [plugin]);

  useEffect(() => {
    loadData(false);
  }, [refreshSignal, loadData]);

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

  const combinedRefresh = refreshSignal + localRefresh;

  return (
    <div className={`vp-root vp-plan-a vp-width-${workbenchWidth}`}>
      {/* Pure Hero Artwork with Dual Compact Bottom Glass Pills */}
      <PixelLighthouseHero
        plugin={plugin}
        heroMode={settings.readingTheme.heroMode}
        bannerUrl={activeHero?.resourceUrl}
        bannerPosition={`center ${settings.readingTheme.heroFocalY ?? 38}%`}
        compact={heroCompact}
        heroHeight={settings.readingTheme.heroHeight}
        heroFitMode={settings.readingTheme.heroFitMode}
        heroFocalY={settings.readingTheme.heroFocalY}
        heroOverlayOpacity={settings.readingTheme.heroOverlayOpacity}
      >
        <div className="vp-hero-floatnav vp-workbench-topbar">
          <nav className="vp-floatnav-tabs" aria-label="工作台视图切换">
            {(
              [
                ["pulse", "activity", "知识脉冲"],
                ["focus", "check-square", "Tempo 任务"],
                ["pipeline", "pen-tool", "公众号产线"],
                ["governance", "shield-check", "库治理中心"],
              ] as [WorkbenchSubView, string, string][]
            ).map(([id, iconName, label]) => (
              <button
                key={id}
                type="button"
                className={`vp-floatnav-btn ${subView === id ? "is-active" : ""}`}
                onClick={() => onSubViewChange(id)}
              >
                <Icon name={iconName} size={13} />
                <span>{label}</span>
                {id === "governance" && secretCount > 0 && (
                  <span className="vp-nav-alert-dot" />
                )}
              </button>
            ))}
          </nav>

          <div className="vp-floatnav-actions">
            <button
              type="button"
              className="vp-btn vp-btn-xs"
              onClick={() => void plugin.openRssView()}
              title="打开独立 RSS 阅读器（Glance 风格多栏阅读）"
            >
              <Icon name="rss" size={12} />
              <span>RSS 阅读</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-xs vp-btn-primary"
              onClick={() => plugin.openQuickCapture()}
              title="打开极速捕捉弹窗（Ctrl+Shift+Space）"
            >
              <Icon name="zap" size={12} />
              <span>快速捕捉</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-xs vp-btn-icon-only"
              onClick={() => loadData(true)}
              title="刷新工作台"
            >
              <Icon name="refresh-cw" size={12} className={loading ? "vp-spin" : ""} />
            </button>
          </div>
        </div>
      </PixelLighthouseHero>

      {/* Sub-View 1: Pulse Telemetry & Analytics (Default) */}
      {subView === "pulse" && (
        <PulsePanel
          plugin={plugin}
          refreshSignal={combinedRefresh}
          onOpenFile={(p) => void openFile(p)}
        />
      )}

      {/* Sub-View 2: Unified Tempo Task & Intent Center (replaces legacy focus cards) */}
      {subView === "focus" && (
        <TempoPanel
          plugin={plugin}
          refreshSignal={combinedRefresh}
          onOpenFile={(p, l) => void openFile(p, l)}
          embedded
        />
      )}

      {/* Sub-View 3: Full Mason Builds Kanban */}
      {subView === "pipeline" && (
        <PipelineBoard
          plugin={plugin}
          pipeline={pipeline}
          onRefresh={loadData}
          onOpenFile={(p) => void openFile(p)}
        />
      )}

      {/* Sub-View 4: Full Governance Center */}
      {subView === "governance" && (
        <GovernancePanel
          plugin={plugin}
          initialTab={govTab}
          tabSignal={govTabSignal}
          refreshSignal={combinedRefresh}
        />
      )}

      {/* Data-Driven Pixel Mountain & Sea Footer */}
      {settings.modules.pixelFooter !== false && (
        <PixelMountainFooter
          plugin={plugin}
          ridge={ridge85}
          focusProgress={focusProgress}
          onStyleChanged={loadData}
        />
      )}
    </div>
  );
};

export class WorkbenchView extends ItemView {
  private root: Root | null = null;
  private refreshSignal = 0;
  private subView: WorkbenchSubView = "pulse";
  private govTab: GovernanceTabId = "inbox";
  private govTabSignal = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_WORKBENCH;
  }

  getDisplayText(): string {
    return "VaultPilot 工作台";
  }

  getIcon(): string {
    return "layout-dashboard";
  }

  setSubView(v: WorkbenchSubView, govTab?: GovernanceTabId): void {
    this.subView = v;
    if (govTab) {
      this.govTab = govTab;
      this.govTabSignal++;
    }
    this.render();
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.render();
  }

  render(): void {
    this.refreshSignal++;
    this.root?.render(
      <WorkbenchApp
        plugin={this.plugin}
        subView={this.subView}
        govTab={this.govTab}
        govTabSignal={this.govTabSignal}
        refreshSignal={this.refreshSignal}
        onSubViewChange={(v, tab) => this.setSubView(v, tab)}
      />
    );
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}
