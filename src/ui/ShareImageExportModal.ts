import { Component, Modal, Notice, setIcon, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";
import { AlignedBlock } from "../ai/TranslationService";
import {
  buildSharePreviewDom,
  copyImageBlobToClipboard,
  downloadImagePages,
  exportArticleToImages,
  ExportedImagePage,
  partitionBlocksByHeight,
  saveImagesToVault,
  ShareExportContentMode,
  ShareExportOptions,
  ShareExportPagination,
  ShareExportTheme,
} from "../features/ArticleImageExporter";

export type ShareImageExportConfig =
  | {
      source: "note";
      file: TFile;
    }
  | {
      source: "bilingual";
      file: TFile;
      blocks: AlignedBlock[];
      defaultMode: "bilingual-split" | "bilingual-stacked" | "bilingual-zh";
      translatedTitle?: string;
    };

const CONTENT_MODE_CHOICES: ReadonlyArray<{
  id: "bilingual-split" | "bilingual-stacked" | "bilingual-zh";
  label: string;
}> = [
  { id: "bilingual-split", label: "左右双栏" },
  { id: "bilingual-stacked", label: "上下双语" },
  { id: "bilingual-zh", label: "纯中文" },
];

const THEME_CHOICES: ReadonlyArray<{ id: ShareExportTheme; label: string }> = [
  { id: "obsidian", label: "跟随 Obsidian" },
  { id: "paper", label: "纸墨杂志" },
  { id: "warm", label: "暖米宣纸" },
  { id: "dark", label: "极简暗夜" },
  { id: "frame", label: "柔彩相框" },
];

const PAGINATION_CHOICES: ReadonlyArray<{ id: ShareExportPagination; label: string }> = [
  { id: "single-long", label: "整篇单张长图（推荐·不拆分）" },
  { id: "auto-long", label: "超长自动分段" },
  { id: "paged", label: "多图分页（小红书/微信）" },
];

const WIDTH_CHOICES: ReadonlyArray<{ px: number; label: string }> = [
  { px: 760, label: "760px 竖版" },
  { px: 1160, label: "1160px 宽版" },
];

const SCALE_CHOICES: ReadonlyArray<{ scale: number; label: string }> = [
  { scale: 2, label: "2× 高清" },
  { scale: 1.5, label: "1.5× 轻量" },
];

export class ShareImageExportModal extends Modal {
  private contentMode: ShareExportContentMode;
  private theme: ShareExportTheme = "obsidian";
  private pagination: ShareExportPagination = "single-long";
  private widthPx = 760;
  private scale = 2;
  private showHeader = true;
  private showFooter = true;
  private footerText = "VaultPilot · Obsidian";
  private markdownBody = "";

  private isExporting = false;
  private isClosed = false;
  private previewSeq = 0;
  private previewComp: Component | null = null;
  private cachedPages: ExportedImagePage[] | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private activeCardEl: HTMLElement | null = null;
  private activeScalerEl: HTMLElement | null = null;
  private activeBlockEls: HTMLElement[] = [];

  private modeBtns = new Map<ShareExportContentMode, HTMLButtonElement>();
  private themeBtns = new Map<ShareExportTheme, HTMLButtonElement>();
  private pageBtns = new Map<ShareExportPagination, HTMLButtonElement>();
  private widthBtns = new Map<number, HTMLButtonElement>();
  private scaleBtns = new Map<number, HTMLButtonElement>();

  private previewStageEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private copyBtn!: HTMLButtonElement;
  private downloadBtn!: HTMLButtonElement;
  private sendWeChatBtn!: HTMLButtonElement;
  private saveBtn!: HTMLButtonElement;

  constructor(private plugin: VaultPilotPlugin, private config: ShareImageExportConfig) {
    super(plugin.app);
    if (config.source === "bilingual") {
      this.contentMode = config.defaultMode;
      this.widthPx = config.defaultMode === "bilingual-split" ? 1160 : 760;
    } else {
      this.contentMode = "note";
      this.widthPx = 760;
    }
  }

  async onOpen(): Promise<void> {
    this.isClosed = false;
    this.modalEl.addClass("vp-share-modal-shell");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vp-modal", "vp-share-modal");

    if (this.config.source === "note") {
      this.markdownBody = await this.plugin.app.vault.read(this.config.file);
    }

    // Header
    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "image");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    headText.createEl("h2", {
      text: `导出分享图片 · ${this.config.file.basename}`,
      cls: "vp-modal-title",
    });
    headText.createDiv({
      text: "完整保留 Obsidian 原生主题排版、Callout、表格、代码块与本地图片资源",
      cls: "vp-modal-sub",
    });

    // 2-Column Studio Workspace: Sidebar controls + Right WYSIWYG Preview
    const workspace = contentEl.createDiv({ cls: "vp-share-workspace" });
    const sidebar = workspace.createDiv({ cls: "vp-share-sidebar" });

    if (this.config.source === "bilingual") {
      const sec = this.createSection(sidebar, "内容版式");
      for (const opt of CONTENT_MODE_CHOICES) {
        const btn = sec.createEl("button", {
          type: "button",
          text: opt.label,
          cls: "vp-share-pill",
        });
        btn.addEventListener("click", () => {
          if (this.isExporting) return;
          this.contentMode = opt.id;
          this.widthPx = opt.id === "bilingual-split" ? 1160 : 760;
          this.invalidateCacheAndPreview();
        });
        this.modeBtns.set(opt.id, btn);
      }
    }

    const themeGroup = this.createSection(sidebar, "视觉主题");
    for (const opt of THEME_CHOICES) {
      const btn = themeGroup.createEl("button", {
        type: "button",
        text: opt.label,
        cls: "vp-share-pill",
      });
      btn.addEventListener("click", () => {
        if (this.isExporting) return;
        this.theme = opt.id;
        this.invalidateCacheAndPreview();
      });
      this.themeBtns.set(opt.id, btn);
    }

    const pageGroup = this.createSection(sidebar, "分页模式");
    for (const opt of PAGINATION_CHOICES) {
      const btn = pageGroup.createEl("button", {
        type: "button",
        text: opt.label,
        cls: "vp-share-pill",
      });
      btn.addEventListener("click", () => {
        if (this.isExporting) return;
        this.pagination = opt.id;
        this.invalidateCacheAndPreview();
      });
      this.pageBtns.set(opt.id, btn);
    }

    const widthGroup = this.createSection(sidebar, "画布宽度");
    for (const opt of WIDTH_CHOICES) {
      const btn = widthGroup.createEl("button", {
        type: "button",
        text: opt.label,
        cls: "vp-share-pill",
      });
      btn.addEventListener("click", () => {
        if (this.isExporting) return;
        this.widthPx = opt.px;
        this.invalidateCacheAndPreview();
      });
      this.widthBtns.set(opt.px, btn);
    }

    const scaleGroup = this.createSection(sidebar, "清晰度倍率");
    for (const opt of SCALE_CHOICES) {
      const btn = scaleGroup.createEl("button", {
        type: "button",
        text: opt.label,
        cls: "vp-share-pill",
      });
      btn.addEventListener("click", () => {
        if (this.isExporting) return;
        this.scale = opt.scale;
        this.invalidateCacheAndPreview();
      });
      this.scaleBtns.set(opt.scale, btn);
    }

    const metaSec = sidebar.createDiv({ cls: "vp-share-section" });
    metaSec.createSpan({ text: "头尾与署名", cls: "vp-meta" });
    const checkRow = metaSec.createDiv({ cls: "vp-share-check-row" });

    const hdrLabel = checkRow.createEl("label", { cls: "vp-share-check" });
    const hdrCheck = hdrLabel.createEl("input", { type: "checkbox" });
    hdrCheck.checked = this.showHeader;
    hdrLabel.createSpan({ text: "显示标题头" });
    hdrCheck.addEventListener("change", () => {
      this.showHeader = hdrCheck.checked;
      this.invalidateCacheAndPreview();
    });

    const ftrLabel = checkRow.createEl("label", { cls: "vp-share-check" });
    const ftrCheck = ftrLabel.createEl("input", { type: "checkbox" });
    ftrCheck.checked = this.showFooter;
    ftrLabel.createSpan({ text: "显示署名尾" });
    ftrCheck.addEventListener("change", () => {
      this.showFooter = ftrCheck.checked;
      this.invalidateCacheAndPreview();
    });

    const footerInput = metaSec.createEl("input", {
      type: "text",
      cls: "vp-input vp-share-footer-input",
      value: this.footerText,
      placeholder: "底部署名文案…",
    });
    footerInput.addEventListener("input", () => {
      this.footerText = footerInput.value;
      this.cachedPages = null;
      const brandEl = this.previewStageEl?.querySelector(".vp-share-footer-brand");
      if (brandEl) brandEl.textContent = this.footerText.trim() || "VaultPilot · Obsidian";
    });

    // Right preview column
    const mainCol = workspace.createDiv({ cls: "vp-share-main" });
    this.previewStageEl = mainCol.createDiv({ cls: "vp-share-preview-stage" });
    this.statusEl = mainCol.createDiv({ cls: "vp-ai-status", text: "正在生成预览…" });

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        this.updatePreviewScaleAndStats();
      });
      this.resizeObserver.observe(this.previewStageEl);
    }

    // Footer buttons
    const footer = contentEl.createDiv({ cls: "vp-modal-footer" });
    const leftActions = footer.createDiv({ cls: "vp-modal-actions" });

    this.copyBtn = leftActions.createEl("button", {
      type: "button",
      text: "复制图片",
      cls: "vp-btn vp-btn-ghost",
    });
    this.copyBtn.addEventListener("click", () => void this.handleExportAction("copy"));

    this.downloadBtn = leftActions.createEl("button", {
      type: "button",
      text: "下载 PNG",
      cls: "vp-btn vp-btn-ghost",
    });
    this.downloadBtn.addEventListener("click", () => void this.handleExportAction("download"));

    this.sendWeChatBtn = leftActions.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-ghost",
    });
    const sendIc = this.sendWeChatBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(sendIc, "send");
    this.sendWeChatBtn.createSpan({ text: "发送到微信" });
    this.sendWeChatBtn.addEventListener("click", () => void this.handleExportAction("wechat"));

    const rightActions = footer.createDiv({ cls: "vp-modal-actions" });
    this.saveBtn = rightActions.createEl("button", {
      type: "button",
      text: "保存到 Vault",
      cls: "vp-btn vp-btn-primary",
    });
    this.saveBtn.addEventListener("click", () => void this.handleExportAction("vault"));

    this.syncControls();
    void this.refreshPreview();
  }

  onClose(): void {
    this.isClosed = true;
    this.previewSeq++;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.previewComp?.unload();
    this.previewComp = null;
    this.activeCardEl = null;
    this.activeScalerEl = null;
    this.activeBlockEls = [];
    this.cachedPages = null;
    this.modalEl.removeClass("vp-share-modal-shell");
    this.modeBtns.clear();
    this.themeBtns.clear();
    this.pageBtns.clear();
    this.widthBtns.clear();
    this.scaleBtns.clear();
  }

  private createSection(parent: HTMLElement, title: string): HTMLElement {
    const sec = parent.createDiv({ cls: "vp-share-section" });
    sec.createSpan({ text: title, cls: "vp-meta" });
    return sec.createDiv({ cls: "vp-share-pill-group" });
  }

  private buildExportOptions(onProgress?: (msg: string) => void): ShareExportOptions {
    const title =
      this.config.source === "bilingual" &&
      this.contentMode === "bilingual-zh" &&
      this.config.translatedTitle?.trim()
        ? this.config.translatedTitle.trim()
        : this.config.file.basename;

    return {
      title,
      subtitle:
        this.config.file.parent?.path && this.config.file.parent.path !== "/"
          ? `${this.config.file.parent.path} · ${new Date().toISOString().slice(0, 10)}`
          : new Date().toISOString().slice(0, 10),
      sourcePath: this.config.file.path,
      contentMode: this.contentMode,
      markdownBody: this.markdownBody,
      blocks: this.config.source === "bilingual" ? this.config.blocks : undefined,
      theme: this.theme,
      widthPx: this.widthPx,
      scale: this.scale,
      pagination: this.pagination,
      showHeader: this.showHeader,
      showFooter: this.showFooter,
      footerText: this.footerText,
      onProgress,
    };
  }

  private syncControls(): void {
    for (const [id, b] of this.modeBtns) {
      b.toggleClass("is-active", id === this.contentMode);
      b.disabled = this.isExporting;
    }
    for (const [id, b] of this.themeBtns) {
      b.toggleClass("is-active", id === this.theme);
      b.disabled = this.isExporting;
    }
    for (const [id, b] of this.pageBtns) {
      b.toggleClass("is-active", id === this.pagination);
      b.disabled = this.isExporting;
    }
    for (const [px, b] of this.widthBtns) {
      b.toggleClass("is-active", px === this.widthPx);
      b.disabled = this.isExporting;
    }
    for (const [sc, b] of this.scaleBtns) {
      b.toggleClass("is-active", sc === this.scale);
      b.disabled = this.isExporting;
    }
    const hasWx = this.plugin.wxlinkService.hasSendCredential();
    this.copyBtn.disabled = this.isExporting;
    this.downloadBtn.disabled = this.isExporting;
    this.sendWeChatBtn.disabled = this.isExporting || !hasWx;
    this.sendWeChatBtn.title = hasWx
      ? "将当前生成的分享图片直接发送至已绑定的微信"
      : "请先在 WXLink 绑定微信并收到至少一条消息后即可直发图片";
    this.saveBtn.disabled = this.isExporting;
  }

  private invalidateCacheAndPreview(): void {
    this.cachedPages = null;
    this.syncControls();
    void this.refreshPreview();
  }

  private updatePreviewScaleAndStats(): void {
    if (this.isClosed || !this.activeCardEl || !this.activeScalerEl || !this.previewStageEl) {
      return;
    }
    const stageW = Math.max(280, this.previewStageEl.clientWidth - 36);
    const zoom = Math.min(1, Math.max(0.25, stageW / this.widthPx));
    const naturalH = this.activeCardEl.scrollHeight || 600;

    this.activeScalerEl.style.width = `${Math.round(this.widthPx * zoom)}px`;
    this.activeScalerEl.style.height = `${Math.round(naturalH * zoom)}px`;
    this.activeCardEl.style.transform = `scale(${zoom})`;

    if (this.isExporting) return;

    // Measure unscaled per-block heights after mounting into DOM
    const blockHeights = this.activeBlockEls.map((el) => Math.max(12, Math.ceil(el.offsetHeight)));
    const outW = Math.round(this.widthPx * this.scale);
    const outH = Math.round(naturalH * this.scale);

    if (this.pagination === "single-long") {
      const fileTip =
        outH > 12000
          ? " · 高度较大，发微信将自动转为单张无损 PNG 文件防压缩"
          : "";
      this.statusEl.setText(`预览就绪 · 将无缝拼接为 1 张完整长图 PNG（${outW} × ${outH}px）${fileTip}`);
      return;
    }

    const safeBudgetLong = Math.max(1400, Math.floor(13600 / this.scale) - 240);
    const pagedBudget = Math.max(900, Math.round(this.widthPx * 1.85) - 240);
    const budget = this.pagination === "paged" ? pagedBudget : safeBudgetLong;
    const pages = partitionBlocksByHeight(blockHeights, budget, 10);
    const totalPages = Math.max(1, pages.length);

    this.statusEl.setText(
      totalPages === 1
        ? `预览就绪 · 预计输出 1 张高清 PNG（${outW} × ${outH}px）`
        : `预览就绪 · 全文较长，将按段落边界智能切分为 ${totalPages} 张高清 PNG（单张宽 ${outW}px，总高约 ${outH}px，不截断图文）`
    );
  }

  private async refreshPreview(): Promise<void> {
    const seq = ++this.previewSeq;
    this.previewComp?.unload();
    const comp = new Component();
    comp.load();
    this.previewComp = comp;

    this.activeCardEl = null;
    this.activeScalerEl = null;
    this.activeBlockEls = [];
    this.previewStageEl.empty();
    this.statusEl.setText("正在按 Obsidian 排版渲染预览…");

    const opts = this.buildExportOptions();
    try {
      const { cardEl, blockEls } = await buildSharePreviewDom(this.plugin.app, opts, comp);
      if (this.isClosed || seq !== this.previewSeq) return;

      const scaler = this.previewStageEl.createDiv({ cls: "vp-share-preview-scaler" });
      scaler.appendChild(cardEl);
      this.activeCardEl = cardEl;
      this.activeScalerEl = scaler;
      this.activeBlockEls = blockEls;

      requestAnimationFrame(() => {
        if (this.isClosed || seq !== this.previewSeq) return;
        this.updatePreviewScaleAndStats();
      });
    } catch (err) {
      if (this.isClosed || seq !== this.previewSeq) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.statusEl.setText(`预览渲染失败：${msg}`);
    }
  }

  private async handleExportAction(action: "copy" | "download" | "wechat" | "vault"): Promise<void> {
    if (this.isExporting) return;
    this.isExporting = true;
    this.syncControls();

    try {
      const pages =
        this.cachedPages ??
        (await exportArticleToImages(
          this.plugin.app,
          this.buildExportOptions((msg) => {
            if (!this.isClosed) this.statusEl.setText(msg);
          })
        ));
      if (this.isClosed) return;
      this.cachedPages = pages;

      if (action === "copy") {
        await copyImageBlobToClipboard(pages[0].blob);
        if (pages.length > 1) {
          new Notice(
            `已复制第 1 张（共 ${pages.length} 张）；其余分页请点击「保存到 Vault」或「下载 PNG」`
          );
        } else {
          new Notice("已复制高清长图到剪贴板，可直接粘贴到微信/飞书");
        }
        this.statusEl.setText(`已复制 PNG 到剪贴板（${pages[0].width} × ${pages[0].height}px）`);
      } else if (action === "download") {
        downloadImagePages(pages, this.config.file.basename);
        new Notice(`已触发下载 ${pages.length} 张 PNG 图片`);
        this.statusEl.setText(`已导出下载 ${pages.length} 张 PNG`);
      } else if (action === "wechat") {
        const res = await this.plugin.wxlinkService.sendImagesToWeChat(
          pages,
          this.config.file.basename,
          {
            onProgress: (sent, total) => {
              if (!this.isClosed) this.statusEl.setText(`正在发送图片到微信第 ${sent} / ${total} 张…`);
            },
          }
        );
        if (this.isClosed) return;
        if (res.errors.length > 0) {
          new Notice(`已发送 ${res.sent}/${res.total} 张图片到微信，部分失败：${res.errors[0]}`);
          this.statusEl.setText(`微信发送完成（成功 ${res.sent}，失败 ${res.errors.length}）`);
        } else if (res.sentAsFile) {
          new Notice("长图已作为单张无损 PNG 文件发送到微信（避免微信压缩模糊）");
          this.statusEl.setText("已将整篇无缝长图作为无损 PNG 文件发送到微信");
        } else {
          new Notice(`已将 ${res.sent} 张分享图片发送到微信`);
          this.statusEl.setText(`已成功将 ${res.sent} 张高清图片发送到微信`);
        }
      } else {
        const files = await saveImagesToVault(this.plugin.app, pages, this.config.file.basename);
        if (files.length > 0) {
          new Notice(`已保存 ${files.length} 张图片到：${files[0].path}`);
          this.statusEl.setText(`已保存到 ${files[0].path}`);
          try {
            const splitLeaf = this.plugin.app.workspace.getLeaf("split");
            await splitLeaf.openFile(files[0]);
          } catch {
            await this.plugin.app.workspace.getLeaf(true).openFile(files[0]);
          }
          this.close();
        }
      }
    } catch (err) {
      if (!this.isClosed) {
        const msg = err instanceof Error ? err.message : String(err);
        this.statusEl.setText(`导出失败：${msg}`);
        new Notice(`图片导出失败：${msg}`);
      }
    } finally {
      if (!this.isClosed) {
        this.isExporting = false;
        this.syncControls();
      }
    }
  }
}
