import { ItemView, TFile, WorkspaceLeaf } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { HeroBannerPreset, WorkbenchWidthPreset } from "../settings/types";
import { FocusTimerState } from "../core/FocusTimer";
import { PipelineSummary } from "../core/PipelineService";
import { PulseRidge85Data, PulseScope } from "../core/TelemetryService";
import { uiAction } from "../utils/uiAction";
import { PipelineBoard } from "./components/PipelineBoard";
import { GovernancePanel, GovernanceTabId } from "./components/GovernancePanel";
import { PULSE_SUB_TABS, PulsePanel, PulseSubTab } from "./components/PulsePanel";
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
  const [pulseSubTab, setPulseSubTab] = useState<PulseSubTab>("board");
  const [pulseScope, setPulseScope] = useState<PulseScope>("all");
  const [moduleMenuOpen, setModuleMenuOpen] = useState(false);
  const moduleMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moduleMenuOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (moduleMenuRef.current && !moduleMenuRef.current.contains(ev.target as Node)) {
        setModuleMenuOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setModuleMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [moduleMenuOpen]);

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
      const resourceUrl = plugin.resolveImageResourceUrl(preset.path);
      if (resourceUrl) {
        seen.add(preset.path);
        result.push({ ...preset, resourceUrl });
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
  }, [plugin, settings.heroPresets, refreshSignal]);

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
  const effectiveHeroMode =
    subView === "pulse" ? (settings.readingTheme.heroMode ?? "pixel") : "minimal";
  const isBreakMode = timerState.running && timerState.mode === "break";

  const moduleEntries: [WorkbenchSubView, string, string][] = [
    ["pulse", "activity", "知识脉冲"],
    ["focus", "check-square", "Tempo 任务"],
    ["pipeline", "pen-tool", "公众号产线"],
    ["governance", "shield-check", "库治理中心"],
  ];
  const activeModule = moduleEntries.find(([id]) => id === subView) ?? moduleEntries[0];

  return (
    <div className={`vp-root vp-plan-a vp-width-${workbenchWidth}`}>
      {/* Seamless Edge-to-Edge Hero Artwork or Minimal Dock with Single-Row Navigation */}
      <PixelLighthouseHero
        plugin={plugin}
        heroMode={effectiveHeroMode}
        bannerUrl={activeHero?.resourceUrl}
        bannerPosition={`center ${settings.readingTheme.heroFocalY ?? 38}%`}
        compact={heroCompact}
        heroHeight={settings.readingTheme.heroHeight}
        heroFitMode={settings.readingTheme.heroFitMode}
        heroFocalY={settings.readingTheme.heroFocalY}
        heroOverlayOpacity={settings.readingTheme.heroOverlayOpacity}
      >
        <div className="vp-hero-floatnav vp-workbench-topbar vp-workbench-dock">
          <div className="vp-dock-left">
            <div className="vp-module-switcher-wrap" ref={moduleMenuRef}>
              <button
                type="button"
                className={`vp-module-switcher-btn ${moduleMenuOpen ? "is-open" : ""}`}
                onClick={() => setModuleMenuOpen((v) => !v)}
                aria-expanded={moduleMenuOpen}
                aria-haspopup="menu"
                title={`当前模块：${activeModule[2]}（点击切换工作台视图或独立面板）`}
              >
                <Icon name="layout-grid" size={13} />
                {subView !== "pulse" && <span>{activeModule[2]}</span>}
                {secretCount > 0 && <span className="vp-nav-alert-dot" />}
                <Icon name="chevron-down" size={12} />
              </button>

              {moduleMenuOpen && (
                <div className="vp-module-menu" role="menu" aria-label="切换工作台模块">
                  {moduleEntries.map(([id, iconName, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="menuitem"
                      className={`vp-module-item ${subView === id ? "is-active" : ""}`}
                      onClick={() => {
                        onSubViewChange(id);
                        setModuleMenuOpen(false);
                      }}
                    >
                      <Icon name={iconName} size={13} />
                      <span>{label}</span>
                      {id === "governance" && secretCount > 0 && (
                        <span className="vp-nav-alert-dot" />
                      )}
                    </button>
                  ))}
                  <div className="vp-module-menu-sep" aria-hidden="true" />
                  <button
                    type="button"
                    role="menuitem"
                    className="vp-module-item"
                    onClick={() => {
                      setModuleMenuOpen(false);
                      void plugin.openRssView();
                    }}
                  >
                    <Icon name="rss" size={13} />
                    <span>RSS 阅读器</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="vp-module-item"
                    onClick={() => {
                      setModuleMenuOpen(false);
                      void plugin.openMemoStreamView();
                    }}
                  >
                    <Icon name="feather" size={13} />
                    <span>极速速记流</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="vp-module-item"
                    onClick={() => {
                      setModuleMenuOpen(false);
                      void plugin.openAICopilot({ attachActiveNote: true });
                    }}
                  >
                    <Icon name="sparkles" size={13} />
                    <span>AI 副驾驶</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="vp-module-item"
                    onClick={() => {
                      setModuleMenuOpen(false);
                      void plugin.openWXLinkView();
                    }}
                  >
                    <Icon name="message-circle" size={13} />
                    <span>微信通道</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="vp-module-item"
                    onClick={() => {
                      setModuleMenuOpen(false);
                      plugin.openArticleExtractorModal();
                    }}
                  >
                    <Icon name="file-down" size={13} />
                    <span>文章提取</span>
                  </button>
                </div>
              )}
            </div>

            {subView === "pulse" ? (
              <div className="vp-segmented vp-dock-subtabs" role="tablist" aria-label="脉搏子视图">
                {PULSE_SUB_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`vp-segmented-btn ${pulseSubTab === t.id ? "is-active" : ""}`}
                    onClick={() => setPulseSubTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="vp-dock-module-crumb">
                <button
                  type="button"
                  className="vp-btn vp-btn-xs vp-dock-pill"
                  onClick={() => onSubViewChange("pulse")}
                  title="返回知识脉冲主看板"
                >
                  <Icon name="activity" size={12} />
                  <span>知识脉冲</span>
                </button>
              </div>
            )}
          </div>

          <div className="vp-dock-right">
            {subView === "pulse" && (
              <>
                <div className="vp-segmented vp-dock-scope" role="tablist" aria-label="统计口径">
                  <button
                    type="button"
                    className={`vp-segmented-btn ${pulseScope === "reliable" ? "is-active" : ""}`}
                    onClick={() => setPulseScope("reliable")}
                    title="范围：仅统计插件实时监测到的可靠交互与写入记录"
                  >
                    可靠
                  </button>
                  <button
                    type="button"
                    className={`vp-segmented-btn ${pulseScope === "all" ? "is-active" : ""}`}
                    onClick={() => setPulseScope("all")}
                    title="范围：包含基于文件历史修改时间补全的全量历史活动"
                  >
                    全部
                  </button>
                </div>

                <button
                  type="button"
                  className="vp-btn vp-btn-xs vp-dock-pill"
                  onClick={uiAction(
                    () =>
                      plugin.openAICopilot({
                        prompt:
                          "请基于我近期与今日的写作字数、专注番茄和完成任务，生成一份结构化的复盘洞察与明日改进建议。",
                        autoSend: true,
                        attachMit: true,
                      }),
                    "操作失败，请重试并确认更改已保存"
                  )}
                  title="唤醒 AI 副驾驶生成结构化复盘"
                >
                  <Icon name="sparkles" size={12} />
                  <span>AI 复盘</span>
                </button>
              </>
            )}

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
          subTab={pulseSubTab}
          onSubTabChange={setPulseSubTab}
          scope={pulseScope}
          onScopeChange={setPulseScope}
          hideTopbar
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
          isBreak={isBreakMode}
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
