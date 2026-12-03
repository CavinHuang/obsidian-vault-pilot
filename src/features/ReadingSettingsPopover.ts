import { uiAction } from "../utils/uiAction";
import { MarkdownView, Notice } from "obsidian";
import type VaultPilotPlugin from "../main";
import { DEFAULT_SETTINGS } from "../settings/defaults";
import { ReadingFontPreset, ReadingWidthPreset } from "../settings/types";

interface WidthOption {
  id: ReadingWidthPreset;
  label: string;
  hint: string;
}

interface FontOption {
  id: ReadingFontPreset;
  label: string;
  previewFamily: string;
}

const WIDTH_OPTIONS: ReadonlyArray<WidthOption> = [
  { id: "comfortable", label: "精读", hint: "800px" },
  { id: "wide", label: "宽幅", hint: "1080px" },
  { id: "full", label: "全宽", hint: "100%" },
];

const FONT_OPTIONS: ReadonlyArray<FontOption> = [
  {
    id: "sans",
    label: "无衬线",
    previewFamily: '"Inter", "PingFang SC", "Microsoft YaHei UI", sans-serif',
  },
  {
    id: "serif",
    label: "衬线体",
    previewFamily: '"Source Han Serif SC", "Noto Serif SC", "Songti SC", Georgia, serif',
  },
  {
    id: "wenkai",
    label: "文楷体",
    previewFamily: '"LXGW WenKai", "LXGW WenKai Screen", "Kaiti SC", "KaiTi", serif',
  },
];

const FONT_SIZE_MIN = 13;
const FONT_SIZE_MAX = 22;
const FONT_SIZE_STEP = 0.5;

const LINE_HEIGHT_MIN = 1.4;
const LINE_HEIGHT_MAX = 2.1;
const LINE_HEIGHT_STEP = 0.04;

function clampAndStep(value: number, min: number, max: number, step: number, decimals: number): number {
  const clamped = Math.min(max, Math.max(min, value));
  const snapped = Math.round(clamped / step) * step;
  return Number(Math.min(max, Math.max(min, snapped)).toFixed(decimals));
}

/**
 * Injects an `Aa` reading-settings trigger into every Markdown note header
 * and manages its anchored floating typography & width popover.
 */
export class ReadingSettingsPopover {
  private popoverEl: HTMLElement | null = null;
  private anchorBtn: HTMLButtonElement | null = null;
  private saveTimer: number | null = null;
  private dirtySave = false;

  private docPointerDownHandler: ((e: PointerEvent) => void) | null = null;
  private docKeyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private winResizeHandler: (() => void) | null = null;

  private widthButtons: Map<ReadingWidthPreset, HTMLButtonElement> = new Map();
  private fontButtons: Map<ReadingFontPreset, HTMLButtonElement> = new Map();
  private fontSizeInput: HTMLInputElement | null = null;
  private fontSizeReadout: HTMLElement | null = null;
  private lineHeightInput: HTMLInputElement | null = null;
  private lineHeightReadout: HTMLElement | null = null;
  private toggleInputs: {
    enabled?: HTMLInputElement;
    topProgressBar?: HTMLInputElement;
    showProperties?: HTMLInputElement;
    readingRail?: HTMLInputElement;
  } = {};
  private typoSections: HTMLElement[] = [];

  constructor(private plugin: VaultPilotPlugin) {}

  /** Ensures every open Markdown leaf has an `Aa` trigger and syncs active state. */
  sync(): void {
    const rt = this.plugin.settings.readingTheme;
    const widthMeta = WIDTH_OPTIONS.find((w) => w.id === rt.width) ?? WIDTH_OPTIONS[0];
    const fontMeta = FONT_OPTIONS.find((f) => f.id === rt.fontPreset) ?? FONT_OPTIONS[0];
    const sizeVal = clampAndStep(rt.fontSizePx ?? 15.5, FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_STEP, 1);
    const tooltip = rt.enabled
      ? `阅读排版设置（${widthMeta.label} · ${fontMeta.label} · ${sizeVal}px）`
      : "阅读排版设置（排版增强已关闭）";

    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (!(leaf.view instanceof MarkdownView)) return;
      const actionsEl = leaf.view.containerEl.querySelector(".view-header .view-actions") as HTMLElement | null;
      if (!actionsEl) return;

      const legacySwitch = Array.from(actionsEl.children).find((el) =>
        el.classList.contains("vp-note-width-switch")
      );
      if (legacySwitch) legacySwitch.remove();

      let triggerBtn = Array.from(actionsEl.children).find((el) =>
        el.classList.contains("vp-reading-trigger")
      ) as HTMLButtonElement | undefined;

      if (!triggerBtn) {
        triggerBtn = actionsEl.ownerDocument.createElement("button");
        triggerBtn.type = "button";
        triggerBtn.className = "vp-reading-trigger clickable-icon view-action";
        triggerBtn.setAttribute("aria-haspopup", "dialog");
        triggerBtn.setAttribute("aria-expanded", "false");

        const glyph = actionsEl.ownerDocument.createElement("span");
        glyph.className = "vp-reading-trigger-glyph";
        glyph.textContent = "Aa";
        triggerBtn.appendChild(glyph);

        const targetBtn = triggerBtn;
        triggerBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.toggle(targetBtn);
        });

        actionsEl.insertBefore(triggerBtn, actionsEl.firstChild);
      }

      const isOpen = this.anchorBtn === triggerBtn && Boolean(this.popoverEl);
      triggerBtn.classList.toggle("is-open", isOpen);
      triggerBtn.setAttribute("aria-expanded", String(isOpen));
      triggerBtn.setAttribute("aria-label", tooltip);
      triggerBtn.title = tooltip;
    });

    if (this.popoverEl) {
      if (this.anchorBtn && !this.anchorBtn.isConnected) {
        this.close();
      } else {
        this.refreshPopoverState();
      }
    }
  }

  /** Opens or toggles the reading settings popover anchored to the active Markdown view. */
  openForActiveLeaf(): void {
    this.sync();
    const activeView = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    const btn = activeView?.containerEl.querySelector(".view-header .view-actions .vp-reading-trigger") as
      | HTMLButtonElement
      | null;
    if (!btn) {
      new Notice("请先打开一篇 Markdown 笔记");
      return;
    }
    this.toggle(btn);
  }

  /** Toggles the floating popover for a specific trigger button. */
  toggle(triggerBtn: HTMLButtonElement): void {
    if (this.popoverEl && this.anchorBtn === triggerBtn) {
      this.close();
      return;
    }
    this.open(triggerBtn);
  }

  /** Opens the floating popover anchored beneath (or above) `triggerBtn`. */
  open(triggerBtn: HTMLButtonElement): void {
    this.close();
    this.anchorBtn = triggerBtn;
    triggerBtn.classList.add("is-open");
    triggerBtn.setAttribute("aria-expanded", "true");

    // 弹出窗口的锚点、浮层和监听必须属于同一文档，否则坐标与关闭事件会串窗。
    const ownerDocument = triggerBtn.ownerDocument;
    const ownerWindow = triggerBtn.win;
    const pop = ownerDocument.createElement("div");
    pop.className = "vp-reading-popover";
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", "阅读排版设置");
    pop.addEventListener("pointerdown", (e) => e.stopPropagation());

    this.buildPopoverContents(pop);
    ownerDocument.body.appendChild(pop);
    this.popoverEl = pop;
    this.refreshPopoverState();
    this.positionPopover();

    this.docPointerDownHandler = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target?.instanceOf(Node)) return;
      if (this.popoverEl?.contains(target) || this.anchorBtn?.contains(target)) return;
      this.close();
    };
    this.docKeyDownHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        this.close();
      }
    };
    this.winResizeHandler = () => {
      if (!this.anchorBtn?.isConnected) {
        this.close();
        return;
      }
      this.positionPopover();
    };

    ownerDocument.addEventListener("pointerdown", this.docPointerDownHandler);
    ownerDocument.addEventListener("keydown", this.docKeyDownHandler);
    ownerWindow.addEventListener("resize", this.winResizeHandler);
  }

  /** Closes the popover, removes global listeners, and flushes any pending slider save. */
  close(): void {
    this.flushPendingSave();
    const ownerDocument = this.popoverEl?.ownerDocument;
    const ownerWindow = this.popoverEl?.win;
    if (this.docPointerDownHandler) {
      ownerDocument?.removeEventListener("pointerdown", this.docPointerDownHandler);
      this.docPointerDownHandler = null;
    }
    if (this.docKeyDownHandler) {
      ownerDocument?.removeEventListener("keydown", this.docKeyDownHandler);
      this.docKeyDownHandler = null;
    }
    if (this.winResizeHandler) {
      ownerWindow?.removeEventListener("resize", this.winResizeHandler);
      this.winResizeHandler = null;
    }
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
    if (this.anchorBtn) {
      this.anchorBtn.classList.remove("is-open");
      this.anchorBtn.setAttribute("aria-expanded", "false");
      this.anchorBtn = null;
    }
    this.widthButtons.clear();
    this.fontButtons.clear();
    this.fontSizeInput = null;
    this.fontSizeReadout = null;
    this.lineHeightInput = null;
    this.lineHeightReadout = null;
    this.toggleInputs = {};
    this.typoSections = [];
  }

  /** Removes the popover and all injected header triggers on plugin unload. */
  cleanup(): void {
    this.close();
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      leaf.view.containerEl.querySelectorAll(".vp-reading-trigger, .vp-note-width-switch").forEach((el) => el.remove());
    });
  }

  private buildPopoverContents(pop: HTMLElement): void {
    const document = pop.ownerDocument;
    const header = document.createElement("div");
    header.className = "vp-rp-head";
    const title = document.createElement("span");
    title.className = "vp-rp-title";
    title.textContent = "阅读排版";
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "vp-rp-reset-btn";
    resetBtn.textContent = "恢复默认";
    resetBtn.addEventListener("click", uiAction(() => this.resetTypographyDefaults()));
    header.append(title, resetBtn);
    pop.appendChild(header);

    // 1. 栏宽（3 档）
    const widthSection = this.createSection(pop, "栏宽", true);
    const widthGrid = document.createElement("div");
    widthGrid.className = "vp-rp-seg-grid";
    for (const opt of WIDTH_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vp-rp-seg-btn";
      btn.dataset.width = opt.id;
      const lbl = document.createElement("span");
      lbl.className = "vp-rp-seg-label";
      lbl.textContent = opt.label;
      const hint = document.createElement("span");
      hint.className = "vp-rp-seg-hint";
      hint.textContent = opt.hint;
      btn.append(lbl, hint);
      btn.addEventListener("click", uiAction(() => this.updateWidth(opt.id)));
      widthGrid.appendChild(btn);
      this.widthButtons.set(opt.id, btn);
    }
    widthSection.appendChild(widthGrid);

    // 2. 字体风格（3 档）
    const fontSection = this.createSection(pop, "字体风格", true);
    const fontGrid = document.createElement("div");
    fontGrid.className = "vp-rp-font-grid";
    for (const opt of FONT_OPTIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vp-rp-font-btn";
      btn.dataset.font = opt.id;
      const preview = document.createElement("span");
      preview.className = "vp-rp-font-preview";
      preview.style.fontFamily = opt.previewFamily;
      preview.textContent = "Aa";
      const lbl = document.createElement("span");
      lbl.className = "vp-rp-font-label";
      lbl.textContent = opt.label;
      btn.append(preview, lbl);
      btn.addEventListener("click", uiAction(() => this.updateFontPreset(opt.id)));
      fontGrid.appendChild(btn);
      this.fontButtons.set(opt.id, btn);
    }
    fontSection.appendChild(fontGrid);

    // 3. 正文字号
    const sizeBuilt = this.createStepperSection(pop, {
      label: "正文字号",
      min: FONT_SIZE_MIN,
      max: FONT_SIZE_MAX,
      step: FONT_SIZE_STEP,
      minusLabel: "A-",
      plusLabel: "A+",
      onValue: (next, immediateSave) => this.updateFontSize(next, immediateSave),
    });
    this.fontSizeInput = sizeBuilt.input;
    this.fontSizeReadout = sizeBuilt.readout;

    // 4. 正文行高
    const lhBuilt = this.createStepperSection(pop, {
      label: "正文行高",
      min: LINE_HEIGHT_MIN,
      max: LINE_HEIGHT_MAX,
      step: LINE_HEIGHT_STEP,
      minusLabel: "−",
      plusLabel: "+",
      onValue: (next, immediateSave) => this.updateLineHeight(next, immediateSave),
    });
    this.lineHeightInput = lhBuilt.input;
    this.lineHeightReadout = lhBuilt.readout;

    // 5. 阅读辅助开关
    const auxSection = this.createSection(pop, "阅读辅助", false);
    const toggles = document.createElement("div");
    toggles.className = "vp-rp-toggles";
    this.toggleInputs.enabled = this.createToggleRow(toggles, "阅读排版增强", (checked) =>
      this.toggleThemeEnabled(checked)
    );
    this.toggleInputs.showProperties = this.createToggleRow(toggles, "显示笔记属性", (checked) =>
      this.toggleShowProperties(checked)
    );
    this.toggleInputs.topProgressBar = this.createToggleRow(toggles, "顶部进度细条", (checked) =>
      this.toggleTopProgressBar(checked)
    );
    this.toggleInputs.readingRail = this.createToggleRow(toggles, "右侧 MiniMap 导图", (checked) =>
      this.toggleReadingRail(checked)
    );
    auxSection.appendChild(toggles);

    const actionRow = document.createElement("div");
    actionRow.className = "vp-rp-action-row";

    const splitTranslateBtn = document.createElement("button");
    splitTranslateBtn.type = "button";
    splitTranslateBtn.className = "vp-rp-action-btn";
    splitTranslateBtn.textContent = "左右对照翻译";
    splitTranslateBtn.addEventListener("click", () => {
      this.close();
      void this.plugin.openBilingualTranslateView();
    });

    const modalTranslateBtn = document.createElement("button");
    modalTranslateBtn.type = "button";
    modalTranslateBtn.className = "vp-rp-action-btn vp-rp-action-btn-sub";
    modalTranslateBtn.textContent = "弹窗导出";
    modalTranslateBtn.addEventListener("click", () => {
      this.close();
      this.plugin.openTranslationModalForActiveNote();
    });

    const imageExportBtn = document.createElement("button");
    imageExportBtn.type = "button";
    imageExportBtn.className = "vp-rp-action-btn vp-rp-action-btn-sub";
    imageExportBtn.textContent = "导出图片";
    imageExportBtn.addEventListener("click", () => {
      this.close();
      this.plugin.openShareImageExportForActiveNote();
    });

    actionRow.append(splitTranslateBtn, modalTranslateBtn, imageExportBtn);
    pop.appendChild(actionRow);
  }

  private createSection(parent: HTMLElement, titleText: string, isTypography: boolean): HTMLElement {
    const document = parent.ownerDocument;
    const section = document.createElement("div");
    section.className = "vp-rp-section";
    if (isTypography) this.typoSections.push(section);
    const head = document.createElement("div");
    head.className = "vp-rp-section-head";
    const lbl = document.createElement("span");
    lbl.className = "vp-rp-section-label";
    lbl.textContent = titleText;
    head.appendChild(lbl);
    section.appendChild(head);
    parent.appendChild(section);
    return section;
  }

  private createStepperSection(
    parent: HTMLElement,
    opts: {
      label: string;
      min: number;
      max: number;
      step: number;
      minusLabel: string;
      plusLabel: string;
      onValue: (next: number, immediateSave: boolean) => void;
    }
  ): { input: HTMLInputElement; readout: HTMLElement } {
    const document = parent.ownerDocument;
    const section = document.createElement("div");
    section.className = "vp-rp-section";
    this.typoSections.push(section);

    const head = document.createElement("div");
    head.className = "vp-rp-section-head";
    const lbl = document.createElement("span");
    lbl.className = "vp-rp-section-label";
    lbl.textContent = opts.label;
    const readout = document.createElement("span");
    readout.className = "vp-rp-readout";
    head.append(lbl, readout);
    section.appendChild(head);

    const row = document.createElement("div");
    row.className = "vp-rp-stepper-row";

    const minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "vp-rp-step-btn";
    minusBtn.textContent = opts.minusLabel;

    const input = document.createElement("input");
    input.type = "range";
    input.className = "vp-rp-slider";
    input.min = String(opts.min);
    input.max = String(opts.max);
    input.step = String(opts.step);

    const plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "vp-rp-step-btn";
    plusBtn.textContent = opts.plusLabel;

    input.addEventListener("input", () => opts.onValue(Number(input.value), false));
    minusBtn.addEventListener("click", () => opts.onValue(Number(input.value) - opts.step, true));
    plusBtn.addEventListener("click", () => opts.onValue(Number(input.value) + opts.step, true));

    row.append(minusBtn, input, plusBtn);
    section.appendChild(row);
    parent.appendChild(section);
    return { input, readout };
  }

  private createToggleRow(
    parent: HTMLElement,
    labelText: string,
    onChange: (checked: boolean) => Promise<void>
  ): HTMLInputElement {
    const document = parent.ownerDocument;
    const row = document.createElement("label");
    row.className = "vp-rp-toggle-row";
    const label = document.createElement("span");
    label.className = "vp-rp-toggle-label";
    label.textContent = labelText;

    const wrap = document.createElement("span");
    wrap.className = "vp-rp-switch";
    const input = document.createElement("input");
    input.type = "checkbox";
    const track = document.createElement("span");
    track.className = "vp-rp-switch-track";
    wrap.append(input, track);

    input.addEventListener("change", uiAction(() => onChange(input.checked)));
    row.append(label, wrap);
    parent.appendChild(row);
    return input;
  }

  private refreshPopoverState(): void {
    const rt = this.plugin.settings.readingTheme;
    const activeWidth: ReadingWidthPreset =
      rt.width === "wide" || rt.width === "full" ? rt.width : "comfortable";
    const activeFont: ReadingFontPreset =
      rt.fontPreset === "serif" || rt.fontPreset === "wenkai" ? rt.fontPreset : "sans";
    const sizeVal = clampAndStep(rt.fontSizePx ?? 15.5, FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_STEP, 1);
    const lhVal = clampAndStep(rt.lineHeight ?? 1.78, LINE_HEIGHT_MIN, LINE_HEIGHT_MAX, LINE_HEIGHT_STEP, 2);

    this.widthButtons.forEach((btn, id) => {
      const active = id === activeWidth;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    this.fontButtons.forEach((btn, id) => {
      const active = id === activeFont;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    if (this.fontSizeInput) this.fontSizeInput.value = String(sizeVal);
    if (this.fontSizeReadout) this.fontSizeReadout.textContent = `${sizeVal}px`;

    if (this.lineHeightInput) this.lineHeightInput.value = String(lhVal);
    if (this.lineHeightReadout) this.lineHeightReadout.textContent = lhVal.toFixed(2);

    if (this.toggleInputs.enabled) this.toggleInputs.enabled.checked = Boolean(rt.enabled);
    if (this.toggleInputs.showProperties) {
      this.toggleInputs.showProperties.checked = rt.showProperties !== false;
    }
    if (this.toggleInputs.topProgressBar) {
      this.toggleInputs.topProgressBar.checked = rt.topProgressBar !== false;
    }
    if (this.toggleInputs.readingRail) {
      this.toggleInputs.readingRail.checked = Boolean(this.plugin.settings.modules.readingRail);
    }

    const themeOff = !rt.enabled;
    for (const sec of this.typoSections) {
      sec.classList.toggle("is-theme-off", themeOff);
    }
  }

  private positionPopover(): void {
    if (!this.popoverEl || !this.anchorBtn) return;
    const window = this.anchorBtn.win;
    const rect = this.anchorBtn.getBoundingClientRect();
    const popW = this.popoverEl.offsetWidth || 292;
    const popH = this.popoverEl.offsetHeight || 360;
    const margin = 12;

    let left = rect.right - popW;
    left = Math.max(margin, Math.min(left, window.innerWidth - popW - margin));

    let top = rect.bottom + 8;
    if (top + popH > window.innerHeight - margin) {
      const aboveTop = rect.top - popH - 8;
      top = aboveTop >= margin ? aboveTop : Math.max(margin, window.innerHeight - popH - margin);
    }

    this.popoverEl.style.left = `${Math.round(left)}px`;
    this.popoverEl.style.top = `${Math.round(top)}px`;
  }

  private async updateWidth(width: ReadingWidthPreset): Promise<void> {
    await this.plugin.setReadingWidth(width);
  }

  private async updateFontPreset(font: ReadingFontPreset): Promise<void> {
    this.plugin.settings.readingTheme.fontPreset = font;
    this.plugin.settings.readingTheme.enabled = true;
    this.plugin.applyReadingTheme();
    await this.plugin.saveSettings();
  }

  private updateFontSize(rawValue: number, immediateSave: boolean): void {
    const next = clampAndStep(rawValue, FONT_SIZE_MIN, FONT_SIZE_MAX, FONT_SIZE_STEP, 1);
    this.plugin.settings.readingTheme.fontSizePx = next;
    this.plugin.settings.readingTheme.enabled = true;
    this.plugin.applyReadingTheme();
    if (immediateSave) {
      this.clearSaveTimer();
      uiAction(() => this.plugin.saveSettings(), "阅读设置保存失败，请重试")();
    } else {
      this.scheduleSave();
    }
  }

  private updateLineHeight(rawValue: number, immediateSave: boolean): void {
    const next = clampAndStep(rawValue, LINE_HEIGHT_MIN, LINE_HEIGHT_MAX, LINE_HEIGHT_STEP, 2);
    this.plugin.settings.readingTheme.lineHeight = next;
    this.plugin.settings.readingTheme.enabled = true;
    this.plugin.applyReadingTheme();
    if (immediateSave) {
      this.clearSaveTimer();
      uiAction(() => this.plugin.saveSettings(), "阅读设置保存失败，请重试")();
    } else {
      this.scheduleSave();
    }
  }

  private async toggleThemeEnabled(checked: boolean): Promise<void> {
    this.plugin.settings.readingTheme.enabled = checked;
    this.plugin.applyReadingTheme();
    await this.plugin.saveSettings();
  }

  private async toggleShowProperties(checked: boolean): Promise<void> {
    this.plugin.settings.readingTheme.showProperties = checked;
    this.plugin.applyReadingTheme();
    await this.plugin.saveSettings();
  }

  private async toggleTopProgressBar(checked: boolean): Promise<void> {
    this.plugin.settings.readingTheme.topProgressBar = checked;
    this.plugin.applyReadingTheme();
    this.plugin.syncRuntimeModules();
    await this.plugin.saveSettings();
  }

  private async toggleReadingRail(checked: boolean): Promise<void> {
    this.plugin.settings.modules.readingRail = checked;
    this.plugin.syncRuntimeModules();
    await this.plugin.saveSettings();
  }

  private async resetTypographyDefaults(): Promise<void> {
    const def = DEFAULT_SETTINGS.readingTheme;
    const rt = this.plugin.settings.readingTheme;
    rt.enabled = true;
    rt.width = def.width;
    rt.fontPreset = def.fontPreset;
    rt.fontSizePx = def.fontSizePx;
    rt.lineHeight = def.lineHeight;
    rt.topProgressBar = def.topProgressBar;
    rt.showProperties = def.showProperties;
    this.clearSaveTimer();
    this.plugin.applyReadingTheme();
    await this.plugin.saveSettings();
    new Notice("已恢复默认阅读排版参数");
  }

  private scheduleSave(): void {
    this.dirtySave = true;
    this.clearSaveTimer();
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      if (this.dirtySave) {
        this.dirtySave = false;
        uiAction(() => this.plugin.saveSettings(), "阅读设置保存失败，请重试")();
      }
    }, 220);
  }

  private clearSaveTimer(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private flushPendingSave(): void {
    this.clearSaveTimer();
    if (this.dirtySave) {
      this.dirtySave = false;
      uiAction(() => this.plugin.saveSettings(), "阅读设置保存失败，请重试")();
    }
  }
}
