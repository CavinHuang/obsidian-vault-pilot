import { uiAction } from "../utils/uiAction";
import { Modal, setIcon, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";

export interface VaultImagePickerOptions {
  title: string;
  kind: "hero" | "wallpaper";
  currentPath: string;
  allowClear?: boolean;
  onSelect: (path: string) => void | Promise<void>;
}

const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "avif"]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export class VaultImagePickerModal extends Modal {
  private search = "";
  private filter: "all" | "assets" | "other" = "all";
  private urlValue = "";
  private gridEl: HTMLElement | null = null;
  private countEl: HTMLElement | null = null;
  private allImages: TFile[] = [];

  constructor(
    private plugin: VaultPilotPlugin,
    private options: VaultImagePickerOptions,
  ) {
    super(plugin.app);
    this.urlValue = /^https?:\/\//i.test(options.currentPath || "") ? options.currentPath : "";
  }

  onOpen(): void {
    const { contentEl } = this;
    this.modalEl.addClass("vp-img-picker-modal");
    contentEl.empty();

    const presetSet = new Set(this.plugin.settings.heroPresets.map((p) => p.path));
    this.allImages = this.app.vault
      .getFiles()
      .filter((f) => IMAGE_EXTS.has(f.extension.toLowerCase()))
      .sort((a, b) => {
        const ap = presetSet.has(a.path) ? 2 : a.path.startsWith("附件/") ? 1 : 0;
        const bp = presetSet.has(b.path) ? 2 : b.path.startsWith("附件/") ? 1 : 0;
        if (ap !== bp) return bp - ap;
        return b.stat.mtime - a.stat.mtime;
      });

    // Header
    const head = contentEl.createDiv({ cls: "vp-img-picker-head" });
    const titleWrap = head.createDiv({ cls: "vp-img-picker-title-wrap" });
    const ic = titleWrap.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(ic, "image");
    titleWrap.createEl("h3", { text: this.options.title });
    this.countEl = head.createSpan({ cls: "vp-badge" });

    // Toolbar: Search + Filter + Import from PC
    const toolbar = contentEl.createDiv({ cls: "vp-img-picker-toolbar" });
    const searchInput = toolbar.createEl("input", {
      type: "text",
      placeholder: "搜索图片文件名或目录…",
      cls: "vp-img-picker-search",
    });
    searchInput.addEventListener("input", () => {
      this.search = searchInput.value.trim().toLowerCase();
      this.renderGrid();
    });

    const filterGroup = toolbar.createDiv({ cls: "vp-segmented" });
    const filterButtons: HTMLButtonElement[] = [];
    const addFilterBtn = (id: "all" | "assets" | "other", label: string) => {
      const btn = filterGroup.createEl("button", {
        type: "button",
        text: label,
        cls: `vp-segmented-btn ${this.filter === id ? "is-active" : ""}`,
      });
      filterButtons.push(btn);
      btn.addEventListener("click", () => {
        this.filter = id;
        filterButtons.forEach((b, idx) =>
          b.classList.toggle("is-active", ["all", "assets", "other"][idx] === id),
        );
        this.renderGrid();
      });
    };
    addFilterBtn("all", "全部");
    addFilterBtn("assets", "预设与附件");
    addFilterBtn("other", "其他目录");

    const fileInput = toolbar.createEl("input", {
      type: "file",
      attr: { accept: "image/*" },
      cls: "vp-hidden-file-input",
    });
    const importBtn = toolbar.createEl("button", {
      type: "button",
      cls: "vp-btn vp-btn-primary",
    });
    const upIc = importBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(upIc, "upload");
    importBtn.createSpan({ text: "从电脑导入" });
    importBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", uiAction(async () => {
      const picked = fileInput.files?.[0];
      if (!picked) return;
      const savedPath = await this.plugin.importLocalImageToVault(picked, this.options.kind);
      if (savedPath) {
        await this.options.onSelect(savedPath);
        this.close();
      }
    }));

    // Grid
    this.gridEl = contentEl.createDiv({ cls: "vp-img-picker-grid" });
    this.renderGrid();

    // Footer: Remote URL / Clear
    const footer = contentEl.createDiv({ cls: "vp-img-picker-footer" });
    const urlInput = footer.createEl("input", {
      type: "text",
      placeholder: "或粘贴远程图片 URL（https://...）",
      value: this.urlValue,
      cls: "vp-img-picker-url",
    });
    const applyUrlBtn = footer.createEl("button", {
      type: "button",
      text: "使用 URL",
      cls: "vp-btn",
    });
    applyUrlBtn.addEventListener("click", uiAction(async () => {
      const u = urlInput.value.trim();
      if (!u) return;
      await this.options.onSelect(u);
      this.close();
    }));

    if (this.options.allowClear) {
      const clearBtn = footer.createEl("button", {
        type: "button",
        text: "清空当前图片",
        cls: "vp-btn vp-btn-danger",
      });
      clearBtn.addEventListener("click", uiAction(async () => {
        await this.options.onSelect("");
        this.close();
      }));
    }
  }

  private renderGrid(): void {
    if (!this.gridEl) return;
    this.gridEl.empty();

    const presetSet = new Set(this.plugin.settings.heroPresets.map((p) => p.path));
    const filtered = this.allImages.filter((f) => {
      const isAsset = presetSet.has(f.path) || f.path.startsWith("附件/");
      if (this.filter === "assets" && !isAsset) return false;
      if (this.filter === "other" && isAsset) return false;
      if (this.search && !f.path.toLowerCase().includes(this.search)) return false;
      return true;
    });

    this.countEl?.setText(`${filtered.length} 张图片`);

    if (filtered.length === 0) {
      const empty = this.gridEl.createDiv({ cls: "vp-img-picker-empty" });
      empty.setText("未找到匹配的图片，可点击右上角「从电脑导入」上传本地壁纸或头图。");
      return;
    }

    const presetLabels = new Map(this.plugin.settings.heroPresets.map((p) => [p.path, p.label]));
    for (const file of filtered.slice(0, 120)) {
      const isActive = file.path === this.options.currentPath;
      const card = this.gridEl.createEl("button", {
        type: "button",
        cls: `vp-img-picker-card ${isActive ? "is-active" : ""}`,
      });
      const thumb = card.createDiv({ cls: "vp-img-picker-thumb" });
      const img = thumb.createEl("img", {
        attr: {
          src: this.app.vault.getResourcePath(file),
          alt: file.name,
          loading: "lazy",
        },
      });
      void img;
      const info = card.createDiv({ cls: "vp-img-picker-meta" });
      const title = presetLabels.get(file.path) || file.basename;
      info.createDiv({ text: title, cls: "vp-img-picker-name" });
      const sub = file.parent?.path && file.parent.path !== "/" ? file.parent.path : "根目录";
      info.createDiv({ text: `${sub} · ${formatBytes(file.stat.size)}`, cls: "vp-img-picker-sub" });

      card.addEventListener("click", uiAction(async () => {
        await this.options.onSelect(file.path);
        this.close();
      }));
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
