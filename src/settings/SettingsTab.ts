import { uiAction } from "../utils/uiAction";
import { App, normalizePath, Notice, Platform, PluginSettingTab, setIcon, Setting, TextComponent, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";
import { getBuiltInArtwork } from "../assets/builtInArtwork";
import {
  getWeChatAccessToken,
  hasQuickAddChoice,
  isQuickAddAvailable,
  WECHAT_HIGHLIGHT_LIST,
  WECHAT_THEME_LIST,
} from "../features/WeChatFormatter";
import { DetectedAgentInfo } from "../ai/AgentDetector";
import {
  ACCENT_PRESET_PALETTE,
  AI_PROVIDER_PRESETS,
  DEFAULT_SETTINGS,
  DEFAULT_WXLINK_AGENT_SETTINGS,
  DEFAULT_WXLINK_SETTINGS,
  THEME_RECIPES,
  WHISPER_PROVIDER_PRESETS,
} from "./defaults";
import {
  AIBackendType,
  CornerStylePreset,
  GlassBackdropSource,
  GlassMode,
  HeroFitMode,
  HeroHeightPreset,
  HeroMode,
  ReadingAccentPreset,
  ReadingFontPreset,
  ReadingWidthPreset,
  RssViewLayout,
  SurfaceDepthPreset,
  VisualStyleId,
  WallpaperPositionPreset,
  WeChatEmbedStyle,
  WeChatHeadingStyle,
  WeChatHighlightId,
  WeChatLinkStyle,
  WeChatMathSyntax,
  WeChatMpAccount,
  WeChatThemeId,
  WorkbenchWidthPreset,
  WXLinkAgentTriggerMode,
  WXLinkFetchScope,
  WXLinkLanguage,
  WXLinkTranslateImageLayout,
  WXLinkTranslateImagePagination,
  WXLinkTranslateImageTheme,
  WXLinkTranslateTriggerMode,
} from "./types";
import { VaultImagePickerModal } from "../ui/ImagePickerModal";
import { RssManageModal } from "../ui/components/RssManageModal";
import { isValidSingleNoteMarker } from "../wxlink/helpers";
import { buildSendFailure } from "../wxlink/i18n";
import type { ConnState } from "../wxlink/WXLinkService";

const ALL_BACKEND_OPTIONS: { id: AIBackendType; label: string }[] = [
  { id: "claude-cli", label: "Claude Code CLI（本机零额外配额）" },
  { id: "pi-cli", label: "Pi Coding Agent (pi CLI)" },
  { id: "codex-cli", label: "OpenAI Codex CLI（本机代码与知识代理）" },
  { id: "zcode-cli", label: "ZCode CLI（本机终端 Agent）" },
  { id: "opencode-cli", label: "OpenCode CLI（开源多模型终端 Agent）" },
  { id: "gemini-cli", label: "Gemini CLI（Google 本机 Agent）" },
  { id: "custom-cli", label: "自定义 CLI Agent（任意命令行工具）" },
  { id: "ollama", label: "本地 Ollama（完全离线本地大模型）" },
  { id: "openai-compatible", label: "OpenAI 兼容 API（DeepSeek / OpenAI / Kimi / Qwen...）" },
  { id: "anthropic", label: "Anthropic Claude API（官方/中转）" },
  { id: "gemini", label: "Google Gemini API" },
  { id: "heuristic-only", label: "仅本地规则引擎（完全离线）" },
];

export class VaultPilotSettingTab extends PluginSettingTab {
  private isScanningAgents = false;

  constructor(app: App, private plugin: VaultPilotPlugin) {
    super(app, plugin);
  }

  private createSectionCard(
    parent: HTMLElement,
    icon: string,
    title: string,
    desc: string,
    badgeText: string,
    badgeVariant: "accent" | "neutral" | "warn" = "neutral"
  ): HTMLElement {
    const card = parent.createDiv({ cls: "vp-settings-card" });
    const head = card.createDiv({ cls: "vp-settings-card-head" });

    const left = head.createDiv({ cls: "vp-settings-card-title" });
    const ic = left.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(ic, icon);
    const txWrap = left.createDiv();
    // 设置标题使用官方结构，保留原视觉类以维持卡片层级。
    const heading = new Setting(txWrap).setName(title).setHeading().setClass("vp-settings-heading");
    heading.nameEl.addClass("vp-card-title");
    txWrap.createDiv({ text: desc, cls: "vp-card-hint" });

    const badgeCls =
      badgeVariant === "accent"
        ? "vp-badge vp-badge-accent vp-num"
        : badgeVariant === "warn"
        ? "vp-badge vp-badge-warn vp-num"
        : "vp-badge vp-num";
    head.createSpan({ text: badgeText, cls: badgeCls });

    return card.createDiv({ cls: "vp-settings-card-body" });
  }

  private addSecretKeySetting(
    container: HTMLElement,
    name: string,
    desc: string,
    placeholder: string,
    initialValue: string,
    onChange: (val: string) => Promise<void>
  ): void {
    let revealed = false;
    let inputEl: HTMLInputElement | null = null;
    new Setting(container)
      .setName(name)
      .setDesc(desc)
      .addText((t) => {
        inputEl = t.inputEl;
        t.inputEl.type = "password";
        t.inputEl.autocomplete = "off";
        t.setPlaceholder(placeholder)
          .setValue(initialValue)
          .onChange(uiAction(async (val) => {
            await onChange(val.trim());
          }));
      })
      .addExtraButton((btn) => {
        btn
          .setIcon("eye")
          .setTooltip("显示或隐藏 API Key")
          .onClick(() => {
            if (!inputEl) return;
            revealed = !revealed;
            inputEl.type = revealed ? "text" : "password";
            btn.setIcon(revealed ? "eye-off" : "eye");
          });
      });
  }

  private async activateDetectedAgent(agent: DetectedAgentInfo): Promise<void> {
    const ai = this.plugin.settings.ai;
    ai.backend = agent.id;
    if (agent.detectedPath) {
      if (agent.id === "claude-cli") ai.claudeCliPath = agent.detectedPath;
      else if (agent.id === "pi-cli") ai.piCliPath = agent.detectedPath;
      else if (agent.id === "codex-cli") ai.codexCliPath = agent.detectedPath;
      else if (agent.id === "zcode-cli") ai.zcodeCliPath = agent.detectedPath;
      else if (agent.id === "opencode-cli") ai.opencodeCliPath = agent.detectedPath;
      else if (agent.id === "gemini-cli") ai.geminiCliPath = agent.detectedPath;
    }
    if (agent.id === "ollama" && agent.models && agent.models.length > 0 && !ai.ollamaModel) {
      ai.ollamaModel = agent.models[0];
    }
    await this.plugin.saveSettings();
    this.plugin.refreshOpenViews();
    new Notice(`已切换主力 AI 引擎为：${agent.name}`);
    this.display();
  }

  private renderAgentDetectionCenter(container: HTMLElement): void {
    container.empty();
    const s = this.plugin.settings;
    const cached = this.plugin.agentDetector.getCachedResults();
    const readyCount = this.plugin.agentDetector.getReadyCount(cached);
    const lastScanned = this.plugin.agentDetector.getLastScannedAt();

    // Top recommendation & scan banner
    const hero = container.createDiv({ cls: "vp-agent-hero" });
    const heroHead = hero.createDiv({ cls: "vp-agent-hero-head" });

    const heroTitleWrap = heroHead.createDiv();
    const titleLine = heroTitleWrap.createDiv({ cls: "vp-agent-hero-title vp-inline-flex" });
    const rIc = titleLine.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(rIc, "radar");
    titleLine.createSpan({ text: "本机 Agent 智能检测与推荐" });
    if (cached.length > 0) {
      titleLine.createSpan({
        text: `${readyCount} / ${cached.length} 可用`,
        cls: readyCount > 0 ? "vp-badge vp-badge-accent vp-num" : "vp-badge vp-num",
      });
    }

    const heroActions = heroHead.createDiv({ cls: "vp-agent-hero-actions" });
    const scanBtn = heroActions.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-sm",
    });
    const scanIc = scanBtn.createSpan({
      cls: `vp-svg-icon ${this.isScanningAgents ? "vp-spin" : ""} vp-accent-icon`,
    });
    setIcon(scanIc, this.isScanningAgents ? "loader-2" : "refresh-cw");
    scanBtn.createSpan({ text: this.isScanningAgents ? "扫描中…" : "扫描本机 Agent" });
    scanBtn.disabled = this.isScanningAgents;
    scanBtn.addEventListener("click", uiAction(async () => {
      this.isScanningAgents = true;
      this.renderAgentDetectionCenter(container);
      try {
        await this.plugin.agentDetector.scanAll(true);
      } finally {
        this.isScanningAgents = false;
        this.renderAgentDetectionCenter(container);
      }
    }));

    if (cached.length > 0) {
      const rec = this.plugin.agentDetector.getRecommended(cached);
      const reasonEl = hero.createDiv({ cls: "vp-agent-hero-reason" });
      reasonEl.createSpan({ text: `推荐引擎：${rec.primary.name} — `, cls: "vp-field-label" });
      reasonEl.createSpan({ text: rec.reason });

      if (rec.primary.available && s.ai.backend !== rec.primary.id) {
        const useRecBtn = heroActions.createEl("button", {
          type: "button",
          cls: "vp-btn vp-btn-sm vp-btn-primary",
        });
        const useIc = useRecBtn.createSpan({ cls: "vp-svg-icon" });
        setIcon(useIc, "zap");
        useRecBtn.createSpan({ text: `一键启用 ${rec.primary.name}` });
        useRecBtn.addEventListener("click", uiAction(() => this.activateDetectedAgent(rec.primary)));
      }
    } else {
      hero.createDiv({
        cls: "vp-agent-hero-reason",
        text: this.isScanningAgents
          ? "正在探测本机 Claude Code、Codex、ZCode、OpenCode、Gemini CLI、Ollama 与云端配置…"
          : "点击「扫描本机 Agent」自动识别本机已安装的 CLI Agent 与本地模型运行时。",
      });
    }

    if (cached.length === 0) {
      if (!this.isScanningAgents && lastScanned === null) {
        this.isScanningAgents = true;
        this.renderAgentDetectionCenter(container);
        uiAction(async () => {
          try {
            await this.plugin.agentDetector.scanAll(false);
          } finally {
            this.isScanningAgents = false;
            if (container.isConnected) this.renderAgentDetectionCenter(container);
          }
        }, "Agent 扫描失败，请手动重试")();
      }
      return;
    }

    // Compact detected Agent grid
    const grid = container.createDiv({ cls: "vp-agent-grid" });
    for (const agent of cached) {
      const isCurrent = s.ai.backend === agent.id;
      const card = grid.createDiv({
        cls: `vp-agent-card ${agent.available ? "is-available" : "is-unavailable"} ${
          isCurrent ? "is-active" : ""
        }`,
      });

      const head = card.createDiv({ cls: "vp-agent-card-head" });
      const title = head.createDiv({ cls: "vp-agent-card-title" });
      title.createSpan({
        cls: `vp-agent-dot ${agent.available ? "is-ready" : "is-missing"}`,
      });
      title.createSpan({ text: agent.name });

      head.createSpan({
        text: isCurrent ? "当前主力" : agent.available ? "已就绪" : "未安装",
        cls: isCurrent
          ? "vp-agent-card-badge vp-badge vp-badge-accent"
          : agent.available
          ? "vp-agent-card-badge vp-badge"
          : "vp-agent-card-badge vp-badge",
      });

      const metaLines: string[] = [];
      if (agent.version) metaLines.push(`v${agent.version.replace(/^v/i, "")}`);
      if (agent.detectedPath) metaLines.push(agent.detectedPath);
      if (metaLines.length > 0) {
        const metaEl = card.createDiv({ cls: "vp-agent-card-meta", text: metaLines.join(" · ") });
        metaEl.title = metaLines.join(" · ");
      } else {
        card.createDiv({ cls: "vp-agent-card-summary", text: agent.summary });
      }

      if (agent.models && agent.models.length > 0) {
        const mWrap = card.createDiv({ cls: "vp-agent-card-meta" });
        for (const m of agent.models.slice(0, 3)) {
          mWrap.createSpan({ text: m, cls: "vp-agent-model-pill" });
        }
      }

      const testStatusEl = card.createDiv({ cls: "vp-agent-test-status" });

      const actions = card.createDiv({ cls: "vp-agent-card-actions" });
      if (agent.available) {
        const enableBtn = actions.createEl("button", {
          type: "button",
          text: isCurrent ? "使用中" : "启用",
          cls: isCurrent ? "vp-btn vp-btn-xs vp-btn-primary" : "vp-btn vp-btn-xs",
        });
        enableBtn.disabled = isCurrent;
        enableBtn.addEventListener("click", uiAction(() => this.activateDetectedAgent(agent)));

        const testOneBtn = actions.createEl("button", {
          type: "button",
          cls: "vp-btn vp-btn-xs vp-btn-ghost",
        });
        const tIc = testOneBtn.createSpan({ cls: "vp-svg-icon" });
        setIcon(tIc, "plug-zap");
        testOneBtn.createSpan({ text: "测试" });
        testOneBtn.addEventListener("click", uiAction(async () => {
          testOneBtn.disabled = true;
          testStatusEl.className = "vp-agent-test-status is-testing";
          testStatusEl.setText("探测中…");
          try {
            const res = await this.plugin.aiProvider.testConnection(agent.id);
            if (res.ok) {
              testStatusEl.className = "vp-agent-test-status is-ok vp-num";
              testStatusEl.setText(`连通 ${res.latencyMs}ms`);
            } else {
              testStatusEl.className = "vp-agent-test-status is-err";
              testStatusEl.setText(res.error ? res.error.slice(0, 42) : "连接失败");
            }
          } catch (err) {
            testStatusEl.className = "vp-agent-test-status is-err";
            testStatusEl.setText(String(err).slice(0, 42));
          } finally {
            testOneBtn.disabled = false;
          }
        }));
      } else if (agent.installCmd) {
        const copyInstall = actions.createEl("button", {
          type: "button",
          cls: "vp-btn vp-btn-xs vp-btn-ghost",
          attr: { title: agent.installCmd },
        });
        const cIc = copyInstall.createSpan({ cls: "vp-svg-icon" });
        setIcon(cIc, "copy");
        copyInstall.createSpan({ text: "复制安装命令" });
        copyInstall.addEventListener("click", uiAction(async () => {
          await navigator.clipboard.writeText(agent.installCmd!);
          new Notice(`已复制安装命令：${agent.installCmd}`);
        }));
      } else {
        const cfgBtn = actions.createEl("button", {
          type: "button",
          text: "去配置",
          cls: "vp-btn vp-btn-xs vp-btn-ghost",
        });
        cfgBtn.addEventListener("click", uiAction(() => this.activateDetectedAgent(agent)));
      }
    }
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("vp-settings-root");

    const s = this.plugin.settings;
    const enabledModules = [
      s.modules.readingRail,
      s.modules.newTabLauncher,
      s.modules.pixelFooter !== false,
      s.modules.zenOnFocus,
    ].filter(Boolean).length;

    const aiConfigured = this.plugin.aiProvider.isConfigured();
    const aiDisplayLabel = this.plugin.aiProvider.getActiveDisplayLabel();
    const asrLabel = s.asr.engine === "whisper-api" ? "Whisper API" : "Web Speech";

    const styleLabels: Record<VisualStyleId, string> = {
      "mist-azure": "清透云蓝",
      "warm-paper": "暖纸肌理",
      "pastel-aurora": "柔光极光",
      "midnight-indigo": "深空星夜",
    };
    const activeVisualStyle: VisualStyleId = s.readingTheme.visualStyle ?? "mist-azure";

    // Crisp settings overview banner
    const hero = containerEl.createDiv({ cls: "vp-settings-hero" });
    const heroMain = hero.createDiv({ cls: "vp-settings-hero-main" });
    const heroIc = heroMain.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(heroIc, "compass");
    const heroTx = heroMain.createDiv();
    const heroHeading = new Setting(heroTx)
      .setName("VaultPilot 2.0 工作台与全局美化配置")
      .setHeading()
      .setClass("vp-settings-heading");
    heroHeading.nameEl.addClass("vp-settings-hero-title");
    heroTx.createDiv({
      text: "按模块精细掌控多 Agent AI 接入、画风皮肤、全局 Obsidian 界面美化、语音小窗与凭证护栏",
      cls: "vp-settings-hero-sub",
    });

    const pills = hero.createDiv({ cls: "vp-settings-hero-pills" });
    pills.createSpan({ text: `扩展模块 ${enabledModules}/4`, cls: "vp-badge vp-badge-accent vp-num" });
    pills.createSpan({
      text: `画风 · ${styleLabels[activeVisualStyle]}`,
      cls: "vp-badge vp-badge-accent",
    });
    pills.createSpan({
      text: s.readingTheme.chromeTheme ? "全局界面美化已开启" : "全局界面美化已关闭",
      cls: s.readingTheme.chromeTheme ? "vp-badge vp-badge-accent" : "vp-badge",
    });
    const isMac = Platform.isMacOS;
    const glassLabels: Record<GlassMode, string> = {
      off: "纯净实色",
      "wallpaper-glass": "壁纸磨砂",
      "window-mica": isMac ? "macOS 柔和玻璃" : "Win11 Mica",
      "window-acrylic": isMac ? "macOS 通透玻璃" : "Win11 亚克力",
    };
    const activeGlassMode: GlassMode = s.readingTheme.glassMode ?? "wallpaper-glass";
    pills.createSpan({
      text: `材质 · ${glassLabels[activeGlassMode]}`,
      cls: activeGlassMode !== "off" ? "vp-badge vp-badge-accent" : "vp-badge",
    });
    pills.createSpan({
      text: `AI · ${aiDisplayLabel}`,
      cls: aiConfigured ? "vp-badge vp-badge-accent" : "vp-badge vp-badge-warn",
    });
    pills.createSpan({ text: `ASR · ${asrLabel}`, cls: "vp-badge" });

    // =========================================================================
    // 1. AI 引擎与 Agent 接入中心
    // =========================================================================
    const aiBody = this.createSectionCard(
      containerEl,
      "sparkles",
      "AI 引擎与 Agent 接入中心",
      "自动扫描本机 CLI Agent、Ollama 与云端模型，支持一键切换、故障回退与脱敏保护",
      aiConfigured ? `${aiDisplayLabel} · 就绪` : aiDisplayLabel,
      aiConfigured ? "accent" : "warn"
    );

    const detectContainer = aiBody.createDiv({ cls: "vp-agent-center" });
    this.renderAgentDetectionCenter(detectContainer);

    new Setting(aiBody)
      .setName("主力 AI 后端 / Agent")
      .setDesc("支持 Claude Code / Pi / Codex / ZCode / OpenCode / Gemini CLI、本地 Ollama 与主流云端 API")
      .addDropdown((d) => {
        for (const opt of ALL_BACKEND_OPTIONS) {
          d.addOption(opt.id, opt.label);
        }
        d.setValue(s.ai.backend).onChange(uiAction(async (val) => {
          s.ai.backend = val as AIBackendType;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
          this.display();
        }));
      });

    // Backend-specific configuration fields
    if (s.ai.backend === "claude-cli") {
      new Setting(aiBody)
        .setName("Claude Code CLI 路径")
        .setDesc("本机 claude 可执行文件路径（留空则自动从 PATH 探测）")
        .addText((t) =>
          t
            .setPlaceholder("claude 或 E:\\volta\\bin\\claude.cmd")
            .setValue(s.ai.claudeCliPath)
            .onChange(uiAction(async (val) => {
              s.ai.claudeCliPath = val.trim();
              await this.plugin.saveSettings();
            }))
        );
    } else if (s.ai.backend === "pi-cli") {
      new Setting(aiBody)
        .setName("Pi CLI 可执行路径")
        .setDesc("本机 pi（@mariozechner/pi-coding-agent）可执行文件路径（留空自动探测）")
        .addText((t) =>
          t
            .setPlaceholder("pi 或 E:\\volta\\bin\\pi.cmd")
            .setValue(s.ai.piCliPath ?? "pi")
            .onChange(uiAction(async (val) => {
              s.ai.piCliPath = val.trim();
              await this.plugin.saveSettings();
            }))
        );

      new Setting(aiBody)
        .setName("指定模型（可选）")
        .setDesc("透传给 pi --model 参数；留空则自动沿用 pi 默认模型与路由配置")
        .addText((t) =>
          t
            .setPlaceholder("留空使用 pi 默认配置，如 deepseek/deepseek-chat")
            .setValue(s.ai.piCliModel ?? "")
            .onChange(uiAction(async (val) => {
              s.ai.piCliModel = val.trim();
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            }))
        );
    } else if (s.ai.backend === "codex-cli") {
      new Setting(aiBody)
        .setName("Codex CLI 路径")
        .setDesc("本机 codex 可执行文件路径（留空自动探测）")
        .addText((t) =>
          t
            .setPlaceholder("codex")
            .setValue(s.ai.codexCliPath ?? "")
            .onChange(uiAction(async (val) => {
              s.ai.codexCliPath = val.trim();
              await this.plugin.saveSettings();
            }))
        );
    } else if (s.ai.backend === "zcode-cli") {
      new Setting(aiBody)
        .setName("ZCode CLI 路径")
        .setDesc("本机 zcode 可执行文件路径（留空自动探测）")
        .addText((t) =>
          t
            .setPlaceholder("zcode")
            .setValue(s.ai.zcodeCliPath ?? "")
            .onChange(uiAction(async (val) => {
              s.ai.zcodeCliPath = val.trim();
              await this.plugin.saveSettings();
            }))
        );
    } else if (s.ai.backend === "opencode-cli") {
      new Setting(aiBody)
        .setName("OpenCode CLI 路径")
        .setDesc("本机 opencode 可执行文件路径（留空自动探测）")
        .addText((t) =>
          t
            .setPlaceholder("opencode")
            .setValue(s.ai.opencodeCliPath ?? "")
            .onChange(uiAction(async (val) => {
              s.ai.opencodeCliPath = val.trim();
              await this.plugin.saveSettings();
            }))
        );
    } else if (s.ai.backend === "gemini-cli") {
      new Setting(aiBody)
        .setName("Gemini CLI 路径")
        .setDesc("本机 gemini 可执行文件路径（留空自动探测）")
        .addText((t) =>
          t
            .setPlaceholder("gemini")
            .setValue(s.ai.geminiCliPath ?? "")
            .onChange(uiAction(async (val) => {
              s.ai.geminiCliPath = val.trim();
              await this.plugin.saveSettings();
            }))
        );
    } else if (s.ai.backend === "custom-cli") {
      new Setting(aiBody)
        .setName("自定义 CLI 命令")
        .setDesc("可执行程序名称或绝对路径")
        .addText((t) =>
          t
            .setPlaceholder("例如 my-agent 或 C:\\tools\\agent.exe")
            .setValue(s.ai.customCliCommand ?? "")
            .onChange(uiAction(async (val) => {
              s.ai.customCliCommand = val.trim();
              await this.plugin.saveSettings();
            }))
        );

      new Setting(aiBody)
        .setName("自定义 CLI 参数模板")
        .setDesc("支持 {{prompt}} 占位符；若省略则通过 stdin 传入完整提示词")
        .addText((t) =>
          t
            .setPlaceholder("-p {{prompt}}")
            .setValue(s.ai.customCliArgs ?? "-p")
            .onChange(uiAction(async (val) => {
              s.ai.customCliArgs = val;
              await this.plugin.saveSettings();
            }))
        );
    } else if (s.ai.backend === "ollama") {
      new Setting(aiBody)
        .setName("Ollama 服务地址")
        .setDesc("本地 Ollama HTTP 服务根地址，默认 http://127.0.0.1:11434")
        .addText((t) =>
          t
            .setPlaceholder("http://127.0.0.1:11434")
            .setValue(s.ai.ollamaBaseUrl || "http://127.0.0.1:11434")
            .onChange(uiAction(async (val) => {
              s.ai.ollamaBaseUrl = val.trim() || "http://127.0.0.1:11434";
              await this.plugin.saveSettings();
            }))
        );

      const ollamaDetected = this.plugin.agentDetector
        .getCachedResults()
        .find((a) => a.id === "ollama");
      const detectedModels = ollamaDetected?.models ?? [];

      if (detectedModels.length > 0) {
        new Setting(aiBody)
          .setName("选择已安装的本地模型")
          .setDesc("来自本机 Ollama /api/tags 实时探测列表")
          .addDropdown((d) => {
            const list = Array.from(new Set([s.ai.ollamaModel, ...detectedModels].filter(Boolean)));
            for (const m of list) d.addOption(m, m);
            d.setValue(s.ai.ollamaModel || detectedModels[0]).onChange(uiAction(async (val) => {
              s.ai.ollamaModel = val;
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            }));
          });
      }

      new Setting(aiBody)
        .setName("Ollama 模型名称")
        .setDesc("也可手动指定任意已拉取的模型标签（如 qwen2.5:7b / deepseek-r1:8b）")
        .addText((t) =>
          t
            .setPlaceholder("qwen2.5:7b")
            .setValue(s.ai.ollamaModel ?? "")
            .onChange(uiAction(async (val) => {
              s.ai.ollamaModel = val.trim();
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            }))
        );
    } else if (s.ai.backend === "openai-compatible") {
      const presetBlock = aiBody.createDiv({ cls: "vp-ai-presets-block" });
      const presetLabelRow = presetBlock.createDiv({ cls: "vp-ai-presets-head" });
      presetLabelRow.createSpan({ text: "一键填充云端 API 服务商预设", cls: "vp-field-label" });
      presetLabelRow.createSpan({ text: "点击自动填入 Base URL 与默认模型", cls: "vp-meta" });

      const presetRow = presetBlock.createDiv({ cls: "vp-ai-presets-wrap" });
      const currentBase = s.ai.openaiBaseUrl.replace(/\/+$/, "");
      for (const preset of AI_PROVIDER_PRESETS) {
        const isCurrent = currentBase === preset.baseUrl.replace(/\/+$/, "");
        const pill = presetRow.createEl("button", {
          type: "button",
          cls: `vp-ai-preset-pill ${isCurrent ? "is-active" : ""}`,
          attr: { title: `${preset.baseUrl} · ${preset.defaultModel}` },
        });
        pill.createSpan({ text: preset.label });
        pill.addEventListener("click", uiAction(async () => {
          s.ai.openaiBaseUrl = preset.baseUrl;
          s.ai.openaiModel = preset.defaultModel;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
          new Notice(`已应用预设：${preset.label}（${preset.defaultModel}）`);
          this.display();
        }));
      }

      new Setting(aiBody)
        .setName("API Base URL")
        .setDesc("兼容 OpenAI Chat Completions 协议的接口地址")
        .addText((t) =>
          t
            .setPlaceholder("https://api.deepseek.com/v1")
            .setValue(s.ai.openaiBaseUrl)
            .onChange(uiAction(async (val) => {
              s.ai.openaiBaseUrl = val.trim();
              await this.plugin.saveSettings();
            }))
        );

      this.addSecretKeySetting(
        aiBody,
        "API Key",
        "仅保存在本地插件配置中；本地兼容服务可留空或填占位字符",
        "sk-...",
        s.ai.openaiApiKey,
        async (val) => {
          s.ai.openaiApiKey = val;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
        }
      );

      new Setting(aiBody)
        .setName("模型名称")
        .setDesc("例如 deepseek-chat / gpt-4o-mini / moonshot-v1-8k / qwen-plus")
        .addText((t) =>
          t
            .setPlaceholder("deepseek-chat")
            .setValue(s.ai.openaiModel)
            .onChange(uiAction(async (val) => {
              s.ai.openaiModel = val.trim();
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            }))
        );
    } else if (s.ai.backend === "anthropic") {
      new Setting(aiBody)
        .setName("Anthropic Base URL")
        .setDesc("默认 https://api.anthropic.com，支持兼容中转地址")
        .addText((t) =>
          t
            .setPlaceholder("https://api.anthropic.com")
            .setValue(s.ai.anthropicBaseUrl)
            .onChange(uiAction(async (val) => {
              s.ai.anthropicBaseUrl = val.trim();
              await this.plugin.saveSettings();
            }))
        );

      this.addSecretKeySetting(
        aiBody,
        "Anthropic API Key",
        "仅保存在本地插件配置中，不会明文输出到日志",
        "sk-ant-...",
        s.ai.anthropicApiKey,
        async (val) => {
          s.ai.anthropicApiKey = val;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
        }
      );

      new Setting(aiBody)
        .setName("Claude 模型名称")
        .setDesc("例如 claude-3-5-sonnet-latest / claude-3-7-sonnet-latest")
        .addText((t) =>
          t
            .setPlaceholder("claude-3-5-sonnet-latest")
            .setValue(s.ai.anthropicModel)
            .onChange(uiAction(async (val) => {
              s.ai.anthropicModel = val.trim();
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            }))
        );
    } else if (s.ai.backend === "gemini") {
      new Setting(aiBody)
        .setName("Gemini Base URL")
        .setDesc("默认 https://generativelanguage.googleapis.com/v1beta")
        .addText((t) =>
          t
            .setPlaceholder("https://generativelanguage.googleapis.com/v1beta")
            .setValue(s.ai.geminiBaseUrl)
            .onChange(uiAction(async (val) => {
              s.ai.geminiBaseUrl = val.trim();
              await this.plugin.saveSettings();
            }))
        );

      this.addSecretKeySetting(
        aiBody,
        "Gemini API Key",
        "仅保存在本地插件配置中，不会明文输出到日志",
        "AIza...",
        s.ai.geminiApiKey,
        async (val) => {
          s.ai.geminiApiKey = val;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
        }
      );

      new Setting(aiBody)
        .setName("Gemini 模型名称")
        .setDesc("例如 gemini-2.5-flash / gemini-2.5-pro")
        .addText((t) =>
          t
            .setPlaceholder("gemini-2.5-flash")
            .setValue(s.ai.geminiModel)
            .onChange(uiAction(async (val) => {
              s.ai.geminiModel = val.trim();
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            }))
        );
    }

    if (s.ai.backend !== "heuristic-only") {
      new Setting(aiBody)
        .setName("主引擎失败自动回退（Fallback）")
        .setDesc("当主引擎网络波动、超时或额度耗尽时，自动无感切换到备用引擎")
        .addDropdown((d) => {
          d.addOption("heuristic-only", "不自动回退（仅提示错误）");
          for (const opt of ALL_BACKEND_OPTIONS) {
            if (opt.id !== "heuristic-only") d.addOption(opt.id, opt.label);
          }
          d.setValue(s.ai.fallbackBackend ?? "heuristic-only").onChange(uiAction(async (val) => {
            s.ai.fallbackBackend = val as AIBackendType;
            await this.plugin.saveSettings();
          }));
        });

      new Setting(aiBody)
        .setName("以 Vault 根目录运行 CLI（自动读取 AGENTS.md）")
        .setDesc("启动本地 CLI Agent 时自动将工作目录设为当前知识库根目录，使其遵循 AGENTS.md 护栏")
        .addToggle((t) =>
          t.setValue(s.ai.passVaultCwd ?? true).onChange(uiAction(async (val) => {
            s.ai.passVaultCwd = val;
            await this.plugin.saveSettings();
          }))
        );

      const tempSetting = new Setting(aiBody)
        .setName("采样温度（Temperature）")
        .setDesc(`当前：${(s.ai.temperature ?? 0.3).toFixed(2)}（越低越稳定精准，越高越具创造性）`)
        .addSlider((sl) =>
          sl
            .setLimits(0, 1, 0.05)
            .setValue(s.ai.temperature ?? 0.3)
            .setDynamicTooltip()
            .onChange(uiAction(async (val) => {
              s.ai.temperature = Number(val.toFixed(2));
              tempSetting.setDesc(
                `当前：${s.ai.temperature.toFixed(2)}（越低越稳定精准，越高越具创造性）`
              );
              await this.plugin.saveSettings();
            }))
        );

      new Setting(aiBody)
        .setName("单次上下文字符上限")
        .setDesc("控制附带笔记与项目上下文的最大字符数，平衡理解深度与响应速度")
        .addText((t) =>
          t
            .setPlaceholder("24000")
            .setValue(String(s.ai.maxContextChars || 24000))
            .onChange(uiAction(async (val) => {
              const n = parseInt(val, 10);
              if (!isNaN(n) && n >= 2000) {
                s.ai.maxContextChars = n;
                await this.plugin.saveSettings();
              }
            }))
        );

      new Setting(aiBody)
        .setName("自定义系统提示词（System Prompt）")
        .setDesc("可选：设定 AI 副驾驶的回答风格、角色定位或输出格式约定")
        .addTextArea((t) =>
          t
            .setPlaceholder("例如：请始终使用简洁中文回答，引用库内笔记时使用 [[双链]] 格式…")
            .setValue(s.ai.systemPrompt ?? "")
            .onChange(uiAction(async (val) => {
              s.ai.systemPrompt = val;
              await this.plugin.saveSettings();
            }))
        );
    }

    new Setting(aiBody)
      .setName("Secret Guard AI 脱敏护栏（出站防火墙 · 推荐开启）")
      .setDesc("自动拦截账号/密码/密钥/2FA链接/私钥等敏感文件与聊天内容，严禁将任何凭证发送给外部或本地 AI")
      .addToggle((t) =>
        t.setValue(s.ai.redactSecrets ?? true).onChange(uiAction(async (val) => {
          s.ai.redactSecrets = val;
          await this.plugin.saveSettings();
        }))
      );

    // Live connection test bar
    const testRow = aiBody.createDiv({ cls: "vp-ai-test-row" });
    const testActions = testRow.createDiv({ cls: "vp-modal-actions" });

    const testBtn = testActions.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-primary",
    });
    const testIc = testBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(testIc, "plug-zap");
    const testBtnLabel = testBtn.createSpan({ text: "测试当前引擎连接" });

    const openCopilotBtn = testActions.createEl("button", {
      type: "button",
      cls: "vp-btn",
    });
    const copIc = openCopilotBtn.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(copIc, "sparkles");
    openCopilotBtn.createSpan({ text: "打开 AI 副驾驶" });
    openCopilotBtn.addEventListener("click", () => {
      uiAction(() => this.plugin.openAICopilot({ attachActiveNote: true }))();
    });

    const testResultEl = testRow.createDiv({ cls: "vp-ai-test-result" });
    testResultEl.createSpan({
      text: aiConfigured
        ? `当前引擎：${aiDisplayLabel}，点击「测试当前引擎连接」验证可用性与延迟`
        : "请先完成上方接口或 Agent 配置，再测试连接",
      cls: "vp-meta",
    });

    testBtn.addEventListener("click", uiAction(async () => {
      testBtn.disabled = true;
      testBtnLabel.setText("测试中…");
      testResultEl.empty();
      testResultEl.className = "vp-ai-test-result is-testing";
      const sp = testResultEl.createSpan({ cls: "vp-svg-icon vp-spin vp-accent-icon" });
      setIcon(sp, "loader-2");
      testResultEl.createSpan({ text: "正在发送连通性探针请求…" });

      try {
        const res = await this.plugin.aiProvider.testConnection();
        testResultEl.empty();
        if (res.ok) {
          testResultEl.className = "vp-ai-test-result is-ok";
          const okIc = testResultEl.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
          setIcon(okIc, "check-circle-2");
          testResultEl.createSpan({
            text: `连接成功 · ${res.latencyMs}ms · ${res.model}${
              res.preview ? `（${res.preview.slice(0, 48)}）` : ""
            }`,
            cls: "vp-num",
          });
        } else {
          testResultEl.className = "vp-ai-test-result is-err";
          const errIc = testResultEl.createSpan({ cls: "vp-svg-icon" });
          setIcon(errIc, "alert-circle");
          testResultEl.createSpan({
            text: `连接失败（${res.latencyMs}ms）：${res.error || "请检查路径、接口地址或 API Key"}`,
          });
        }
      } catch (err) {
        testResultEl.empty();
        testResultEl.className = "vp-ai-test-result is-err";
        const errIc = testResultEl.createSpan({ cls: "vp-svg-icon" });
        setIcon(errIc, "alert-circle");
        testResultEl.createSpan({ text: `测试异常：${String(err)}` });
      } finally {
        testBtn.disabled = false;
        testBtnLabel.setText("测试当前引擎连接");
      }
    }));

    // =========================================================================
    // 2. 主题外观、Hero 头图与背景壁纸工作室
    // =========================================================================
    const widthLabels: Record<ReadingWidthPreset, string> = {
      comfortable: "精读 (800px)",
      wide: "宽幅 (1080px)",
      full: "全宽 (100%)",
    };
    const readBody = this.createSectionCard(
      containerEl,
      "palette",
      "主题外观、Hero 封面与全局背景",
      "一站式定制主题套装、强调色、圆角与层次感、可视化 Hero 头图画廊、自定义全局壁纸与正文阅读排版",
      s.readingTheme.chromeTheme
        ? `全局美化 · ${widthLabels[s.readingTheme.width]}`
        : s.readingTheme.enabled
        ? `仅阅读排版 · ${widthLabels[s.readingTheme.width]}`
        : "已关闭",
      s.readingTheme.chromeTheme || s.readingTheme.enabled ? "accent" : "neutral"
    );

    // 2A. 一键场景主题套装
    const recipeHead = readBody.createDiv({ cls: "vp-theme-subhead-row" });
    recipeHead.createSpan({ text: "一键场景主题套装", cls: "vp-theme-subhead" });
    const resetThemeBtn = recipeHead.createEl("button", {
      type: "button",
      text: "恢复默认主题",
      cls: "vp-btn vp-btn-xs",
    });
    resetThemeBtn.addEventListener("click", uiAction(async () => {
      await this.plugin.resetThemeToDefaults();
      this.display();
    }));

    const recipeGrid = readBody.createDiv({ cls: "vp-theme-recipe-grid" });
    for (const rec of THEME_RECIPES) {
      const card = recipeGrid.createEl("button", {
        type: "button",
        cls: "vp-theme-recipe-card",
      });
      const swatch = card.createDiv({ cls: "vp-theme-recipe-swatch" });
      swatch.style.background = rec.previewGradient;
      const meta = card.createDiv({ cls: "vp-theme-recipe-meta" });
      meta.createDiv({ text: rec.label, cls: "vp-theme-recipe-title" });
      meta.createDiv({ text: rec.desc, cls: "vp-theme-recipe-desc" });
      card.addEventListener("click", uiAction(async () => {
        await this.plugin.applyThemeRecipe(rec.id);
        this.display();
      }));
    }

    // 2B. 画风、强调色、圆角与层次深度
    new Setting(readBody)
      .setName("界面画风与色彩细节")
      .setHeading()
      .setClass("vp-settings-heading vp-wxlink-settings-subhead");

    new Setting(readBody)
      .setName("画风皮肤（Visual Style）")
      .setDesc("切换工作台与全局磨砂材质的整体色彩氛围与纸纹质感")
      .addDropdown((d) =>
        d
          .addOption("mist-azure", "清透云蓝（Mist Azure · 默认推荐）")
          .addOption("warm-paper", "暖纸肌理（Warm Paper）")
          .addOption("pastel-aurora", "柔光极光（Pastel Aurora）")
          .addOption("midnight-indigo", "深空星夜（Midnight Indigo）")
          .setValue(activeVisualStyle)
          .onChange(uiAction(async (val) => {
            await this.plugin.setVisualStyle(val as VisualStyleId);
            this.display();
          }))
      );

    new Setting(readBody)
      .setName("主强调色（Accent Color）")
      .setDesc("控制按钮、高亮标签、标题装饰、引用竖线、勾选框与链接的配色风格")
      .addDropdown((d) => {
        for (const item of ACCENT_PRESET_PALETTE) {
          d.addOption(item.id, `${item.label}（${item.hint}）`);
        }
        return d.setValue(s.readingTheme.accent ?? "indigo").onChange(uiAction(async (val) => {
          s.readingTheme.accent = val as ReadingAccentPreset;
          await this.plugin.saveSettings();
          this.plugin.applyReadingTheme();
          this.plugin.refreshOpenViews();
          this.display();
        }));
      });

    if (s.readingTheme.accent === "custom") {
      new Setting(readBody)
        .setName("自定义强调色值")
        .setDesc("支持拾色器或直接输入十六进制色值（例如 #5264d8）")
        .addColorPicker((cp) =>
          cp.setValue(s.readingTheme.customAccentColor || "#5264d8").onChange(uiAction(async (val) => {
            s.readingTheme.customAccentColor = val;
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
            this.plugin.refreshOpenViews();
          }))
        )
        .addText((t) =>
          t
            .setPlaceholder("#5264d8")
            .setValue(s.readingTheme.customAccentColor || "#5264d8")
            .onChange(uiAction(async (val) => {
              const trimmed = val.trim();
              if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) {
                s.readingTheme.customAccentColor = trimmed;
                await this.plugin.saveSettings();
                this.plugin.applyReadingTheme();
                this.plugin.refreshOpenViews();
              }
            }))
        );
    }

    new Setting(readBody)
      .setName("界面圆角风格")
      .setDesc("调节工作台卡片、按钮与面板的边角弧度")
      .addDropdown((d) =>
        d
          .addOption("sharp", "利落棱角（Sharp · 6px）")
          .addOption("rounded", "优雅圆角（Rounded · 默认）")
          .addOption("soft", "柔和润角（Soft · 22px）")
          .setValue(s.readingTheme.cornerStyle ?? "rounded")
          .onChange(uiAction(async (val) => {
            s.readingTheme.cornerStyle = val as CornerStylePreset;
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
          }))
      );

    new Setting(readBody)
      .setName("卡片表面层次感")
      .setDesc("控制卡片阴影与外框边框的立体程度")
      .addDropdown((d) =>
        d
          .addOption("flat", "极简扁平（Flat · 细边框无投影）")
          .addOption("balanced", "双壳微光（Balanced · 默认推荐）")
          .addOption("elevated", "立体浮雕（Elevated · 更强纵深）")
          .setValue(s.readingTheme.surfaceDepth ?? "balanced")
          .onChange(uiAction(async (val) => {
            s.readingTheme.surfaceDepth = val as SurfaceDepthPreset;
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
          }))
      );

    new Setting(readBody)
      .setName("全局 Obsidian 界面美化（Chrome Theme）")
      .setDesc("美化标签页胶囊、文件树层级引导线、侧边栏、状态栏、命令面板、滚动条与属性卡片（Windows 零残影安全）")
      .addToggle((t) =>
        t.setValue(s.readingTheme.chromeTheme ?? true).onChange(uiAction(async (val) => {
          s.readingTheme.chromeTheme = val;
          await this.plugin.saveSettings();
          this.plugin.applyReadingTheme();
          this.display();
        }))
      );

    // 2C. 封面与背景配图（Hero 与全局壁纸共用）
    new Setting(readBody)
      .setName("封面与背景配图")
      .setHeading()
      .setClass("vp-settings-heading vp-wxlink-settings-subhead");

    new Setting(readBody)
      .setName("工作台头图模式（Hero Mode）")
      .setDesc("极简顶栏适合全屏背景图；像素灯塔会在顶部无缝铺展插画；配图画廊则作为顶部横幅。")
      .addDropdown((d) =>
        d
          .addOption("minimal", "极简顶栏（无头图 · 推荐搭配背景图）")
          .addOption("pixel", "像素灯塔（Crisp Pixel）")
          .addOption("photo", "配图画廊（顶部横幅）")
          .setValue(s.readingTheme.heroMode ?? "pixel")
          .onChange(uiAction(async (val) => {
            await this.plugin.setHeroMode(val as HeroMode);
            this.display();
          }))
      );

    // Visual Hero Gallery Grid (shared image for both Hero and global background)
    const heroGalleryWrap = readBody.createDiv({ cls: "vp-hero-gallery-wrap" });
    if (s.readingTheme.glassMode === "window-mica" || s.readingTheme.glassMode === "window-acrylic") {
      const backdropHint = heroGalleryWrap.createDiv({ cls: "vp-glass-status-note is-warn" });
      const hintIc = backdropHint.createSpan({ cls: "vp-svg-icon" });
      setIcon(hintIc, "info");
      backdropHint.createSpan({
        text: "当前全局磨砂模式为桌面原生透底，所选配图仅作工作台封面；如需将配图作为全局背景，请将下方「全局磨砂模式」切换为「壁纸磨砂玻璃」。",
      });
    }
    const heroGalleryBar = heroGalleryWrap.createDiv({ cls: "vp-theme-subhead-row" });
    heroGalleryBar.createSpan({
      text: "封面与背景画廊（点击即刻同步应用）",
      cls: "vp-meta",
    });
    const heroPickerActions = heroGalleryBar.createDiv({ cls: "vp-inline-btn-group" });

    const applyPickedHero = async (path: string): Promise<void> => {
      s.heroAutoByTime = false;
      s.bannerImagePath = path;
      if (s.readingTheme.glassMode === "wallpaper-glass") {
        s.readingTheme.glassBackdrop = "hero";
        if (s.readingTheme.heroMode === "photo") {
          s.readingTheme.heroMode = "minimal";
        }
      } else {
        s.readingTheme.heroMode = "photo";
      }
      await this.plugin.saveSettings();
      this.plugin.applyReadingTheme();
      this.plugin.refreshOpenViews();
      this.display();
    };

    const heroModalBtn = heroPickerActions.createEl("button", {
      type: "button",
      text: "从全库选图",
      cls: "vp-btn vp-btn-xs",
    });
    heroModalBtn.addEventListener("click", () => {
      new VaultImagePickerModal(this.plugin, {
        title: "选择或导入封面与背景图片",
        kind: "hero",
        currentPath: s.bannerImagePath,
        onSelect: applyPickedHero,
      }).open();
    });

    const heroFileInput = heroPickerActions.createEl("input", {
      type: "file",
      attr: { accept: "image/*" },
      cls: "vp-hidden-file-input",
    });
    const heroUploadBtn = heroPickerActions.createEl("button", {
      type: "button",
      text: "从电脑导入图片",
      cls: "vp-btn vp-btn-xs vp-btn-primary",
    });
    heroUploadBtn.addEventListener("click", () => heroFileInput.click());
    heroFileInput.addEventListener("change", uiAction(async () => {
      const picked = heroFileInput.files?.[0];
      if (!picked) return;
      const savedPath = await this.plugin.importLocalImageToVault(picked, "hero");
      if (savedPath) {
        await applyPickedHero(savedPath);
      }
    }));

    const heroGalleryGrid = heroGalleryWrap.createDiv({ cls: "vp-hero-gallery-grid" });
    const seenHeroPaths = new Set<string>();
    const heroCandidates: { label: string; path: string; url: string }[] = [];
    for (const preset of s.heroPresets) {
      const url = getBuiltInArtwork(preset.path)?.previewUrl ?? this.plugin.resolveImageResourceUrl(preset.path);
      if (url && !seenHeroPaths.has(preset.path)) {
        seenHeroPaths.add(preset.path);
        heroCandidates.push({ label: preset.label, path: preset.path, url });
      }
    }
    const legacyLowResPaths = new Set([
      "附件/home-dashboard-hero.jpg",
      "附件/hero-golden-coast.jpg",
      "附件/hero-misty-bamboo.jpg",
      "附件/hero-starlit-night.jpg",
    ]);
    const imgExts = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif"]);
    for (const f of this.app.vault.getFiles()) {
      if (
        f.path.startsWith("附件/") &&
        imgExts.has(f.extension.toLowerCase()) &&
        /^hero[-_]/i.test(f.basename) &&
        !legacyLowResPaths.has(f.path) &&
        !seenHeroPaths.has(f.path)
      ) {
        seenHeroPaths.add(f.path);
        const url = this.plugin.resolveImageResourceUrl(f.path);
        if (url) {
          heroCandidates.push({
            label: f.basename.replace(/^hero[-_]/i, ""),
            path: f.path,
            url,
          });
        }
      }
    }
    if (s.bannerImagePath && !seenHeroPaths.has(s.bannerImagePath)) {
      const customUrl = this.plugin.resolveImageResourceUrl(s.bannerImagePath);
      if (customUrl) {
        heroCandidates.unshift({
          label: "当前自定义",
          path: s.bannerImagePath,
          url: customUrl,
        });
      }
    }

    for (const item of heroCandidates) {
      const active = s.bannerImagePath === item.path;
      const card = heroGalleryGrid.createEl("button", {
        type: "button",
        cls: `vp-hero-thumb-card ${active ? "is-active" : ""}`,
      });
      const imgWrap = card.createDiv({ cls: "vp-hero-thumb-img" });
      imgWrap.createEl("img", { attr: { src: item.url, alt: item.label } });
      card.createDiv({ text: item.label, cls: "vp-hero-thumb-label" });
      card.addEventListener("click", uiAction(() => applyPickedHero(item.path)));
    }

    const builtInPresetLabel = getBuiltInArtwork(s.bannerImagePath)
      ? (s.heroPresets.find((preset) => preset.path === s.bannerImagePath)?.label ?? s.bannerImagePath)
      : null;

    new Setting(readBody)
      .setName("封面与背景图片路径或 URL")
      .setDesc("Hero 与全局背景共用此图片；支持库内相对路径或远程 https:// 图片链接")
      .addText((t) =>
        t
          .setPlaceholder(
            builtInPresetLabel
              ? `当前内置配图：${builtInPresetLabel}（输入库内路径或 https:// 可覆盖）`
              : DEFAULT_SETTINGS.bannerImagePath
          )
          .setValue(builtInPresetLabel ? "" : s.bannerImagePath)
          .onChange(uiAction(async (val) => {
            s.bannerImagePath = val.trim();
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
            this.plugin.refreshOpenViews();
          }))
      );

    new Setting(readBody)
      .setName("随时间自动切换封面（晨 / 午 / 暮 / 夜）")
      .setDesc("开启后按本地时段自动切换光影封面；手动切换封面会自动关闭此项")
      .addToggle((t) =>
        t.setValue(s.heroAutoByTime).onChange(uiAction(async (val) => {
          s.heroAutoByTime = val;
          await this.plugin.saveSettings();
          this.plugin.applyReadingTheme();
          this.plugin.refreshOpenViews();
        }))
      );

    if ((s.readingTheme.heroMode ?? "pixel") !== "minimal") {
      new Setting(readBody)
        .setName("Hero 头图高度")
        .setDesc("控制工作台顶部封面区的视觉高度")
        .addDropdown((d) =>
          d
            .addOption("compact", "紧凑（144px · 最大化首屏内容）")
            .addOption("standard", "标准（200px · 默认推荐）")
            .addOption("tall", "宽阔画幅（280px · 沉浸风景展示）")
            .setValue(s.readingTheme.heroHeight ?? "standard")
            .onChange(uiAction(async (val) => {
              s.readingTheme.heroHeight = val as HeroHeightPreset;
              s.heroCompact = val === "compact";
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            }))
        );
    }

    if ((s.readingTheme.heroMode ?? "pixel") === "photo") {
      new Setting(readBody)
        .setName("Hero 图片展开方式（Fit Mode）")
        .setDesc("控制封面图如何适配工作台宽度：推荐「宽幅铺满」电影感横幅或「原比例完整展开」")
        .addDropdown((d) =>
          d
            .addOption("cover", "宽幅铺满（推荐 · 电影宽屏横幅，可调纵向焦点）")
            .addOption("natural", "原比例完整展开（按原图比例铺开，上限 620px）")
            .addOption("contain-blur", "居中画框 · 羽化衬底（适合竖图或方图不裁切）")
            .setValue(s.readingTheme.heroFitMode ?? "cover")
            .onChange(uiAction(async (val) => {
              s.readingTheme.heroFitMode = val as HeroFitMode;
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
              this.display();
            }))
        );

      if ((s.readingTheme.heroFitMode ?? "cover") === "cover") {
        const focalY = s.readingTheme.heroFocalY ?? 38;
        const focalSetting = new Setting(readBody)
          .setName("Hero 图片纵向焦点")
          .setDesc(`当前：${focalY}%（0% 偏顶部天空，50% 居中，100% 偏底部地景）`)
          .addSlider((sl) =>
            sl
              .setLimits(0, 100, 2)
              .setValue(focalY)
              .setDynamicTooltip()
              .onChange(uiAction(async (val) => {
                s.readingTheme.heroFocalY = val;
                focalSetting.setDesc(`当前：${val}%（0% 偏顶部天空，50% 居中，100% 偏底部地景）`);
                await this.plugin.saveSettings();
                this.plugin.refreshOpenViews();
              }))
          );
      }

      const overlayPct = Math.round((s.readingTheme.heroOverlayOpacity ?? 0.18) * 100);
      const overlaySetting = new Setting(readBody)
        .setName("Hero 照片暗角遮罩浓度")
        .setDesc(`当前：${overlayPct}%（柔和暗角，突出封面画面层次）`)
        .addSlider((sl) =>
          sl
            .setLimits(0, 0.65, 0.02)
            .setValue(s.readingTheme.heroOverlayOpacity ?? 0.18)
            .setDynamicTooltip()
            .onChange(uiAction(async (val) => {
              const rounded = Number(val.toFixed(2));
              s.readingTheme.heroOverlayOpacity = rounded;
              overlaySetting.setDesc(
                `当前：${Math.round(rounded * 100)}%（柔和暗角，突出封面画面层次）`
              );
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            }))
        );
    }

    // 2D. 全局背景与磨砂质感
    new Setting(readBody)
      .setName("全局背景与磨砂质感")
      .setHeading()
      .setClass("vp-settings-heading vp-wxlink-settings-subhead");

    const currentGlassMode: GlassMode = s.readingTheme.glassMode ?? "wallpaper-glass";
    const glassDesc = isMac
      ? "开启全局磨砂质感；macOS 原生毛玻璃已启用零二次模糊优化，推荐使用「壁纸磨砂玻璃」或原生「Under-Window 通透玻璃」"
      : "开启全局半透磨砂玻璃质感；推荐使用「壁纸磨砂玻璃」，在 Windows 端零闪烁、零滚动残影";
    new Setting(readBody)
      .setName("全局磨砂模式")
      .setDesc(glassDesc)
      .addDropdown((d) =>
        d
          .addOption("off", "关闭（纯净实色）")
          .addOption("wallpaper-glass", "壁纸磨砂玻璃（推荐 · 全平台零闪烁）")
          .addOption(
            "window-mica",
            isMac
              ? "原生毛玻璃透底（macOS 柔和侧栏 · Sidebar）"
              : "实验性桌面透底（Win11 Mica 云母）"
          )
          .addOption(
            "window-acrylic",
            isMac
              ? "原生毛玻璃透底（macOS 通透玻璃 · Under-Window）"
              : "实验性桌面透底（Win11 Acrylic 亚克力）"
          )
          .setValue(currentGlassMode)
          .onChange(uiAction(async (val) => {
            s.readingTheme.glassMode = val as GlassMode;
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
            this.plugin.refreshOpenViews();
            this.display();
          }))
      );

    if (currentGlassMode === "window-mica" || currentGlassMode === "window-acrylic") {
      const status = this.plugin.lastWindowGlassStatus;
      const statusNote = readBody.createDiv({
        cls: `vp-glass-status-note ${status?.supported ? "is-ok" : "is-warn"}`,
      });
      const stIc = statusNote.createSpan({ cls: "vp-svg-icon" });
      setIcon(stIc, status?.supported ? "check-circle-2" : "alert-triangle");
      statusNote.createSpan({
        text:
          status?.message ||
          "已启用实验性桌面透底样式；如未看到桌面壁纸，可搭配 Mica For Everyone 或切换「壁纸磨砂玻璃」。",
      });
    }

    if (currentGlassMode === "wallpaper-glass") {
      const curBackdrop: GlassBackdropSource = s.readingTheme.glassBackdrop ?? "aurora";
      const bgImageEnabled = curBackdrop !== "aurora";
      new Setting(readBody)
        .setName("启用背景图片")
        .setDesc("开启后使用所选封面搭配的全局背景。关闭时使用柔和极光渐变，Hero 封面仍可单独显示。")
        .addToggle((t) =>
          t.setValue(bgImageEnabled).onChange(uiAction(async (val) => {
            s.readingTheme.glassBackdrop = val ? "hero" : "aurora";
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
            this.plugin.refreshOpenViews();
            this.display();
          }))
        );

      if (bgImageEnabled) {
        const wpBlurVal = s.readingTheme.wallpaperBlurPx ?? 6;
        const wpBlurSetting = new Setting(readBody)
          .setName("背景图片模糊度")
          .setDesc(`当前：${wpBlurVal}px（0px 为高清原图壁纸，4–10px 为柔和清晰壁纸，20px+ 为氛围晕染）`)
          .addSlider((sl) =>
            sl
              .setLimits(0, 40, 2)
              .setValue(wpBlurVal)
              .setDynamicTooltip()
              .onChange(uiAction(async (val) => {
                s.readingTheme.wallpaperBlurPx = val;
                wpBlurSetting.setDesc(
                  `当前：${val}px（0px 为高清原图壁纸，4–10px 为柔和清晰壁纸，20px+ 为氛围晕染）`
                );
                await this.plugin.saveSettings();
                this.plugin.applyReadingTheme();
              }))
          );

        const wpOpacityVal = s.readingTheme.wallpaperOpacity ?? 0.68;
        const wpOpacitySetting = new Setting(readBody)
          .setName("背景图片显色强度")
          .setDesc(`当前：${Math.round(wpOpacityVal * 100)}%（控制壁纸穿透底色的浓度）`)
          .addSlider((sl) =>
            sl
              .setLimits(0.15, 1.0, 0.05)
              .setValue(wpOpacityVal)
              .setDynamicTooltip()
              .onChange(uiAction(async (val) => {
                const rounded = Number(val.toFixed(2));
                s.readingTheme.wallpaperOpacity = rounded;
                wpOpacitySetting.setDesc(
                  `当前：${Math.round(rounded * 100)}%（控制壁纸穿透底色的浓度）`
                );
                await this.plugin.saveSettings();
                this.plugin.applyReadingTheme();
              }))
          );

        const wpBrightVal = s.readingTheme.wallpaperBrightness ?? 1.0;
        const wpBrightSetting = new Setting(readBody)
          .setName("背景图片明暗度")
          .setDesc(`当前：${Math.round(wpBrightVal * 100)}%（深色模式下调低可防刺眼）`)
          .addSlider((sl) =>
            sl
              .setLimits(0.4, 1.35, 0.05)
              .setValue(wpBrightVal)
              .setDynamicTooltip()
              .onChange(uiAction(async (val) => {
                const rounded = Number(val.toFixed(2));
                s.readingTheme.wallpaperBrightness = rounded;
                wpBrightSetting.setDesc(
                  `当前：${Math.round(rounded * 100)}%（深色模式下调低可防刺眼）`
                );
                await this.plugin.saveSettings();
                this.plugin.applyReadingTheme();
              }))
          );

        const wpSatVal = s.readingTheme.wallpaperSaturation ?? 1.18;
        const wpSatSetting = new Setting(readBody)
          .setName("背景图片饱和度")
          .setDesc(`当前：${Math.round(wpSatVal * 100)}%`)
          .addSlider((sl) =>
            sl
              .setLimits(0.6, 1.6, 0.05)
              .setValue(wpSatVal)
              .setDynamicTooltip()
              .onChange(uiAction(async (val) => {
                const rounded = Number(val.toFixed(2));
                s.readingTheme.wallpaperSaturation = rounded;
                wpSatSetting.setDesc(`当前：${Math.round(rounded * 100)}%`);
                await this.plugin.saveSettings();
                this.plugin.applyReadingTheme();
              }))
          );

        new Setting(readBody)
          .setName("背景构图锚点")
          .setDesc("当壁纸比例与窗口不一致时优先保留哪个区域")
          .addDropdown((d) =>
            d
              .addOption("center", "居中（Center）")
              .addOption("top", "靠上（Top）")
              .addOption("bottom", "靠下（Bottom）")
              .addOption("left", "靠左（Left）")
              .addOption("right", "靠右（Right）")
              .setValue(s.readingTheme.wallpaperPosition ?? "center")
              .onChange(uiAction(async (val) => {
                s.readingTheme.wallpaperPosition = val as WallpaperPositionPreset;
                await this.plugin.saveSettings();
                this.plugin.applyReadingTheme();
              }))
          );
      }
    }

    if (currentGlassMode !== "off") {
      const opacityVal = typeof s.readingTheme.glassOpacity === "number" ? s.readingTheme.glassOpacity : 0.78;
      const opacitySetting = new Setting(readBody)
        .setName("卡片/侧栏磨砂不透明度")
        .setDesc(`当前：${Math.round(opacityVal * 100)}%（越低越通透，越高文字越锐利）`)
        .addSlider((sl) =>
          sl
            .setLimits(0.55, 0.94, 0.01)
            .setValue(opacityVal)
            .setDynamicTooltip()
            .onChange(uiAction(async (val) => {
              const rounded = Number(val.toFixed(2));
              s.readingTheme.glassOpacity = rounded;
              opacitySetting.setDesc(`当前：${Math.round(rounded * 100)}%（越低越通透，越高文字越锐利）`);
              await this.plugin.saveSettings();
              this.plugin.applyReadingTheme();
            }))
        );

      const blurVal = typeof s.readingTheme.glassBlurPx === "number" ? s.readingTheme.glassBlurPx : 18;
      const blurSetting = new Setting(readBody)
        .setName("卡片毛玻璃模糊半径")
        .setDesc(`当前：${blurVal}px（控制前景玻璃面板的柔化程度）`)
        .addSlider((sl) =>
          sl
            .setLimits(6, 30, 2)
            .setValue(blurVal)
            .setDynamicTooltip()
            .onChange(uiAction(async (val) => {
              s.readingTheme.glassBlurPx = val;
              blurSetting.setDesc(`当前：${val}px（控制前景玻璃面板的柔化程度）`);
              await this.plugin.saveSettings();
              this.plugin.applyReadingTheme();
            }))
        );
    }

    // 2E. 正文阅读与工作台排版
    new Setting(readBody)
      .setName("正文阅读与布局排版")
      .setHeading()
      .setClass("vp-settings-heading vp-wxlink-settings-subhead");

    new Setting(readBody)
      .setName("启用全局阅读与实时预览排版增强（推荐）")
      .setDesc("暖纸阅读底色、杂志级标题层级、圆角相框插图、陶土行内代码、精致 Callout 与表格细节")
      .addToggle((t) =>
        t.setValue(s.readingTheme.enabled).onChange(uiAction(async (val) => {
          s.readingTheme.enabled = val;
          await this.plugin.saveSettings();
          this.plugin.applyReadingTheme();
          this.display();
        }))
      );

    new Setting(readBody)
      .setName("阅读字体风格")
      .setDesc("切换正文与标题的字体排版气质，立即生效于所有 Markdown 笔记")
      .addDropdown((d) =>
        d
          .addOption("sans", "现代无衬线（Inter / 思源黑体 · 推荐）")
          .addOption("serif", "优雅衬线（思源宋体 / Georgia）")
          .addOption("wenkai", "温暖书卷体（霞鹜文楷 / 楷体）")
          .setValue(s.readingTheme.fontPreset ?? "sans")
          .onChange(uiAction(async (val) => {
            s.readingTheme.fontPreset = val as ReadingFontPreset;
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
          }))
      );

    new Setting(readBody)
      .setName("顶部阅读进度细条（2px Top Progress Bar）")
      .setDesc("在当前 Markdown 笔记顶部边缘显示极细阅读进度线，随滚动丝滑推进")
      .addToggle((t) =>
        t.setValue(s.readingTheme.topProgressBar ?? true).onChange(uiAction(async (val) => {
          s.readingTheme.topProgressBar = val;
          await this.plugin.saveSettings();
          this.plugin.applyReadingTheme();
          this.plugin.syncRuntimeModules();
        }))
      );

    new Setting(readBody)
      .setName("显示笔记属性（Properties）")
      .setDesc("在 Markdown 笔记正文顶部显示或隐藏 Frontmatter 笔记属性卡片（不影响侧边栏属性面板）")
      .addToggle((t) =>
        t.setValue(s.readingTheme.showProperties ?? true).onChange(uiAction(async (val) => {
          s.readingTheme.showProperties = val;
          await this.plugin.saveSettings();
          this.plugin.applyReadingTheme();
        }))
      );

    new Setting(readBody)
      .setName("工作台布局宽度")
      .setDesc("适配 2K / 超宽屏显示器，决定知识脉冲、今日焦点与库治理中心的水平延展范围")
      .addDropdown((d) =>
        d
          .addOption("fluid", "宽屏满铺（推荐）")
          .addOption("wide", "宽松宽屏（1680px）")
          .addOption("centered", "居中专注（1180px）")
          .setValue(s.workbenchWidth ?? "fluid")
          .onChange(uiAction(async (val) => {
            s.workbenchWidth = val as WorkbenchWidthPreset;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          }))
      );

    new Setting(readBody)
      .setName("阅读内容栏宽")
      .setDesc("控制 Markdown 正文最大可读宽度，也可点击任意笔记右上角「Aa」按钮随时调整栏宽、字体、字号与行高")
      .addDropdown((d) =>
        d
          .addOption("comfortable", "精读（800px）")
          .addOption("wide", "宽幅（1080px · 推荐）")
          .addOption("full", "全宽（100%）")
          .setValue(s.readingTheme.width)
          .onChange(uiAction(async (val) => {
            s.readingTheme.width = val as ReadingWidthPreset;
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
            this.display();
          }))
      );

    const fontSetting = new Setting(readBody)
      .setName("正文字号")
      .setDesc(`当前：${s.readingTheme.fontSizePx}px`)
      .addSlider((sl) =>
        sl
          .setLimits(13, 22, 0.5)
          .setValue(s.readingTheme.fontSizePx)
          .setDynamicTooltip()
          .onChange(uiAction(async (val) => {
            s.readingTheme.fontSizePx = val;
            fontSetting.setDesc(`当前：${val}px`);
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
          }))
      );

    const lhSetting = new Setting(readBody)
      .setName("正文行高")
      .setDesc(`当前：${s.readingTheme.lineHeight}`)
      .addSlider((sl) =>
        sl
          .setLimits(1.4, 2.1, 0.04)
          .setValue(s.readingTheme.lineHeight)
          .setDynamicTooltip()
          .onChange(uiAction(async (val) => {
            s.readingTheme.lineHeight = Number(val.toFixed(2));
            lhSetting.setDesc(`当前：${s.readingTheme.lineHeight}`);
            await this.plugin.saveSettings();
            this.plugin.applyReadingTheme();
          }))
      );

    void TFile;

    // =========================================================================
    // 3. 模块开关
    // =========================================================================
    const modBody = this.createSectionCard(
      containerEl,
      "sliders-horizontal",
      "模块开关",
      "按需启停启动工作台、阅读刻度导轨、生成式新标签页与数据驱动像素山海页脚",
      `${enabledModules} / 4 运行中`,
      enabledModules > 0 ? "accent" : "neutral"
    );

    new Setting(modBody)
      .setName("启动时自动打开工作台主页")
      .setDesc("打开 Obsidian 时自动展示 VaultPilot 知识脉冲工作台")
      .addToggle((t) =>
        t.setValue(s.openOnStartup).onChange(uiAction(async (val) => {
          s.openOnStartup = val;
          await this.plugin.saveSettings();
        }))
      );

    new Setting(modBody)
      .setName("长文右侧 MiniMap 缩略导图（MiniMap）")
      .setDesc("在 Markdown 右侧边缘绘制全文语义缩略图与可视区高亮框，支持点击/拖拽定位与章节预览（窄分屏自动隐匿）")
      .addToggle((t) =>
        t.setValue(s.modules.readingRail).onChange(uiAction(async (val) => {
          s.modules.readingRail = val;
          await this.plugin.saveSettings();
          this.plugin.syncRuntimeModules();
          this.display();
        }))
      );

    new Setting(modBody)
      .setName("生成式极简新标签页（New Tab Stage）")
      .setDesc("空白新标签页展示双主题 ASCII 光影、极简 4 项入口与像素地平线，减少误建未命名笔记")
      .addToggle((t) =>
        t.setValue(s.modules.newTabLauncher).onChange(uiAction(async (val) => {
          s.modules.newTabLauncher = val;
          await this.plugin.saveSettings();
          this.plugin.syncRuntimeModules();
          this.display();
        }))
      );

    new Setting(modBody)
      .setName("数据驱动像素山海页脚（Pixel Mountain Footer）")
      .setDesc("在工作台底部呈现近 85 天贡献山脊与专注帆船进度，并提供「换画风」与快捷入口")
      .addToggle((t) =>
        t.setValue(s.modules.pixelFooter !== false).onChange(uiAction(async (val) => {
          s.modules.pixelFooter = val;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
          this.display();
        }))
      );

    new Setting(modBody)
      .setName("专注计时自动进入清爽沉浸模式")
      .setDesc("开始 25 分钟番茄专注时自动折叠左右侧栏，结束时自动恢复原布局")
      .addToggle((t) =>
        t.setValue(s.modules.zenOnFocus).onChange(uiAction(async (val) => {
          s.modules.zenOnFocus = val;
          await this.plugin.saveSettings();
          this.display();
        }))
      );

    // =========================================================================
    // 4. 语音转写 ASR
    // =========================================================================
    const asrReady = s.asr.engine === "web-speech" || Boolean(s.asr.whisperApiKey.trim()) || s.asr.whisperPreset === "local";
    const asrBody = this.createSectionCard(
      containerEl,
      "mic",
      "语音转写 ASR",
      "配置悬浮语音小窗、独立 Popout 窗口、听写引擎与 Whisper 服务商预设",
      asrReady ? `${asrLabel} · 就绪` : "Whisper · 待填 Key",
      asrReady ? "accent" : "warn"
    );

    new Setting(asrBody)
      .setName("默认以悬浮小窗打开语音转写（推荐）")
      .setDesc("开启后不打断当前阅读或写作标签页，直接在界面内呼出可拖拽悬浮录音小窗")
      .addToggle((t) =>
        t.setValue(s.asr.floatingMode ?? true).onChange(uiAction(async (val) => {
          s.asr.floatingMode = val;
          await this.plugin.saveSettings();
        }))
      );

    new Setting(asrBody)
      .setName("录音完成后自动 AI 去口语整理")
      .setDesc("使用当前主力 AI 引擎自动清理口语赘词并整理标点分段")
      .addToggle((t) =>
        t.setValue(s.asr.autoAiPolish ?? false).onChange(uiAction(async (val) => {
          s.asr.autoAiPolish = val;
          await this.plugin.saveSettings();
        }))
      );

    new Setting(asrBody)
      .setName("语音转写引擎")
      .setDesc("Web Speech 适合即时零配置听写；Whisper API 适合高精度录音文件与多语种转写")
      .addDropdown((d) =>
        d
          .addOption("web-speech", "Web Speech 实时语音识别")
          .addOption("whisper-api", "Whisper 兼容 API（高精度录音转文字）")
          .setValue(s.asr.engine)
          .onChange(uiAction(async (val) => {
            s.asr.engine = val as "web-speech" | "whisper-api";
            await this.plugin.saveSettings();
            this.display();
          }))
      );

    new Setting(asrBody)
      .setName("默认识别语言")
      .setDesc("BCP-47 语言代码，例如 zh-CN / en-US")
      .addText((t) =>
        t
          .setPlaceholder("zh-CN")
          .setValue(s.asr.language)
          .onChange(uiAction(async (val) => {
            s.asr.language = val.trim() || "zh-CN";
            await this.plugin.saveSettings();
          }))
      );

    if (s.asr.engine === "whisper-api") {
      const wpBlock = asrBody.createDiv({ cls: "vp-ai-presets-block" });
      const wpHead = wpBlock.createDiv({ cls: "vp-ai-presets-head" });
      wpHead.createSpan({ text: "Whisper 服务商快速预设", cls: "vp-field-label" });
      wpHead.createSpan({ text: "一键填入接口地址与推荐语音模型", cls: "vp-meta" });

      const wpRow = wpBlock.createDiv({ cls: "vp-ai-presets-wrap" });
      for (const wp of WHISPER_PROVIDER_PRESETS) {
        const isCurrent = s.asr.whisperPreset === wp.id;
        const pill = wpRow.createEl("button", {
          type: "button",
          cls: `vp-ai-preset-pill ${isCurrent ? "is-active" : ""}`,
          attr: { title: `${wp.baseUrl} · ${wp.defaultModel}` },
        });
        pill.createSpan({ text: wp.label });
        pill.addEventListener("click", uiAction(async () => {
          s.asr.whisperPreset = wp.id;
          s.asr.whisperBaseUrl = wp.baseUrl;
          s.asr.whisperModel = wp.defaultModel;
          await this.plugin.saveSettings();
          new Notice(`已应用 Whisper 预设：${wp.label}`);
          this.display();
        }));
      }

      new Setting(asrBody)
        .setName("Whisper API Base URL")
        .setDesc("兼容 /audio/transcriptions 的接口地址")
        .addText((t) =>
          t
            .setPlaceholder("https://api.openai.com/v1")
            .setValue(s.asr.whisperBaseUrl)
            .onChange(uiAction(async (val) => {
              s.asr.whisperBaseUrl = val.trim();
              s.asr.whisperPreset = "custom";
              await this.plugin.saveSettings();
            }))
        );

      this.addSecretKeySetting(
        asrBody,
        "Whisper API Key",
        "仅保存在本地插件配置中；本地 Whisper 服务可留空",
        "sk-...",
        s.asr.whisperApiKey,
        async (val) => {
          s.asr.whisperApiKey = val;
          await this.plugin.saveSettings();
        }
      );

      new Setting(asrBody)
        .setName("Whisper 模型名称")
        .setDesc("例如 whisper-1 / whisper-large-v3-turbo / FunAudioLLM/SenseVoiceSmall")
        .addText((t) =>
          t
            .setPlaceholder("whisper-1")
            .setValue(s.asr.whisperModel)
            .onChange(uiAction(async (val) => {
              s.asr.whisperModel = val.trim() || "whisper-1";
              await this.plugin.saveSettings();
            }))
        );
    }

    // =========================================================================
    // 5. 目录角色与护栏
    // =========================================================================
    const guardBody = this.createSectionCard(
      containerEl,
      "shield-check",
      "目录角色与护栏",
      "定义本地凭证保险箱、捕捉落盘目录、任务雷达过滤范围与受保护关键资产白名单",
      `${s.protectedAssets.length} 项受保护 · ${s.taskStaleDays} 天折叠`,
      "neutral"
    );

    let patternCodeEl: HTMLElement | null = null;
    new Setting(guardBody)
      .setName("本地凭证保险箱目录")
      .setDesc(
        "统一存放 API Key、账号密码与 2FA 密钥；该目录 100% 禁止发送给 AI、不计入库健康度扣分，并在 AI 归属建议中自动推荐给敏感凭证笔记"
      )
      .addText((t) =>
        t
          .setPlaceholder("00-凭证保险箱")
          .setValue(s.secretVaultFolder || "00-凭证保险箱")
          .onChange(uiAction(async (val) => {
            s.secretVaultFolder = val.trim() || "00-凭证保险箱";
            await this.plugin.saveSettings();
            if (patternCodeEl) {
              patternCodeEl.setText(this.plugin.secretVaultService.getRemotelySaveIgnorePattern());
            }
            this.plugin.refreshOpenViews();
          }))
      );

    const vaultActionRow = guardBody.createDiv({ cls: "vp-ai-test-row" });
    const vaultActions = vaultActionRow.createDiv({ cls: "vp-modal-actions" });

    const openVaultBtn = vaultActions.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-primary",
    });
    const openVaultIc = openVaultBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(openVaultIc, "lock");
    openVaultBtn.createSpan({ text: "打开凭证保险箱" });
    openVaultBtn.addEventListener("click", () => {
      uiAction(() => this.plugin.openSecretVault())();
    });

    const copyIgnoreBtn = vaultActions.createEl("button", {
      type: "button",
      cls: "vp-btn",
    });
    const copyIgnoreIc = copyIgnoreBtn.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(copyIgnoreIc, "copy");
    copyIgnoreBtn.createSpan({ text: "复制 Remotely Save 忽略正则" });
    copyIgnoreBtn.addEventListener("click", uiAction(async () => {
      const pattern = this.plugin.secretVaultService.getRemotelySaveIgnorePattern();
      await navigator.clipboard.writeText(pattern);
      new Notice(`已复制 Remotely Save 忽略正则：${pattern}`);
    }));

    const vaultPatternHint = vaultActionRow.createDiv({ cls: "vp-ai-test-result" });
    const patternPreview = this.plugin.secretVaultService.getRemotelySaveIgnorePattern();
    vaultPatternHint.createSpan({ text: "建议填入 Remotely Save 忽略规则：", cls: "vp-meta" });
    patternCodeEl = vaultPatternHint.createSpan({ text: patternPreview, cls: "vp-code" });

    const addPathSetting = (
      name: string,
      desc: string,
      key:
        | "dailyNoteFolder"
        | "memoFolder"
        | "clipFolder"
        | "workFolder"
        | "contentRootFolder"
        | "readingFolder"
        | "archiveFolder"
    ) => {
      new Setting(guardBody)
        .setName(name)
        .setDesc(desc)
        .addText((t) =>
          t.setValue(s[key]).onChange(uiAction(async (val) => {
            s[key] = val.trim();
            await this.plugin.saveSettings();
          }))
        );
    };

    addPathSetting("每日日记目录", "极速待办与今日日记默认生成目录", "dailyNoteFolder");
    addPathSetting("随手记目录", "快速闪念与划词批注默认目录", "memoFolder");
    addPathSetting("网页剪藏目录", "网页剪藏默认目录", "clipFolder");
    addPathSetting("工作项目目录", "研发与工作文档根目录", "workFolder");
    addPathSetting("公众号管线目录", "含 选题/ 与 文章/ 子目录的公众号目录", "contentRootFolder");
    addPathSetting("读书笔记目录", "读书进度与书架目录", "readingFolder");
    addPathSetting("归档目录", "重复文档与冷目录平滑归档目标", "archiveFolder");

    new Setting(guardBody)
      .setName("今日日记自动滚存昨日未完成任务")
      .setDesc("创建今日日记时，自动把昨日未勾选任务带入「今日任务」")
      .addToggle((t) =>
        t.setValue(s.dailyNoteRollover).onChange(uiAction(async (val) => {
          s.dailyNoteRollover = val;
          await this.plugin.saveSettings();
        }))
      );

    new Setting(guardBody)
      .setName("任务雷达忽略/归档路径（每行一个）")
      .setDesc("这些目录下的复选框将自动折叠为历史任务，不干扰今日专注")
      .addTextArea((t) =>
        t.setValue(s.taskIgnorePaths.join("\n")).onChange(uiAction(async (val) => {
          s.taskIgnorePaths = val
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
          await this.plugin.saveSettings();
        }))
      );

    new Setting(guardBody)
      .setName("陈旧任务自动折叠天数")
      .setDesc("普通笔记超过指定天数未编辑，其中任务折叠至历史区（备忘/TODOS/日常不受限）")
      .addText((t) =>
        t.setValue(String(s.taskStaleDays)).onChange(uiAction(async (val) => {
          const n = parseInt(val, 10);
          if (!isNaN(n) && n >= 7) {
            s.taskStaleDays = n;
            await this.plugin.saveSettings();
          }
        }))
      );

    new Setting(guardBody)
      .setName("受保护品牌/关键资产（每行一个文件名）")
      .setDesc("清理未引用附件时永远跳过这些核心文件")
      .addTextArea((t) =>
        t.setValue(s.protectedAssets.join("\n")).onChange(uiAction(async (val) => {
          s.protectedAssets = val
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
          await this.plugin.saveSettings();
        }))
      );

    // =========================================================================
    // 6. 库初始化
    // =========================================================================
    const initBody = this.createSectionCard(
      containerEl,
      "wrench",
      "库初始化",
      "一键同步 AI 协同协议、可读管理规范与实用原生 .base 数据库视图",
      "安全可重入",
      "accent"
    );

    new Setting(initBody)
      .setName("同步根目录 AGENTS.md（AI 协同协议）")
      .setDesc("把目录角色、命名规范与只读红线同步为根目录 AGENTS.md，供 WeSight / Claude / Codex / Lume 读取")
      .addButton((b) =>
        b
          .setButtonText("同步 AGENTS.md")
          .setCta()
          .onClick(uiAction(() => this.plugin.bootstrapService.generateAgentsMd()))
      );

    new Setting(initBody)
      .setName("导出可读版《管理规范.md》")
      .setDesc("将当前所有目录角色、捕捉路由与过滤规则导出到 _workbench/管理规范.md")
      .addButton((b) =>
        b.setButtonText("立即导出").onClick(uiAction(() => this.plugin.bootstrapService.exportGovernanceRulesDoc()))
      );

    new Setting(initBody)
      .setName("生成实用 .base 数据库视图")
      .setDesc("在 _workbench/ 下生成 Mason Builds 选题库与工作项目总览 .base 文件")
      .addButton((b) =>
        b.setButtonText("生成 .base").onClick(uiAction(() => this.plugin.bootstrapService.createStarterBases()))
      );

    // =========================================================================
    // 7. 微信双向通道（WXLink / ilink 网关）
    // =========================================================================
    const wx = s.wxlink;
    const wxSvc = this.plugin.wxlinkService;
    const wxState = wxSvc.getState();
    const wxConn = wxSvc.getConnState();
    const wxHasToken = Boolean(wxState.token);
    const wxBadgeMap: Record<ConnState, { text: string; tone: "neutral" | "accent" | "warn" }> = {
      disconnected: { text: wxHasToken ? "已绑定（未连接）" : "未绑定", tone: "neutral" },
      connecting: { text: "连接中", tone: "warn" },
      connected: { text: "微信在线", tone: "accent" },
      expired: { text: "会话过期", tone: "warn" },
      error: { text: "连接异常", tone: "warn" },
    };
    const wxBadge = wxBadgeMap[wxConn];
    const wxBody = this.createSectionCard(
      containerEl,
      "message-circle",
      "微信双向通道（WXLink）",
      "直连腾讯 ilink 官方机器人网关：接收微信消息/语音(WAV)/文件/公众号文章，并通过发件箱向微信发送消息",
      wxBadge.text,
      wxBadge.tone
    );

    new Setting(wxBody)
      .setName("启动时自动连接")
      .setDesc("Obsidian 启动后自动登录并开始长轮询接收微信消息")
      .addToggle((t) =>
        t.setValue(wx.enabled).onChange(uiAction(async (val) => {
          wx.enabled = val;
          await this.plugin.saveSettings();
        }))
      );

    const botSetting = new Setting(wxBody)
      .setName("微信 Bot 连接与扫码绑定")
      .setDesc(
        wxHasToken
          ? `当前状态：${wxBadge.text}${wxState.botId ? ` · Bot ${wxState.botId}` : ""}`
          : "扫码绑定你常用的微信账号即可双向收发"
      );
    if (wxHasToken) {
      if (wxConn === "connected" || wxConn === "connecting") {
        botSetting.addButton((b) =>
          b.setButtonText("断开连接").onClick(() => {
            wxSvc.disconnect();
            this.display();
          })
        );
      } else {
        botSetting.addButton((b) =>
          b
            .setButtonText("立即连接")
            .setCta()
            .onClick(uiAction(async () => {
              await wxSvc.connect();
              this.display();
            }))
        );
      }
      botSetting
        .addButton((b) =>
          b.setButtonText("重新扫码").onClick(() => wxSvc.startLogin(() => this.display()))
        )
        .addButton((b) =>
          b
            .setButtonText("退出登录")
            .setWarning()
            .onClick(uiAction(async () => {
              await wxSvc.logout();
              this.display();
            }))
        );
    } else {
      botSetting.addButton((b) =>
        b
          .setButtonText("连接微信（扫码）")
          .setCta()
          .onClick(() => wxSvc.startLogin(() => this.display()))
      );
    }
    botSetting.addButton((b) =>
      b.setButtonText("打开控制面板").onClick(uiAction(() => this.plugin.openWXLinkView()))
    );

    if (wxHasToken) {
      let testInput: TextComponent | null = null;
      new Setting(wxBody)
        .setName("测试连通性")
        .setDesc("向绑定的微信发送一条测试消息（需先在微信端给机器人发过任意一条消息）")
        .addText((txt) => {
          txt.setPlaceholder("输入测试消息").setValue("Hello from VaultPilot WXLink");
          txt.inputEl.addClass("wxlink-send-input");
          testInput = txt;
        })
        .addButton((b) =>
          b
            .setButtonText("发送测试")
            .setCta()
            .onClick(uiAction(async () => {
              const text = (testInput?.getValue() ?? "").trim();
              if (!text) {
                new Notice("内容为空，没有可发送的消息");
                return;
              }
              b.setDisabled(true);
              try {
                const res = await wxSvc.sendTestMessage(text);
                if (res.ok) {
                  new Notice("测试消息已发送到微信");
                } else {
                  new Notice(
                    `发送失败：${buildSendFailure(res.errmsg, res.ret, res.contextToken)}`,
                    10000
                  );
                }
              } catch (err) {
                new Notice(`发送失败：${String((err as Error)?.message ?? err)}`, 10000);
              } finally {
                b.setDisabled(false);
              }
            }))
        );
    }

    new Setting(wxBody)
      .setName("自动保存消息")
      .setDesc("开启后自动保存微信发来的消息、附件与文章；关闭后仅轮询不落库")
      .addToggle((t) =>
        t.setValue(wx.autoImport).onChange(uiAction(async (val) => {
          wx.autoImport = val;
          await this.plugin.saveSettings();
        }))
      );

    new Setting(wxBody)
      .setName("每日对话记录")
      .setDesc("将收到和发出的消息记录到按日期命名的对话笔记（YYYY-MM-DD.md）")
      .addToggle((t) =>
        t.setValue(wx.dailyNotes).onChange(uiAction(async (val) => {
          wx.dailyNotes = val;
          await this.plugin.saveSettings();
          wxSvc.refreshAgentGuide();
        }))
      );

    new Setting(wxBody)
      .setName("独立笔记触发词")
      .setDesc("纯文字消息第一行完全匹配该触发词时，去掉触发词单独存成一篇笔记")
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_WXLINK_SETTINGS.singleNoteMarker)
          .setValue(wx.singleNoteMarker)
          .onChange(uiAction(async (val) => {
            if (!isValidSingleNoteMarker(val)) {
              new Notice("触发词必须是非空的单行文字");
              return;
            }
            wx.singleNoteMarker = val.trim();
            await this.plugin.saveSettings();
            wxSvc.refreshAgentGuide();
          }))
      );

    new Setting(wxBody)
      .setName("抓取文章信息")
      .setDesc("自动抓取消息中公众号/网页链接的正文、公式(LaTeX)、表格与图片并生成文章笔记")
      .addToggle((t) =>
        t.setValue(wx.fetchArticles).onChange(uiAction(async (val) => {
          wx.fetchArticles = val;
          await this.plugin.saveSettings();
          this.display();
        }))
      );

    if (wx.fetchArticles) {
      new Setting(wxBody)
        .setName("消息中包含链接时")
        .setDesc("仅发链接时总是抓取；文字与链接混发时按此选项处理")
        .addDropdown((d) =>
          d
            .addOption("all", "抓取网页，另存为文章")
            .addOption("linkOnly", "文字+链接混发时只保存原文")
            .setValue(wx.linkFetchScope)
            .onChange(uiAction(async (val) => {
              wx.linkFetchScope = val as WXLinkFetchScope;
              await this.plugin.saveSettings();
            }))
        );
    }

    new Setting(wxBody)
      .setName("按公众号分目录")
      .setDesc("文章笔记存入以公众号命名的子目录，配图存入其下的 assets 子目录")
      .addToggle((t) =>
        t.setValue(wx.groupArticlesByAccount).onChange(uiAction(async (val) => {
          wx.groupArticlesByAccount = val;
          await this.plugin.saveSettings();
        }))
      );

    new Setting(wxBody)
      .setName("外文文章自动翻译并回传图片")
      .setDesc("微信发来外文文章（如英文 X 文章/博客）并抓取入库后，自动调用 AI 翻译并回传手机精读图到微信")
      .addToggle((t) =>
        t.setValue(wx.autoTranslateImages).onChange(async (val) => {
          wx.autoTranslateImages = val;
          await this.plugin.saveSettings();
          this.display();
        })
      );

    if (wx.autoTranslateImages) {
      new Setting(wxBody)
        .setName("自动翻译触发条件")
        .setDesc("自动检测外文正文字数，或仅在微信消息中附带「翻译」时触发")
        .addDropdown((d) =>
          d
            .addOption("auto-foreign", "自动检测外文文章（推荐）")
            .addOption("keyword-only", "仅消息包含「翻译」关键词时触发")
            .setValue(wx.translateTriggerMode)
            .onChange(async (val) => {
              wx.translateTriggerMode = val as WXLinkTranslateTriggerMode;
              await this.plugin.saveSettings();
            })
        );

      new Setting(wxBody)
        .setName("回传图片版式")
        .setDesc("默认「左右双栏对照 · 1160px 宽版」保留英文原文+中文逐段对照，也可选纯中文或上下双语")
        .addDropdown((d) =>
          d
            .addOption("bilingual-split", "左右双栏对照 · 1160px 宽版（推荐）")
            .addOption("bilingual-zh", "纯中文精读 · 760px 竖版")
            .addOption("bilingual-stacked", "上下双语对照 · 760px 竖版")
            .setValue(wx.translateImageLayout)
            .onChange(async (val) => {
              wx.translateImageLayout = val as WXLinkTranslateImageLayout;
              await this.plugin.saveSettings();
            })
        );

      new Setting(wxBody)
        .setName("回传长图方式")
        .setDesc("推荐整篇拼接为 1 张无缝长图，彻底避免微信多图接收乱序")
        .addDropdown((d) =>
          d
            .addOption("single-long", "整篇单张无缝长图（推荐·超长自动发无损文件）")
            .addOption("auto-long", "长图分段（仅超长时切分）")
            .addOption("paged", "竖版多图分页（每页独立卡片）")
            .setValue(wx.translateImagePagination ?? "single-long")
            .onChange(async (val) => {
              wx.translateImagePagination = val as WXLinkTranslateImagePagination;
              await this.plugin.saveSettings();
            })
        );

      new Setting(wxBody)
        .setName("回传图片视觉主题")
        .setDesc("生成分享图时使用的背景与排版配色")
        .addDropdown((d) =>
          d
            .addOption("obsidian", "跟随 Obsidian 当前主题")
            .addOption("paper", "纸墨杂志")
            .addOption("warm", "暖米宣纸")
            .addOption("dark", "极简暗夜")
            .addOption("frame", "柔彩相框")
            .setValue(wx.translateImageTheme)
            .onChange(async (val) => {
              wx.translateImageTheme = val as WXLinkTranslateImageTheme;
              await this.plugin.saveSettings();
            })
        );

      new Setting(wxBody)
        .setName("单篇最多自动发送张数")
        .setDesc("超长文章全部分页仍会保存至 Vault，此处限制自动回传到微信的最大图片数量")
        .addSlider((s) =>
          s
            .setLimits(4, 24, 1)
            .setValue(wx.translateMaxImages ?? 12)
            .setDynamicTooltip()
            .onChange(async (val) => {
              wx.translateMaxImages = val;
              await this.plugin.saveSettings();
            })
        );
    }

    new Setting(wxBody)
      .setName("来消息时通知")
      .setDesc("收到微信消息时弹出 Obsidian 通知")
      .addToggle((t) =>
        t.setValue(wx.notifyOnMessage).onChange(uiAction(async (val) => {
          wx.notifyOnMessage = val;
          await this.plugin.saveSettings();
        }))
      );

    new Setting(wxBody)
      .setName("总是回复保存回执")
      .setDesc("消息入库后自动在微信端回复保存路径（消息密集时可能触发限流）")
      .addToggle((t) =>
        t.setValue(wx.autoReply).onChange(uiAction(async (val) => {
          wx.autoReply = val;
          await this.plugin.saveSettings();
        }))
      );

    const addWxPathSetting = (
      name: string,
      desc: string,
      key: "inboxFolder" | "singleNoteFolder" | "articleFolder" | "attachmentFolder" | "outboxFolder"
    ) => {
      new Setting(wxBody)
        .setName(name)
        .setDesc(desc)
        .addText((t) =>
          t
            .setPlaceholder(DEFAULT_WXLINK_SETTINGS[key])
            .setValue(wx[key])
            .onChange(uiAction(async (val) => {
              const cleaned = normalizePath(val.trim() || DEFAULT_WXLINK_SETTINGS[key]);
              wx[key] = cleaned;
              await this.plugin.saveSettings();
              await wxSvc.ensureFolders();
            }))
        );
    };

    addWxPathSetting("收件箱目录", "每日微信对话笔记与 Agent.md 存放目录", "inboxFolder");
    addWxPathSetting("独立笔记目录", "由独立笔记触发词单独保存的纯文字笔记目录", "singleNoteFolder");
    addWxPathSetting("文章目录", "公众号与网页抓取文章笔记存放目录", "articleFolder");
    addWxPathSetting("附件目录", "微信图片、视频、文档及转码后 WAV 语音存放目录", "attachmentFolder");
    addWxPathSetting(
      "发件箱目录",
      "给自己的单向通道：Agent 写入 .md 或媒体文件，轮询时自动发送到微信",
      "outboxFolder"
    );

    new Setting(wxBody)
      .setName("发送成功后删除发件箱原文件")
      .setDesc("默认开启；关闭后保留原文件且未修改前不会重复发送")
      .addToggle((t) =>
        t.setValue(wx.deleteOutboxAfterSend).onChange(uiAction(async (val) => {
          wx.deleteOutboxAfterSend = val;
          await this.plugin.saveSettings();
          wxSvc.refreshAgentGuide();
        }))
      );

    new Setting(wxBody)
      .setName("Agent 发件协议（Agent.md）")
      .setDesc(`由插件自动维护于 ${wx.inboxFolder}/Agent.md，供 Claude / Codex / Lume 读取`)
      .addButton((b) =>
        b.setButtonText("打开 Agent.md").onClick(uiAction(() => wxSvc.openAgentGuide()))
      );

    new Setting(wxBody)
      .setName("微信通道语言（回执与 Agent.md）")
      .setDesc("控制微信回执文案、对话笔记标签与 Agent.md 生成语言")
      .addDropdown((d) =>
        d
          .addOption("system", "跟随 Obsidian")
          .addOption("zh", "中文（简体）")
          .addOption("tw", "中文（繁體）")
          .addOption("en", "English")
          .setValue(wx.language)
          .onChange(uiAction(async (val) => {
            wx.language = val as WXLinkLanguage;
            await this.plugin.saveSettings();
            wxSvc.applyLanguage(wx.language);
          }))
      );

    // 微信调用 Agent 问答子区
    new Setting(wxBody)
      .setName("微信调用 Agent 问答（实时检索库与待办）")
      .setHeading()
      .setClass("vp-settings-heading vp-wxlink-settings-subhead");

    new Setting(wxBody)
      .setName("启用微信 Agent 问答")
      .setDesc("在微信向机器人提问或发 /todo，直接调用 VaultPilot 配置的 AI 引擎整理知识库与待办并回复")
      .addToggle((t) =>
        t.setValue(wx.agent.enabled).onChange(uiAction(async (val) => {
          wx.agent.enabled = val;
          await this.plugin.saveSettings();
          wxSvc.emitStateChange();
          this.display();
        }))
      );

    if (wx.agent.enabled) {
      new Setting(wxBody)
        .setName("触发方式")
        .setDesc("前缀触发避免平时丢笔记/链接误触发回复；自由对话下所有纯文字都会发给 Agent（#单独保存与纯链接除外）")
        .addDropdown((d) =>
          d
            .addOption("prefix", "前缀触发（推荐：? / @ai / /ai）")
            .addOption("all", "自由对话（所有普通文字）")
            .setValue(wx.agent.triggerMode)
            .onChange(uiAction(async (val) => {
              wx.agent.triggerMode = val as WXLinkAgentTriggerMode;
              await this.plugin.saveSettings();
              wxSvc.emitStateChange();
              this.display();
            }))
        );

      if (wx.agent.triggerMode === "prefix") {
        new Setting(wxBody)
          .setName("触发前缀（英文逗号分隔）")
          .setDesc("消息以其中任意前缀开头即触发 Agent，例如 ?, ？, @ai, /ai")
          .addText((t) =>
            t
              .setPlaceholder(DEFAULT_WXLINK_AGENT_SETTINGS.triggerPrefixes.join(", "))
              .setValue(wx.agent.triggerPrefixes.join(", "))
              .onChange(uiAction(async (val) => {
                const list = val
                  .split(/[,，]/)
                  .map((x) => x.trim())
                  .filter(Boolean);
                wx.agent.triggerPrefixes =
                  list.length > 0 ? list : [...DEFAULT_WXLINK_AGENT_SETTINGS.triggerPrefixes];
                await this.plugin.saveSettings();
                wxSvc.emitStateChange();
              }))
          );
      }

      new Setting(wxBody)
        .setName("微信通道 Agent 引擎")
        .setDesc("默认跟随 VaultPilot 全局 AI 引擎，也可单独指定响应更快的模型或本地 CLI")
        .addDropdown((d) => {
          d.addOption(
            "inherit",
            `跟随全局 AI 设置（当前：${this.plugin.aiProvider.getActiveDisplayLabel()}）`
          );
          for (const opt of ALL_BACKEND_OPTIONS) {
            d.addOption(opt.id, opt.label);
          }
          return d.setValue(wx.agent.backend).onChange(uiAction(async (val) => {
            wx.agent.backend = val as "inherit" | AIBackendType;
            await this.plugin.saveSettings();
            wxSvc.emitStateChange();
          }));
        });

      new Setting(wxBody)
        .setName("启用快捷指令（/todo · /digest · /search · t: · m:）")
        .setDesc("支持 /todo 整理今日待办、/digest 汇总今日脉搏、/search 搜笔记、t:/m: 快速落库、/clear 清空记忆")
        .addToggle((t) =>
          t.setValue(wx.agent.allowQuickCommands).onChange(uiAction(async (val) => {
            wx.agent.allowQuickCommands = val;
            await this.plugin.saveSettings();
          }))
        );

      new Setting(wxBody)
        .setName("多轮上下文记忆轮数")
        .setDesc("保留最近 N 轮微信对话用于追问（0–10，超过 20 分钟自动过期）")
        .addText((t) =>
          t.setValue(String(wx.agent.contextWindowTurns)).onChange(uiAction(async (val) => {
            const n = parseInt(val, 10);
            if (!isNaN(n)) {
              wx.agent.contextWindowTurns = Math.min(10, Math.max(0, n));
              await this.plugin.saveSettings();
            }
          }))
        );

      new Setting(wxBody)
        .setName("回复字数建议上限")
        .setDesc("引导 Agent 将回复精简控制在手机易读范围内（300–3600 字）")
        .addText((t) =>
          t.setValue(String(wx.agent.maxReplyChars)).onChange(uiAction(async (val) => {
            const n = parseInt(val, 10);
            if (!isNaN(n)) {
              wx.agent.maxReplyChars = Math.min(3600, Math.max(300, n));
              await this.plugin.saveSettings();
            }
          }))
        );

      new Setting(wxBody)
        .setName("单次 Agent 调用超时（秒）")
        .setDesc("CLI 或大模型思考超时上限（15–300 秒）")
        .addText((t) =>
          t.setValue(String(wx.agent.timeoutSec)).onChange(uiAction(async (val) => {
            const n = parseInt(val, 10);
            if (!isNaN(n)) {
              wx.agent.timeoutSec = Math.min(300, Math.max(15, n));
              await this.plugin.saveSettings();
            }
          }))
        );
    }

    // ===== RSS Reader Section =====
    const rss = this.plugin.settings.rss;
    const rssBody = this.createSectionCard(
      containerEl,
      "rss",
      "RSS 阅读器",
      "Glance 风格多栏阅读、本地缓存与订阅源配置",
      `${rss.groups.length} 分组`,
      "accent"
    );

    new Setting(rssBody)
      .setName("快捷操作")
      .setDesc("打开独立 RSS 阅读视图、可视化管理订阅源或编辑库内 YAML 配置笔记")
      .addButton((b) =>
        b
          .setButtonText("打开 RSS 阅读器")
          .setCta()
          .onClick(() => {
            uiAction(() => this.plugin.openRssView())();
          })
      )
      .addButton((b) =>
        b.setButtonText("管理订阅源").onClick(() => {
          new RssManageModal(this.plugin).open();
        })
      )
      .addButton((b) =>
        b.setButtonText("打开配置文件").onClick(() => {
          uiAction(() => this.plugin.rssService.createOrOpenConfigFile(false))();
        })
      );

    new Setting(rssBody)
      .setName("Vault 订阅配置文件路径")
      .setDesc("库内声明 RSS 分组与订阅源的 Markdown/YAML 文件路径（保存即自动热加载）")
      .addText((t) =>
        t
          .setPlaceholder("RSS订阅源.md")
          .setValue(rss.configFilePath)
          .onChange(uiAction(async (val) => {
            rss.configFilePath = val.trim() || "RSS订阅源.md";
            await this.plugin.saveSettings();
          }))
      );

    new Setting(rssBody)
      .setName("优先显示中文标题")
      .setDesc("对于自带双语标题的订阅源，在列表和卡片中优先展示中文标题（悬停仍可查看原标题）")
      .addToggle((t) =>
        t.setValue(rss.preferZhTitle !== false).onChange(uiAction(async (val) => {
          rss.preferZhTitle = val;
          await this.plugin.saveSettings();
          this.plugin.refreshOpenViews();
        }))
      );

    new Setting(rssBody)
      .setName("中文精选源公共 API 地址")
      .setDesc("用于拉取 qiaomu://source/<id> 精选公众号与中文播客精读源的只读公共 API")
      .addText((t) =>
        t
          .setPlaceholder("https://rss.qiaomu.ai")
          .setValue(rss.curatedApiOrigin || "https://rss.qiaomu.ai")
          .onChange(uiAction(async (val) => {
            const clean = val.trim().replace(/\/+$/, "");
            rss.curatedApiOrigin = clean || "https://rss.qiaomu.ai";
            await this.plugin.saveSettings();
          }))
      );

    new Setting(rssBody)
      .setName("默认缓存周期（分钟）")
      .setDesc("单分组未显式配置 cache 时的默认冷却时间（5–1440 分钟，默认 120）")
      .addText((t) =>
        t.setValue(String(rss.defaultCacheMinutes)).onChange(uiAction(async (val) => {
          const n = parseInt(val, 10);
          if (!isNaN(n)) {
            rss.defaultCacheMinutes = Math.min(1440, Math.max(5, n));
            await this.plugin.saveSettings();
          }
        }))
      );

    new Setting(rssBody)
      .setName("默认折叠条数（collapse-after）")
      .setDesc("看板模式每个分组默认展示的条目数（1–50，默认 5）")
      .addText((t) =>
        t.setValue(String(rss.defaultCollapseAfter)).onChange(uiAction(async (val) => {
          const n = parseInt(val, 10);
          if (!isNaN(n)) {
            rss.defaultCollapseAfter = Math.min(50, Math.max(1, n));
            await this.plugin.saveSettings();
          }
        }))
      );

    new Setting(rssBody)
      .setName("抓取并发数")
      .setDesc("同时拉取订阅源的最大请求并发（1–20，默认 6）")
      .addText((t) =>
        t.setValue(String(rss.concurrency)).onChange(uiAction(async (val) => {
          const n = parseInt(val, 10);
          if (!isNaN(n)) {
            rss.concurrency = Math.min(20, Math.max(1, n));
            await this.plugin.saveSettings();
          }
        }))
      );

    new Setting(rssBody)
      .setName("单源请求超时（秒）")
      .setDesc("超过该时间未响应则判定该源拉取失败并进入退避重试（3–30 秒，默认 8）")
      .addText((t) =>
        t.setValue(String(rss.requestTimeoutSec)).onChange(uiAction(async (val) => {
          const n = parseInt(val, 10);
          if (!isNaN(n)) {
            rss.requestTimeoutSec = Math.min(30, Math.max(3, n));
            await this.plugin.saveSettings();
          }
        }))
      );

    new Setting(rssBody)
      .setName("本地增量缓存")
      .setDesc("所有订阅源已开启本地增量去重累积（单源最多保留最新 400 篇历史文章）")
      .addButton((b) =>
        b
          .setButtonText("清空本地 RSS 缓存")
          .setWarning()
          .onClick(() => {
            uiAction(() => this.plugin.rssService.clearCache())();
          })
      );

    // ===== NoteToMP WeChat Publisher Section =====
    const wcBody = this.createSectionCard(
      containerEl,
      "send",
      "公众号排版与发布（NoteToMP）",
      "右侧实时预览面板、12 套主题、8 套代码高亮、全局 CSS 与多公众号草稿推送",
      `${WECHAT_THEME_LIST.length} 套主题`,
      "accent"
    );

    new Setting(wcBody)
      .setName("NoteToMP 排版与管理工具")
      .setDesc("停靠在编辑器右侧实时预览，或打开图片背景、草稿素材管理与样式小部件弹窗")
      .addButton((b) =>
        b
          .setButtonText("打开排版面板")
          .setCta()
          .onClick(() => {
            uiAction(() => this.plugin.openWeChatPublisherView())();
          })
      )
      .addButton((b) =>
        b.setButtonText("图片背景设置").onClick(() => {
          this.plugin.openImageBgModal();
        })
      )
      .addButton((b) =>
        b.setButtonText("公众号内容管理").onClick(() => {
          this.plugin.openWechatManagerModal();
        })
      )
      .addButton((b) =>
        b.setButtonText("样式小部件").onClick(() => {
          this.plugin.openWidgetsModal();
        })
      );

    new Setting(wcBody)
      .setName("默认样式")
      .setDesc("如果文章 Frontmatter 未指定 theme 字段，将使用这里的默认公众号排版主题")
      .addDropdown((d) => {
        for (const item of WECHAT_THEME_LIST) {
          d.addOption(item.id, `${item.name} · ${item.subtitle}`);
        }
        d.setValue(s.wechatTheme).onChange(
          uiAction(async (val) => {
            s.wechatTheme = val as WeChatThemeId;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        );
      });

    new Setting(wcBody)
      .setName("代码高亮")
      .setDesc("默认代码块高亮皮肤，也可在右侧面板「主题 ▾」菜单切换")
      .addDropdown((d) => {
        for (const h of WECHAT_HIGHLIGHT_LIST) {
          d.addOption(h.id, h.name);
        }
        d.setValue(s.wechatOptions.highlightTheme || "xcode").onChange(
          uiAction(async (val) => {
            s.wechatOptions.highlightTheme = val as WeChatHighlightId;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        );
      });

    new Setting(wcBody)
      .setName("链接展示样式")
      .setDesc("选择文内超链接在公众号中的渲染方式")
      .addDropdown((d) =>
        d
          .addOption("footnote", "文末脚注（推荐，兼容公众号外链规则）")
          .addOption("inline", "文内直链")
          .setValue(s.wechatOptions.linkStyle || "footnote")
          .onChange(
            uiAction(async (val) => {
              const linkStyle = val as WeChatLinkStyle;
              s.wechatOptions.linkStyle = linkStyle;
              s.wechatOptions.linkFootnotes = linkStyle === "footnote";
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          )
      );

    new Setting(wcBody)
      .setName("文件嵌入展示样式")
      .setDesc("Markdown ![[引用笔记]] 在渲染时的展现样式")
      .addDropdown((d) =>
        d
          .addOption("content", "强嵌入：直接渲染被嵌入笔记正文")
          .addOption("quote", "引用块样式")
          .addOption("card", "卡片样式")
          .setValue(s.wechatOptions.embedStyle || "content")
          .onChange(
            uiAction(async (val) => {
              s.wechatOptions.embedStyle = val as WeChatEmbedStyle;
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          )
      );

    new Setting(wcBody)
      .setName("二级标题风格")
      .setDesc("覆盖或跟随当前主题的 H2 排版样式")
      .addDropdown((d) =>
        d
          .addOption("theme", "随主题默认")
          .addOption("bar", "左竖条装饰")
          .addOption("center", "居中高亮")
          .addOption("numbered", "数字序号")
          .addOption("clean", "极简干净")
          .setValue(s.wechatOptions.headingStyle || "bar")
          .onChange(
            uiAction(async (val) => {
              s.wechatOptions.headingStyle = val as WeChatHeadingStyle;
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          )
      );

    new Setting(wcBody)
      .setName("数学公式语法")
      .setDesc("选择笔记中行内/块级数学公式所使用的默认语法标准")
      .addDropdown((d) =>
        d
          .addOption("latex", "latex")
          .addOption("asciimath", "asciimath")
          .setValue(s.wechatOptions.mathSyntax || "latex")
          .onChange(
            uiAction(async (val) => {
              s.wechatOptions.mathSyntax = val as WeChatMathSyntax;
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          )
      );

    new Setting(wcBody)
      .setName("显示代码行号")
      .setDesc("开启后代码块左侧显示逐行行号")
      .addToggle((t) =>
        t.setValue(Boolean(s.wechatOptions.lineNumber)).onChange(
          uiAction(async (val) => {
            s.wechatOptions.lineNumber = val;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        )
      );

    new Setting(wcBody)
      .setName("Mac 风格代码块标题栏")
      .setDesc("在代码块顶部显示红/黄/绿三色圆点窗口装饰条")
      .addToggle((t) =>
        t.setValue(Boolean(s.wechatOptions.macCodeBlock)).onChange(
          uiAction(async (val) => {
            s.wechatOptions.macCodeBlock = val;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        )
      );

    new Setting(wcBody)
      .setName("保留 Markdown 多余空行")
      .setDesc("开启后会把源码中的额外空行转换成间距空段落")
      .addToggle((t) =>
        t.setValue(Boolean(s.wechatOptions.enableEmptyLine)).onChange(
          uiAction(async (val) => {
            s.wechatOptions.enableEmptyLine = val;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        )
      );

    new Setting(wcBody)
      .setName("获取图片描述作为图注 (alt)")
      .setDesc("在每张图片下方自动展示 Markdown 中的替代文字 / 图注")
      .addToggle((t) =>
        t.setValue(Boolean(s.wechatOptions.useFigcaption)).onChange(
          uiAction(async (val) => {
            s.wechatOptions.useFigcaption = val;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        )
      );

    new Setting(wcBody)
      .setName("Excalidraw 渲染为 PNG 图片")
      .setDesc("导出与发布时自动将 Excalidraw 手绘图转换嵌入为高清 PNG")
      .addToggle((t) =>
        t.setValue(Boolean(s.wechatOptions.excalidrawToPNG)).onChange(
          uiAction(async (val) => {
            s.wechatOptions.excalidrawToPNG = val;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        )
      );

    new Setting(wcBody)
      .setName("水印图片")
      .setDesc("填写库内透明底 PNG 水印文件名或路径，上传正文图片时自动叠加到右下角")
      .addText((t) =>
        t
          .setPlaceholder("请输入图片名称，如 watermark.png")
          .setValue(s.wechatOptions.watermarkImage || "")
          .onChange(
            uiAction(async (val) => {
              s.wechatOptions.watermarkImage = val.trim();
              await this.plugin.saveSettings();
            })
          )
      );

    new Setting(wcBody)
      .setName("图片圆角微阴影画框")
      .setDesc("为正文图片自动添加柔和圆角与微阴影边框")
      .addToggle((t) =>
        t.setValue(Boolean(s.wechatOptions.imageFrame)).onChange(
          uiAction(async (val) => {
            s.wechatOptions.imageFrame = val;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        )
      );

    new Setting(wcBody)
      .setName("舒展阅读行距（1.95×）")
      .setDesc("提高正文行高与段落呼吸感，适合长文深度阅读")
      .addToggle((t) =>
        t.setValue(Boolean(s.wechatOptions.relaxedLineHeight)).onChange(
          uiAction(async (val) => {
            s.wechatOptions.relaxedLineHeight = val;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        )
      );

    new Setting(wcBody)
      .setName("展示文末专栏名片")
      .setDesc("在文章末尾附加品牌引导卡片")
      .addToggle((t) =>
        t.setValue(Boolean(s.wechatOptions.showFooterCard)).onChange(
          uiAction(async (val) => {
            s.wechatOptions.showFooterCard = val;
            await this.plugin.saveSettings();
            this.plugin.refreshOpenViews();
          })
        )
      );

    new Setting(wcBody)
      .setName("默认作者名称")
      .setDesc("文章 Frontmatter 未填 author 时推送草稿使用的默认作者名")
      .addText((t) =>
        t
          .setPlaceholder("例如：Cavinhuang")
          .setValue(s.wechatOptions.defaultAuthor || "")
          .onChange(
            uiAction(async (val) => {
              s.wechatOptions.defaultAuthor = val;
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          )
      );

    new Setting(wcBody)
      .setName("全局 CSS 属性")
      .setDesc("可用于覆盖全局字体、字号或行高，例如：line-height: 1.8; letter-spacing: 0.04em;")
      .addTextArea((ta) => {
        ta.setPlaceholder("line-height: 1.8;\nletter-spacing: 0.04em;")
          .setValue(s.wechatOptions.baseCSS || "")
          .onChange(
            uiAction(async (val) => {
              s.wechatOptions.baseCSS = val;
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          );
        ta.inputEl.rows = 3;
      });

    new Setting(wcBody)
      .setName("自定义 CSS 笔记路径（可选）")
      .setDesc("填写库内包含 CSS 代码块的 Markdown 路径，渲染时自动注入 `.vp-mp` 作用域")
      .addText((t) =>
        t
          .setPlaceholder("_workbench/wechat-custom.css.md")
          .setValue(s.wechatOptions.customCssNote || "")
          .onChange(
            uiAction(async (val) => {
              s.wechatOptions.customCssNote = val.trim();
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          )
      );

    new Setting(wcBody)
      .setName("专家设置笔记")
      .setDesc("填写包含 YAML frontmatter 映射配置的笔记路径，可自定义标题/封面/样式等字段别名")
      .addText((t) =>
        t
          .setPlaceholder("请输入专家设置笔记路径")
          .setValue(s.wechatOptions.expertSettingsNote || "")
          .onChange(
            uiAction(async (val) => {
              s.wechatOptions.expertSettingsNote = val.trim();
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          )
      );

    const postPublishDefaultDesc =
      "文章发布成功后自动调用 QuickAdd Choice，留空则不启用。需要先安装并启用 QuickAdd 插件。";
    const postPublishSetting = new Setting(wcBody)
      .setName("发布后处理")
      .setDesc(postPublishDefaultDesc);

    const updatePostPublishDesc = (choiceName: string) => {
      const clean = choiceName.trim();
      if (!clean) {
        postPublishSetting.setDesc(postPublishDefaultDesc);
        postPublishSetting.descEl.removeClass("mod-warning");
        return;
      }
      if (!isQuickAddAvailable(this.app)) {
        postPublishSetting.setDesc("未检测到 QuickAdd 插件，请先安装并启用 QuickAdd");
        postPublishSetting.descEl.addClass("mod-warning");
        return;
      }
      if (!hasQuickAddChoice(this.app, clean)) {
        postPublishSetting.setDesc(`未找到名为「${clean}」的 QuickAdd Choice`);
        postPublishSetting.descEl.addClass("mod-warning");
        return;
      }
      postPublishSetting.setDesc(postPublishDefaultDesc);
      postPublishSetting.descEl.removeClass("mod-warning");
    };

    postPublishSetting.addText((t) =>
      t
        .setPlaceholder("请输入 QuickAdd Choice 名称")
        .setValue(s.wechatOptions.postPublishChoice || "")
        .onChange(
          uiAction(async (val) => {
            const name = val.trim();
            s.wechatOptions.postPublishChoice = name;
            await this.plugin.saveSettings();
            updatePostPublishDesc(name);
          })
        )
    );
    updatePostPublishDesc(s.wechatOptions.postPublishChoice || "");

    const serializeAccounts = (list: WeChatMpAccount[]): string =>
      list.map((a) => `${a.name}|${a.appid}|${a.secret}`).join("\n");

    const parseAccountsText = (raw: string): WeChatMpAccount[] => {
      const out: WeChatMpAccount[] = [];
      const lines = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      for (let i = 0; i < lines.length; i++) {
        const parts = lines[i].split("|").map((p) => p.trim());
        if (parts.length >= 2 && parts[1]) {
          out.push({
            id: `mp-${i + 1}-${parts[1].slice(0, 6)}`,
            name: parts[0] || `公众号 ${i + 1}`,
            appid: parts[1],
            secret: parts[2] || "",
          });
        }
      }
      return out;
    };

    new Setting(wcBody)
      .setName("公众号信息配置（多账号）")
      .setDesc("每行一个账号，格式：公众号名称|AppID|AppSecret。保存后即可在右侧面板下拉切换并直推草稿箱（无第三方代理）")
      .addTextArea((ta) => {
        ta.setPlaceholder("我的公众号|wx1234567890abcdef|your_app_secret_here")
          .setValue(serializeAccounts(s.wechatOptions.accounts))
          .onChange(
            uiAction(async (val) => {
              const parsed = parseAccountsText(val);
              s.wechatOptions.accounts = parsed;
              if (!parsed.some((a) => a.id === s.wechatOptions.activeAccountId)) {
                s.wechatOptions.activeAccountId = parsed[0]?.id ?? "";
              }
              await this.plugin.saveSettings();
              this.plugin.refreshOpenViews();
            })
          );
        ta.inputEl.rows = 3;
      });

    new Setting(wcBody)
      .setName("公众号连通性检测")
      .setDesc("验证当前选中公众号的 AppID / AppSecret 与本机 IP 白名单")
      .addButton((b) =>
        b
          .setButtonText("测试当前公众号")
          .onClick(
            uiAction(async () => {
              const list = s.wechatOptions.accounts;
              const acc =
                list.find((a) => a.id === s.wechatOptions.activeAccountId) ?? list[0];
              if (!acc?.appid || !acc?.secret) {
                new Notice("请先在上方填写有效的「名称|AppID|AppSecret」");
                return;
              }
              await getWeChatAccessToken(acc.appid, acc.secret);
              new Notice(`公众号「${acc.name}」接口连通正常！`);
            })
          )
      )
      .addButton((b) =>
        b
          .setButtonText("清空配置")
          .setWarning()
          .onClick(
            uiAction(async () => {
              s.wechatOptions.accounts = [];
              s.wechatOptions.activeAccountId = "";
              await this.plugin.saveSettings();
              this.display();
              this.plugin.refreshOpenViews();
              new Notice("已清空公众号配置");
            })
          )
      );
  }
}
