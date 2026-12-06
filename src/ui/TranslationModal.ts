import { Editor, Modal, normalizePath, Notice, setIcon, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";
import { uiAction } from "../utils/uiAction";
import {
  buildTranslatedFrontmatter,
  splitFrontmatter,
  TranslationOutputMode,
  TranslationStyle,
} from "../ai/TranslationService";
import { getUniqueFilePath } from "../utils/paths";

export type TranslationModalConfig =
  | {
      mode: "article";
      file: TFile;
    }
  | {
      mode: "selection";
      file: TFile;
      editor: Editor;
      selectedText: string;
    };

const STYLE_CHOICES: ReadonlyArray<{ id: TranslationStyle; label: string; hint: string }> = [
  { id: "tech-editorial", label: "技术精读", hint: "地道中文语序，自然保留专业术语" },
  { id: "faithful", label: "忠实直译", hint: "完整还原细节、数据与学术语气" },
  { id: "concise", label: "意译易读", hint: "凝练明快，彻底消除英文翻译腔" },
];

const OUTPUT_CHOICES: ReadonlyArray<{ id: TranslationOutputMode; label: string }> = [
  { id: "new-note", label: "新建译文 (.zh.md)" },
  { id: "bilingual", label: "双语对照 (.bilingual.md)" },
  { id: "replace", label: "覆盖当前正文" },
];

export class TranslationModal extends Modal {
  private style: TranslationStyle = "tech-editorial";
  private outputMode: TranslationOutputMode = "new-note";
  private contextHint = "";
  private translatedBody = "";
  private translatedTitle = "";
  private originalRaw = "";
  private articleTranslationComplete = false;
  private isRunning = false;
  private isClosed = false;
  private abortController: AbortController | null = null;

  private styleBtns = new Map<TranslationStyle, HTMLButtonElement>();
  private outputBtns = new Map<TranslationOutputMode, HTMLButtonElement>();
  private statusEl!: HTMLElement;
  private progressFillEl!: HTMLElement;
  private previewTextarea!: HTMLTextAreaElement;
  private runBtn!: HTMLButtonElement;
  private saveBtn: HTMLButtonElement | null = null;
  private insertBtn: HTMLButtonElement | null = null;
  private replaceSelBtn: HTMLButtonElement | null = null;
  private copyBtn!: HTMLButtonElement;

  constructor(private plugin: VaultPilotPlugin, private config: TranslationModalConfig) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    this.isClosed = false;
    contentEl.empty();
    contentEl.addClass("vp-modal", "vp-translate-modal");
    this.styleBtns.clear();
    this.outputBtns.clear();

    const isArticle = this.config.mode === "article";
    const configured = this.plugin.aiProvider.isConfigured();
    const backendLabel = this.plugin.aiProvider.getActiveDisplayLabel();

    // Header
    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "languages");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    const titleRow = headText.createDiv({ cls: "vp-inline-flex" });
    titleRow.createEl("h2", {
      text: isArticle ? `AI 语境翻译 · ${this.config.file.basename}` : "AI 划词语境翻译",
      cls: "vp-modal-title",
    });
    titleRow.createSpan({
      text: configured ? backendLabel : "未配置 AI",
      cls: configured ? "vp-badge vp-badge-accent" : "vp-badge vp-badge-warn",
    });
    headText.createDiv({
      text: isArticle
        ? "结合全文大纲与上下文分块意译为地道中文，自动保护图片与代码块"
        : "结合文章标题与语境，将选中英文段落流式译为自然中文",
      cls: "vp-modal-sub",
    });

    // Controls
    const controls = contentEl.createDiv({ cls: "vp-translate-controls" });

    const styleRow = controls.createDiv({ cls: "vp-translate-row" });
    styleRow.createSpan({ text: "翻译风格", cls: "vp-meta" });
    const styleSeg = styleRow.createDiv({ cls: "vp-segmented" });
    for (const opt of STYLE_CHOICES) {
      const btn = styleSeg.createEl("button", {
        type: "button",
        text: opt.label,
        cls: `vp-segmented-btn ${opt.id === this.style ? "is-active" : ""}`,
        attr: { title: opt.hint },
      });
      btn.addEventListener("click", () => {
        if (this.isRunning) return;
        this.style = opt.id;
        for (const [id, b] of this.styleBtns) {
          b.toggleClass("is-active", id === this.style);
        }
      });
      this.styleBtns.set(opt.id, btn);
    }

    if (isArticle) {
      const outRow = controls.createDiv({ cls: "vp-translate-row" });
      outRow.createSpan({ text: "输出方式", cls: "vp-meta" });
      const outSeg = outRow.createDiv({ cls: "vp-segmented" });
      for (const opt of OUTPUT_CHOICES) {
        const btn = outSeg.createEl("button", {
          type: "button",
          text: opt.label,
          cls: `vp-segmented-btn ${opt.id === this.outputMode ? "is-active" : ""}`,
        });
        btn.addEventListener("click", () => {
          this.outputMode = opt.id;
          for (const [id, b] of this.outputBtns) {
            b.toggleClass("is-active", id === this.outputMode);
          }
          this.syncActionButtons();
        });
        this.outputBtns.set(opt.id, btn);
      }
    }

    const hintInput = controls.createEl("input", {
      type: "text",
      cls: "vp-input",
      placeholder: "补充背景或术语要求（可选，如：保留 Agent / Skill / eval 英文术语）",
    });
    hintInput.addEventListener("input", () => {
      this.contextHint = hintInput.value;
    });

    // Status & progress bar
    const progWrap = contentEl.createDiv({ cls: "vp-translate-progress" });
    this.statusEl = progWrap.createDiv({
      cls: "vp-ai-status",
      text: configured
        ? isArticle
          ? "点击「开始翻译」将全文分段翻译为符合语境的中文"
          : "正在准备翻译选中段落…"
        : "请先在 VaultPilot 设置中配置 AI 模型（如 DeepSeek / OpenAI / Anthropic / CLI）后再使用翻译。",
    });
    const track = progWrap.createDiv({ cls: "vp-translate-bar-track" });
    this.progressFillEl = track.createDiv({ cls: "vp-translate-bar-fill" });

    // Editable live preview textarea
    this.previewTextarea = contentEl.createEl("textarea", {
      cls: "vp-textarea vp-translate-output",
      attr: {
        rows: isArticle ? "15" : "11",
        placeholder: "译文将在这里实时显示，保存前可直接微调编辑…",
      },
    });
    this.previewTextarea.addEventListener("input", () => {
      this.translatedBody = this.previewTextarea.value;
      this.syncActionButtons();
    });

    // Footer
    const footer = contentEl.createDiv({ cls: "vp-modal-footer" });
    const leftActions = footer.createDiv({ cls: "vp-modal-actions" });

    this.runBtn = leftActions.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-primary",
    });
    this.runBtn.disabled = !configured;
    this.runBtn.addEventListener("click", () => {
      if (this.isRunning) {
        this.abortController?.abort();
      } else {
        void this.startTranslation();
      }
    });

    this.copyBtn = leftActions.createEl("button", {
      type: "button",
      text: "复制译文",
      cls: "vp-btn vp-btn-ghost",
    });
    this.copyBtn.addEventListener("click", async () => {
      const text = this.translatedBody.trim();
      if (!text) return;
      await navigator.clipboard.writeText(text);
      new Notice("已复制中文译文");
    });

    if (isArticle && this.config.mode === "article") {
      const targetFile = this.config.file;
      const openSplitBtn = leftActions.createEl("button", {
        type: "button",
        text: "左右对照视图",
        cls: "vp-btn vp-btn-ghost",
      });
      openSplitBtn.addEventListener("click", () => {
        this.close();
        void this.plugin.openBilingualTranslateView(targetFile);
      });
    }

    const rightActions = footer.createDiv({ cls: "vp-modal-actions" });
    if (isArticle) {
      this.saveBtn = rightActions.createEl("button", {
        type: "button",
        text: "保存并打开译文",
        cls: "vp-btn vp-btn-primary",
      });
      this.saveBtn.addEventListener("click", uiAction(() => this.saveArticleResult(), "译文保存失败，请重试"));
    } else {
      this.insertBtn = rightActions.createEl("button", {
        type: "button",
        text: "在下方插入译文",
        cls: "vp-btn vp-btn-primary",
      });
      this.insertBtn.addEventListener("click", () => this.applySelectionInsert(false));

      this.replaceSelBtn = rightActions.createEl("button", {
        type: "button",
        text: "替换选中内容",
        cls: "vp-btn vp-btn-ghost",
      });
      this.replaceSelBtn.addEventListener("click", () => this.applySelectionInsert(true));
    }

    this.renderRunButton();
    this.syncActionButtons();

    if (!isArticle && configured) {
      void this.startTranslation();
    }
  }

  onClose(): void {
    this.isClosed = true;
    this.abortController?.abort();
    this.abortController = null;
    this.styleBtns.clear();
    this.outputBtns.clear();
  }

  private renderRunButton(): void {
    this.runBtn.empty();
    const ic = this.runBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(ic, this.isRunning ? "square" : "sparkles");
    this.runBtn.createSpan({
      text: this.isRunning ? "停止翻译" : this.translatedBody ? "重新翻译" : "开始翻译",
    });
  }

  private syncActionButtons(): void {
    const ready = !this.isRunning && this.translatedBody.trim().length > 0;
    this.copyBtn.disabled = !ready;
    if (this.saveBtn) {
      this.saveBtn.disabled =
        !ready || (this.outputMode === "replace" && !this.articleTranslationComplete);
      this.saveBtn.setText(
        this.outputMode === "replace" ? "覆盖当前笔记正文" : "保存并打开译文"
      );
    }
    if (this.insertBtn) this.insertBtn.disabled = !ready;
    if (this.replaceSelBtn) this.replaceSelBtn.disabled = !ready;
  }

  private async startTranslation(): Promise<void> {
    if (!this.plugin.aiProvider.isConfigured()) {
      new Notice("请先在 VaultPilot 设置中配置 AI 后端");
      return;
    }

    this.abortController?.abort();
    const ac = new AbortController();
    this.abortController = ac;
    this.isRunning = true;
    this.translatedBody = "";
    this.articleTranslationComplete = false;
    this.previewTextarea.value = "";
    this.progressFillEl.className = "vp-translate-bar-fill is-starting";
    this.renderRunButton();
    this.syncActionButtons();

    try {
      if (this.config.mode === "selection") {
        this.statusEl.setText("正在结合语境流式翻译选中段落…");
        const result = await this.plugin.translationService.translateSelection(
          this.config.selectedText,
          {
            articleTitle: this.config.file.basename,
            style: this.style,
            contextHint: this.contextHint,
            signal: ac.signal,
            onChunk: (partial) => {
              if (this.isClosed) return;
              this.translatedBody = partial;
              this.previewTextarea.value = partial;
            },
          }
        );
        if (this.isClosed) return;
        this.translatedBody = result;
        this.previewTextarea.value = result;
        this.progressFillEl.className = "vp-translate-bar-fill is-complete";
        this.statusEl.setText("翻译完成，可编辑后插入或替换选中文本");
      } else {
        this.originalRaw = await this.plugin.app.vault.read(this.config.file);
        this.statusEl.setText("正在分析全文结构与分段翻译…");
        const res = await this.plugin.translationService.translateArticle(this.originalRaw, {
          title: this.config.file.basename,
          style: this.style,
          bilingual: this.outputMode === "bilingual",
          contextHint: this.contextHint,
          signal: ac.signal,
          onProgress: ({ current, total, partialMarkdown }) => {
            if (this.isClosed) return;
            const pct = Math.max(6, Math.round((current / Math.max(1, total)) * 100));
            this.progressFillEl.setCssProps({ "--vp-translate-progress-width": `${pct}%` });
            this.progressFillEl.className = "vp-translate-bar-fill is-progressing";
            this.statusEl.setText(`正在翻译第 ${current} / ${total} 段（共 ${total} 段）…`);
            this.translatedBody = partialMarkdown;
            this.previewTextarea.value = partialMarkdown;
            this.previewTextarea.scrollTop = this.previewTextarea.scrollHeight;
          },
        });
        if (this.isClosed) return;
        this.translatedBody = res.markdown;
        this.translatedTitle = res.translatedTitle;
        this.articleTranslationComplete = !ac.signal.aborted;
        this.previewTextarea.value = res.markdown;
        this.progressFillEl.className = "vp-translate-bar-fill is-complete";
        this.statusEl.setText(`全文翻译完成（共 ${res.chunkCount} 段），可检查或微调后保存`);
      }
    } catch (err) {
      if (this.isClosed) return;
      const isAbort =
        (err instanceof Error && err.name === "AbortError") || /已停止生成|aborted/i.test(String(err));
      if (isAbort) {
        this.statusEl.setText("已停止翻译");
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        this.statusEl.setText(`翻译失败：${msg}`);
        new Notice(`翻译失败：${msg}`);
      }
    } finally {
      if (!this.isClosed) {
        this.isRunning = false;
        this.renderRunButton();
        this.syncActionButtons();
      }
    }
  }

  private async saveArticleResult(): Promise<void> {
    if (this.config.mode !== "article") return;
    const body = this.translatedBody.trim();
    if (!body) return;

    const srcFile = this.config.file;
    if (this.outputMode === "replace") {
      if (!this.articleTranslationComplete) return;
      const original = this.originalRaw;
      const { frontmatter } = splitFrontmatter(original);
      const sourceChanged = new Error("原笔记已更改，请重新翻译后再覆盖");
      try {
        await this.plugin.app.vault.process(srcFile, (current) => {
          if (current !== original) throw sourceChanged;
          return `${frontmatter}${body}\n`;
        });
      } catch (err) {
        if (err !== sourceChanged) throw err;
        new Notice(sourceChanged.message);
        return;
      }
      new Notice(`已将中文译文写入：${srcFile.path}`);
      this.close();
      return;
    }

    const { frontmatter } = splitFrontmatter(
      this.originalRaw || (await this.plugin.app.vault.read(srcFile))
    );

    const suffix = this.outputMode === "bilingual" ? ".bilingual.md" : ".zh.md";
    const parent = srcFile.parent?.path && srcFile.parent.path !== "/" ? `${srcFile.parent.path}/` : "";
    const targetPath = await getUniqueFilePath(
      this.plugin.app,
      normalizePath(`${parent}${srcFile.basename}${suffix}`)
    );
    const nextFm = buildTranslatedFrontmatter(
      frontmatter,
      srcFile.basename,
      this.translatedTitle || srcFile.basename
    );
    const created = await this.plugin.app.vault.create(targetPath, `${nextFm}${body}\n`);
    new Notice(`已保存译文笔记：${created.path}`);
    try {
      const splitLeaf = this.plugin.app.workspace.getLeaf("split");
      await splitLeaf.openFile(created);
    } catch {
      await this.plugin.app.workspace.getLeaf(true).openFile(created);
    }
    this.close();
  }

  private applySelectionInsert(replaceSelection: boolean): void {
    if (this.config.mode !== "selection") return;
    const text = this.translatedBody.trim();
    if (!text) return;

    const { editor } = this.config;
    if (replaceSelection) {
      editor.replaceSelection(text);
      new Notice("已替换为中文译文");
    } else {
      const to = editor.getCursor("to");
      editor.replaceRange(`\n\n${text}`, to);
      new Notice("已在选中段落下方插入中文译文");
    }
    this.close();
  }
}
