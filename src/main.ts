import { uiAction } from "./utils/uiAction";
import { getBuiltInArtwork, migrateBuiltInArtworkPath } from "./assets/builtInArtwork";
import { debounce, FileSystemAdapter, normalizePath, Notice, Platform, Plugin, setIcon, TAbstractFile, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import { DEFAULT_RSS_SETTINGS, DEFAULT_SETTINGS, DEFAULT_WXLINK_AGENT_SETTINGS, DEFAULT_WXLINK_SETTINGS, THEME_RECIPES } from "./settings/defaults";
import {
  CaptureTypeId,
  CornerStylePreset,
  GlassBackdropSource,
  GlassMode,
  HeroFitMode,
  HeroHeightPreset,
  HeroMode,
  ReadingAccentPreset,
  ReadingFontPreset,
  ReadingWidthPreset,
  SurfaceDepthPreset,
  TempoStoreData,
  ThemeRecipeId,
  VaultPilotSettings,
  VisualStyleId,
  WallpaperPositionPreset,
  WeChatThemeId,
  WorkbenchWidthPreset,
} from "./settings/types";
import { ensureFolderExists, getUniqueFilePath, sanitizeFileName } from "./utils/paths";
import { VaultPilotSettingTab } from "./settings/SettingsTab";
import { UndoJournal } from "./core/UndoJournal";
import { TaskService } from "./core/TaskService";
import { PipelineService } from "./core/PipelineService";
import { CaptureService } from "./core/CaptureService";
import { VaultIndex } from "./core/VaultIndex";
import { BootstrapService } from "./core/BootstrapService";
import { MitFileService } from "./core/MitFileService";
import { FocusTimer } from "./core/FocusTimer";
import { MicroTriageService } from "./core/MicroTriageService";
import { TelemetryService } from "./core/TelemetryService";
import { RecallService } from "./core/RecallService";
import { SecretVaultService } from "./core/SecretVaultService";
import { TempoService } from "./core/TempoService";
import { AuditEngine, AuditReport } from "./governance/AuditEngine";
import { AIProvider } from "./ai/AIProvider";
import { AgentDetector } from "./ai/AgentDetector";
import { VaultContextBuilder } from "./ai/VaultContextBuilder";
import { FilingAdvisor } from "./ai/FilingAdvisor";
import { InvalidFileScanner } from "./ai/InvalidFileScanner";
import { LinkRecommender } from "./ai/LinkRecommender";
import { TriageAssistant } from "./ai/TriageAssistant";
import { DigestGenerator } from "./ai/DigestGenerator";
import { TranslationCache } from "./ai/TranslationCache";
import { TranslationService } from "./ai/TranslationService";
import { ReadingRailManager } from "./features/ReadingRailManager";
import { ReadingSettingsPopover } from "./features/ReadingSettingsPopover";
import { NewTabLauncher } from "./features/NewTabLauncher";
import { AnnotationModal } from "./features/AnnotationModal";
import { AsrFloatingWindow } from "./features/AsrFloatingWindow";
import { VIEW_TYPE_WORKBENCH, WorkbenchSubView, WorkbenchView } from "./ui/WorkbenchView";
import { GovernanceTabId } from "./ui/components/GovernancePanel";
import { MemoStreamView, VIEW_TYPE_MEMO_STREAM } from "./ui/MemoStreamView";
import { AsrView, VIEW_TYPE_ASR } from "./ui/AsrView";
import { VIEW_TYPE_WECHAT_PUBLISHER, WeChatPublisherView } from "./ui/WeChatPublisherView";
import { ImageBgModal } from "./ui/wechat/ImageBgModal";
import { WechatManagerModal } from "./ui/wechat/WechatManagerModal";
import { NotePubModal } from "./ui/wechat/NotePubModal";
import { WidgetsModal } from "./ui/wechat/WidgetsModal";
import {
  PUBLISH_LIST_FIELD,
  resolveAccount,
  resolveMerge,
  resolvePublishList,
} from "./features/WeChatFormatter";
import {
  AICopilotView,
  OpenAICopilotOptions,
  VAULT_PILOT_AI_COPILOT_VIEW,
  VIEW_TYPE_AI_COPILOT,
} from "./ui/AICopilotView";
import { SecretVaultView, VIEW_TYPE_SECRET_VAULT } from "./ui/SecretVaultView";
import { TempoView, VIEW_TYPE_TEMPO } from "./ui/TempoView";
import { RssReaderView, VIEW_TYPE_RSS } from "./ui/RssReaderView";
import { VIEW_TYPE_WXLINK, WXLinkView } from "./ui/WXLinkView";
import { RssService } from "./core/RssService";
import { WXLinkService, ConnState } from "./wxlink/WXLinkService";
import { extractLinks } from "./wxlink/core/article";
import { WXLINK_FOLDER_KEYS, isValidSingleNoteMarker } from "./wxlink/helpers";
import { buildSendFailure } from "./wxlink/i18n";
import { ArticleExtractorModal } from "./ui/ArticleExtractorModal";
import { QuickCaptureModal } from "./ui/QuickCaptureModal";
import { FilingAdvisorModal, LinkSuggesterModal, SmartTriageModal } from "./ui/AIModals";
import { TranslationModal } from "./ui/TranslationModal";
import {
  BilingualTranslateView,
  VIEW_TYPE_BILINGUAL_TRANSLATE,
} from "./ui/BilingualTranslateView";
import { ShareImageExportModal } from "./ui/ShareImageExportModal";
import { RecallModal, toggleClozeMaskInReadingView } from "./ui/RecallModal";

export {
  VAULT_PILOT_AI_COPILOT_VIEW,
  VIEW_TYPE_AI_COPILOT,
  VIEW_TYPE_BILINGUAL_TRANSLATE,
  VIEW_TYPE_SECRET_VAULT,
  VIEW_TYPE_TEMPO,
  VIEW_TYPE_RSS,
  VIEW_TYPE_WXLINK,
};
export type { OpenAICopilotOptions };

const READING_WIDTH_PRESETS: ReadonlyArray<{
  id: ReadingWidthPreset;
  shortLabel: string;
  label: string;
  pxLabel: string;
}> = [
  { id: "comfortable", shortLabel: "精读", label: "精读", pxLabel: "800px" },
  { id: "wide", shortLabel: "宽幅", label: "宽幅", pxLabel: "1080px" },
  { id: "full", shortLabel: "全宽", label: "全宽", pxLabel: "100%" },
];

const MANAGED_THEME_CLASSES: ReadonlyArray<string> = [
  "vp-chrome-theme",
  "vp-reading-theme",
  "vp-reading-topbar-on",
  "vp-hide-properties",
  "vp-minimap-on",
  "vp-font-sans",
  "vp-font-serif",
  "vp-font-wenkai",
  "vp-style-mist-azure",
  "vp-style-warm-paper",
  "vp-style-pastel-aurora",
  "vp-style-midnight-indigo",
  "vp-glass-wallpaper",
  "vp-glass-aurora",
  "vp-glass-photo",
  "vp-wallpaper-crisp",
  "vp-glass-window",
  "vp-glass-mica",
  "vp-glass-acrylic",
  "vp-read-w-comfortable",
  "vp-read-w-wide",
  "vp-read-w-full",
  "vp-read-accent-indigo",
  "vp-read-accent-emerald",
  "vp-read-accent-terracotta",
  "vp-read-accent-violet",
  "vp-read-accent-amber",
  "vp-read-accent-theme",
  "vp-read-accent-minimal",
  "vp-read-accent-custom",
  "vp-radius-sharp",
  "vp-radius-rounded",
  "vp-radius-soft",
  "vp-depth-flat",
  "vp-depth-balanced",
  "vp-depth-elevated",
];

export default class VaultPilotPlugin extends Plugin {
  settings!: VaultPilotSettings;
  undoJournal!: UndoJournal;
  taskService!: TaskService;
  pipelineService!: PipelineService;
  captureService!: CaptureService;
  mitFileService!: MitFileService;
  telemetryService!: TelemetryService;
  recallService!: RecallService;
  focusTimer!: FocusTimer;
  microTriageService!: MicroTriageService;
  vaultIndex!: VaultIndex;
  bootstrapService!: BootstrapService;
  auditEngine!: AuditEngine;
  secretVaultService!: SecretVaultService;
  tempoService!: TempoService;
  aiProvider!: AIProvider;
  translationCache!: TranslationCache;
  translationService!: TranslationService;
  agentDetector!: AgentDetector;
  vaultContextBuilder!: VaultContextBuilder;
  filingAdvisor!: FilingAdvisor;
  invalidFileScanner!: InvalidFileScanner;
  linkRecommender!: LinkRecommender;
  triageAssistant!: TriageAssistant;
  digestGenerator!: DigestGenerator;
  readingRailManager!: ReadingRailManager;
  readingSettingsPopover!: ReadingSettingsPopover;
  newTabLauncher!: NewTabLauncher;
  asrFloatingWindow!: AsrFloatingWindow;
  wxlinkService!: WXLinkService;
  rssService!: RssService;

  lastAuditReport: AuditReport | null = null;
  lastHealthScore: number | null = null;
  lastSecretCount = 0;
  lastDuplicateCount = 0;
  public lastWindowGlassStatus: { supported: boolean; message: string } | null = null;

  private statusBarEl: HTMLElement | null = null;
  private wxlinkStatusBarEl: HTMLElement | null = null;
  private debouncedRefresh!: () => void;
  private debouncedTrackInteraction!: (file?: TFile) => void;
  private lastActiveMarkdownFile: TFile | null = null;
  private addedTranslucentClass = false;
  private appliedWindowGlassMode: GlassMode | null = null;
  private appliedNativeVibrancy = false;
  private pendingV2MigrationSave = false;
  private wxlinkInitPromise: Promise<void> | null = null;
  private unloaded = false;
  private deferredStartupTimers: number[] = [];
  private builtInArtworkUrls = new Map<string, string>();

  async onload(): Promise<void> {
    await this.loadSettings();

    const getSettings = () => this.settings;
    const saveSettings = () => this.saveSettings();

    this.undoJournal = new UndoJournal(this.app, getSettings, saveSettings);
    this.taskService = new TaskService(this.app, getSettings, saveSettings);
    this.pipelineService = new PipelineService(this.app, getSettings);
    this.captureService = new CaptureService(this.app, getSettings);
    this.mitFileService = new MitFileService(this.app, getSettings, saveSettings, this.captureService);
    this.telemetryService = new TelemetryService(this.app, getSettings, saveSettings);
    this.recallService = new RecallService(this.app, getSettings, saveSettings);
    this.focusTimer = new FocusTimer(
      this.app,
      () => this.settings.modules.zenOnFocus,
      async (rec) => {
        await this.telemetryService.trackPomodoro(rec);
        this.refreshOpenViews();
      }
    );
    this.focusTimer.subscribe(() => this.updateStatusBar());

    this.microTriageService = new MicroTriageService(this.app, getSettings);
    this.vaultIndex = new VaultIndex(this.app, getSettings);
    this.bootstrapService = new BootstrapService(this.app, getSettings);
    this.auditEngine = new AuditEngine(
      this.app,
      getSettings,
      this.vaultIndex,
      this.undoJournal,
      this.bootstrapService
    );
    this.secretVaultService = new SecretVaultService(this.app, getSettings, this.auditEngine);
    this.tempoService = new TempoService(getSettings, saveSettings, async () => {
      await this.telemetryService.trackTaskCompleted();
      this.refreshOpenViews();
    });
    this.aiProvider = new AIProvider(
      () => this.settings.ai,
      () => this.getVaultBasePath()
    );
    this.translationService = new TranslationService(this.aiProvider);
    const pluginDir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.translationCache = new TranslationCache(
      this.app.vault.adapter,
      normalizePath(`${pluginDir}/translation-cache.json`),
    );
    this.agentDetector = new AgentDetector(this.app, () => this.settings.ai);
    this.vaultContextBuilder = new VaultContextBuilder(this);
    this.filingAdvisor = new FilingAdvisor(
      this.app,
      getSettings,
      this.aiProvider,
      this.auditEngine
    );
    this.invalidFileScanner = new InvalidFileScanner(this.app, getSettings, this.aiProvider);
    this.linkRecommender = new LinkRecommender(this.app, this.aiProvider);
    this.triageAssistant = new TriageAssistant(this.app, getSettings, this.aiProvider, this.auditEngine);
    this.digestGenerator = new DigestGenerator(
      this.app,
      getSettings,
      this.taskService,
      this.pipelineService,
      this.auditEngine,
      this.aiProvider
    );
    this.readingRailManager = new ReadingRailManager(this.app, getSettings);
    this.readingSettingsPopover = new ReadingSettingsPopover(this);
    this.newTabLauncher = new NewTabLauncher(this);
    this.asrFloatingWindow = new AsrFloatingWindow(this);
    this.wxlinkService = new WXLinkService(this);
    this.rssService = new RssService(this);

    // Register views first so restored tabs can mount immediately without disk I/O blocking
    this.registerView(VIEW_TYPE_WORKBENCH, (leaf) => new WorkbenchView(leaf, this));
    this.registerView(VIEW_TYPE_MEMO_STREAM, (leaf) => new MemoStreamView(leaf, this));
    this.registerView(VIEW_TYPE_ASR, (leaf) => new AsrView(leaf, this));
    this.registerView(VIEW_TYPE_WECHAT_PUBLISHER, (leaf) => new WeChatPublisherView(leaf, this));
    this.registerView(VAULT_PILOT_AI_COPILOT_VIEW, (leaf) => new AICopilotView(leaf, this));
    this.registerView(VIEW_TYPE_SECRET_VAULT, (leaf) => new SecretVaultView(leaf, this));
    this.registerView(VIEW_TYPE_TEMPO, (leaf) => new TempoView(leaf, this));
    this.registerView(VIEW_TYPE_RSS, (leaf) => new RssReaderView(leaf, this));
    this.registerView(VIEW_TYPE_WXLINK, (leaf) => new WXLinkView(leaf, this));
    this.registerView(
      VIEW_TYPE_BILINGUAL_TRANSLATE,
      (leaf) => new BilingualTranslateView(leaf, this)
    );

    this.wxlinkInitPromise = this.wxlinkService.init().catch((err) => {
      console.error("[vault-pilot] wxlinkService.init failed", err);
    });
    void this.rssService.init().catch((err) => {
      console.error("[vault-pilot] rssService.init failed", err);
    });

    // Converged Ribbon set (Pulse, Focus, AI Copilot, RSS Reader)
    this.addRibbonIcon("activity", "打开 VaultPilot 知识脉搏", () => {
      uiAction(() => this.openWorkbenchView("pulse"))();
    });
    this.addRibbonIcon("target", "打开 VaultPilot 今日焦点", () => {
      uiAction(() => this.openWorkbenchView("focus"))();
    });
    this.addRibbonIcon("sparkles", "VaultPilot AI 副驾驶", () => {
      uiAction(() => this.openAICopilot({ attachActiveNote: true }))();
    });
    this.addRibbonIcon("newspaper", "打开 VaultPilot RSS 阅读器", () => {
      uiAction(() => this.openRssView())();
    });
    this.addRibbonIcon("file-down", "VaultPilot 文章提取（公众号 / X / 网页）", () => {
      this.openArticleExtractorModal();
    });

    // Status bar
    this.statusBarEl = this.addStatusBarItem();
    this.statusBarEl.addClass("vp-status-bar");
    this.statusBarEl.addEventListener("click", uiAction(() => this.openWorkbenchView("pulse")));

    this.wxlinkStatusBarEl = this.addStatusBarItem();
    this.wxlinkStatusBarEl.addClass("vp-status-bar", "vp-wxlink-status-bar");
    this.wxlinkStatusBarEl.addEventListener("click", uiAction(() => this.openWXLinkView()));
    this.wxlinkService.onStateChange(() => {
      this.updateStatusBar();
      this.refreshOpenViews();
    });

    this.updateStatusBar();

    // Commands
    this.addCommand({
      id: "open-workbench",
      name: "打开今日焦点工作台 (Open Workbench)",
      callback: uiAction(() => this.openWorkbenchView("focus")),
    });
    this.addCommand({
      id: "open-ai-copilot",
      name: "打开 AI 副驾驶 (Open AI Copilot)",
      callback: uiAction(() => this.openAICopilot({ attachActiveNote: true })),
    });
    this.addCommand({
      id: "open-agent-center",
      name: "打开 AI Agent 检测与接入中心 (Open AI Agent Center)",
      callback: uiAction(() => this.openAICopilot({ initialTab: "agents" })),
    });
    this.addCommand({
      id: "ai-explain-selection",
      name: "AI 解释选中内容 (AI Explain Selection)",
      editorCheckCallback: (checking, editor, ctx) => {
        const sel = editor.getSelection()?.trim();
        if (!sel || !ctx.file) return false;
        if (!checking) {
          uiAction(() => this.openAICopilot({
            prompt: `请清晰、深入地解释以下选中内容的核心含义、背景与关键要点：\n\n${sel}`,
            autoSend: true,
            attachActiveNote: true,
          }))();
        }
        return true;
      },
    });
    this.addCommand({
      id: "ai-polish-selection",
      name: "AI 润色选中内容 (AI Polish Selection)",
      editorCheckCallback: (checking, editor, ctx) => {
        const sel = editor.getSelection()?.trim();
        if (!sel || !ctx.file) return false;
        if (!checking) {
          uiAction(() => this.openAICopilot({
            prompt: `请润色以下选中段落，使其逻辑更清晰、表达更精炼自然，并保持原意（输出优化版本与简短改动说明）：\n\n${sel}`,
            autoSend: true,
            attachActiveNote: true,
          }))();
        }
        return true;
      },
    });
    this.addCommand({
      id: "ai-summarize-current",
      name: "AI 总结当前笔记 (AI Summarize Current Note)",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          uiAction(() => this.openAICopilot({
            prompt:
              "请为当前笔记生成结构化摘要：包含核心结论、3-5 条关键要点以及 2 个可继续深化的思考问题。",
            autoSend: true,
            attachActiveNote: true,
          }))();
        }
        return true;
      },
    });
    this.addCommand({
      id: "open-pulse",
      name: "打开知识脉搏与热力图 (Open Pulse Analytics)",
      callback: uiAction(() => this.openWorkbenchView("pulse")),
    });
    this.addCommand({
      id: "open-governance",
      name: "打开库治理与体检中心 (Open Governance Center)",
      callback: uiAction(() => this.openGovernanceView()),
    });
    this.addCommand({
      id: "open-memo-stream",
      name: "打开右侧 Flomo 速记台 (Open Memo Stream)",
      callback: uiAction(() => this.openMemoStreamView()),
    });
    this.addCommand({
      id: "extract-web-article",
      name: "文章提取：抓取公众号 / X / 网页文章为 Markdown (Extract Article)",
      callback: () => this.openArticleExtractorModal(),
    });
    this.addCommand({
      id: "toggle-asr-floating",
      name: "打开/关闭语音悬浮小窗 (Toggle Floating Voice ASR)",
      callback: () => this.toggleAsrFloatingWindow(),
    });
    this.addCommand({
      id: "open-asr-popout",
      name: "弹出独立语音转写窗口 (Open Popout Voice ASR)",
      callback: uiAction(() => this.openAsrPopout()),
    });
    this.addCommand({
      id: "open-asr-view",
      name: "打开语音转写面板 (Open Voice ASR)",
      callback: uiAction(() => this.openAsrView()),
    });
    this.addCommand({
      id: "open-wechat-publisher",
      name: "打开公众号排版与发布预览 (Open WeChat Publisher)",
      callback: uiAction(() => this.openWeChatPublisherView()),
    });
    this.addCommand({
      id: "note-to-mp-widget",
      name: "插入样式小部件 (Insert WeChat Widget)",
      callback: () => this.openWidgetsModal(),
    });
    this.addCommand({
      id: "note-to-mp-image-background",
      name: "图片背景设置 (Image Background Settings)",
      callback: () => this.openImageBgModal(),
    });
    this.addCommand({
      id: "note-to-mp-wechat-manager",
      name: "公众号内容管理 (WeChat Draft & Media Manager)",
      callback: () => this.openWechatManagerModal(),
    });
    this.addCommand({
      id: "note-to-mp-pub",
      name: "发布公众号文章 (Publish Current Note to WeChat)",
      callback: () => {
        const file = this.app.workspace.getActiveFile();
        if (!(file instanceof TFile)) {
          new Notice("请先打开要发布的笔记再执行发布");
          return;
        }
        if (file.extension.toLowerCase() !== "md") {
          new Notice("只能发布 Markdown 文件");
          return;
        }
        new NotePubModal(this.app, this, [file], false).open();
      },
    });
    this.addCommand({
      id: "note-to-mp-batch-pub",
      name: "批量发布公众号文章 (Batch Publish from Frontmatter)",
      callback: () => {
        const file = this.app.workspace.getActiveFile();
        if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md") {
          new Notice("请先打开作为发布参数的 Markdown 笔记");
          return;
        }
        const notes = resolvePublishList(this.app, file);
        if (notes.length === 0) {
          new Notice(`未找到可发布的笔记，请在笔记属性中配置「${PUBLISH_LIST_FIELD}」`);
          return;
        }
        new NotePubModal(
          this.app,
          this,
          notes,
          resolveMerge(this.app, file),
          resolveAccount(this.app, file)
        ).open();
      },
    });
    this.addCommand({
      id: "open-recall-vault",
      name: "全库间隔重复抽认卡复习 (Start Recall Review)",
      callback: () => this.openRecallModal(),
    });
    this.addCommand({
      id: "open-recall-current",
      name: "当前笔记抽认卡自测 (Recall Current Note)",
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f || f.extension !== "md") return false;
        if (!checking) this.openRecallModal(f);
        return true;
      },
    });
    this.addCommand({
      id: "toggle-cloze-mask",
      name: "切换阅读视图挖空遮罩 (Toggle Reading Cloze Mask)",
      callback: () => toggleClozeMaskInReadingView(),
    });
    this.addCommand({
      id: "annotate-selection",
      name: "划词批注并同步到速记台 (Annotate & Capture Idea)",
      editorCheckCallback: (checking, editor, ctx) => {
        const sel = editor.getSelection()?.trim();
        if (!sel || !ctx.file) return false;
        if (!checking) new AnnotationModal(this, editor, ctx.file, sel).open();
        return true;
      },
    });
    this.addCommand({
      id: "quick-capture",
      name: "极速捕捉：待办 / 随手记 / 选题 / 工作 / 剪藏 (Quick Capture)",
      hotkeys: [{ modifiers: ["Mod", "Shift"], key: "Space" }],
      callback: () => this.openQuickCapture(),
    });
    this.addCommand({
      id: "open-daily-note",
      name: "打开或生成今日日记（带未完任务滚存）",
      callback: uiAction(() => this.captureService.openOrCreateDailyNote(true)),
    });
    this.addCommand({
      id: "toggle-zen-focus",
      name: "切换清爽沉浸写作模式 (Toggle Zen Focus)",
      callback: () => this.focusTimer.toggleZenMode(),
    });
    this.addCommand({
      id: "generate-agents-md",
      name: "同步根目录 AGENTS.md（AI 协同协议）",
      callback: uiAction(() => this.bootstrapService.generateAgentsMd()),
    });
    this.addCommand({
      id: "suggest-links-current",
      name: "当前笔记：双链智能推荐 (Suggest WikiLinks)",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) new LinkSuggesterModal(this, file).open();
        return true;
      },
    });
    this.addCommand({
      id: "smart-triage-current",
      name: "当前笔记：智能归档整理 (Smart Triage)",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) new SmartTriageModal(this, file).open();
        return true;
      },
    });
    this.addCommand({
      id: "ai-filing-advisor",
      name: "AI 建议当前文档归属目录 (AI Document Filing Advisor)",
      checkCallback: (checking) => {
        const file = this.getLastActiveMarkdownFile();
        if (!file) return false;
        if (!checking) this.openFilingAdvisorForPath(file.path);
        return true;
      },
    });
    this.addCommand({
      id: "ai-invalid-file-scan",
      name: "AI 扫描库中无效文件 (AI Invalid File Scanner)",
      callback: uiAction(() => this.openInvalidFilesGovernance()),
    });
    this.addCommand({
      id: "open-secret-vault",
      name: "打开本地凭证保险箱 (Open Local Secret Vault)",
      callback: uiAction(() => this.openSecretVault()),
    });
    this.addCommand({
      id: "open-tempo",
      name: "打开 Tempo 任务与意图中心 (Open Tempo)",
      callback: uiAction(() => this.openTempoView()),
    });
    this.addCommand({
      id: "open-rss-reader",
      name: "打开 RSS 阅读器 (Open RSS Reader)",
      callback: uiAction(() => this.openRssView()),
    });
    this.addCommand({
      id: "refresh-rss-feeds",
      name: "刷新全部 RSS 订阅源 (Refresh RSS Feeds)",
      callback: uiAction(() => this.rssService.refreshOutdated(true)),
    });
    this.addCommand({
      id: "open-rss-config-file",
      name: "打开 RSS 订阅源配置文件 (Open RSS Config File)",
      callback: uiAction(() => this.rssService.createOrOpenConfigFile(false)),
    });
    this.addCommand({
      id: "open-wxlink",
      name: "打开微信通道控制中心 (Open WXLink Bridge)",
      callback: uiAction(() => this.openWXLinkView()),
    });
    this.addCommand({
      id: "wxlink-login",
      name: "微信通道：扫码登录 / 重新绑定 (WXLink QR Login)",
      callback: () => this.wxlinkService.startLogin(),
    });
    this.addCommand({
      id: "wxlink-connect",
      name: "微信通道：连接微信 (WXLink Connect)",
      callback: uiAction(() => this.wxlinkService.connect()),
    });
    this.addCommand({
      id: "wxlink-disconnect",
      name: "微信通道：断开微信 (WXLink Disconnect)",
      callback: () => this.wxlinkService.disconnect(),
    });
    this.addCommand({
      id: "wxlink-open-inbox",
      name: "微信通道：打开今日收件箱 (WXLink Open Today Inbox)",
      callback: uiAction(() => this.wxlinkService.openTodayInbox()),
    });
    this.addCommand({
      id: "wxlink-flush-outbox",
      name: "微信通道：立即投递发件箱 (WXLink Flush Outbox)",
      callback: uiAction(async () => {
        const count = await this.wxlinkService.flushOutboxNow();
        new Notice(count > 0 ? `WXLink：已投递 ${count} 项发件箱内容` : "WXLink：发件箱暂无可投递文件");
      }),
    });
    this.addCommand({
      id: "wxlink-send-current",
      name: "微信通道：发送当前笔记或选中文本到微信 (WXLink Send Current Note / Selection)",
      checkCallback: (checking) => {
        const file = this.getLastActiveMarkdownFile();
        if (!file) return false;
        if (!checking) {
          uiAction(async () => {
            const view = this.app.workspace.activeLeaf?.view as
              | { editor?: { getSelection?: () => string } }
              | undefined;
            const sel = view?.editor?.getSelection?.()?.trim();
            const res = sel
              ? await this.wxlinkService.sendDirectText(sel)
              : await this.wxlinkService.sendVaultFile(file);
            if (res.ok) {
              new Notice(sel ? "已将选中文本发送到微信" : `已将《${file.basename}》发送到微信`);
            } else {
              new Notice(
                `WXLink 发送失败：${buildSendFailure(res.errmsg, res.ret, res.contextToken)}`,
                10000,
              );
            }
          })();
        }
        return true;
      },
    });
    this.addCommand({
      id: "generate-weekly-digest",
      name: "生成本周复盘周报 (Generate Weekly Review)",
      callback: uiAction(() => this.digestGenerator.generateWeeklyDigest(this.aiProvider.isConfigured())),
    });
    this.addCommand({
      id: "undo-last-governance",
      name: "撤销上一次库治理操作 (Undo Last Governance Action)",
      callback: uiAction(async () => {
        if (await this.undoJournal.undoLatest()) this.refreshOpenViews();
      }),
    });
    this.addCommand({
      id: "cycle-hero-banner",
      name: "切换工作台封面图 (Cycle Hero Banner)",
      callback: uiAction(() => this.cycleHeroBanner()),
    });
    this.addCommand({
      id: "toggle-reading-theme",
      name: "切换全局 Obsidian 阅读美学主题 (Toggle Reading Theme)",
      callback: uiAction(async () => {
        this.settings.readingTheme.enabled = !this.settings.readingTheme.enabled;
        await this.saveSettings();
        this.applyReadingTheme();
        new Notice(
          this.settings.readingTheme.enabled ? "已开启全局阅读美学增强" : "已恢复 Obsidian 默认阅读样式"
        );
      }),
    });
    this.addCommand({
      id: "cycle-reading-width",
      name: "切换笔记阅读宽度档位（精读 / 宽幅 / 全宽） (Cycle Reading Width)",
      callback: uiAction(async () => {
        const curIdx = READING_WIDTH_PRESETS.findIndex(
          (p) => p.id === this.settings.readingTheme.width
        );
        const nextPreset = READING_WIDTH_PRESETS[(curIdx + 1) % READING_WIDTH_PRESETS.length];
        await this.setReadingWidth(nextPreset.id);
        new Notice(`阅读宽度：${nextPreset.label}（${nextPreset.pxLabel}）`);
      }),
    });
    this.addCommand({
      id: "open-reading-settings",
      name: "打开阅读排版设置面板（栏宽 / 字体 / 字号 / 行高） (Open Reading Settings)",
      callback: () => {
        this.readingSettingsPopover.openForActiveLeaf();
      },
    });
    this.addCommand({
      id: "toggle-note-properties",
      name: "切换显示/隐藏笔记属性 (Toggle Note Properties)",
      callback: uiAction(async () => {
        const next = this.settings.readingTheme.showProperties === false;
        this.settings.readingTheme.showProperties = next;
        await this.saveSettings();
        this.applyReadingTheme();
        new Notice(next ? "已显示笔记属性" : "已隐藏笔记属性");
      }),
    });
    this.addCommand({
      id: "cycle-glass-mode",
      name: "切换全局磨砂玻璃模式 (Cycle Global Frosted Glass Mode)",
      callback: uiAction(async () => {
        const order: GlassMode[] = ["off", "wallpaper-glass", "window-mica", "window-acrylic"];
        const isMac = Platform.isMacOS;
        const labels: Record<GlassMode, string> = {
          off: "关闭（纯净实色）",
          "wallpaper-glass": "壁纸磨砂玻璃",
          "window-mica": isMac ? "macOS 柔和毛玻璃（Sidebar）" : "实验性桌面透底（Win11 Mica）",
          "window-acrylic": isMac ? "macOS 通透毛玻璃（Under-Window）" : "实验性桌面透底（Win11 Acrylic）",
        };
        const curIdx = order.indexOf(this.settings.readingTheme.glassMode);
        const next = order[(curIdx + 1) % order.length];
        this.settings.readingTheme.glassMode = next;
        await this.saveSettings();
        this.applyReadingTheme();
        this.refreshWorkbenchOnly();
        new Notice(`全局磨砂模式：${labels[next]}`);
      }),
    });
    this.addCommand({
      id: "ai-open-bilingual-translate",
      name: "AI 左右对照翻译当前笔记（悬浮还原）(Bilingual Side-by-Side Translation)",
      callback: uiAction(() => this.openBilingualTranslateView()),
    });
    this.addCommand({
      id: "export-note-as-share-image",
      name: "导出当前笔记为分享图片 (Export Note as Share Image)",
      callback: () => this.openShareImageExportForActiveNote(),
    });
    this.addCommand({
      id: "ai-translate-note",
      name: "AI 全文翻译当前笔记为中文 (AI Translate Note to Chinese)",
      callback: () => this.openTranslationModalForActiveNote(),
    });
    this.addCommand({
      id: "ai-translate-selection",
      name: "AI 翻译选中内容为中文 (AI Translate Selection to Chinese)",
      editorCheckCallback: (checking, editor, ctx) => {
        const sel = editor.getSelection()?.trim();
        if (!sel || !(ctx.file instanceof TFile)) return false;
        if (!checking) {
          new TranslationModal(this, {
            mode: "selection",
            file: ctx.file,
            editor,
            selectedText: sel,
          }).open();
        }
        return true;
      },
    });

    // Editor context menu for Annotations + AI Copilot + Filing Advisor
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, info) => {
        const sel = editor.getSelection()?.trim();
        if (sel && info.file) {
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot：划词批注 / 记为想法")
              .setIcon("highlighter")
              .onClick(() => new AnnotationModal(this, editor, info.file!, sel).open())
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot AI：解释选中内容")
              .setIcon("sparkles")
              .onClick(uiAction(() =>
                this.openAICopilot({
                  prompt: `请清晰、深入地解释以下选中内容的核心含义、背景与关键要点：\n\n${sel}`,
                  autoSend: true,
                  attachActiveNote: true,
                }))
              )
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot AI：润色选中内容")
              .setIcon("wand-2")
              .onClick(uiAction(() =>
                this.openAICopilot({
                  prompt: `请润色以下选中段落，使其逻辑更清晰、表达更精炼自然，并保持原意（输出优化版本与简短改动说明）：\n\n${sel}`,
                  autoSend: true,
                  attachActiveNote: true,
                }))
              )
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot AI：翻译选中内容为中文")
              .setIcon("languages")
              .onClick(() => {
                if (info.file instanceof TFile) {
                  new TranslationModal(this, {
                    mode: "selection",
                    file: info.file,
                    editor,
                    selectedText: sel,
                  }).open();
                }
              })
          );
          if (extractLinks(sel).length > 0) {
            menu.addItem((item) =>
              item
                .setTitle("VaultPilot：提取选中链接为文章笔记")
                .setIcon("file-down")
                .onClick(() => this.openArticleExtractorModal(sel))
            );
          }
        }
        if (info.file && info.file.extension === "md") {
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot AI：左右对照翻译（悬浮还原）")
              .setIcon("columns-2")
              .onClick(uiAction(async () => {
                if (info.file instanceof TFile) {
                  await this.openBilingualTranslateView(info.file);
                }
              }))
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot AI：全文翻译为中文")
              .setIcon("languages")
              .onClick(() => {
                if (info.file instanceof TFile) {
                  new TranslationModal(this, { mode: "article", file: info.file }).open();
                }
              })
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot：导出为分享图片")
              .setIcon("image")
              .onClick(() => {
                if (info.file instanceof TFile) {
                  this.openShareImageExportForActiveNote(info.file);
                }
              })
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot AI：总结当前笔记")
              .setIcon("bot")
              .onClick(uiAction(() =>
                this.openAICopilot({
                  prompt:
                    "请为当前笔记生成结构化摘要：包含核心结论、3-5 条关键要点以及 2 个可继续深化的思考问题。",
                  autoSend: true,
                  attachActiveNote: true,
                }))
              )
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot：AI 建议文档归属")
              .setIcon("folder-search-2")
              .onClick(() => this.openFilingAdvisorForPath(info.file!.path))
          );
        }
      })
    );

    // File Explorer right-click menu for Document AI Filing Advisor & Translation
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (file instanceof TFile && file.extension === "md") {
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot AI：左右对照翻译（悬浮还原）")
              .setIcon("columns-2")
              .onClick(uiAction(() => this.openBilingualTranslateView(file)))
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot AI：全文翻译为中文")
              .setIcon("languages")
              .onClick(() => new TranslationModal(this, { mode: "article", file }).open())
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot：导出为分享图片")
              .setIcon("image")
              .onClick(() => this.openShareImageExportForActiveNote(file))
          );
          menu.addItem((item) =>
            item
              .setTitle("VaultPilot：AI 建议文档归属")
              .setIcon("folder-search-2")
              .onClick(() => this.openFilingAdvisorForPath(file.path))
          );
        }
        const collectMd = (target: TAbstractFile): TFile[] => {
          if (target instanceof TFile) {
            return target.extension.toLowerCase() === "md" ? [target] : [];
          }
          if (target instanceof TFolder) {
            return target.children.filter(
              (c): c is TFile => c instanceof TFile && c.extension.toLowerCase() === "md"
            );
          }
          return [];
        };
        const targetNotes = collectMd(file);
        if (targetNotes.length > 0) {
          menu.addItem((item) =>
            item
              .setTitle("发布到公众号")
              .setIcon("send")
              .onClick(() => new NotePubModal(this.app, this, targetNotes, false).open())
          );
          menu.addItem((item) =>
            item
              .setTitle("合并发布到公众号")
              .setIcon("send")
              .onClick(() => new NotePubModal(this.app, this, targetNotes, true).open())
          );
        }
      })
    );

    this.registerEvent(
      this.app.workspace.on("files-menu", (menu, files) => {
        const mdNotes = files.filter(
          (f): f is TFile => f instanceof TFile && f.extension.toLowerCase() === "md"
        );
        if (mdNotes.length === 0) return;
        menu.addItem((item) =>
          item
            .setTitle("发布到公众号")
            .setIcon("send")
            .onClick(() => new NotePubModal(this.app, this, mdNotes, false).open())
        );
        menu.addItem((item) =>
          item
            .setTitle("合并发布到公众号")
            .setIcon("send")
            .onClick(() => new NotePubModal(this.app, this, mdNotes, true).open())
        );
      })
    );

    this.applyReadingTheme();
    this.addSettingTab(new VaultPilotSettingTab(this.app, this));

    // Debounced live refresh + 3000ms throttled editor interaction telemetry
    this.debouncedRefresh = debounce(() => {
      this.refreshOpenViews();
      this.readingRailManager.refresh();
    }, 1500, true);

    this.debouncedTrackInteraction = debounce(
      (file?: TFile) => {
        this.telemetryService.trackInteraction(file).catch(() => {});
      },
      3000,
      false
    );

    this.registerEvent(
      this.app.workspace.on("editor-change", (_editor, info) => {
        const file = info?.file instanceof TFile ? info.file : undefined;
        this.debouncedTrackInteraction(file);
        this.readingRailManager.scheduleRedraw();
      })
    );

    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        this.applyReadingTheme();
        this.newTabLauncher.enhanceEmptyLeaves();
      })
    );

    this.registerEvent(
      this.app.vault.on("create", (file) => {
        if (file instanceof TFile) this.telemetryService.trackFileCreated(file).catch(() => {});
        this.debouncedRefresh();
      })
    );
    const debouncedRssConfigReload = debounce(
      () => {
        uiAction(() => this.rssService.reloadGroupsFromVaultFile(false))();
      },
      600,
      true
    );

    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file instanceof TFile) {
          this.telemetryService.trackFileModified(file).catch(() => {});
          const cfgPath = (this.settings.rss?.configFilePath || "").trim();
          if (cfgPath && normalizePath(file.path) === normalizePath(cfgPath)) {
            debouncedRssConfigReload();
          }
        }
        this.debouncedRefresh();
      })
    );
    this.registerEvent(this.app.vault.on("delete", () => this.debouncedRefresh()));
    this.registerEvent(this.app.vault.on("rename", () => this.debouncedRefresh()));

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        const active = this.app.workspace.getActiveFile();
        if (active instanceof TFile && active.extension === "md") {
          this.lastActiveMarkdownFile = active;
        }
        this.readingRailManager.refresh();
        this.newTabLauncher.enhanceEmptyLeaves();
        this.readingSettingsPopover.sync();
      })
    );
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.readingRailManager.refresh();
        this.newTabLauncher.enhanceEmptyLeaves();
        this.readingSettingsPopover.sync();
      })
    );

    this.app.workspace.onLayoutReady(uiAction(async () => {
      if (this.unloaded) return;
      const initialActive = this.app.workspace.getActiveFile();
      if (initialActive instanceof TFile && initialActive.extension === "md") {
        this.lastActiveMarkdownFile = initialActive;
      }
      if (this.pendingV2MigrationSave) {
        this.pendingV2MigrationSave = false;
        await this.saveSettings();
      }
      if (this.unloaded) return;
      this.applyReadingTheme();
      this.readingRailManager.refresh();
      this.newTabLauncher.enhanceEmptyLeaves();
      this.readingSettingsPopover.sync();

      if (this.settings.openOnStartup) {
        const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_WORKBENCH);
        if (existing.length === 0) {
          await this.openWorkbenchView("pulse");
        }
      }

      if (this.unloaded) return;
      await this.rssService.onLayoutReady();
      if (this.wxlinkInitPromise) {
        await this.wxlinkInitPromise;
      }
      // 卸载可能发生在初始化等待期间，恢复后不能再启动后台循环或新增计时器。
      if (this.unloaded) return;
      this.wxlinkService.onLayoutReady();

      // Defer heavy vault audit and CLI agent detection until after first paint
      this.deferredStartupTimers.push(
        window.setTimeout(() => {
          uiAction(() => this.runVaultAuditAndUpdateStatus(), "知识库审计失败，请重试")();
        }, 1500),
        window.setTimeout(() => {
          uiAction(async () => {
            await this.agentDetector.scanAll(true);
            this.refreshAICopilotOnly();
          }, "Agent 扫描失败，请手动重试")();
        }, 2500)
      );
    }));
  }

  onunload(): void {
    this.unloaded = true;
    for (const id of this.deferredStartupTimers) {
      window.clearTimeout(id);
    }
    this.deferredStartupTimers = [];
    this.rssService?.dispose();
    this.wxlinkService?.dispose();
    this.focusTimer?.dispose();
    this.readingRailManager?.detach();
    this.readingSettingsPopover?.cleanup();
    this.newTabLauncher?.cleanup();
    this.asrFloatingWindow?.destroy();
    this.applyWindowTransparency("off", true);
    this.appliedWindowGlassMode = null;
    document.body.classList.remove(
      ...MANAGED_THEME_CLASSES,
      "vp-cloze-mask",
      "vp-zen-focus"
    );
    document.body.style.removeProperty("--vp-read-font-size");
    document.body.style.removeProperty("--vp-read-line-height");
    document.body.style.removeProperty("--vp-glass-alpha");
    document.body.style.removeProperty("--vp-glass-blur");
    document.body.style.removeProperty("--vp-glass-wallpaper-url");
    document.body.style.removeProperty("--vp-wallpaper-blur");
    document.body.style.removeProperty("--vp-wallpaper-opacity");
    document.body.style.removeProperty("--vp-wallpaper-brightness");
    document.body.style.removeProperty("--vp-wallpaper-saturate");
    document.body.style.removeProperty("--vp-wallpaper-pos");
    for (const url of this.builtInArtworkUrls.values()) URL.revokeObjectURL(url);
    this.builtInArtworkUrls.clear();
    this.clearCustomAccentVars();
  }

  async setVisualStyle(style: VisualStyleId): Promise<void> {
    this.settings.readingTheme.visualStyle = style;
    await this.saveSettings();
    this.applyReadingTheme();
    this.refreshOpenViews();
  }

  async setHeroMode(mode: HeroMode): Promise<void> {
    this.settings.readingTheme.heroMode = mode;
    await this.saveSettings();
    this.applyReadingTheme();
    this.refreshOpenViews();
  }

  async applyThemeRecipe(recipeId: ThemeRecipeId): Promise<void> {
    const recipe = THEME_RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return;
    const rt = this.settings.readingTheme;
    rt.visualStyle = recipe.visualStyle;
    rt.accent = recipe.accent;
    rt.heroMode = recipe.heroMode;
    rt.heroHeight = recipe.heroHeight;
    rt.glassMode = recipe.glassMode;
    rt.glassBackdrop = recipe.glassBackdrop;
    rt.glassOpacity = recipe.glassOpacity;
    rt.glassBlurPx = recipe.glassBlurPx;
    rt.wallpaperBlurPx = recipe.wallpaperBlurPx;
    rt.wallpaperOpacity = recipe.wallpaperOpacity;
    rt.fontPreset = recipe.fontPreset;
    rt.cornerStyle = recipe.cornerStyle;
    rt.surfaceDepth = recipe.surfaceDepth;
    if (recipe.bannerImagePath) {
      this.settings.heroAutoByTime = false;
      if (this.resolveImageResourceUrl(recipe.bannerImagePath)) {
        this.settings.bannerImagePath = recipe.bannerImagePath;
      } else if (recipe.fallbackBannerImagePath && this.resolveImageResourceUrl(recipe.fallbackBannerImagePath)) {
        this.settings.bannerImagePath = recipe.fallbackBannerImagePath;
      } else {
        this.settings.bannerImagePath = recipe.bannerImagePath;
      }
    }
    this.settings.heroCompact = recipe.heroHeight === "compact";
    await this.saveSettings();
    this.applyReadingTheme();
    this.refreshOpenViews();
    new Notice(`已应用主题套装：${recipe.label}`);
  }

  async resetThemeToDefaults(): Promise<void> {
    this.settings.readingTheme = { ...DEFAULT_SETTINGS.readingTheme };
    this.settings.bannerImagePath = DEFAULT_SETTINGS.bannerImagePath;
    this.settings.heroAutoByTime = DEFAULT_SETTINGS.heroAutoByTime;
    this.settings.heroCompact = DEFAULT_SETTINGS.heroCompact;
    this.settings.workbenchWidth = DEFAULT_SETTINGS.workbenchWidth;
    await this.saveSettings();
    this.applyReadingTheme();
    this.refreshOpenViews();
    new Notice("已恢复默认主题与排版设置");
  }

  async importLocalImageToVault(file: File, kind: "hero" | "wallpaper"): Promise<string | null> {
    try {
      const folder = "附件";
      await ensureFolderExists(this.app, folder);
      const rawName = file.name || `${kind}.png`;
      const dot = rawName.lastIndexOf(".");
      const ext = dot > 0 ? rawName.slice(dot + 1).toLowerCase() : "png";
      const stem = sanitizeFileName(dot > 0 ? rawName.slice(0, dot) : rawName);
      const prefix = kind === "hero" ? "hero-" : "bg-";
      const cleanName = stem.startsWith(prefix) ? stem : `${prefix}${stem}`;
      const targetPath = await getUniqueFilePath(this.app, `${folder}/${cleanName}.${ext}`);
      const buffer = await file.arrayBuffer();
      await this.app.vault.adapter.writeBinary(targetPath, buffer);
      new Notice(`已导入图片到库：${targetPath}`);
      return targetPath;
    } catch (err) {
      new Notice(`导入图片失败：${String((err as Error)?.message ?? err)}`);
      return null;
    }
  }

  resolveImageResourceUrl(pathOrUrl: string): string | null {
    const raw = (pathOrUrl ?? "").trim();
    if (!raw) return null;
    const builtIn = getBuiltInArtwork(raw);
    if (builtIn) {
      const cached = this.builtInArtworkUrls.get(raw);
      if (cached) return cached;

      // Keep large encoded images out of CSS custom properties.
      const encoded = builtIn.url.slice(builtIn.url.indexOf(",") + 1);
      const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
      const resourceUrl = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
      this.builtInArtworkUrls.set(raw, resourceUrl);
      return resourceUrl;
    }
    if (/^https?:\/\//i.test(raw)) {
      return raw.replace(/[\r\n"']/g, "");
    }
    const norm = normalizePath(raw);
    const file = this.app.vault.getAbstractFileByPath(norm);
    if (!(file instanceof TFile)) return null;
    try {
      const resourcePath = this.app.vault.getResourcePath(file);
      return resourcePath ? resourcePath.replace(/[\r\n"]/g, "") : null;
    } catch {
      return null;
    }
  }

  getVaultBasePath(): string | undefined {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) {
      return adapter.getBasePath();
    }
    const maybe = (adapter as unknown as { basePath?: string }).basePath;
    return typeof maybe === "string" ? maybe : undefined;
  }

  getLastActiveMarkdownFile(): TFile | null {
    const active = this.app.workspace.getActiveFile();
    if (active instanceof TFile && active.extension === "md") {
      this.lastActiveMarkdownFile = active;
      return active;
    }
    if (
      this.lastActiveMarkdownFile &&
      this.app.vault.getAbstractFileByPath(this.lastActiveMarkdownFile.path) instanceof TFile
    ) {
      return this.lastActiveMarkdownFile;
    }
    return null;
  }

  resolveActiveHeroPath(): string {
    const presets = this.settings.heroPresets ?? [];
    let targetPath = this.settings.bannerImagePath;

    if (this.settings.heroAutoByTime && presets.length > 0) {
      const h = new Date().getHours();
      const slot =
        h >= 5 && h < 11
          ? "morning"
          : h >= 11 && h < 16
          ? "afternoon"
          : h >= 16 && h < 19
          ? "evening"
          : "night";
      const timeMatch = presets.find(
        (p) => p.timeSlot === slot && this.resolveImageResourceUrl(p.path)
      );
      if (timeMatch) {
        targetPath = timeMatch.path;
      }
    }

    return targetPath;
  }

  resolveActiveHeroImageUrl(role: "hero" | "wallpaper" = "hero"): string | null {
    const presets = this.settings.heroPresets ?? [];
    const targetPath = this.resolveActiveHeroPath();

    if (role === "wallpaper") {
      const pairedPath = presets.find((preset) => preset.path === targetPath)?.wallpaperPath;
      const pairedUrl = pairedPath && this.resolveImageResourceUrl(pairedPath);
      if (pairedUrl) return pairedUrl;
    }

    const directUrl = this.resolveImageResourceUrl(targetPath);
    if (directUrl) return directUrl;

    for (const preset of presets) {
      const url = this.resolveImageResourceUrl(preset.path);
      if (!url) continue;
      if (role === "wallpaper" && preset.wallpaperPath) {
        return this.resolveImageResourceUrl(preset.wallpaperPath) ?? url;
      }
      return url;
    }
    return null;
  }

  resolveActiveWallpaperUrl(): string | null {
    const rt = this.settings.readingTheme;
    if (rt.glassBackdrop === "aurora") return null;

    return this.resolveActiveHeroImageUrl("wallpaper");
  }

  private clearCustomAccentVars(): void {
    const st = document.body.style;
    st.removeProperty("--vp-accent");
    st.removeProperty("--vp-accent-strong");
    st.removeProperty("--vp-accent-bright");
    st.removeProperty("--vp-accent-soft");
    st.removeProperty("--vp-accent-softer");
    st.removeProperty("--vp-accent-border");
  }

  private applyHexAccentVars(hexRaw: string): void {
    const cleaned = hexRaw.trim();
    const m6 = /^#([0-9a-f]{6})$/i.exec(cleaned);
    const m3 = /^#([0-9a-f]{3})$/i.exec(cleaned);
    let r = 82;
    let g = 100;
    let b = 216;
    if (m6) {
      r = parseInt(m6[1].slice(0, 2), 16);
      g = parseInt(m6[1].slice(2, 4), 16);
      b = parseInt(m6[1].slice(4, 6), 16);
    } else if (m3) {
      r = parseInt(m3[1][0] + m3[1][0], 16);
      g = parseInt(m3[1][1] + m3[1][1], 16);
      b = parseInt(m3[1][2] + m3[1][2], 16);
    }
    const isDark = document.body.classList.contains("theme-dark");
    const mix = (c: number, target: number, ratio: number) =>
      Math.max(0, Math.min(255, Math.round(c + (target - c) * ratio)));
    const toHex = (nr: number, ng: number, nb: number) =>
      `#${[nr, ng, nb].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

    const baseHex = toHex(r, g, b);
    const strongHex = isDark
      ? toHex(mix(r, 255, 0.2), mix(g, 255, 0.2), mix(b, 255, 0.2))
      : toHex(mix(r, 0, 0.18), mix(g, 0, 0.18), mix(b, 0, 0.18));
    const brightHex = toHex(mix(r, 255, 0.24), mix(g, 255, 0.24), mix(b, 255, 0.24));

    const st = document.body.style;
    st.setProperty("--vp-accent", isDark ? brightHex : baseHex);
    st.setProperty("--vp-accent-strong", strongHex);
    st.setProperty("--vp-accent-bright", brightHex);
    st.setProperty("--vp-accent-soft", `rgba(${r}, ${g}, ${b}, ${isDark ? 0.2 : 0.12})`);
    st.setProperty("--vp-accent-softer", `rgba(${r}, ${g}, ${b}, ${isDark ? 0.11 : 0.06})`);
    st.setProperty("--vp-accent-border", `rgba(${r}, ${g}, ${b}, ${isDark ? 0.42 : 0.32})`);
  }

  private setBodyCssProp(name: string, value: string): void {
    if (document.body.style.getPropertyValue(name) !== value) {
      document.body.style.setProperty(name, value);
    }
  }

  private removeBodyCssProp(name: string): void {
    if (document.body.style.getPropertyValue(name)) {
      document.body.style.removeProperty(name);
    }
  }

  public applyWindowTransparency(mode: GlassMode, force = false): { supported: boolean; message: string } {
    if (!force && this.appliedWindowGlassMode === mode && this.lastWindowGlassStatus !== null) {
      return this.lastWindowGlassStatus;
    }

    let win: {
      setBackgroundMaterial?: (material: string) => void;
      setBackgroundColor?: (color: string) => void;
      setVibrancy?: (type: string | null, options?: { animationDuration?: number }) => void;
    } | null = null;

    try {
      const req = (window as unknown as { require?: (id: string) => unknown }).require;
      if (typeof req === "function") {
        let remoteMod: { getCurrentWindow?: () => typeof win } | undefined;
        try {
          remoteMod = req("@electron/remote") as { getCurrentWindow?: () => typeof win };
        } catch {
          remoteMod = undefined;
        }
        if (!remoteMod) {
          try {
            const electronMod = req("electron") as {
              remote?: { getCurrentWindow?: () => typeof win };
            };
            remoteMod = electronMod?.remote;
          } catch {
            remoteMod = undefined;
          }
        }
        win = remoteMod?.getCurrentWindow?.() ?? null;
      }
    } catch {
      win = null;
    }

    if (mode === "window-mica" || mode === "window-acrylic") {
      if (!document.body.classList.contains("is-translucent")) {
        document.body.classList.add("is-translucent");
        this.addedTranslucentClass = true;
      }

      if (process.platform === "win32" && typeof win?.setBackgroundMaterial === "function") {
        try {
          const mat = mode === "window-mica" ? "mica" : "acrylic";
          win.setBackgroundMaterial(mat);
          win.setBackgroundColor?.("#00000000");
          const status = {
            supported: true,
            message:
              mode === "window-mica"
                ? "已启用 Win11 Mica 云母原生窗口材质"
                : "已启用 Win11 Acrylic 亚克力原生窗口材质（Win11 DWM 规范在失焦时会退回纯色，若需双屏零变色建议切换「壁纸磨砂玻璃」）",
          };
          this.appliedWindowGlassMode = mode;
          this.lastWindowGlassStatus = status;
          return status;
        } catch {
          // fall through to graceful fallback message
        }
      } else if (process.platform === "darwin" && typeof win?.setVibrancy === "function") {
        try {
          const macMaterial = mode === "window-mica" ? "sidebar" : "under-window";
          win.setVibrancy(macMaterial);
          win.setBackgroundColor?.("#00000000");
          this.appliedNativeVibrancy = true;
          const translucencyEnabled = Boolean(
            (this.app.vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.("translucency")
          );
          const label =
            mode === "window-mica"
              ? "macOS 原生柔和毛玻璃（Sidebar Vibrancy）"
              : "macOS 原生通透毛玻璃（Under-Window Vibrancy）";
          const status = {
            supported: true,
            message: translucencyEnabled
              ? `已启用 ${label}（已关闭多余二次模糊以保持 120Hz 顺滑）`
              : `已启用 ${label}（建议同时开启 Obsidian「外观 → 半透明窗口」并关闭系统「降低透明度」；全屏请使用平铺而非原生绿色全屏空间）`,
          };
          this.appliedWindowGlassMode = mode;
          this.lastWindowGlassStatus = status;
          return status;
        } catch {
          // fall through to graceful fallback message
        }
      }

      const fallback = {
        supported: false,
        message:
          "当前 Obsidian 未暴露 Electron 原生窗口材质接口，已启用透明 CSS（可搭配 Mica For Everyone 透出桌面，或切换「壁纸磨砂玻璃」实现开箱即用零残影磨砂）",
      };
      this.appliedWindowGlassMode = mode;
      this.lastWindowGlassStatus = fallback;
      return fallback;
    }

    // Reset native window transparency for "off" and "wallpaper-glass"
    if (this.addedTranslucentClass) {
      document.body.classList.remove("is-translucent");
      this.addedTranslucentClass = false;
    }
    try {
      if (process.platform === "win32" && typeof win?.setBackgroundMaterial === "function") {
        if (force || this.appliedWindowGlassMode === "window-mica" || this.appliedWindowGlassMode === "window-acrylic") {
          win.setBackgroundMaterial("none");
        }
      } else if (process.platform === "darwin" && typeof win?.setVibrancy === "function") {
        if (this.appliedNativeVibrancy) {
          const translucencyEnabled = Boolean(
            (this.app.vault as unknown as { getConfig?: (key: string) => unknown }).getConfig?.("translucency")
          );
          win.setVibrancy(translucencyEnabled ? "under-window" : null);
          this.appliedNativeVibrancy = false;
        }
      }
    } catch {
      // ignore teardown errors
    }

    const status =
      mode === "wallpaper-glass"
        ? { supported: true, message: "已启用壁纸磨砂玻璃（全平台零残影渲染）" }
        : { supported: true, message: "已关闭全局磨砂，使用纯净实色主题" };
    this.appliedWindowGlassMode = mode;
    this.lastWindowGlassStatus = mode === "off" ? null : status;
    return status;
  }

  applyReadingTheme(): void {
    const rt = this.settings.readingTheme;
    const cl = document.body.classList;
    const desired = new Set<string>();

    const validStyles: VisualStyleId[] = [
      "mist-azure",
      "warm-paper",
      "pastel-aurora",
      "midnight-indigo",
    ];
    const visualStyle: VisualStyleId = validStyles.includes(rt.visualStyle)
      ? rt.visualStyle
      : "mist-azure";
    desired.add(`vp-style-${visualStyle}`);

    const validAccents: ReadingAccentPreset[] = [
      "indigo",
      "emerald",
      "terracotta",
      "violet",
      "amber",
      "theme",
      "minimal",
      "custom",
    ];
    const accent: ReadingAccentPreset = validAccents.includes(rt.accent) ? rt.accent : "indigo";
    desired.add(`vp-read-accent-${accent}`);

    const fixedAccentHex: Partial<Record<ReadingAccentPreset, string>> = {
      terracotta: "#c85a3a",
      violet: "#7454d9",
      amber: "#b87314",
    };
    if (accent === "custom") {
      this.applyHexAccentVars(rt.customAccentColor || "#5264d8");
    } else if (fixedAccentHex[accent]) {
      this.applyHexAccentVars(fixedAccentHex[accent]!);
    } else {
      this.clearCustomAccentVars();
    }

    const cornerStyle: CornerStylePreset =
      rt.cornerStyle === "sharp" || rt.cornerStyle === "soft" ? rt.cornerStyle : "rounded";
    const surfaceDepth: SurfaceDepthPreset =
      rt.surfaceDepth === "flat" || rt.surfaceDepth === "elevated" ? rt.surfaceDepth : "balanced";
    desired.add(`vp-radius-${cornerStyle}`);
    desired.add(`vp-depth-${surfaceDepth}`);

    if (rt.chromeTheme) {
      desired.add("vp-chrome-theme");
    }

    if (rt.showProperties === false) {
      desired.add("vp-hide-properties");
    }

    if (this.settings.modules.readingRail) {
      desired.add("vp-minimap-on");
    }

    if (rt.enabled) {
      const fontPreset: ReadingFontPreset =
        rt.fontPreset === "serif" || rt.fontPreset === "wenkai" ? rt.fontPreset : "sans";
      desired.add("vp-reading-theme");
      desired.add(`vp-read-w-${rt.width}`);
      desired.add(`vp-font-${fontPreset}`);
      if (rt.topProgressBar) {
        desired.add("vp-reading-topbar-on");
      }
      this.setBodyCssProp("--vp-read-font-size", `${rt.fontSizePx}px`);
      this.setBodyCssProp("--vp-read-line-height", String(rt.lineHeight));
    } else {
      this.removeBodyCssProp("--vp-read-font-size");
      this.removeBodyCssProp("--vp-read-line-height");
    }

    // Dual-Mode Global Frosted Glass
    const alpha = Math.min(0.94, Math.max(0.55, Number(rt.glassOpacity ?? 0.78)));
    const blurPx = Math.min(30, Math.max(6, Math.round(Number(rt.glassBlurPx ?? 18))));
    const wpBlur = Math.min(40, Math.max(0, Math.round(Number(rt.wallpaperBlurPx ?? 24))));
    const wpOpacity = Math.min(1, Math.max(0.15, Number(rt.wallpaperOpacity ?? 0.68)));
    const wpBrightness = Math.min(1.35, Math.max(0.4, Number(rt.wallpaperBrightness ?? 1.0)));
    const wpSaturation = Math.min(1.6, Math.max(0.6, Number(rt.wallpaperSaturation ?? 1.18)));
    const wpPos: WallpaperPositionPreset =
      rt.wallpaperPosition === "top" ||
      rt.wallpaperPosition === "bottom" ||
      rt.wallpaperPosition === "left" ||
      rt.wallpaperPosition === "right"
        ? rt.wallpaperPosition
        : "center";

    if (rt.glassMode === "off") {
      this.removeBodyCssProp("--vp-glass-alpha");
      this.removeBodyCssProp("--vp-glass-blur");
      this.removeBodyCssProp("--vp-glass-wallpaper-url");
      this.removeBodyCssProp("--vp-wallpaper-blur");
      this.removeBodyCssProp("--vp-wallpaper-opacity");
      this.removeBodyCssProp("--vp-wallpaper-brightness");
      this.removeBodyCssProp("--vp-wallpaper-saturate");
      this.removeBodyCssProp("--vp-wallpaper-pos");
      this.applyWindowTransparency("off");
    } else if (rt.glassMode === "wallpaper-glass") {
      desired.add("vp-glass-wallpaper");
      const wallpaperUrl = this.resolveActiveWallpaperUrl();
      if (rt.glassBackdrop === "aurora" || !wallpaperUrl) {
        desired.add("vp-glass-aurora");
        this.removeBodyCssProp("--vp-glass-wallpaper-url");
      } else {
        desired.add("vp-glass-photo");
        if (wpBlur === 0) {
          desired.add("vp-wallpaper-crisp");
        }
        this.setBodyCssProp("--vp-glass-wallpaper-url", `url("${wallpaperUrl}")`);
      }
      this.setBodyCssProp("--vp-glass-alpha", alpha.toFixed(2));
      this.setBodyCssProp("--vp-glass-blur", `${blurPx}px`);
      this.setBodyCssProp("--vp-wallpaper-blur", `${wpBlur}px`);
      this.setBodyCssProp("--vp-wallpaper-opacity", wpOpacity.toFixed(2));
      this.setBodyCssProp("--vp-wallpaper-brightness", wpBrightness.toFixed(2));
      this.setBodyCssProp("--vp-wallpaper-saturate", wpSaturation.toFixed(2));
      this.setBodyCssProp("--vp-wallpaper-pos", wpPos);
      this.applyWindowTransparency("wallpaper-glass");
    } else {
      desired.add("vp-glass-window");
      desired.add(rt.glassMode === "window-mica" ? "vp-glass-mica" : "vp-glass-acrylic");
      this.removeBodyCssProp("--vp-glass-wallpaper-url");
      this.setBodyCssProp("--vp-glass-alpha", alpha.toFixed(2));
      this.setBodyCssProp("--vp-glass-blur", `${blurPx}px`);
      this.applyWindowTransparency(rt.glassMode);
    }

    for (const cls of MANAGED_THEME_CLASSES) {
      if (!desired.has(cls) && cl.contains(cls)) {
        cl.remove(cls);
      }
    }
    for (const cls of desired) {
      if (!cl.contains(cls)) {
        cl.add(cls);
      }
    }

    this.readingRailManager?.refresh();
    this.readingSettingsPopover?.sync();
  }

  /** Sets the 3-tier Markdown reading width preset and applies it globally. */
  async setReadingWidth(width: ReadingWidthPreset): Promise<void> {
    this.settings.readingTheme.width = width;
    this.settings.readingTheme.enabled = true;
    this.applyReadingTheme();
    await this.saveSettings();
  }

  syncRuntimeModules(): void {
    document.body.classList.toggle("vp-minimap-on", Boolean(this.settings.modules.readingRail));
    this.readingRailManager.refresh();
    this.newTabLauncher.enhanceEmptyLeaves();
    this.readingSettingsPopover?.sync();
  }

  openTranslationModalForActiveNote(): void {
    const active = this.app.workspace.getActiveFile();
    if (!(active instanceof TFile) || active.extension !== "md") {
      new Notice("请先打开一篇 Markdown 笔记");
      return;
    }
    new TranslationModal(this, { mode: "article", file: active }).open();
  }

  openShareImageExportForActiveNote(file?: TFile): void {
    const active = this.app.workspace.getActiveFile();
    const target =
      file ??
      (active instanceof TFile && active.extension === "md" ? active : this.getLastActiveMarkdownFile());
    if (!(target instanceof TFile) || target.extension !== "md") {
      new Notice("请先打开一篇 Markdown 笔记");
      return;
    }
    new ShareImageExportModal(this, { source: "note", file: target }).open();
  }

  async openBilingualTranslateView(file?: TFile, autoStart = false): Promise<void> {
    const active = this.app.workspace.getActiveFile();
    const target =
      file ??
      (active instanceof TFile && active.extension === "md" ? active : this.getLastActiveMarkdownFile());
    if (!(target instanceof TFile) || target.extension !== "md") {
      new Notice("请先打开一篇 Markdown 笔记");
      return;
    }

    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_BILINGUAL_TRANSLATE);
    let leaf = leaves[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({
        type: VIEW_TYPE_BILINGUAL_TRANSLATE,
        active: true,
      });
    }
    await this.app.workspace.revealLeaf(leaf);
    if (leaf.view instanceof BilingualTranslateView) {
      await leaf.view.openFile(target, { autoStart });
    }
  }

  async loadSettings(): Promise<void> {
    const saved = await this.loadData();
    const needsV2Migration = !saved?.designVersion || Number(saved.designVersion) < 2;
    this.pendingV2MigrationSave = needsV2Migration;

    const mergedProtected = Array.from(
      new Set([...(DEFAULT_SETTINGS.protectedAssets ?? []), ...(saved?.protectedAssets ?? [])])
    );
    const obsoleteHeroPaths = new Set([
      "附件/hero-pano-coast.jpg",
      "附件/hero-pano-bamboo.jpg",
      "附件/hero-pano-fjord.jpg",
      "附件/hero-pano-night.jpg",
      "附件/hero-4k-coast.jpg",
      "附件/hero-4k-forest.jpg",
      "附件/hero-4k-fjord.jpg",
      "附件/home-dashboard-hero.jpg",
      "附件/hero-golden-coast.jpg",
      "附件/hero-misty-bamboo.jpg",
      "附件/hero-starlit-night.jpg",
    ]);
    const savedPresets = Array.isArray(saved?.heroPresets) ? saved.heroPresets : [];
    const presetMap = new Map(DEFAULT_SETTINGS.heroPresets.map((p) => [p.path, p]));
    for (const p of savedPresets) {
      if (p?.path && migrateBuiltInArtworkPath(p.path) === p.path &&
          !obsoleteHeroPaths.has(p.path) && !presetMap.has(p.path)) {
        presetMap.set(p.path, p);
      }
    }
    const obsoleteWpPaths = new Set([
      "附件/bg-ambient-fjord.jpg",
      "附件/bg-ambient-night.jpg",
      "附件/bg-ambient-bamboo.jpg",
      "附件/bg-4k-coast.jpg",
      "附件/bg-4k-forest.jpg",
      "附件/bg-4k-fjord.jpg",
      "附件/hero-golden-coast.jpg",
    ]);
    const savedWpPresets = Array.isArray(saved?.wallpaperPresets) ? saved.wallpaperPresets : [];
    const wpPresetMap = new Map(DEFAULT_SETTINGS.wallpaperPresets.map((p) => [p.path, p]));
    for (const p of savedWpPresets) {
      if (p?.path && !obsoleteWpPaths.has(p.path) && !wpPresetMap.has(p.path)) {
        wpPresetMap.set(p.path, p);
      }
    }

    const validWidths: WorkbenchWidthPreset[] = ["fluid", "wide", "centered"];
    const workbenchWidth: WorkbenchWidthPreset = validWidths.includes(saved?.workbenchWidth)
      ? saved.workbenchWidth
      : DEFAULT_SETTINGS.workbenchWidth;

    const validWeChatThemes: WeChatThemeId[] = [
      "obsidian-light",
      "mason-green",
      "apple-minimal",
      "cobalt-tech",
      "editorial-warm",
      "orange-heart",
      "minimal-magazine",
      "mist-bamboo",
      "violet-grace",
      "rose-editorial",
      "indigo-classic",
      "custom",
    ];
    let wechatTheme: WeChatThemeId = DEFAULT_SETTINGS.wechatTheme;
    if (saved?.wechatTheme === "tech-slate") {
      wechatTheme = "cobalt-tech";
    } else if (validWeChatThemes.includes(saved?.wechatTheme)) {
      wechatTheme = saved.wechatTheme;
    }

    const mergedAi = {
      ...DEFAULT_SETTINGS.ai,
      ...(saved?.ai ?? {}),
    };
    if (typeof mergedAi.temperature !== "number" || Number.isNaN(mergedAi.temperature)) {
      mergedAi.temperature = DEFAULT_SETTINGS.ai.temperature;
    }
    if (typeof mergedAi.redactSecrets !== "boolean") {
      mergedAi.redactSecrets = DEFAULT_SETTINGS.ai.redactSecrets;
    }
    if (typeof mergedAi.passVaultCwd !== "boolean") {
      mergedAi.passVaultCwd = DEFAULT_SETTINGS.ai.passVaultCwd;
    }
    if (typeof mergedAi.systemPrompt !== "string" || !mergedAi.systemPrompt.trim()) {
      mergedAi.systemPrompt = DEFAULT_SETTINGS.ai.systemPrompt;
    }
    if (typeof mergedAi.piCliPath !== "string") {
      mergedAi.piCliPath = DEFAULT_SETTINGS.ai.piCliPath;
    }
    if (typeof mergedAi.piCliModel !== "string") {
      mergedAi.piCliModel = DEFAULT_SETTINGS.ai.piCliModel;
    }

    const validGlassModes: GlassMode[] = [
      "off",
      "wallpaper-glass",
      "window-mica",
      "window-acrylic",
    ];
    const validGlassBackdrops: GlassBackdropSource[] = ["hero", "aurora", "custom"];
    const validVisualStyles: VisualStyleId[] = [
      "mist-azure",
      "warm-paper",
      "pastel-aurora",
      "midnight-indigo",
    ];
    const validAccents: ReadingAccentPreset[] = [
      "indigo",
      "emerald",
      "terracotta",
      "violet",
      "amber",
      "theme",
      "minimal",
      "custom",
    ];
    const validCorners: CornerStylePreset[] = ["sharp", "rounded", "soft"];
    const validDepths: SurfaceDepthPreset[] = ["flat", "balanced", "elevated"];
    const validHeroHeights: HeroHeightPreset[] = ["compact", "standard", "tall"];
    const validHeroFits: HeroFitMode[] = ["contain-blur", "cover", "natural"];
    const validWpPositions: WallpaperPositionPreset[] = ["center", "top", "bottom", "left", "right"];

    const savedThemeRev = Number(
      (saved?.readingTheme as { themeRev?: unknown } | undefined)?.themeRev ?? 0
    );
    const needsThemeRev3 = Boolean(saved?.readingTheme) && savedThemeRev < 3;
    const needsThemeRev4 = Boolean(saved?.readingTheme) && savedThemeRev < 4;
    const needsThemeRev5 = Boolean(saved?.readingTheme) && savedThemeRev < 5;
    const needsThemeRev6 = Boolean(saved?.readingTheme) && savedThemeRev < 6;
    const needsThemeRev7 = Boolean(saved?.readingTheme) && savedThemeRev < 7;
    if (needsThemeRev3 || needsThemeRev4 || needsThemeRev5 || needsThemeRev6 || needsThemeRev7) {
      this.pendingV2MigrationSave = true;
    }

    const mergedReadingTheme = {
      ...DEFAULT_SETTINGS.readingTheme,
      ...(saved?.readingTheme ?? {}),
    };
    if (needsV2Migration) {
      mergedReadingTheme.accent = "indigo";
      mergedReadingTheme.visualStyle = "mist-azure";
      mergedReadingTheme.heroMode = "pixel";
      mergedReadingTheme.glassMode = "wallpaper-glass";
      mergedReadingTheme.glassBackdrop = "aurora";
    }
    if (needsThemeRev3) {
      mergedReadingTheme.themeRev = 3;
      mergedReadingTheme.heroFitMode = "cover";
      if (mergedReadingTheme.heroFocalY === 48) {
        mergedReadingTheme.heroFocalY = 38;
      }
      if (mergedReadingTheme.heroOverlayOpacity === 0.18) {
        mergedReadingTheme.heroOverlayOpacity = 0.1;
      }
      if (mergedReadingTheme.wallpaperBlurPx === 24) {
        mergedReadingTheme.wallpaperBlurPx = 6;
      }
      if (
        mergedReadingTheme.wallpaperOpacity === 0.68 ||
        mergedReadingTheme.wallpaperOpacity === 0.72
      ) {
        mergedReadingTheme.wallpaperOpacity = 0.85;
      }
    }
    let migratedBannerPath =
      typeof saved?.bannerImagePath === "string" && saved.bannerImagePath.trim()
        ? saved.bannerImagePath
        : DEFAULT_SETTINGS.bannerImagePath;
    const replacementBannerPath = migrateBuiltInArtworkPath(migratedBannerPath);
    if (replacementBannerPath !== migratedBannerPath) {
      migratedBannerPath = replacementBannerPath;
      this.pendingV2MigrationSave = true;
    }
    if (needsThemeRev4) {
      mergedReadingTheme.themeRev = 4;
      if (
        migratedBannerPath === "附件/hero-golden-coast.jpg" ||
        migratedBannerPath === "附件/home-dashboard-hero.jpg"
      ) {
        migratedBannerPath = "附件/hero-pano-coast.jpg";
        mergedReadingTheme.heroFocalY = 50;
      } else if (migratedBannerPath === "附件/hero-misty-bamboo.jpg") {
        migratedBannerPath = "附件/hero-pano-bamboo.jpg";
        mergedReadingTheme.heroFocalY = 50;
      } else if (migratedBannerPath === "附件/hero-starlit-night.jpg") {
        migratedBannerPath = "附件/hero-pano-night.jpg";
        mergedReadingTheme.heroFocalY = 50;
      } else if (mergedReadingTheme.heroFocalY === 38) {
        mergedReadingTheme.heroFocalY = 50;
      }
    }
    if (needsThemeRev5) {
      mergedReadingTheme.themeRev = 5;
      if (mergedReadingTheme.glassBackdrop === "custom") {
        mergedReadingTheme.glassBackdrop = "hero";
      }
    }
    if (needsThemeRev6) {
      mergedReadingTheme.themeRev = 6;
      const remap4k: Record<string, string> = {
        "附件/hero-pano-coast.jpg": "附件/hero-4k-coast.jpg",
        "附件/hero-pano-bamboo.jpg": "附件/hero-4k-forest.jpg",
        "附件/hero-pano-fjord.jpg": "附件/hero-4k-fjord.jpg",
        "附件/hero-pano-night.jpg": "附件/hero-4k-night.jpg",
      };
      if (remap4k[migratedBannerPath]) {
        migratedBannerPath = remap4k[migratedBannerPath];
      }
      if (mergedReadingTheme.wallpaperBlurPx === 4 || mergedReadingTheme.wallpaperBlurPx === 6) {
        mergedReadingTheme.wallpaperBlurPx = 0;
      }
      if (
        mergedReadingTheme.wallpaperOpacity === 0.85 ||
        mergedReadingTheme.wallpaperOpacity === 0.88
      ) {
        mergedReadingTheme.wallpaperOpacity = 0.9;
      }
    }
    if (needsThemeRev7) {
      mergedReadingTheme.themeRev = 7;
      const remapCurated: Record<string, string> = {
        "附件/hero-4k-coast.jpg": "附件/hero-4k-dunes.jpg",
        "附件/hero-4k-forest.jpg": "附件/hero-4k-valley.jpg",
        "附件/hero-4k-fjord.jpg": "附件/hero-4k-aurora.jpg",
        "附件/hero-pano-coast.jpg": "附件/hero-4k-dunes.jpg",
        "附件/hero-pano-bamboo.jpg": "附件/hero-4k-valley.jpg",
        "附件/hero-pano-fjord.jpg": "附件/hero-4k-aurora.jpg",
        "附件/hero-pano-night.jpg": "附件/hero-4k-night.jpg",
        "附件/home-dashboard-hero.jpg": "附件/hero-4k-valley.jpg",
        "附件/hero-golden-coast.jpg": "附件/hero-4k-dunes.jpg",
        "附件/hero-misty-bamboo.jpg": "附件/hero-4k-valley.jpg",
        "附件/hero-starlit-night.jpg": "附件/hero-4k-night.jpg",
      };
      if (remapCurated[migratedBannerPath]) {
        migratedBannerPath = remapCurated[migratedBannerPath];
      }
    }
    if (!validHeroFits.includes(mergedReadingTheme.heroFitMode)) {
      mergedReadingTheme.heroFitMode = DEFAULT_SETTINGS.readingTheme.heroFitMode;
    }

    if (typeof mergedReadingTheme.chromeTheme !== "boolean") {
      mergedReadingTheme.chromeTheme = DEFAULT_SETTINGS.readingTheme.chromeTheme;
    }
    if (typeof mergedReadingTheme.topProgressBar !== "boolean") {
      mergedReadingTheme.topProgressBar = DEFAULT_SETTINGS.readingTheme.topProgressBar;
    }
    if (!["sans", "serif", "wenkai"].includes(mergedReadingTheme.fontPreset)) {
      mergedReadingTheme.fontPreset = DEFAULT_SETTINGS.readingTheme.fontPreset;
    }
    if (!validVisualStyles.includes(mergedReadingTheme.visualStyle)) {
      mergedReadingTheme.visualStyle = DEFAULT_SETTINGS.readingTheme.visualStyle;
    }
    if (
      mergedReadingTheme.heroMode !== "minimal" &&
      mergedReadingTheme.heroMode !== "pixel" &&
      mergedReadingTheme.heroMode !== "photo"
    ) {
      mergedReadingTheme.heroMode = DEFAULT_SETTINGS.readingTheme.heroMode;
    }
    const rawGlassMode = String(mergedReadingTheme.glassMode);
    if (rawGlassMode === "window-swca-acrylic" || rawGlassMode === "window-swca-blur") {
      mergedReadingTheme.glassMode = "window-acrylic";
    }
    if (!validGlassModes.includes(mergedReadingTheme.glassMode)) {
      mergedReadingTheme.glassMode = DEFAULT_SETTINGS.readingTheme.glassMode;
    }
    if (!validGlassBackdrops.includes(mergedReadingTheme.glassBackdrop)) {
      mergedReadingTheme.glassBackdrop = DEFAULT_SETTINGS.readingTheme.glassBackdrop;
    }
    if (
      typeof mergedReadingTheme.glassOpacity !== "number" ||
      Number.isNaN(mergedReadingTheme.glassOpacity)
    ) {
      mergedReadingTheme.glassOpacity = DEFAULT_SETTINGS.readingTheme.glassOpacity;
    } else {
      mergedReadingTheme.glassOpacity = Math.min(0.94, Math.max(0.55, mergedReadingTheme.glassOpacity));
    }
    if (
      typeof mergedReadingTheme.glassBlurPx !== "number" ||
      Number.isNaN(mergedReadingTheme.glassBlurPx)
    ) {
      mergedReadingTheme.glassBlurPx = DEFAULT_SETTINGS.readingTheme.glassBlurPx;
    } else {
      mergedReadingTheme.glassBlurPx = Math.min(30, Math.max(6, Math.round(mergedReadingTheme.glassBlurPx)));
    }
    if (!validAccents.includes(mergedReadingTheme.accent)) {
      mergedReadingTheme.accent = DEFAULT_SETTINGS.readingTheme.accent;
    }
    if (
      typeof mergedReadingTheme.customAccentColor !== "string" ||
      !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(mergedReadingTheme.customAccentColor.trim())
    ) {
      mergedReadingTheme.customAccentColor = DEFAULT_SETTINGS.readingTheme.customAccentColor;
    }
    if (!validCorners.includes(mergedReadingTheme.cornerStyle)) {
      mergedReadingTheme.cornerStyle = DEFAULT_SETTINGS.readingTheme.cornerStyle;
    }
    if (!validDepths.includes(mergedReadingTheme.surfaceDepth)) {
      mergedReadingTheme.surfaceDepth = DEFAULT_SETTINGS.readingTheme.surfaceDepth;
    }
    if (typeof mergedReadingTheme.customWallpaperPath !== "string") {
      mergedReadingTheme.customWallpaperPath = DEFAULT_SETTINGS.readingTheme.customWallpaperPath;
    }
    const clampRange = (v: unknown, def: number, min: number, max: number, round = false): number => {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) return def;
      const c = Math.min(max, Math.max(min, n));
      return round ? Math.round(c) : c;
    };
    mergedReadingTheme.wallpaperBlurPx = clampRange(
      mergedReadingTheme.wallpaperBlurPx,
      DEFAULT_SETTINGS.readingTheme.wallpaperBlurPx,
      0,
      40,
      true,
    );
    mergedReadingTheme.wallpaperOpacity = clampRange(
      mergedReadingTheme.wallpaperOpacity,
      DEFAULT_SETTINGS.readingTheme.wallpaperOpacity,
      0.15,
      1.0,
    );
    mergedReadingTheme.wallpaperBrightness = clampRange(
      mergedReadingTheme.wallpaperBrightness,
      DEFAULT_SETTINGS.readingTheme.wallpaperBrightness,
      0.4,
      1.35,
    );
    mergedReadingTheme.wallpaperSaturation = clampRange(
      mergedReadingTheme.wallpaperSaturation,
      DEFAULT_SETTINGS.readingTheme.wallpaperSaturation,
      0.6,
      1.6,
    );
    if (!validWpPositions.includes(mergedReadingTheme.wallpaperPosition)) {
      mergedReadingTheme.wallpaperPosition = DEFAULT_SETTINGS.readingTheme.wallpaperPosition;
    }
    if (!validHeroHeights.includes(mergedReadingTheme.heroHeight)) {
      mergedReadingTheme.heroHeight = saved?.heroCompact ? "compact" : DEFAULT_SETTINGS.readingTheme.heroHeight;
    }
    mergedReadingTheme.heroFocalY = clampRange(
      mergedReadingTheme.heroFocalY,
      DEFAULT_SETTINGS.readingTheme.heroFocalY,
      0,
      100,
      true,
    );
    mergedReadingTheme.heroOverlayOpacity = clampRange(
      mergedReadingTheme.heroOverlayOpacity,
      DEFAULT_SETTINGS.readingTheme.heroOverlayOpacity,
      0,
      0.65,
    );

    const mergedModules = {
      ...DEFAULT_SETTINGS.modules,
      ...(saved?.modules ?? {}),
    };
    if (needsV2Migration) {
      mergedModules.pixelFooter = true;
      mergedModules.deskPet = false;
    }
    if (typeof mergedModules.pixelFooter !== "boolean") {
      mergedModules.pixelFooter = true;
    }

    const mergedAsr = {
      ...DEFAULT_SETTINGS.asr,
      ...(saved?.asr ?? {}),
      recentHistory: Array.isArray(saved?.asr?.recentHistory)
        ? saved.asr.recentHistory.slice(0, 10)
        : [],
    };
    if (typeof mergedAsr.floatingMode !== "boolean") {
      mergedAsr.floatingMode = DEFAULT_SETTINGS.asr.floatingMode;
    }
    if (typeof mergedAsr.autoAiPolish !== "boolean") {
      mergedAsr.autoAiPolish = DEFAULT_SETTINGS.asr.autoAiPolish;
    }

    const rawWeChat = saved?.wechatOptions && typeof saved.wechatOptions === "object"
      ? (saved.wechatOptions as Partial<VaultPilotSettings["wechatOptions"]>)
      : {};
    const validWeChatHighlights = new Set([
      "xcode",
      "github",
      "github-dark",
      "atom-one-dark",
      "atom-one-light",
      "tokyo-night",
      "nord",
      "solarized-light",
    ]);
    const validWeChatHeadingStyles = new Set(["theme", "bar", "center", "numbered", "clean"]);
    const rawAccounts = Array.isArray(rawWeChat.accounts) ? rawWeChat.accounts : [];
    const normalizedAccounts = rawAccounts
      .filter((a) => a && typeof a === "object" && typeof a.appid === "string")
      .map((a, idx) => ({
        id: typeof a.id === "string" && a.id.trim() ? a.id.trim() : `mp-${idx + 1}`,
        name: typeof a.name === "string" && a.name.trim() ? a.name.trim() : `公众号 ${idx + 1}`,
        appid: a.appid.trim(),
        secret: typeof a.secret === "string" ? a.secret.trim() : "",
      }));
    const legacyLinkStyle =
      typeof rawWeChat.linkFootnotes === "boolean"
        ? rawWeChat.linkFootnotes
          ? "footnote"
          : "inline"
        : DEFAULT_SETTINGS.wechatOptions.linkStyle;
    const resolvedLinkStyle =
      rawWeChat.linkStyle === "inline" || rawWeChat.linkStyle === "footnote"
        ? rawWeChat.linkStyle
        : legacyLinkStyle;
    const resolvedEmbedStyle =
      rawWeChat.embedStyle === "content" ||
      rawWeChat.embedStyle === "quote" ||
      rawWeChat.embedStyle === "card"
        ? rawWeChat.embedStyle
        : DEFAULT_SETTINGS.wechatOptions.embedStyle;
    const mergedWeChatOptions: VaultPilotSettings["wechatOptions"] = {
      ...DEFAULT_SETTINGS.wechatOptions,
      ...rawWeChat,
      headingStyle: validWeChatHeadingStyles.has(String(rawWeChat.headingStyle))
        ? (rawWeChat.headingStyle as VaultPilotSettings["wechatOptions"]["headingStyle"])
        : DEFAULT_SETTINGS.wechatOptions.headingStyle,
      linkStyle: resolvedLinkStyle,
      linkFootnotes: resolvedLinkStyle === "footnote",
      embedStyle: resolvedEmbedStyle,
      highlightTheme: validWeChatHighlights.has(String(rawWeChat.highlightTheme))
        ? (rawWeChat.highlightTheme as VaultPilotSettings["wechatOptions"]["highlightTheme"])
        : DEFAULT_SETTINGS.wechatOptions.highlightTheme,
      fontSizePx:
        typeof rawWeChat.fontSizePx === "number" && Number.isFinite(rawWeChat.fontSizePx)
          ? Math.min(20, Math.max(13, rawWeChat.fontSizePx))
          : DEFAULT_SETTINGS.wechatOptions.fontSizePx,
      baseCSS:
        typeof rawWeChat.baseCSS === "string"
          ? rawWeChat.baseCSS
          : DEFAULT_SETTINGS.wechatOptions.baseCSS,
      expertSettingsNote:
        typeof rawWeChat.expertSettingsNote === "string"
          ? rawWeChat.expertSettingsNote
          : DEFAULT_SETTINGS.wechatOptions.expertSettingsNote,
      watermarkImage:
        typeof rawWeChat.watermarkImage === "string"
          ? rawWeChat.watermarkImage
          : DEFAULT_SETTINGS.wechatOptions.watermarkImage,
      postPublishChoice:
        typeof rawWeChat.postPublishChoice === "string"
          ? rawWeChat.postPublishChoice
          : DEFAULT_SETTINGS.wechatOptions.postPublishChoice,
      mathSyntax:
        rawWeChat.mathSyntax === "asciimath" ? "asciimath" : "latex",
      excalidrawToPNG: Boolean(rawWeChat.excalidrawToPNG),
      imageFrameConfig:
        rawWeChat.imageFrameConfig && typeof rawWeChat.imageFrameConfig === "object"
          ? rawWeChat.imageFrameConfig
          : null,
      accounts: normalizedAccounts,
      activeAccountId:
        typeof rawWeChat.activeAccountId === "string" &&
        normalizedAccounts.some((a) => a.id === rawWeChat.activeAccountId)
          ? rawWeChat.activeAccountId
          : normalizedAccounts[0]?.id ?? "",
    };

    const secretVaultFolder =
      typeof saved?.secretVaultFolder === "string" && saved.secretVaultFolder.trim()
        ? saved.secretVaultFolder.trim()
        : DEFAULT_SETTINGS.secretVaultFolder;

    const mergedTempo: TempoStoreData = {
      tasks: Array.isArray(saved?.tempo?.tasks) ? saved.tempo.tasks : [],
      projects: Array.isArray(saved?.tempo?.projects) ? saved.tempo.projects : [],
      cycles: Array.isArray(saved?.tempo?.cycles) ? saved.tempo.cycles : [],
    };

    const rawWx = saved?.wxlink && typeof saved.wxlink === "object" ? saved.wxlink : {};
    const rawAgent =
      rawWx && typeof (rawWx as { agent?: unknown }).agent === "object" && (rawWx as { agent?: unknown }).agent
        ? ((rawWx as { agent?: Record<string, unknown> }).agent ?? {})
        : {};
    const rawPrefixes = Array.isArray(rawAgent.triggerPrefixes)
      ? rawAgent.triggerPrefixes
          .map((p) => (typeof p === "string" ? p.trim() : ""))
          .filter(Boolean)
      : [];
    const clampNum = (v: unknown, def: number, min: number, max: number): number => {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) return def;
      return Math.min(max, Math.max(min, Math.round(n)));
    };
    const mergedWxlinkAgent = {
      ...DEFAULT_WXLINK_AGENT_SETTINGS,
      ...rawAgent,
      enabled:
        typeof rawAgent.enabled === "boolean"
          ? rawAgent.enabled
          : DEFAULT_WXLINK_AGENT_SETTINGS.enabled,
      triggerMode:
        rawAgent.triggerMode === "all" || rawAgent.triggerMode === "prefix"
          ? rawAgent.triggerMode
          : DEFAULT_WXLINK_AGENT_SETTINGS.triggerMode,
      triggerPrefixes:
        rawPrefixes.length > 0 ? rawPrefixes : [...DEFAULT_WXLINK_AGENT_SETTINGS.triggerPrefixes],
      backend:
        typeof rawAgent.backend === "string" && rawAgent.backend.trim()
          ? (rawAgent.backend as typeof DEFAULT_WXLINK_AGENT_SETTINGS.backend)
          : DEFAULT_WXLINK_AGENT_SETTINGS.backend,
      allowQuickCommands:
        typeof rawAgent.allowQuickCommands === "boolean"
          ? rawAgent.allowQuickCommands
          : DEFAULT_WXLINK_AGENT_SETTINGS.allowQuickCommands,
      contextWindowTurns: clampNum(
        rawAgent.contextWindowTurns,
        DEFAULT_WXLINK_AGENT_SETTINGS.contextWindowTurns,
        0,
        10,
      ),
      sessionTtlMinutes: clampNum(
        rawAgent.sessionTtlMinutes,
        DEFAULT_WXLINK_AGENT_SETTINGS.sessionTtlMinutes,
        5,
        180,
      ),
      maxReplyChars: clampNum(
        rawAgent.maxReplyChars,
        DEFAULT_WXLINK_AGENT_SETTINGS.maxReplyChars,
        300,
        3600,
      ),
      timeoutSec: clampNum(
        rawAgent.timeoutSec,
        DEFAULT_WXLINK_AGENT_SETTINGS.timeoutSec,
        15,
        300,
      ),
    };

    const mergedWxlink = {
      ...DEFAULT_WXLINK_SETTINGS,
      ...rawWx,
      agent: mergedWxlinkAgent,
    };
    if (mergedWxlink.linkFetchScope !== "all" && mergedWxlink.linkFetchScope !== "linkOnly") {
      mergedWxlink.linkFetchScope = DEFAULT_WXLINK_SETTINGS.linkFetchScope;
    }
    if (
      mergedWxlink.translateTriggerMode !== "auto-foreign" &&
      mergedWxlink.translateTriggerMode !== "keyword-only"
    ) {
      mergedWxlink.translateTriggerMode = DEFAULT_WXLINK_SETTINGS.translateTriggerMode;
    }
    if (
      mergedWxlink.translateImageLayout !== "bilingual-zh" &&
      mergedWxlink.translateImageLayout !== "bilingual-stacked" &&
      mergedWxlink.translateImageLayout !== "bilingual-split"
    ) {
      mergedWxlink.translateImageLayout = DEFAULT_WXLINK_SETTINGS.translateImageLayout;
    }
    if (
      mergedWxlink.translateImageTheme !== "obsidian" &&
      mergedWxlink.translateImageTheme !== "paper" &&
      mergedWxlink.translateImageTheme !== "warm" &&
      mergedWxlink.translateImageTheme !== "dark" &&
      mergedWxlink.translateImageTheme !== "frame"
    ) {
      mergedWxlink.translateImageTheme = DEFAULT_WXLINK_SETTINGS.translateImageTheme;
    }
    if (rawWx.translateImagePagination === undefined) {
      this.pendingV2MigrationSave = true;
    }
    if (
      mergedWxlink.translateImagePagination !== "single-long" &&
      mergedWxlink.translateImagePagination !== "auto-long" &&
      mergedWxlink.translateImagePagination !== "paged"
    ) {
      mergedWxlink.translateImagePagination = DEFAULT_WXLINK_SETTINGS.translateImagePagination;
    }
    mergedWxlink.translateMaxImages = clampNum(
      mergedWxlink.translateMaxImages,
      DEFAULT_WXLINK_SETTINGS.translateMaxImages,
      1,
      30,
    );
    for (const key of WXLINK_FOLDER_KEYS) {
      mergedWxlink[key] = normalizePath(mergedWxlink[key] || DEFAULT_WXLINK_SETTINGS[key]);
    }
    if (!isValidSingleNoteMarker(mergedWxlink.singleNoteMarker)) {
      mergedWxlink.singleNoteMarker = DEFAULT_WXLINK_SETTINGS.singleNoteMarker;
    } else {
      mergedWxlink.singleNoteMarker = mergedWxlink.singleNoteMarker.trim();
    }

    const validRssThemes = new Set([
      "obsidian",
      "indigo-dark",
      "warm-paper",
      "mint-dark",
      "amber-dark",
      "crisp-light",
      "nordic-teal",
    ]);
    const rawRss = saved?.rss && typeof saved.rss === "object" ? saved.rss : {};
    const needsRssV2Migration =
      typeof rawRss.layoutVersion !== "number" || rawRss.layoutVersion < 3;
    if (needsRssV2Migration) {
      this.pendingV2MigrationSave = true;
    }
    let mergedRssGroups =
      Array.isArray(rawRss.groups) && rawRss.groups.length > 0
        ? rawRss.groups
        : DEFAULT_RSS_SETTINGS.groups.map((g) => ({
            ...g,
            feeds: g.feeds.map((f) => ({ ...f })),
          }));
    if (
      needsRssV2Migration &&
      mergedRssGroups.length === 2 &&
      mergedRssGroups[0]?.id === "tech-blogs" &&
      mergedRssGroups[1]?.id === "ai-tech-news"
    ) {
      mergedRssGroups = DEFAULT_RSS_SETTINGS.groups.map((g) => ({
        ...g,
        feeds: g.feeds.map((f) => ({ ...f })),
      }));
    }
    const resolvedTheme =
      typeof rawRss.theme === "string" && validRssThemes.has(rawRss.theme)
        ? needsRssV2Migration && rawRss.theme === "obsidian"
          ? "nordic-teal"
          : rawRss.theme
        : DEFAULT_RSS_SETTINGS.theme;

    const mergedRss = {
      ...DEFAULT_RSS_SETTINGS,
      ...rawRss,
      layoutVersion: 3,
      theme: resolvedTheme,
      curatedApiOrigin:
        typeof rawRss.curatedApiOrigin === "string" && rawRss.curatedApiOrigin.trim()
          ? rawRss.curatedApiOrigin.trim().replace(/\/+$/, "")
          : DEFAULT_RSS_SETTINGS.curatedApiOrigin,
      preferZhTitle:
        typeof rawRss.preferZhTitle === "boolean"
          ? rawRss.preferZhTitle
          : DEFAULT_RSS_SETTINGS.preferZhTitle,
      defaultCacheMinutes: clampNum(
        rawRss.defaultCacheMinutes,
        DEFAULT_RSS_SETTINGS.defaultCacheMinutes,
        5,
        1440,
      ),
      defaultCollapseAfter: clampNum(
        rawRss.defaultCollapseAfter,
        DEFAULT_RSS_SETTINGS.defaultCollapseAfter,
        -1,
        50,
      ),
      defaultLimit: clampNum(
        rawRss.defaultLimit,
        DEFAULT_RSS_SETTINGS.defaultLimit,
        1,
        100,
      ),
      concurrency: clampNum(
        rawRss.concurrency,
        DEFAULT_RSS_SETTINGS.concurrency,
        1,
        20,
      ),
      requestTimeoutSec: clampNum(
        rawRss.requestTimeoutSec,
        DEFAULT_RSS_SETTINGS.requestTimeoutSec,
        3,
        30,
      ),
      maxItemsPerFeed: clampNum(
        rawRss.maxItemsPerFeed,
        DEFAULT_RSS_SETTINGS.maxItemsPerFeed,
        10,
        200,
      ),
      retentionDays: clampNum(
        rawRss.retentionDays,
        DEFAULT_RSS_SETTINGS.retentionDays,
        1,
        90,
      ),
      groups: mergedRssGroups,
    };

    const rawJournal: VaultPilotSettings["undoJournal"] = Array.isArray(saved?.undoJournal)
      ? saved.undoJournal
      : [];
    const compactedJournal = rawJournal
      .slice(0, 20)
      .map((entry, idx): VaultPilotSettings["undoJournal"][number] => {
        if (
          entry.previousContent !== undefined &&
          (idx >= 5 || entry.previousContent.length > 16384)
        ) {
          const { previousContent: _dropped, ...rest } = entry;
          return rest;
        }
        return entry;
      });
    if (
      rawJournal.length > 20 ||
      compactedJournal.some((e, i) => e.previousContent !== rawJournal[i]?.previousContent)
    ) {
      this.pendingV2MigrationSave = true;
    }

    this.settings = {
      ...DEFAULT_SETTINGS,
      ...(saved ?? {}),
      designVersion: 2,
      secretVaultFolder,
      workbenchWidth,
      wechatTheme,
      wechatOptions: mergedWeChatOptions,
      contextModes: DEFAULT_SETTINGS.contextModes,
      bannerImagePath: migratedBannerPath,
      heroPresets: Array.from(presetMap.values()),
      wallpaperPresets: Array.from(wpPresetMap.values()),
      protectedAssets: mergedProtected,
      readingTheme: mergedReadingTheme,
      modules: mergedModules,
      asr: mergedAsr,
      ai: mergedAi,
      aiChatSessions: Array.isArray(saved?.aiChatSessions)
        ? saved.aiChatSessions.slice(0, 20)
        : [],
      undoJournal: compactedJournal,
      folderRoles: {
        ...DEFAULT_SETTINGS.folderRoles,
        ...(saved?.folderRoles ?? {}),
      },
      tempo: mergedTempo,
      telemetryByDate: saved?.telemetryByDate ?? {},
      recallStates: saved?.recallStates ?? {},
      wxlink: mergedWxlink,
      rss: mergedRss,
    };
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async cycleHeroBanner(): Promise<void> {
    const available = this.settings.heroPresets.filter(
      (p) => this.resolveImageResourceUrl(p.path)
    );
    if (available.length === 0) {
      new Notice("未找到可用的封面图片");
      return;
    }
    const curIdx = available.findIndex((p) => p.path === this.settings.bannerImagePath);
    const next = available[(curIdx + 1) % available.length];
    this.settings.heroAutoByTime = false;
    this.settings.bannerImagePath = next.path;
    await this.saveSettings();
    this.applyReadingTheme();
    this.refreshWorkbenchOnly();
    new Notice(`已切换工作台封面：${next.label}`);
  }

  async runVaultAuditAndUpdateStatus(): Promise<AuditReport> {
    const report = await this.auditEngine.runFullAudit();
    this.lastAuditReport = report;
    this.lastHealthScore = report.healthScore;
    this.lastSecretCount = report.secrets.length;
    this.lastDuplicateCount = report.duplicates.length;

    const today = new Date().toISOString().slice(0, 10);
    const hist = [...(this.settings.healthHistory ?? [])];
    const existing = hist.find((h) => h.date === today);
    if (existing) existing.score = report.healthScore;
    else hist.push({ date: today, score: report.healthScore });
    this.settings.healthHistory = hist.slice(-14);
    await this.saveSettings();

    this.updateStatusBar();
    this.refreshWorkbenchOnly();
    return report;
  }

  async togglePinnedProject(group: string): Promise<void> {
    const list = [...(this.settings.pinnedProjects ?? [])];
    const idx = list.indexOf(group);
    if (idx >= 0) {
      list.splice(idx, 1);
      new Notice(`已取消固定项目：${group}`);
    } else {
      list.unshift(group);
      new Notice(`已固定主力项目：${group}`);
    }
    this.settings.pinnedProjects = list.slice(0, 6);
    await this.saveSettings();
    this.refreshWorkbenchOnly();
  }

  openLinkSuggesterForPath(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) new LinkSuggesterModal(this, file).open();
    else new Notice(`找不到文件：${path}`);
  }

  openLinkSuggestionsForPath(path: string): void {
    this.openLinkSuggesterForPath(path);
  }

  openRecallModal(file?: TFile): void {
    new RecallModal(this, file).open();
  }

  updateStatusBar(): void {
    if (!this.statusBarEl) return;
    const mode = this.settings.contextModes.find((m) => m.id === this.settings.activeMode);
    const scoreStr = this.lastHealthScore !== null ? `${this.lastHealthScore}` : "--";
    const timer = this.focusTimer?.getState();
    this.statusBarEl.empty();

    if (timer?.running) {
      const tWrap = this.statusBarEl.createSpan({ cls: "vp-status-timer" });
      const tIc = tWrap.createSpan({ cls: "vp-svg-icon" });
      setIcon(tIc, timer.paused ? "pause" : timer.mode === "break" ? "coffee" : "timer");
      tWrap.createSpan({
        text: `${this.focusTimer.formatRemaining()} ${timer.label.slice(0, 14)}`,
      });
    } else {
      const ic = this.statusBarEl.createSpan({ cls: "vp-svg-icon" });
      setIcon(ic, mode?.icon ?? "activity");
      this.statusBarEl.createSpan({ text: `VP ${scoreStr}` });
    }

    if (this.lastSecretCount > 0) {
      const warn = this.statusBarEl.createSpan({ cls: "vp-status-warn" });
      const wIc = warn.createSpan({ cls: "vp-svg-icon" });
      setIcon(wIc, "shield-alert");
      warn.createSpan({ text: `${this.lastSecretCount}` });
    }

    if (this.wxlinkStatusBarEl && this.wxlinkService?.store) {
      const st = this.wxlinkService.getState();
      const conn: ConnState = this.wxlinkService.getConnState();
      const hasToken = Boolean(st.token);
      const labelMap: Record<ConnState, string> = {
        connected: "微信在线",
        connecting: "连接中",
        disconnected: hasToken ? "已绑定" : "未绑定",
        expired: "会话过期",
        error: "连接异常",
      };
      this.wxlinkStatusBarEl.empty();
      const dot = this.wxlinkStatusBarEl.createSpan({
        cls: `vp-wxlink-sb-dot is-${hasToken ? conn : "unbound"}`,
      });
      dot.setAttribute("aria-hidden", "true");
      this.wxlinkStatusBarEl.createSpan({ text: `WX · ${labelMap[conn]}` });
      this.wxlinkStatusBarEl.setAttribute(
        "aria-label",
        st.lastError ? `WXLink: ${st.lastError}` : `WXLink 微信通道（${labelMap[conn]}）`,
      );
    }
  }

  toggleAsrFloatingWindow(): void {
    this.asrFloatingWindow.toggle();
  }

  async openAsrPopout(): Promise<void> {
    try {
      const ws = this.app.workspace as unknown as {
        openPopoutLeaf?: (opts?: { size?: { width: number; height: number } }) => WorkspaceLeaf;
      };
      let leaf: WorkspaceLeaf | null = null;
      if (typeof ws.openPopoutLeaf === "function") {
        leaf = ws.openPopoutLeaf({ size: { width: 440, height: 680 } });
      }
      if (!leaf) {
        leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
      }
      await leaf.setViewState({ type: VIEW_TYPE_ASR, active: true });
      await this.app.workspace.revealLeaf(leaf);
    } catch {
      await this.openAsrView();
    }
  }

  async openAICopilot(options: OpenAICopilotOptions = {}): Promise<void> {
    const sourceFile = this.getLastActiveMarkdownFile();
    const existing = this.app.workspace.getLeavesOfType(VAULT_PILOT_AI_COPILOT_VIEW);
    let leaf: WorkspaceLeaf | null = existing[0] ?? null;

    if (!leaf) {
      leaf = options.inMainLeaf
        ? this.app.workspace.getLeaf(true)
        : this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VAULT_PILOT_AI_COPILOT_VIEW, active: true });
    }

    if (leaf.view instanceof AICopilotView) {
      leaf.view.applyLaunch(options, sourceFile);
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  async openWorkbenchView(
    subView: WorkbenchSubView = "pulse",
    govTab?: GovernanceTabId
  ): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_WORKBENCH);
    let leaf: WorkspaceLeaf;
    if (leaves.length > 0) {
      leaf = leaves[0];
    } else {
      leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_WORKBENCH, active: true });
    }
    if (leaf.view instanceof WorkbenchView) leaf.view.setSubView(subView, govTab);
    await this.app.workspace.revealLeaf(leaf);
  }

  async openGovernanceView(tab: GovernanceTabId = "inbox"): Promise<void> {
    await this.openWorkbenchView("governance", tab);
  }

  async openMemoStreamView(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_MEMO_STREAM);
    let leaf: WorkspaceLeaf | null = leaves[0] ?? null;
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (leaf) await leaf.setViewState({ type: VIEW_TYPE_MEMO_STREAM, active: true });
    }
    if (leaf) await this.app.workspace.revealLeaf(leaf);
  }

  async openAsrView(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_ASR);
    let leaf: WorkspaceLeaf | null = leaves[0] ?? null;
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      if (leaf) await leaf.setViewState({ type: VIEW_TYPE_ASR, active: true });
    }
    if (leaf) await this.app.workspace.revealLeaf(leaf);
  }

  async openWeChatPublisherView(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_WECHAT_PUBLISHER);
    let leaf: WorkspaceLeaf | null = leaves[0] ?? null;
    if (leaf && leaf.getRoot?.() !== this.app.workspace.rightSplit) {
      leaf.detach();
      leaf = null;
    }
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_WECHAT_PUBLISHER, active: true });
    }
    this.app.workspace.rightSplit?.expand?.();
    await this.app.workspace.revealLeaf(leaf);
  }

  openImageBgModal(): void {
    new ImageBgModal(this.app, this).open();
  }

  openWechatManagerModal(): void {
    new WechatManagerModal(this.app, this).open();
  }

  openWidgetsModal(): void {
    new WidgetsModal(this.app).open();
  }

  async openSecretVault(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_SECRET_VAULT);
    let leaf = leaves[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_SECRET_VAULT, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  async openTempoView(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_TEMPO);
    let leaf = leaves[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_TEMPO, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  async openRssView(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_RSS);
    let leaf = leaves[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_RSS, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  async openWXLinkView(): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_WXLINK);
    let leaf = leaves[0];
    if (!leaf) {
      leaf = this.app.workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_WXLINK, active: true });
    }
    await this.app.workspace.revealLeaf(leaf);
  }

  openQuickCapture(initialType: CaptureTypeId = "memo"): void {
    new QuickCaptureModal(this, initialType).open();
  }

  openArticleExtractorModal(initialInput = ""): void {
    new ArticleExtractorModal(this, initialInput).open();
  }

  openSmartTriageForPath(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) new SmartTriageModal(this, file).open();
    else new Notice(`找不到文件：${path}`);
  }

  openFilingAdvisorForPath(path?: string, onApplied?: () => void): void {
    const target = path
      ? this.app.vault.getAbstractFileByPath(path)
      : this.getLastActiveMarkdownFile();
    if (target instanceof TFile && target.extension === "md") {
      new FilingAdvisorModal(this.app, this, target, () => {
        this.refreshOpenViews();
        onApplied?.();
      }).open();
    } else {
      new Notice(path ? `找不到 Markdown 文件：${path}` : "请先打开一篇 Markdown 笔记");
    }
  }

  async openInvalidFilesGovernance(): Promise<void> {
    await this.openWorkbenchView("governance", "invalid" as GovernanceTabId);
  }

  private refreshWorkbenchOnly(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_WORKBENCH)) {
      if (leaf.view instanceof WorkbenchView) leaf.view.render();
    }
  }

  private refreshAICopilotOnly(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VAULT_PILOT_AI_COPILOT_VIEW)) {
      if (leaf.view instanceof AICopilotView) leaf.view.render();
    }
  }

  refreshOpenViews(): void {
    this.refreshWorkbenchOnly();
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MEMO_STREAM)) {
      if (leaf.view instanceof MemoStreamView) leaf.view.render();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_WECHAT_PUBLISHER)) {
      if (leaf.view instanceof WeChatPublisherView) leaf.view.render();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VAULT_PILOT_AI_COPILOT_VIEW)) {
      if (leaf.view instanceof AICopilotView) leaf.view.render();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_SECRET_VAULT)) {
      if (leaf.view instanceof SecretVaultView) leaf.view.render();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_TEMPO)) {
      if (leaf.view instanceof TempoView) leaf.view.render();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_RSS)) {
      if (leaf.view instanceof RssReaderView) leaf.view.render();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_WXLINK)) {
      if (leaf.view instanceof WXLinkView) leaf.view.render();
    }
  }
}
