export type FolderRole =
  | "inbox"
  | "daily"
  | "content"
  | "work"
  | "knowledge"
  | "archive"
  | "assets";

export type ContextModeId = "all" | "work" | "content" | "lume" | "reading";

export interface ContextModeConfig {
  id: ContextModeId;
  label: string;
  icon: string;
  description: string;
  matchPrefixes: string[];
  matchKeywords: string[];
}

export type CaptureTypeId = "todo" | "memo" | "idea" | "work" | "clip";

export interface MitItem {
  id: string;
  text: string;
  done: boolean;
  sourcePath?: string;
  sourceLine?: number;
}

export type TempoTaskStatus = "todo" | "in_progress" | "waiting" | "done";
export type TempoBucket =
  | "inbox"
  | "today"
  | "upcoming"
  | "anytime"
  | "someday"
  | "waiting";
export type TempoPriority = 0 | 1 | 2 | 3;

export interface TempoSubtask {
  id: string;
  text: string;
  done: boolean;
}

export interface TempoTask {
  id: string;
  title: string;
  notes?: string;
  status: TempoTaskStatus;
  bucket: TempoBucket;
  priority: TempoPriority;
  projectId?: string;
  cycleId?: string;
  dueDate?: string;
  scheduledDate?: string;
  tags: string[];
  subtasks: TempoSubtask[];
  sourcePath?: string;
  sourceLine?: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  archived?: boolean;
}

export interface TempoProject {
  id: string;
  name: string;
  color: string;
  description?: string;
  vaultFolder?: string;
  archived?: boolean;
  createdAt: string;
}

export interface TempoCycle {
  id: string;
  name: string;
  number: number;
  startDate: string;
  endDate: string;
  status: "active" | "completed";
}

export interface TempoStoreData {
  tasks: TempoTask[];
  projects: TempoProject[];
  cycles: TempoCycle[];
}

export interface UndoEntry {
  id: string;
  timestamp: string;
  action: "move" | "rename" | "frontmatter";
  description: string;
  fromPath?: string;
  toPath?: string;
  previousContent?: string;
}

export type AIBackendType =
  | "claude-cli"
  | "codex-cli"
  | "zcode-cli"
  | "opencode-cli"
  | "gemini-cli"
  | "pi-cli"
  | "custom-cli"
  | "ollama"
  | "openai-compatible"
  | "anthropic"
  | "gemini"
  | "heuristic-only";

export interface AIProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  hint?: string;
}

export interface AISettings {
  backend: AIBackendType;
  claudeCliPath: string;
  codexCliPath: string;
  zcodeCliPath: string;
  opencodeCliPath: string;
  geminiCliPath: string;
  piCliPath: string;
  piCliModel: string;
  customCliCommand: string;
  customCliArgs: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
  anthropicBaseUrl: string;
  anthropicApiKey: string;
  anthropicModel: string;
  geminiBaseUrl: string;
  geminiApiKey: string;
  geminiModel: string;
  fallbackBackend: AIBackendType;
  passVaultCwd: boolean;
  temperature: number;
  systemPrompt: string;
  redactSecrets: boolean;
  maxContextChars: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  modelLabel?: string;
  contextLabels?: string[];
}

export interface AIChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
  attachedPaths?: string[];
}

export type WorkbenchWidthPreset = "fluid" | "wide" | "centered";

export interface HeroBannerPreset {
  id: string;
  label: string;
  path: string;
  wallpaperPath?: string;
  position?: string;
  timeSlot?: "morning" | "afternoon" | "evening" | "night";
}

export interface WallpaperPreset {
  id: string;
  label: string;
  path: string;
  position?: WallpaperPositionPreset;
}

export type ReadingWidthPreset = "comfortable" | "wide" | "full";
export type ReadingAccentPreset =
  | "indigo"
  | "emerald"
  | "terracotta"
  | "violet"
  | "amber"
  | "theme"
  | "minimal"
  | "custom";
export type ReadingFontPreset = "sans" | "serif" | "wenkai";
export type VisualStyleId =
  | "mist-azure"
  | "warm-paper"
  | "pastel-aurora"
  | "midnight-indigo";
export type HeroMode = "minimal" | "pixel" | "photo";
export type GlassMode = "off" | "wallpaper-glass" | "window-mica" | "window-acrylic";
export type GlassBackdropSource = "hero" | "aurora" | "custom";
export type CornerStylePreset = "sharp" | "rounded" | "soft";
export type SurfaceDepthPreset = "flat" | "balanced" | "elevated";
export type HeroHeightPreset = "compact" | "standard" | "tall";
export type HeroFitMode = "contain-blur" | "cover" | "natural";
export type WallpaperPositionPreset = "center" | "top" | "bottom" | "left" | "right";
export type ThemeRecipeId = "mist-study" | "warm-morning" | "bamboo-glass" | "starlit-focus";

export interface ReadingThemeSettings {
  themeRev?: number;
  enabled: boolean;
  chromeTheme: boolean;
  fontPreset: ReadingFontPreset;
  visualStyle: VisualStyleId;
  heroMode?: HeroMode;
  topProgressBar: boolean;
  showProperties?: boolean;
  glassMode: GlassMode;
  glassBackdrop: GlassBackdropSource;
  glassOpacity: number;
  glassBlurPx: number;
  width: ReadingWidthPreset;
  accent: ReadingAccentPreset;
  customAccentColor: string;
  cornerStyle: CornerStylePreset;
  surfaceDepth: SurfaceDepthPreset;
  customWallpaperPath: string;
  wallpaperBlurPx: number;
  wallpaperOpacity: number;
  wallpaperBrightness: number;
  wallpaperSaturation: number;
  wallpaperPosition: WallpaperPositionPreset;
  heroHeight: HeroHeightPreset;
  heroFitMode: HeroFitMode;
  heroFocalY: number;
  heroOverlayOpacity: number;
  fontSizePx: number;
  lineHeight: number;
}

export interface HealthHistoryPoint {
  date: string;
  score: number;
}

export interface PomodoroRecord {
  startedAt: string;
  endedAt?: string;
  durationMin: number;
  label: string;
  project?: string;
  type?: "focus" | "break";
  completed: boolean;
}

export interface DailyTelemetryRecord {
  date: string;
  wordsAdded: number;
  wordsTyped?: number;
  wordsCaptured?: number;
  wordsExternal?: number;
  wordsDeleted?: number;
  wordsRewritten?: number;
  editSessions?: number;
  activeMinutes?: number;
  hourlyActive?: Record<string, number>;
  reliable?: boolean;
  notesCreated: number;
  tasksCompleted: number;
  linksAdded: number;
  focusMinutes: number;
  pomodoros: PomodoroRecord[];
  touchedFiles: Record<string, { words: number; created?: boolean }>;
}

export interface RecallCardState {
  id: string;
  filePath: string;
  prompt: string;
  answer: string;
  intervalDays: number;
  easeFactor: number;
  repetitions: number;
  nextReviewDate: string;
}

export interface ModuleToggles {
  readingRail: boolean;
  newTabLauncher: boolean;
  pixelFooter: boolean;
  deskPet?: boolean;
  zenOnFocus: boolean;
}

export type WhisperPresetId = "openai" | "groq" | "siliconflow" | "local" | "custom";

export interface WhisperProviderPreset {
  id: WhisperPresetId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  hint?: string;
}

export interface AsrHistoryItem {
  id: string;
  createdAt: string;
  durationSec: number;
  rawText: string;
  polishedText?: string;
  engine: "web-speech" | "whisper-api";
}

export interface AsrSettings {
  engine: "web-speech" | "whisper-api";
  language: string;
  whisperBaseUrl: string;
  whisperApiKey: string;
  whisperModel: string;
  whisperPreset: WhisperPresetId;
  floatingMode: boolean;
  autoAiPolish: boolean;
  recentHistory: AsrHistoryItem[];
}

export type WeChatThemeId =
  | "obsidian-light"
  | "mason-green"
  | "apple-minimal"
  | "cobalt-tech"
  | "editorial-warm"
  | "orange-heart"
  | "minimal-magazine"
  | "mist-bamboo"
  | "violet-grace"
  | "rose-editorial"
  | "indigo-classic"
  | "custom";

export type WeChatHighlightId =
  | "xcode"
  | "github"
  | "github-dark"
  | "atom-one-dark"
  | "atom-one-light"
  | "tokyo-night"
  | "nord"
  | "solarized-light";

export type WeChatLinkStyle = "inline" | "footnote";
export type WeChatEmbedStyle = "content" | "quote" | "card";
export type WeChatHeadingStyle = "theme" | "bar" | "center" | "numbered" | "clean";
export type WeChatMathSyntax = "latex" | "asciimath";
export type WeChatImageBorderStyle = "none" | "light" | "dark" | "macos";
export type WeChatWatermarkPosition =
  | "bottom-right"
  | "bottom-left"
  | "top-right"
  | "top-left"
  | "center";

export interface WeChatWatermarkConfig {
  text: string;
  font: string;
  size: number;
  color: string;
  position: WeChatWatermarkPosition;
  opacity: number;
}

export interface WeChatImageFrameConfig {
  backgroundMode: "gradient" | "solid";
  gradient: string;
  solidColor: string;
  direction: string;
  padding: number;
  backgroundRadius: number;
  borderStyle: WeChatImageBorderStyle;
  borderRadius: number;
  showShadow: boolean;
  watermark: WeChatWatermarkConfig;
}

export interface WeChatMpAccount {
  id: string;
  name: string;
  appid: string;
  secret: string;
}

export interface WeChatOptions {
  headingStyle: WeChatHeadingStyle;
  linkFootnotes: boolean;
  macCodeBlock: boolean;
  showFooterCard: boolean;
  highlightTheme: WeChatHighlightId;
  linkStyle: WeChatLinkStyle;
  embedStyle: WeChatEmbedStyle;
  lineNumber: boolean;
  useFigcaption: boolean;
  enableEmptyLine: boolean;
  imageFrame: boolean;
  fontSizePx: number;
  relaxedLineHeight: boolean;
  baseCSS: string;
  customCssNote: string;
  expertSettingsNote: string;
  watermarkImage: string;
  postPublishChoice: string;
  mathSyntax: WeChatMathSyntax;
  excalidrawToPNG: boolean;
  imageFrameConfig: WeChatImageFrameConfig | null;
  defaultAuthor: string;
  footerBrand: string;
  footerSub: string;
  accounts: WeChatMpAccount[];
  activeAccountId: string;
}

export type WXLinkLanguage = "system" | "en" | "zh" | "tw";
export type WXLinkFetchScope = "all" | "linkOnly";
export type WXLinkAgentTriggerMode = "prefix" | "all";

export interface WXLinkAgentSettings {
  enabled: boolean;
  triggerMode: WXLinkAgentTriggerMode;
  triggerPrefixes: string[];
  backend: "inherit" | AIBackendType;
  allowQuickCommands: boolean;
  contextWindowTurns: number;
  sessionTtlMinutes: number;
  maxReplyChars: number;
  timeoutSec: number;
}

export type WXLinkTranslateTriggerMode = "auto-foreign" | "keyword-only";
export type WXLinkTranslateImageLayout = "bilingual-zh" | "bilingual-stacked" | "bilingual-split";
export type WXLinkTranslateImageTheme = "obsidian" | "paper" | "warm" | "dark" | "frame";
export type WXLinkTranslateImagePagination = "single-long" | "auto-long" | "paged";

export interface WXLinkSettings {
  language: WXLinkLanguage;
  enabled: boolean;
  inboxFolder: string;
  singleNoteFolder: string;
  articleFolder: string;
  attachmentFolder: string;
  outboxFolder: string;
  deleteOutboxAfterSend: boolean;
  singleNoteMarker: string;
  fetchArticles: boolean;
  linkFetchScope: WXLinkFetchScope;
  groupArticlesByAccount: boolean;
  dailyNotes: boolean;
  autoImport: boolean;
  notifyOnMessage: boolean;
  autoReply: boolean;
  autoTranslateImages: boolean;
  translateTriggerMode: WXLinkTranslateTriggerMode;
  translateImageLayout: WXLinkTranslateImageLayout;
  translateImageTheme: WXLinkTranslateImageTheme;
  translateImagePagination: WXLinkTranslateImagePagination;
  translateMaxImages: number;
  agent: WXLinkAgentSettings;
}

export type RssGroupStyle = "list" | "detailed-list" | "cards";
export type RssViewLayout = "board" | "stream" | "cards";
export type RssColumnSlot = "left" | "center" | "right";
export type RssThemeId =
  | "obsidian"
  | "indigo-dark"
  | "warm-paper"
  | "mint-dark"
  | "amber-dark"
  | "crisp-light"
  | "nordic-teal";

export interface RssFeedConfig {
  id: string;
  url: string;
  title?: string;
  limit?: number;
  headers?: Record<string, string>;
  itemLinkPrefix?: string;
  thumbnailLinkPrefix?: string;
  hideDescription?: boolean;
  hideCategories?: boolean;
  enabled?: boolean;
}

export interface RssGroupConfig {
  id: string;
  name: string;
  column?: RssColumnSlot;
  style: RssGroupStyle;
  collapseAfter: number;
  limit: number;
  cacheMinutes: number;
  feeds: RssFeedConfig[];
}

export interface RssSettings {
  layoutVersion?: number;
  configFilePath: string;
  defaultLayout: RssViewLayout;
  theme?: RssThemeId;
  curatedApiOrigin?: string;
  preferZhTitle?: boolean;
  defaultCacheMinutes: number;
  defaultCollapseAfter: number;
  defaultLimit: number;
  concurrency: number;
  requestTimeoutSec: number;
  maxItemsPerFeed: number;
  retentionDays: number;
  autoSyncConfigFile: boolean;
  groups: RssGroupConfig[];
}

export interface VaultPilotSettings {
  designVersion?: number;
  openOnStartup: boolean;
  workbenchWidth: WorkbenchWidthPreset;
  bannerImagePath: string;
  heroAutoByTime: boolean;
  heroCompact: boolean;
  heroPresets: HeroBannerPreset[];
  wallpaperPresets: WallpaperPreset[];
  readingTheme: ReadingThemeSettings;
  modules: ModuleToggles;
  asr: AsrSettings;
  wechatTheme: WeChatThemeId;
  wechatOptions: WeChatOptions;
  activeMode: ContextModeId;
  pinnedProjects: string[];
  dismissedMitRolloverDate: string;
  healthHistory: HealthHistoryPoint[];
  telemetryByDate: Record<string, DailyTelemetryRecord>;
  recallStates: Record<string, RecallCardState>;
  dailyNoteFolder: string;
  dailyNoteRollover: boolean;
  memoFolder: string;
  clipFolder: string;
  workFolder: string;
  contentRootFolder: string;
  readingFolder: string;
  archiveFolder: string;
  workbenchFolder: string;
  secretVaultFolder: string;
  taskIgnorePaths: string[];
  taskStaleDays: number;
  folderStaleDays: number;
  folderRoles: Record<string, FolderRole>;
  protectedAssets: string[];
  secretIgnorePaths: string[];
  noisyTags: string[];
  contextModes: ContextModeConfig[];
  ai: AISettings;
  aiChatSessions: AIChatSession[];
  mitByDate: Record<string, MitItem[]>;
  tempo?: TempoStoreData;
  undoJournal: UndoEntry[];
  wxlink: WXLinkSettings;
  rss: RssSettings;
}
