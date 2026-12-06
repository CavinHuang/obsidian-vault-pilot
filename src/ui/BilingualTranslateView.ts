import {
  ItemView,
  MarkdownRenderer,
  normalizePath,
  Notice,
  setIcon,
  TFile,
  ViewStateResult,
  WorkspaceLeaf,
} from "obsidian";
import type VaultPilotPlugin from "../main";
import {
  AlignedBlock,
  assembleAlignedMarkdown,
  buildTranslatedFrontmatter,
  hashTextFNV1a,
  parseMarkdownToAlignedBlocks,
  splitFrontmatter,
  TranslationStyle,
} from "../ai/TranslationService";
import { getUniqueFilePath } from "../utils/paths";
import { ShareImageExportModal } from "./ShareImageExportModal";

export const VIEW_TYPE_BILINGUAL_TRANSLATE = "vault-pilot-bilingual-translate";

export type BilingualLayoutMode = "split" | "immersive";
export type HoverRestoreMode = "popover" | "swap";

interface BilingualViewPersistedState extends Record<string, unknown> {
  filePath?: string;
  layoutMode?: BilingualLayoutMode;
  hoverMode?: HoverRestoreMode;
  style?: TranslationStyle;
}

interface RowRef {
  rowEl: HTMLElement;
  zhContentEl: HTMLElement;
  retranslateBtn: HTMLButtonElement;
  pinBtn: HTMLButtonElement;
  lastRenderedZh: string;
  renderSeq: number;
}

const STYLE_CHOICES: ReadonlyArray<{ id: TranslationStyle; label: string; hint: string }> = [
  { id: "tech-editorial", label: "技术精读", hint: "地道中文语序，保留常见专业术语" },
  { id: "faithful", label: "忠实直译", hint: "完整还原细节、数据与逻辑" },
  { id: "concise", label: "意译易读", hint: "凝练流畅，消除英文翻译腔" },
];

export class BilingualTranslateView extends ItemView {
  private fileLoad = 0;
  private currentFile: TFile | null = null;
  private rawContent = "";
  private bodyHash = "";
  private translatedTitle = "";
  private blocks: AlignedBlock[] = [];

  private layoutMode: BilingualLayoutMode = "split";
  private hoverMode: HoverRestoreMode = "popover";
  private style: TranslationStyle = "tech-editorial";
  private contextHint = "";

  private isRunning = false;
  private cacheLoaded = false;
  private abortController: AbortController | null = null;
  private rowRefs = new Map<number, RowRef>();

  private rootEl!: HTMLElement;
  private titleBtnEl!: HTMLButtonElement;
  private backendBadgeEl!: HTMLElement;
  private layoutBtns = new Map<BilingualLayoutMode, HTMLButtonElement>();
  private hoverBtns = new Map<HoverRestoreMode, HTMLButtonElement>();
  private hoverToggleGroupEl!: HTMLElement;
  private styleBtns = new Map<TranslationStyle, HTMLButtonElement>();
  private hintInputEl!: HTMLInputElement;
  private runBtnEl!: HTMLButtonElement;
  private exportZhBtnEl!: HTMLButtonElement;
  private exportBiBtnEl!: HTMLButtonElement;
  private copyBtnEl!: HTMLButtonElement;
  private exportImgBtnEl!: HTMLButtonElement;
  private statusEl!: HTMLElement;
  private progressFillEl!: HTMLElement;
  private gridEl!: HTMLElement;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_BILINGUAL_TRANSLATE;
  }

  getDisplayText(): string {
    return this.currentFile ? `对照翻译 · ${this.currentFile.basename}` : "AI 对照翻译";
  }

  getIcon(): string {
    return "languages";
  }

  getState(): Record<string, unknown> {
    return {
      filePath: this.currentFile?.path ?? "",
      layoutMode: this.layoutMode,
      hoverMode: this.hoverMode,
      style: this.style,
    };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    const s = (state ?? {}) as BilingualViewPersistedState;
    if (s.layoutMode === "split" || s.layoutMode === "immersive") {
      this.layoutMode = s.layoutMode;
    }
    if (s.hoverMode === "popover" || s.hoverMode === "swap") {
      this.hoverMode = s.hoverMode;
    }
    if (s.style === "tech-editorial" || s.style === "faithful" || s.style === "concise") {
      this.style = s.style;
    }
    if (typeof s.filePath === "string" && s.filePath) {
      const target = this.app.vault.getAbstractFileByPath(s.filePath);
      if (target instanceof TFile && target.extension === "md") {
        await this.openFile(target, { autoStart: false });
        return;
      }
    }
    this.syncToolbarState();
  }

  async onOpen(): Promise<void> {
    this.buildShell();
    this.syncToolbarState();
    this.renderGrid();
  }

  async onClose(): Promise<void> {
    this.fileLoad++;
    this.abortController?.abort();
    this.abortController = null;
    this.isRunning = false;
    this.rowRefs.clear();
    this.layoutBtns.clear();
    this.hoverBtns.clear();
    this.styleBtns.clear();
  }

  /** Loads a Markdown file, parses aligned blocks, restores cached translations if valid, and optionally starts AI translation. */
  async openFile(file: TFile, opts?: { autoStart?: boolean }): Promise<void> {
    const load = ++this.fileLoad;
    this.abortController?.abort();
    this.abortController = null;
    this.isRunning = false;

    const raw = await this.app.vault.read(file);
    if (load !== this.fileLoad) return;
    this.currentFile = file;
    this.rawContent = raw;
    const { body } = splitFrontmatter(this.rawContent);
    this.bodyHash = hashTextFNV1a(body);
    this.blocks = parseMarkdownToAlignedBlocks(body);
    this.translatedTitle = file.basename;
    this.cacheLoaded = false;

    await this.tryHydrateFromCache();
    if (load !== this.fileLoad) return;

    // Leaf tab title update (internal Obsidian helper)
    (this.leaf as { updateHeader?: () => void }).updateHeader?.();
    this.syncToolbarState();
    await this.renderGrid();
    if (load !== this.fileLoad) return;
    this.updateStatusFromBlocks();
    this.app.workspace.requestSaveLayout();

    if (opts?.autoStart && !this.cacheLoaded && this.plugin.aiProvider.isConfigured()) {
      await this.startTranslation();
    }
  }

  private buildShell(): void {
    const container = this.contentEl;
    container.empty();
    container.addClass("vp-bi-container");

    this.rootEl = container.createDiv({ cls: "vp-bi-root" });

    // Toolbar
    const toolbar = this.rootEl.createDiv({ cls: "vp-bi-toolbar" });

    // Row 1: file link + backend + layout mode + hover-restore mode
    const topRow = toolbar.createDiv({ cls: "vp-bi-toolbar-row" });
    const titleGroup = topRow.createDiv({ cls: "vp-bi-title-group" });

    this.titleBtnEl = titleGroup.createEl("button", {
      type: "button",
      cls: "vp-bi-title-btn",
      attr: { title: "点击跳转到原始笔记" },
    });
    this.titleBtnEl.addEventListener("click", () => void this.revealSourceNote());

    this.backendBadgeEl = titleGroup.createSpan({ cls: "vp-badge" });

    const viewSwitchGroup = topRow.createDiv({ cls: "vp-bi-switch-group" });

    const layoutSeg = viewSwitchGroup.createDiv({ cls: "vp-segmented" });
    const layoutOptions: ReadonlyArray<{ id: BilingualLayoutMode; label: string; hint: string }> = [
      { id: "split", label: "左右对照", hint: "左侧原文、右侧译文，按段同步对齐并双向高亮" },
      { id: "immersive", label: "纯中文 · 悬浮还原", hint: "沉浸式纯中文阅读，鼠标悬停段落即时还原英文原文" },
    ];
    for (const opt of layoutOptions) {
      const btn = layoutSeg.createEl("button", {
        type: "button",
        text: opt.label,
        cls: "vp-segmented-btn",
        attr: { title: opt.hint },
      });
      btn.addEventListener("click", () => {
        this.layoutMode = opt.id;
        this.syncToolbarState();
        this.app.workspace.requestSaveLayout();
      });
      this.layoutBtns.set(opt.id, btn);
    }

    this.hoverToggleGroupEl = viewSwitchGroup.createDiv({ cls: "vp-segmented vp-bi-hover-toggle" });
    const hoverOptions: ReadonlyArray<{ id: HoverRestoreMode; label: string; hint: string }> = [
      { id: "popover", label: "浮卡原文", hint: "悬停时在段落下方显示可复制的英文对照浮卡" },
      { id: "swap", label: "原位还原", hint: "悬停时原地切换为英文原文，移开恢复中文" },
    ];
    for (const opt of hoverOptions) {
      const btn = this.hoverToggleGroupEl.createEl("button", {
        type: "button",
        text: opt.label,
        cls: "vp-segmented-btn",
        attr: { title: opt.hint },
      });
      btn.addEventListener("click", () => {
        this.hoverMode = opt.id;
        this.syncToolbarState();
        this.app.workspace.requestSaveLayout();
      });
      this.hoverBtns.set(opt.id, btn);
    }

    // Row 2: translation style + context hint + run & export actions
    const actionRow = toolbar.createDiv({ cls: "vp-bi-toolbar-row" });

    const styleSeg = actionRow.createDiv({ cls: "vp-segmented" });
    for (const opt of STYLE_CHOICES) {
      const btn = styleSeg.createEl("button", {
        type: "button",
        text: opt.label,
        cls: "vp-segmented-btn",
        attr: { title: opt.hint },
      });
      btn.addEventListener("click", () => void this.switchStyle(opt.id));
      this.styleBtns.set(opt.id, btn);
    }

    this.hintInputEl = actionRow.createEl("input", {
      type: "text",
      cls: "vp-input vp-bi-hint-input",
      placeholder: "术语/语境提示（可选，如：保留 Agent / Skill 英文词）",
    });
    this.hintInputEl.addEventListener("input", () => {
      this.contextHint = this.hintInputEl.value;
    });

    const btnGroup = actionRow.createDiv({ cls: "vp-bi-btn-group" });
    this.runBtnEl = btnGroup.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-primary",
    });
    this.runBtnEl.addEventListener("click", () => {
      if (this.isRunning) {
        this.abortController?.abort();
      } else {
        void this.startTranslation();
      }
    });

    this.exportZhBtnEl = btnGroup.createEl("button", {
      type: "button",
      text: "保存 .zh.md",
      cls: "vp-btn vp-btn-ghost",
    });
    this.exportZhBtnEl.addEventListener("click", () => void this.exportMarkdown("zh"));

    this.exportBiBtnEl = btnGroup.createEl("button", {
      type: "button",
      text: "保存双语",
      cls: "vp-btn vp-btn-ghost",
    });
    this.exportBiBtnEl.addEventListener("click", () => void this.exportMarkdown("bilingual"));

    this.copyBtnEl = btnGroup.createEl("button", {
      type: "button",
      text: "复制译文",
      cls: "vp-btn vp-btn-ghost",
    });
    this.copyBtnEl.addEventListener("click", () => void this.copyChinese());

    this.exportImgBtnEl = btnGroup.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-ghost",
      attr: { title: "将当前双语或纯中文文章导出为长图/多图" },
    });
    const imgIc = this.exportImgBtnEl.createSpan({ cls: "vp-svg-icon" });
    setIcon(imgIc, "image");
    this.exportImgBtnEl.createSpan({ text: "导出图片" });
    this.exportImgBtnEl.addEventListener("click", () => this.openImageExportModal());

    // Progress & Status strip
    const statusStrip = this.rootEl.createDiv({ cls: "vp-bi-status-strip" });
    this.statusEl = statusStrip.createDiv({ cls: "vp-bi-status-text", text: "请从笔记内打开对照翻译视图" });
    const track = statusStrip.createDiv({ cls: "vp-translate-bar-track" });
    this.progressFillEl = track.createDiv({ cls: "vp-translate-bar-fill" });

    // Column Header (Split mode only)
    const colHead = this.rootEl.createDiv({ cls: "vp-bi-col-headers" });
    colHead.createDiv({ cls: "vp-bi-col-title", text: "原文 · Original" });
    colHead.createDiv({ cls: "vp-bi-col-title", text: "中文译文 · Context Translation（悬停/点击段落高亮对照）" });

    // Scrollable grid
    const scrollEl = this.rootEl.createDiv({ cls: "vp-bi-scroll" });
    this.gridEl = scrollEl.createDiv({ cls: "vp-bi-grid" });
  }

  private syncToolbarState(): void {
    if (!this.rootEl) return;

    this.rootEl.toggleClass("mode-split", this.layoutMode === "split");
    this.rootEl.toggleClass("mode-immersive", this.layoutMode === "immersive");
    this.rootEl.toggleClass("hover-popover", this.hoverMode === "popover");
    this.rootEl.toggleClass("hover-swap", this.hoverMode === "swap");

    const configured = this.plugin.aiProvider.isConfigured();
    const label = this.plugin.aiProvider.getActiveDisplayLabel();
    this.backendBadgeEl.setText(configured ? label : "未配置 AI");
    this.backendBadgeEl.className = configured ? "vp-badge vp-badge-accent" : "vp-badge vp-badge-warn";

    this.titleBtnEl.empty();
    const fileIc = this.titleBtnEl.createSpan({ cls: "vp-svg-icon" });
    setIcon(fileIc, "file-text");
    this.titleBtnEl.createSpan({
      text: this.currentFile ? this.currentFile.basename : "未选择笔记",
    });
    this.titleBtnEl.disabled = !this.currentFile;

    for (const [id, btn] of this.layoutBtns) {
      btn.toggleClass("is-active", id === this.layoutMode);
    }
    this.hoverToggleGroupEl.toggleClass("is-hidden", this.layoutMode !== "immersive");
    for (const [id, btn] of this.hoverBtns) {
      btn.toggleClass("is-active", id === this.hoverMode);
    }
    for (const [id, btn] of this.styleBtns) {
      btn.toggleClass("is-active", id === this.style);
      btn.disabled = this.isRunning;
    }

    const hasTranslated = this.blocks.some((b) => b.translatable && b.translation.trim().length > 0);
    this.runBtnEl.empty();
    const runIc = this.runBtnEl.createSpan({ cls: "vp-svg-icon" });
    setIcon(runIc, this.isRunning ? "square" : "sparkles");
    this.runBtnEl.createSpan({
      text: this.isRunning ? "停止翻译" : hasTranslated ? "重新翻译" : "开始翻译",
    });
    this.runBtnEl.disabled = !this.currentFile || (!configured && !this.isRunning);

    const exportReady = Boolean(this.currentFile) && !this.isRunning && hasTranslated;
    this.exportZhBtnEl.disabled = !exportReady;
    this.exportBiBtnEl.disabled = !exportReady;
    this.copyBtnEl.disabled = !exportReady;
    this.exportImgBtnEl.disabled = !this.currentFile || this.isRunning;
  }

  private openImageExportModal(): void {
    if (!this.currentFile || this.isRunning) return;
    new ShareImageExportModal(this.plugin, {
      source: "bilingual",
      file: this.currentFile,
      blocks: this.blocks,
      defaultMode: this.layoutMode === "split" ? "bilingual-split" : "bilingual-zh",
      translatedTitle: this.translatedTitle,
    }).open();
  }

  private async switchStyle(nextStyle: TranslationStyle): Promise<void> {
    if (this.isRunning || nextStyle === this.style) return;
    this.style = nextStyle;
    if (this.currentFile) {
      const { body } = splitFrontmatter(this.rawContent);
      this.blocks = parseMarkdownToAlignedBlocks(body);
      this.cacheLoaded = false;
      await this.tryHydrateFromCache();
      await this.renderGrid();
      this.updateStatusFromBlocks();
    }
    this.syncToolbarState();
    this.app.workspace.requestSaveLayout();
  }

  private updateStatusFromBlocks(): void {
    if (!this.currentFile) {
      this.statusEl.setText("请从任意英文 Markdown 笔记的菜单或右上角 Aa 面板中打开对照翻译");
      this.progressFillEl.className = "vp-translate-bar-fill";
      return;
    }
    const translatable = this.blocks.filter((b) => b.translatable);
    const done = translatable.filter((b) => b.translation.trim().length > 0).length;
    if (translatable.length === 0) {
      this.statusEl.setText("当前笔记没有可翻译的正文段落");
      this.progressFillEl.className = "vp-translate-bar-fill is-complete";
      return;
    }
    if (done === translatable.length) {
      this.progressFillEl.className = "vp-translate-bar-fill is-complete";
      this.statusEl.setText(
        this.cacheLoaded
          ? `已从本地缓存恢复译文（共 ${done} 段）· 可切换「纯中文 · 悬浮还原」或单段重译`
          : `全文对照翻译完成（共 ${done} 段）`
      );
    } else if (done > 0) {
      const pct = Math.max(4, Math.round((done / translatable.length) * 100));
      this.progressFillEl.setCssProps({ "--vp-translate-progress-width": `${pct}%` });
      this.progressFillEl.className = "vp-translate-bar-fill is-progressing";
      this.statusEl.setText(`已完成 ${done} / ${translatable.length} 段`);
    } else {
      this.progressFillEl.className = "vp-translate-bar-fill";
      this.statusEl.setText(
        this.plugin.aiProvider.isConfigured()
          ? `已解析 ${translatable.length} 个文本段落（媒体与代码块自动直通），点击「开始翻译」`
          : "请先在 VaultPilot 设置中配置 AI 后端后再开始翻译"
      );
    }
  }

  private async renderMarkdownInto(
    el: HTMLElement,
    markdown: string,
    sourcePath: string
  ): Promise<void> {
    const temp = document.createElement("div");
    await MarkdownRenderer.render(this.app, markdown, temp, sourcePath, this);
    el.replaceChildren(...Array.from(temp.childNodes));
  }

  private async renderGrid(): Promise<void> {
    if (!this.gridEl) return;
    this.gridEl.empty();
    this.rowRefs.clear();

    if (!this.currentFile || this.blocks.length === 0) {
      const empty = this.gridEl.createDiv({ cls: "vp-bi-empty" });
      empty.createDiv({
        cls: "vp-bi-empty-title",
        text: this.currentFile ? "正文为空" : "尚未加载笔记",
      });
      empty.createDiv({
        cls: "vp-bi-empty-desc",
        text: "在英文笔记右上角点击 Aa →「左右对照翻译」，或通过命令面板与右键菜单打开。",
      });
      return;
    }

    const sourcePath = this.currentFile.path;

    for (const block of this.blocks) {
      if (!block.translatable) {
        const sharedRow = this.gridEl.createDiv({
          cls: "vp-bi-row vp-bi-row-shared",
          attr: { "data-block-id": String(block.id), "data-kind": block.kind },
        });
        const sharedCell = sharedRow.createDiv({ cls: "vp-bi-shared-cell markdown-rendered" });
        void this.renderMarkdownInto(sharedCell, block.source, sourcePath);
        continue;
      }

      const row = this.gridEl.createDiv({
        cls: "vp-bi-row",
        attr: { "data-block-id": String(block.id), "data-kind": block.kind },
      });

      // Left cell: Original Markdown
      const srcCell = row.createDiv({ cls: "vp-bi-cell-src" });
      const srcContent = srcCell.createDiv({ cls: "vp-bi-md markdown-rendered" });
      void this.renderMarkdownInto(srcContent, block.source, sourcePath);

      // Right cell: Chinese translation + row actions + hover-restore card
      const zhCell = row.createDiv({ cls: "vp-bi-cell-zh" });

      const actions = zhCell.createDiv({ cls: "vp-bi-row-actions" });
      const retranslateBtn = actions.createEl("button", {
        type: "button",
        cls: "vp-bi-micro-btn",
        attr: { title: "仅重译本段" },
      });
      setIcon(retranslateBtn, "refresh-cw");

      const copyParaBtn = actions.createEl("button", {
        type: "button",
        cls: "vp-bi-micro-btn",
        attr: { title: "复制本段译文" },
      });
      setIcon(copyParaBtn, "copy");

      const pinBtn = actions.createEl("button", {
        type: "button",
        cls: "vp-bi-micro-btn vp-bi-pin-btn",
        attr: { title: "固定/取消原文浮卡（便于划词复制）" },
      });
      setIcon(pinBtn, "pin");

      const zhContent = zhCell.createDiv({ cls: "vp-bi-zh-content vp-bi-md markdown-rendered" });
      const hoverOrig = zhCell.createDiv({ cls: "vp-bi-hover-orig" });
      const hoverHead = hoverOrig.createDiv({ cls: "vp-bi-hover-head" });
      hoverHead.createSpan({ cls: "vp-bi-hover-tag", text: "EN 原文对照" });
      const hoverCopyBtn = hoverHead.createEl("button", {
        type: "button",
        cls: "vp-bi-hover-copy",
        text: "复制原文",
      });
      hoverCopyBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await navigator.clipboard.writeText(block.source);
        new Notice("已复制英文原段");
      });
      const hoverBody = hoverOrig.createDiv({ cls: "vp-bi-hover-body vp-bi-md markdown-rendered" });
      void this.renderMarkdownInto(hoverBody, block.source, sourcePath);

      const ref: RowRef = {
        rowEl: row,
        zhContentEl: zhContent,
        retranslateBtn,
        pinBtn,
        lastRenderedZh: "",
        renderSeq: 0,
      };
      this.rowRefs.set(block.id, ref);

      retranslateBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void this.retranslateBlock(block.id);
      });
      copyParaBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const text = block.translation.trim();
        if (!text) return;
        await navigator.clipboard.writeText(text);
        new Notice("已复制本段译文");
      });
      pinBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const nextPinned = !row.hasClass("is-pinned");
        row.toggleClass("is-pinned", nextPinned);
        pinBtn.toggleClass("is-active", nextPinned);
      });

      this.syncBlockTranslationDOM(block, ref);
    }
  }

  private syncBlockTranslationDOM(block: AlignedBlock, ref: RowRef): void {
    const nextZh = block.translation.trim();
    if (!nextZh) {
      ref.lastRenderedZh = "";
      ref.zhContentEl.empty();
      ref.zhContentEl.createSpan({
        cls: "vp-bi-placeholder",
        text: this.isRunning ? "翻译等待中…" : "尚未翻译",
      });
      return;
    }
    if (nextZh === ref.lastRenderedZh) return;
    ref.lastRenderedZh = nextZh;
    const seq = ++ref.renderSeq;
    const sourcePath = this.currentFile?.path ?? "";
    void (async () => {
      const temp = document.createElement("div");
      await MarkdownRenderer.render(this.app, nextZh, temp, sourcePath, this);
      if (ref.renderSeq !== seq || !ref.zhContentEl.isConnected) return;
      ref.zhContentEl.replaceChildren(...Array.from(temp.childNodes));
    })();
  }

  private syncAllChangedBlocks(): void {
    for (const block of this.blocks) {
      if (!block.translatable) continue;
      const ref = this.rowRefs.get(block.id);
      if (ref) this.syncBlockTranslationDOM(block, ref);
    }
  }

  async startTranslation(): Promise<void> {
    if (!this.currentFile) return;
    if (!this.plugin.aiProvider.isConfigured()) {
      new Notice("请先在 VaultPilot 设置中配置 AI 后端");
      return;
    }

    this.abortController?.abort();
    const ac = new AbortController();
    this.abortController = ac;
    this.isRunning = true;
    this.cacheLoaded = false;

    for (const b of this.blocks) {
      if (b.translatable) b.translation = "";
    }
    this.syncAllChangedBlocks();
    this.syncToolbarState();
    this.progressFillEl.className = "vp-translate-bar-fill is-starting";
    this.statusEl.setText("正在分析全文结构并分批进行语境对齐翻译…");

    try {
      const res = await this.plugin.translationService.translateBlocksAligned(this.rawContent, {
        title: this.currentFile.basename,
        style: this.style,
        contextHint: this.contextHint,
        signal: ac.signal,
        onUpdate: ({ blocks, currentBatch, totalBatches, doneBlocks, totalTranslatable }) => {
          if (this.abortController !== ac || ac.signal.aborted) return;
          this.blocks = blocks;
          this.syncAllChangedBlocks();
          const pct = Math.max(6, Math.round((currentBatch / Math.max(1, totalBatches)) * 100));
          this.progressFillEl.setCssProps({ "--vp-translate-progress-width": `${pct}%` });
          this.progressFillEl.className = "vp-translate-bar-fill is-progressing";
          this.statusEl.setText(
            `正在翻译第 ${currentBatch} / ${totalBatches} 批（已完成 ${doneBlocks} / ${totalTranslatable} 段）…`
          );
        },
      });

      if (this.abortController !== ac) return;
      if (ac.signal.aborted) throw new DOMException("已停止生成", "AbortError");
      this.blocks = res.blocks;
      this.translatedTitle = res.translatedTitle;
      this.syncAllChangedBlocks();
      this.progressFillEl.className = "vp-translate-bar-fill is-complete";
      const totalT = this.blocks.filter((b) => b.translatable).length;
      this.statusEl.setText(`对照翻译完成（共 ${totalT} 段，已自动缓存至本地）`);
      await this.saveCurrentToCache();
    } catch (err) {
      if (this.abortController !== ac) return;
      const isAbort =
        (err instanceof Error && err.name === "AbortError") || /已停止生成|aborted/i.test(String(err));
      if (isAbort) {
        this.statusEl.setText("已停止翻译（已完成部分保留显示）");
        await this.saveCurrentToCache();
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        this.statusEl.setText(`翻译失败：${msg}`);
        new Notice(`对照翻译失败：${msg}`);
      }
    } finally {
      if (this.abortController === ac) {
        this.abortController = null;
        this.isRunning = false;
        this.syncToolbarState();
      }
    }
  }

  private async retranslateBlock(blockId: number): Promise<void> {
    if (!this.currentFile || this.isRunning) return;
    if (!this.plugin.aiProvider.isConfigured()) {
      new Notice("请先在 VaultPilot 设置中配置 AI 后端");
      return;
    }

    const idx = this.blocks.findIndex((b) => b.id === blockId);
    if (idx < 0) return;
    const block = this.blocks[idx];
    const ref = this.rowRefs.get(blockId);
    if (!ref) return;
    const load = this.fileLoad;
    const blocks = this.blocks;

    ref.retranslateBtn.addClass("is-spinning");
    ref.retranslateBtn.disabled = true;
    const prev = [...this.blocks.slice(0, idx)].reverse().find((b) => b.translatable);
    const next = this.blocks.slice(idx + 1).find((b) => b.translatable);

    try {
      const zh = await this.plugin.translationService.retranslateSingleBlock(block.source, {
        title: this.currentFile.basename,
        style: this.style,
        contextHint: this.contextHint,
        prevSource: prev?.source,
        prevTranslation: prev?.translation,
        nextSource: next?.source,
      });
      if (this.fileLoad !== load || this.blocks !== blocks || this.isRunning) return;
      block.translation = zh;
      this.syncBlockTranslationDOM(block, ref);
      await this.saveCurrentToCache();
      new Notice("已完成本段重译");
    } catch (err) {
      if (this.fileLoad !== load || this.blocks !== blocks) return;
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`单段重译失败：${msg}`);
    } finally {
      ref.retranslateBtn.removeClass("is-spinning");
      ref.retranslateBtn.disabled = false;
      this.syncToolbarState();
    }
  }

  private async revealSourceNote(): Promise<void> {
    if (!this.currentFile) return;
    const leaves = this.app.workspace.getLeavesOfType("markdown");
    for (const leaf of leaves) {
      const viewFile = (leaf.view as { file?: TFile }).file;
      if (viewFile?.path === this.currentFile.path) {
        this.app.workspace.revealLeaf(leaf);
        return;
      }
    }
    try {
      const splitLeaf = this.app.workspace.getLeaf("split");
      await splitLeaf.openFile(this.currentFile);
    } catch {
      await this.app.workspace.getLeaf(true).openFile(this.currentFile);
    }
  }

  private async exportMarkdown(mode: "zh" | "bilingual"): Promise<void> {
    if (!this.currentFile) return;
    const body = assembleAlignedMarkdown(this.blocks, mode);
    if (!body) return;

    const { frontmatter } = splitFrontmatter(this.rawContent);
    const nextFm = buildTranslatedFrontmatter(
      frontmatter,
      this.currentFile.basename,
      this.translatedTitle || this.currentFile.basename
    );
    const parent =
      this.currentFile.parent?.path && this.currentFile.parent.path !== "/"
        ? `${this.currentFile.parent.path}/`
        : "";
    const suffix = mode === "bilingual" ? ".bilingual.md" : ".zh.md";
    const targetPath = await getUniqueFilePath(
      this.app,
      normalizePath(`${parent}${this.currentFile.basename}${suffix}`)
    );
    const created = await this.app.vault.create(targetPath, `${nextFm}${body}\n`);
    new Notice(`已保存：${created.path}`);
    try {
      const splitLeaf = this.app.workspace.getLeaf("split");
      await splitLeaf.openFile(created);
    } catch {
      await this.app.workspace.getLeaf(true).openFile(created);
    }
  }

  private async copyChinese(): Promise<void> {
    const zh = assembleAlignedMarkdown(this.blocks, "zh");
    if (!zh) return;
    await navigator.clipboard.writeText(zh);
    new Notice("已复制全部中文译文");
  }

  private async tryHydrateFromCache(): Promise<void> {
    const file = this.currentFile;
    if (!file) return;
    const style = this.style;
    const blocks = this.blocks;
    const entry = await this.plugin.translationCache.get(file.path, style);
    if (this.currentFile !== file || this.style !== style || this.blocks !== blocks ||
        !entry || entry.contentHash !== this.bodyHash) return;

    const map = new Map<number, string>();
    for (const block of entry.blocks) {
      if (block && typeof block.id === "number" && typeof block.translation === "string") {
        map.set(block.id, block.translation);
      }
    }
    let hits = 0;
    for (const block of blocks) {
      if (!block.translatable) continue;
      const translation = map.get(block.id);
      if (translation?.trim()) {
        block.translation = translation;
        hits++;
      }
    }
    if (hits > 0) {
      this.translatedTitle = entry.translatedTitle || file.basename;
      this.cacheLoaded = true;
    }
  }

  private async saveCurrentToCache(): Promise<void> {
    const file = this.currentFile;
    if (!file) return;
    await this.plugin.translationCache.save(
      file.path,
      this.style,
      this.bodyHash,
      this.translatedTitle || file.basename,
      this.blocks,
    );
  }
}
