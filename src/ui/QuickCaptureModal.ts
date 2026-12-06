import { uiAction } from "../utils/uiAction";
import { Modal, Notice, setIcon } from "obsidian";
import type VaultPilotPlugin from "../main";
import { CaptureTypeId } from "../settings/types";

const CAPTURE_TYPES: {
  id: CaptureTypeId;
  icon: string;
  label: string;
  prefix: string;
  shortcut: string;
  placeholder: string;
}[] = [
  {
    id: "todo",
    icon: "check-square",
    label: "待办",
    prefix: "t:",
    shortcut: "Alt+1",
    placeholder: "输入今日待办事项（自动写入今日日记）…",
  },
  {
    id: "memo",
    icon: "sticky-note",
    label: "随手记",
    prefix: "m:",
    shortcut: "Alt+2",
    placeholder: "输入闪念或碎片记录（自动带时间戳记入随手记）…",
  },
  {
    id: "idea",
    icon: "lightbulb",
    label: "灵感",
    prefix: "i:",
    shortcut: "Alt+3",
    placeholder: "输入切入角度或素材要点（自动生成 Mason Builds 选题卡）…",
  },
  {
    id: "work",
    icon: "briefcase",
    label: "工作",
    prefix: "w:",
    shortcut: "Alt+4",
    placeholder: "输入工作笔记正文、技术决策或问题记录…",
  },
  {
    id: "clip",
    icon: "link",
    label: "剪藏",
    prefix: "l:",
    shortcut: "Alt+5",
    placeholder: "输入文章摘录、要点或阅读备注…",
  },
];

const COLUMNS = ["Agent Inside", "Code & Tools", "Build Notes", "Deep Dives"];

export class QuickCaptureModal extends Modal {
  private selectedType: CaptureTypeId;
  private titleVal = "";
  private contentVal = "";
  private urlVal = "";
  private subFolderVal = "";
  private columnVal = COLUMNS[0];
  private openAfter = false;

  private previewPathEl!: HTMLElement;
  private extraBox!: HTMLElement;
  private titleInputEl: HTMLInputElement | null = null;
  private isClosed = false;
  private tabButtons = new Map<CaptureTypeId, HTMLButtonElement>();
  private textarea!: HTMLTextAreaElement;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  private focusTimer: number | null = null;

  constructor(private plugin: VaultPilotPlugin, initialType: CaptureTypeId = "memo") {
    super(plugin.app);
    this.selectedType = initialType;
  }

  onOpen(): void {
    const { contentEl } = this;
    this.isClosed = false;
    contentEl.empty();
    contentEl.addClass("vp-modal");
    this.tabButtons.clear();

    // Crisp header
    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "zap");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    headText.createEl("h2", { text: "极速捕捉", cls: "vp-modal-title" });
    headText.createDiv({
      text: "输入前缀（t: / m: / i: / w: / l:）或 Alt+1~5 瞬时切换落盘路由",
      cls: "vp-modal-sub",
    });

    // Segmented route pill bar
    const tabBar = contentEl.createDiv({ cls: "vp-capture-tabs vp-segmented" });
    for (const item of CAPTURE_TYPES) {
      const btn = tabBar.createEl("button", {
        type: "button",
        cls: `vp-capture-tab vp-segmented-btn ${item.id === this.selectedType ? "is-active" : ""}`,
        attr: { title: `${item.label}（前缀 ${item.prefix} / ${item.shortcut}）` },
      });
      const ic = btn.createSpan({ cls: "vp-svg-icon" });
      setIcon(ic, item.icon);
      btn.createSpan({ text: item.label });
      btn.createSpan({ text: item.prefix, cls: "vp-capture-prefix" });
      btn.addEventListener("click", () => this.switchType(item.id));
      this.tabButtons.set(item.id, btn);
    }

    // Dynamic route-specific fields
    this.extraBox = contentEl.createDiv({ cls: "vp-capture-extra" });

    // Main textarea
    this.textarea = contentEl.createEl("textarea", {
      cls: "vp-textarea",
      attr: { rows: "5" },
    });
    this.textarea.addEventListener("input", () => {
      const val = this.textarea.value;
      const prefixMatch = val.match(/^([tmiwl])[：:]\s*/i);
      if (prefixMatch) {
        const key = prefixMatch[1].toLowerCase();
        const found = CAPTURE_TYPES.find((c) => c.prefix.startsWith(key));
        if (found) {
          this.textarea.value = val.slice(prefixMatch[0].length);
          this.switchType(found.id);
        }
      }
      this.contentVal = this.textarea.value;
      this.updatePreview();
    });

    this.textarea.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        uiAction(() => this.submit())();
      }
    });

    // Target-file preview chip
    const previewWrap = contentEl.createDiv({ cls: "vp-capture-preview" });
    const prevIc = previewWrap.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(prevIc, "folder-symlink");
    previewWrap.createSpan({ text: "落盘目标", cls: "vp-meta" });
    this.previewPathEl = previewWrap.createSpan({ cls: "vp-capture-preview-path" });

    // Footer
    const footer = contentEl.createDiv({ cls: "vp-modal-footer" });
    const openLabel = footer.createEl("label", { cls: "vp-checkbox-label" });
    const cb = openLabel.createEl("input", { type: "checkbox" });
    cb.checked = this.openAfter;
    cb.addEventListener("change", () => (this.openAfter = cb.checked));
    openLabel.appendText("保存后立即打开");

    const actions = footer.createDiv({ cls: "vp-modal-actions" });
    const cancelBtn = actions.createEl("button", {
      type: "button",
      text: "取消",
      cls: "vp-btn vp-btn-ghost",
    });
    cancelBtn.addEventListener("click", () => this.close());

    const saveBtn = actions.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-primary",
    });
    const saveIc = saveBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(saveIc, "corner-down-left");
    saveBtn.createSpan({ text: "保存捕捉" });
    saveBtn.createSpan({ text: "Ctrl+Enter", cls: "vp-kbd" });
    saveBtn.addEventListener("click", uiAction(() => this.submit()));

    // Alt+1..5 route switching
    this.keyHandler = (e: KeyboardEvent) => {
      if (e.altKey && ["1", "2", "3", "4", "5"].includes(e.key)) {
        const idx = Number(e.key) - 1;
        if (CAPTURE_TYPES[idx]) {
          e.preventDefault();
          this.switchType(CAPTURE_TYPES[idx].id);
        }
      }
    };
    contentEl.win.addEventListener("keydown", this.keyHandler);

    this.renderExtraFields();
    this.updatePreview();
    // 焦点计时器归属当前模态窗口，关闭后不能继续操作已销毁的输入框。
    this.focusTimer = contentEl.win.setTimeout(() => {
      this.focusTimer = null;
      if (this.textarea.isConnected) this.textarea.focus();
    }, 20);
  }

  onClose(): void {
    if (this.focusTimer !== null) this.contentEl.win.clearTimeout(this.focusTimer);
    this.focusTimer = null;
    this.isClosed = true;
    this.titleInputEl = null;
    if (this.keyHandler) {
      this.contentEl.win.removeEventListener("keydown", this.keyHandler);
      this.keyHandler = null;
    }
    this.tabButtons.clear();
  }

  private switchType(type: CaptureTypeId): void {
    this.selectedType = type;
    for (const [id, btn] of this.tabButtons.entries()) {
      btn.toggleClass("is-active", id === type);
    }
    this.renderExtraFields();
    this.updatePreview();
  }

  private renderExtraFields(): void {
    this.extraBox.empty();
    this.titleInputEl = null;
    const meta = CAPTURE_TYPES.find((c) => c.id === this.selectedType)!;
    this.textarea.placeholder = meta.placeholder;

    if (this.selectedType === "idea" || this.selectedType === "work" || this.selectedType === "clip") {
      const titleInput = this.extraBox.createEl("input", {
        type: "text",
        cls: "vp-input",
        placeholder:
          this.selectedType === "idea"
            ? "灵感 / 选题标题（必填）"
            : this.selectedType === "work"
            ? "工作文档标题"
            : "剪藏文章标题",
      });
      this.titleInputEl = titleInput;
      titleInput.value = this.titleVal;
      titleInput.addEventListener("input", () => {
        this.titleVal = titleInput.value;
        this.updatePreview();
      });
      titleInput.addEventListener("keydown", (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
          e.preventDefault();
          uiAction(() => this.submit())();
        }
      });
    }

    if (this.selectedType === "idea") {
      const row = this.extraBox.createDiv({ cls: "vp-capture-row" });
      const sel = row.createEl("select", { cls: "vp-select" });
      for (const col of COLUMNS) {
        sel.createEl("option", { value: col, text: `栏目：${col}` });
      }
      sel.value = this.columnVal;
      sel.addEventListener("change", () => (this.columnVal = sel.value));

      const urlInput = row.createEl("input", {
        type: "text",
        cls: "vp-input",
        placeholder: "参考链接 URL（可选）",
      });
      urlInput.value = this.urlVal;
      urlInput.addEventListener("input", () => (this.urlVal = urlInput.value));
    }

    if (this.selectedType === "work") {
      const subs = this.plugin.vaultIndex.getWorkSubfolders();
      const sel = this.extraBox.createEl("select", { cls: "vp-select" });
      sel.createEl("option", { value: "", text: "归属项目：工作根目录" });
      for (const sub of subs) {
        sel.createEl("option", { value: sub, text: `项目：${sub}` });
      }
      sel.value = this.subFolderVal;
      sel.addEventListener("change", () => {
        this.subFolderVal = sel.value;
        this.updatePreview();
      });
    }

    if (this.selectedType === "clip") {
      const row = this.extraBox.createDiv({ cls: "vp-capture-row vp-capture-clip-row" });
      const urlInput = row.createEl("input", {
        type: "text",
        cls: "vp-input",
        placeholder: "来源网页链接（支持 x.com / 公众号 / 网页）https://...",
      });
      urlInput.value = this.urlVal;
      urlInput.addEventListener("input", () => (this.urlVal = urlInput.value));

      const fetchBtn = row.createEl("button", {
        type: "button",
        text: "抓取正文",
        cls: "vp-btn vp-btn-ghost",
        attr: { title: "自动抓取网页或 x.com 推文/长文章正文并填充" },
      });
      fetchBtn.addEventListener("click", async () => {
        const targetUrl = this.urlVal.trim();
        if (!/^https?:\/\//i.test(targetUrl)) {
          new Notice("请先输入有效的 http(s):// 链接");
          return;
        }
        const initialContent = this.contentVal;
        fetchBtn.disabled = true;
        fetchBtn.setText("抓取中…");
        try {
          const fetched = await this.plugin.rssService.fetchWebClip(targetUrl);
          if (this.isClosed || !fetchBtn.isConnected || this.urlVal.trim() !== targetUrl ||
              this.contentVal !== initialContent) return;
          if (!this.titleVal.trim() && fetched.title) {
            this.titleVal = fetched.title;
            if (this.titleInputEl) this.titleInputEl.value = fetched.title;
          }
          if (fetched.markdown) {
            this.contentVal = fetched.markdown;
            this.textarea.value = fetched.markdown;
          }
          this.updatePreview();
          new Notice("已抓取正文内容，可直接保存剪藏");
        } catch (err) {
          if (!this.isClosed && fetchBtn.isConnected && this.urlVal.trim() === targetUrl) {
            new Notice(err instanceof Error ? err.message : "抓取网页正文失败");
          }
        } finally {
          if (!this.isClosed) {
            fetchBtn.disabled = false;
            fetchBtn.setText("抓取正文");
          }
        }
      });

      const extractFullBtn = row.createEl("button", {
        type: "button",
        text: "完整提取",
        cls: "vp-btn",
        attr: { title: "下载本地图片并生成完整 Markdown 文章笔记（支持公众号 / X / 网页）" },
      });
      extractFullBtn.addEventListener("click", () => {
        const currentUrl = this.urlVal.trim();
        this.close();
        this.plugin.openArticleExtractorModal(currentUrl);
      });
    }
  }

  private updatePreview(): void {
    const dest = this.plugin.captureService.previewTargetPath({
      type: this.selectedType,
      title: this.titleVal,
      content: this.contentVal,
      subFolder: this.subFolderVal,
    });
    this.previewPathEl.setText(dest);
  }

  private async submit(): Promise<void> {
    if (!this.contentVal.trim() && !this.titleVal.trim()) {
      new Notice("请输入捕捉内容");
      return;
    }
    await this.plugin.captureService.capture({
      type: this.selectedType,
      title: this.titleVal.trim() || undefined,
      content: this.contentVal.trim() || this.titleVal.trim(),
      url: this.urlVal.trim() || undefined,
      subFolder: this.subFolderVal || undefined,
      column: this.columnVal,
      openAfter: this.openAfter,
    });
    this.plugin.refreshOpenViews();
    this.close();
  }
}
