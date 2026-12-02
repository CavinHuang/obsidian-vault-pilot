import { uiAction } from "../utils/uiAction";
import { App, MarkdownView, TFile } from "obsidian";
import { VaultPilotSettings } from "../settings/types";

type MiniLineKind =
  | "blank"
  | "frontmatter"
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "code-fence"
  | "code"
  | "quote"
  | "image"
  | "list"
  | "hr"
  | "text";

interface MiniLine {
  lineNo: number;
  kind: MiniLineKind;
  indent: number;
  segments: Array<[number, number]>;
}

interface HeadingMarker {
  line: number;
  ratio: number;
  level: number;
  heading: string;
}

interface ParsedMiniDocument {
  lines: MiniLine[];
  headings: HeadingMarker[];
  totalLines: number;
}

const MIN_MINIMAP_PANE_WIDTH = 560;
const PAD_TOP = 6;
const PAD_BOTTOM = 26;
const PAD_LEFT = 7;
const PAD_RIGHT = 8;

function tokenizeMiniSegments(text: string, maxLen: number): Array<[number, number]> {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const words = trimmed.split(/\s+/);
  const segs: Array<[number, number]> = [];
  let cursor = 0;
  for (let i = 0; i < words.length && i < 8; i++) {
    const wordLen = Math.min(words[i].length, 14);
    const startRatio = cursor / maxLen;
    const widthRatio = Math.max(0.06, Math.min(0.45, wordLen / maxLen));
    if (startRatio >= 0.96) break;
    segs.push([startRatio, Math.min(widthRatio, 1 - startRatio)]);
    cursor += wordLen + 2;
  }
  return segs;
}

function parseMiniMapDocument(
  rawText: string,
  showProperties: boolean,
  cachedHeadings?: Array<{ level: number; heading: string; position: { start: { line: number } } }>
): ParsedMiniDocument {
  const rawLines = rawText ? rawText.split(/\r?\n/) : [];
  const lines: MiniLine[] = [];
  const parsedHeadings: Array<{ line: number; level: number; heading: string }> = [];

  let i = 0;
  let fmStart = -1;
  let fmEnd = -1;
  if (rawLines.length > 1 && rawLines[0].trim() === "---") {
    for (let k = 1; k < Math.min(rawLines.length, 120); k++) {
      if (rawLines[k].trim() === "---" || rawLines[k].trim() === "...") {
        fmStart = 0;
        fmEnd = k;
        break;
      }
    }
  }

  let inCodeFence = false;
  for (; i < rawLines.length; i++) {
    if (fmEnd >= 0 && i >= fmStart && i <= fmEnd) {
      if (showProperties) {
        const cleaned = rawLines[i].trim();
        const segs =
          cleaned === "---" || cleaned === "..."
            ? []
            : tokenizeMiniSegments(cleaned, 48);
        lines.push({ lineNo: i, kind: "frontmatter", indent: 0, segments: segs });
      }
      continue;
    }

    const line = rawLines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      lines.push({ lineNo: i, kind: "blank", indent: 0, segments: [] });
      continue;
    }

    const leadingMatch = line.match(/^(\s*)/);
    const indent = Math.min(14, (leadingMatch?.[1].length ?? 0) * 1.6);

    if (/^(```|~~~)/.test(trimmed)) {
      inCodeFence = !inCodeFence;
      lines.push({ lineNo: i, kind: "code-fence", indent: 0, segments: [] });
      continue;
    }

    if (inCodeFence) {
      lines.push({
        lineNo: i,
        kind: "code",
        indent: Math.min(10, indent * 0.5),
        segments: tokenizeMiniSegments(trimmed, 56),
      });
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].replace(/[#*`~]/g, "").trim();
      const kind: MiniLineKind =
        level === 1 ? "h1" : level === 2 ? "h2" : level === 3 ? "h3" : "h4";
      const ratioWidth = Math.min(1, Math.max(0.28, text.length / 26));
      lines.push({ lineNo: i, kind, indent: 0, segments: [[0, ratioWidth]] });
      if (level <= 3 && text) {
        parsedHeadings.push({ line: i, level, heading: text });
      }
      continue;
    }

    if (/^!\[/.test(trimmed) || /^!\[\[/.test(trimmed)) {
      lines.push({ lineNo: i, kind: "image", indent: 0, segments: [[0, 0.85]] });
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      lines.push({ lineNo: i, kind: "hr", indent: 0, segments: [[0, 1]] });
      continue;
    }

    if (trimmed.startsWith(">")) {
      const body = trimmed.replace(/^>+\s?/, "");
      lines.push({
        lineNo: i,
        kind: "quote",
        indent: 4,
        segments: body ? tokenizeMiniSegments(body, 52) : [[0, 0.45]],
      });
      continue;
    }

    const listMatch = trimmed.match(/^([-*+]|\d+[.)])\s+(.*)$/);
    if (listMatch) {
      lines.push({
        lineNo: i,
        kind: "list",
        indent: Math.min(14, indent),
        segments: tokenizeMiniSegments(listMatch[2], 50),
      });
      continue;
    }

    lines.push({
      lineNo: i,
      kind: "text",
      indent,
      segments: tokenizeMiniSegments(trimmed, 60),
    });
  }

  const totalRawLines = Math.max(1, rawLines.length);
  const effectiveLines = lines.length > 0 ? lines : [{ lineNo: 0, kind: "blank" as const, indent: 0, segments: [] }];

  const headingsSource =
    cachedHeadings && cachedHeadings.length > 0
      ? cachedHeadings
          .filter((h) => h.level >= 1 && h.level <= 3)
          .map((h) => ({ line: h.position.start.line, level: h.level, heading: h.heading }))
      : parsedHeadings;

  const headings: HeadingMarker[] = headingsSource.map((h) => ({
    line: h.line,
    ratio: Math.min(0.98, Math.max(0.01, h.line / totalRawLines)),
    level: h.level,
    heading: h.heading,
  }));

  return {
    lines: effectiveLines,
    headings,
    totalLines: effectiveLines.length,
  };
}

/**
 * Renders the 2px top reading progress bar and interactive right-edge Canvas MiniMap
 * on active Markdown notes.
 */
export class ReadingRailManager {
  private railEl: HTMLElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private viewportEl: HTMLElement | null = null;
  private hoverLineEl: HTMLElement | null = null;
  private progressPillEl: HTMLElement | null = null;
  private tooltipEl: HTMLElement | null = null;
  private tooltipBadgeEl: HTMLElement | null = null;
  private tooltipTextEl: HTMLElement | null = null;

  private topbarEl: HTMLElement | null = null;
  private topbarFillEl: HTMLElement | null = null;

  private activeView: MarkdownView | null = null;
  private activeFile: TFile | null = null;
  private currentScroller: HTMLElement | null = null;
  private scrollHandler: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private parsedDoc: ParsedMiniDocument | null = null;
  private renderedHeight = 120;
  private lastViewportLensH = 36;
  private renderToken = 0;

  private isHovering = false;
  private isDragging = false;
  private scrollRafId: number | null = null;
  private resizeRafId: number | null = null;
  private scrollFadeTimer: number | null = null;
  private redrawTimer: number | null = null;

  private ownerWindow: Window = window;

  constructor(
    private app: App,
    private getSettings: () => VaultPilotSettings
  ) {}

  /** Rebuilds the progress bar and MiniMap for the active Markdown leaf. */
  refresh(): void {
    this.detach();
    const settings = this.getSettings();
    const showRail = Boolean(settings.modules.readingRail);
    const showTopbar = settings.readingTheme.topProgressBar !== false;
    if (!showRail && !showTopbar) return;

    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view || !view.file) return;

    const container = view.contentEl;
    if (!container) return;

    // detach 先用旧窗口清理资源，再把新 leaf 的窗口设为唯一动画/计时器 owner。
    this.ownerWindow = container.win;
    const document = container.ownerDocument;
    if (this.ownerWindow.getComputedStyle(container).position === "static") {
      container.classList.add("vp-reading-rail-container");
    }

    this.activeView = view;
    this.activeFile = view.file;

    // 1. Ultra-minimal 2px Top Reading Progress Bar
    if (showTopbar) {
      const topbar = document.createElement("div");
      topbar.className = "vp-reading-topbar";
      topbar.setAttribute("aria-hidden", "true");
      const fill = document.createElement("div");
      fill.className = "vp-reading-topbar-fill";
      topbar.appendChild(fill);
      container.appendChild(topbar);
      this.topbarEl = topbar;
      this.topbarFillEl = fill;
    }

    // 2. Interactive HiDPI Canvas MiniMap
    if (showRail) {
      const rail = document.createElement("div");
      rail.className = "vp-reading-rail vp-minimap";
      rail.setAttribute("aria-label", "文档 MiniMap 缩略导图");

      const canvas = document.createElement("canvas");
      canvas.className = "vp-minimap-canvas";
      rail.appendChild(canvas);

      const viewport = document.createElement("div");
      viewport.className = "vp-minimap-viewport";
      rail.appendChild(viewport);

      const hoverLine = document.createElement("div");
      hoverLine.className = "vp-minimap-hover-line";
      rail.appendChild(hoverLine);

      const tooltip = document.createElement("div");
      tooltip.className = "vp-rail-tooltip";
      const tooltipBadge = document.createElement("span");
      tooltipBadge.className = "vp-rail-tooltip-badge";
      const tooltipText = document.createElement("span");
      tooltipText.className = "vp-rail-tooltip-text";
      tooltip.append(tooltipBadge, tooltipText);
      rail.appendChild(tooltip);

      const progressPill = document.createElement("button");
      progressPill.type = "button";
      progressPill.className = "vp-rail-progress-pill vp-num";
      progressPill.textContent = "0%";
      progressPill.title = "点击返回顶部";
      progressPill.addEventListener("pointerdown", (e) => e.stopPropagation());
      progressPill.addEventListener("click", (e) => {
        e.stopPropagation();
        this.currentScroller?.scrollTo({ top: 0, behavior: "smooth" });
      });
      rail.appendChild(progressPill);

      this.railEl = rail;
      this.canvasEl = canvas;
      this.viewportEl = viewport;
      this.hoverLineEl = hoverLine;
      this.tooltipEl = tooltip;
      this.tooltipBadgeEl = tooltipBadge;
      this.tooltipTextEl = tooltipText;
      this.progressPillEl = progressPill;

      this.bindMiniMapPointerEvents(rail);
      container.appendChild(rail);

      const syncPaneMetrics = () => {
        const w = container.clientWidth || container.getBoundingClientRect().width;
        const hidden = w > 0 && w < MIN_MINIMAP_PANE_WIDTH;
        rail.classList.toggle("is-narrow-hidden", hidden);
        if (!hidden && this.parsedDoc) {
          this.drawCanvas();
          this.updatePositions(false);
        }
      };

      syncPaneMetrics();
      if (typeof ResizeObserver !== "undefined") {
        this.resizeObserver = new ResizeObserver(() => {
          if (this.resizeRafId !== null) return;
          this.resizeRafId = this.ownerWindow.requestAnimationFrame(() => {
            this.resizeRafId = null;
            syncPaneMetrics();
          });
        });
        this.resizeObserver.observe(container);
      }

      uiAction(() => this.loadAndPaintDocument(), "阅读导图刷新失败，请重新打开笔记")();
    }

    const scroller = this.resolveActiveScroller(container, view);
    if (scroller) {
      let initialized = false;
      const onScroll = () => {
        if (this.scrollRafId !== null) return;
        this.scrollRafId = this.ownerWindow.requestAnimationFrame(() => {
          this.scrollRafId = null;
          this.updatePositions(initialized);
          initialized = true;
        });
      };

      this.currentScroller = scroller;
      this.scrollHandler = onScroll;
      scroller.addEventListener("scroll", onScroll, { passive: true });
      this.updatePositions(false);
      initialized = true;
    }
  }

  /** Schedules a debounced MiniMap canvas redraw on live document edits. */
  scheduleRedraw(): void {
    if (!this.railEl || !this.activeView || !this.activeFile || this.isDragging) return;
    if (this.redrawTimer !== null) {
      this.ownerWindow.clearTimeout(this.redrawTimer);
    }
    this.redrawTimer = this.ownerWindow.setTimeout(() => {
      this.redrawTimer = null;
      uiAction(() => this.loadAndPaintDocument(), "阅读导图刷新失败，请重新打开笔记")();
    }, 480);
  }

  /** Tears down DOM elements, scroll listeners, timers, and observers. */
  detach(): void {
    this.renderToken++;
    if (this.scrollRafId !== null) {
      this.ownerWindow.cancelAnimationFrame(this.scrollRafId);
      this.scrollRafId = null;
    }
    if (this.resizeRafId !== null) {
      this.ownerWindow.cancelAnimationFrame(this.resizeRafId);
      this.resizeRafId = null;
    }
    if (this.scrollFadeTimer !== null) {
      this.ownerWindow.clearTimeout(this.scrollFadeTimer);
      this.scrollFadeTimer = null;
    }
    if (this.redrawTimer !== null) {
      this.ownerWindow.clearTimeout(this.redrawTimer);
      this.redrawTimer = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.currentScroller && this.scrollHandler) {
      this.currentScroller.removeEventListener("scroll", this.scrollHandler);
    }
    this.railEl?.remove();
    this.topbarEl?.remove();
    this.activeView?.contentEl.classList.remove("vp-reading-rail-container");

    this.railEl = null;
    this.canvasEl = null;
    this.viewportEl = null;
    this.hoverLineEl = null;
    this.progressPillEl = null;
    this.tooltipEl = null;
    this.tooltipBadgeEl = null;
    this.tooltipTextEl = null;
    this.topbarEl = null;
    this.topbarFillEl = null;
    this.activeView = null;
    this.activeFile = null;
    this.currentScroller = null;
    this.scrollHandler = null;
    this.parsedDoc = null;
    this.isHovering = false;
    this.isDragging = false;
  }

  private async loadAndPaintDocument(): Promise<void> {
    const view = this.activeView;
    const file = this.activeFile;
    if (!view || !file || !this.railEl) return;

    const token = ++this.renderToken;
    let raw = view.editor?.getValue?.() ?? view.data ?? "";
    if (!raw) {
      try {
        raw = await this.app.vault.cachedRead(file);
      } catch {
        raw = "";
      }
    }
    if (token !== this.renderToken || !this.railEl) return;

    const showProperties = this.getSettings().readingTheme.showProperties !== false;
    const cache = this.app.metadataCache.getFileCache(file);
    this.parsedDoc = parseMiniMapDocument(raw, showProperties, cache?.headings);
    this.drawCanvas();
    this.updatePositions(false);
  }

  private drawCanvas(): void {
    const rail = this.railEl;
    const canvas = this.canvasEl;
    const doc = this.parsedDoc;
    if (!rail || !canvas || !doc) return;

    const cssW = rail.clientWidth || 86;
    const cssH = rail.clientHeight || 320;
    if (cssW <= 0 || cssH <= 0) return;

    const dpr = Math.min(2, Math.max(1, this.ownerWindow.devicePixelRatio || 1));
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const styles = this.ownerWindow.getComputedStyle(rail);
    const accent = styles.getPropertyValue("--vp-accent").trim() || "#5264d8";
    const textNormal = styles.getPropertyValue("--text-normal").trim() || "#e2e8f0";
    const textMuted = styles.getPropertyValue("--text-muted").trim() || "#94a3b8";
    const hairlineStrong = styles.getPropertyValue("--vp-hairline-strong").trim() || "rgba(148, 163, 184, 0.3)";

    const drawW = Math.max(20, cssW - PAD_LEFT - PAD_RIGHT);
    const usableH = Math.max(40, cssH - PAD_TOP - PAD_BOTTOM);
    const total = Math.max(1, doc.totalLines);
    const lineStep = Math.min(3.4, usableH / total);
    this.renderedHeight = Math.min(usableH, Math.max(40, total * lineStep));

    // Downsample dense text lines on very long documents while preserving landmarks
    const sampleStride = lineStep < 0.8 ? Math.ceil(0.8 / lineStep) : 1;

    // 1. Subtle group backdrops for Frontmatter & fenced Code blocks
    this.drawGroupBackdrops(ctx, doc.lines, lineStep, cssW);

    // 2. Semantic Miniature Lines
    for (let idx = 0; idx < doc.lines.length; idx++) {
      const item = doc.lines[idx];
      if (item.kind === "blank") continue;

      const isLandmark =
        item.kind === "h1" ||
        item.kind === "h2" ||
        item.kind === "h3" ||
        item.kind === "image" ||
        item.kind === "hr";
      if (!isLandmark && sampleStride > 1 && idx % sampleStride !== 0) continue;

      const y = PAD_TOP + idx * lineStep;
      const baseX = PAD_LEFT + Math.min(14, item.indent);
      const availW = Math.max(8, drawW - Math.min(14, item.indent));

      if (item.kind === "h1" || item.kind === "h2" || item.kind === "h3" || item.kind === "h4") {
        const wRatio = item.segments[0]?.[1] ?? 0.65;
        const barH = item.kind === "h1" ? 2.8 : item.kind === "h2" ? 2.2 : 1.7;
        ctx.fillStyle = item.kind === "h1" ? accent : textNormal;
        ctx.globalAlpha = item.kind === "h1" ? 0.92 : item.kind === "h2" ? 0.72 : 0.54;
        ctx.fillRect(PAD_LEFT, y, Math.max(16, drawW * wRatio), barH);
        if (item.kind === "h1" || item.kind === "h2") {
          ctx.fillStyle = accent;
          ctx.globalAlpha = item.kind === "h1" ? 0.85 : 0.45;
          ctx.fillRect(cssW - 4, y, 3, barH);
        }
        continue;
      }

      if (item.kind === "frontmatter") {
        ctx.fillStyle = textMuted;
        ctx.globalAlpha = 0.28;
        const w = item.segments[0]?.[1] ?? 0.55;
        ctx.fillRect(PAD_LEFT + 3, y, Math.max(8, (drawW - 6) * w), Math.max(1, lineStep * 0.65));
        continue;
      }

      if (item.kind === "hr") {
        ctx.fillStyle = hairlineStrong;
        ctx.globalAlpha = 0.55;
        ctx.fillRect(PAD_LEFT, y, drawW, 1);
        continue;
      }

      if (item.kind === "image") {
        const blockH = Math.max(4, Math.min(9, lineStep * 2.4));
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.16;
        ctx.fillRect(PAD_LEFT + 2, y, drawW * 0.76, blockH);
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.42;
        ctx.lineWidth = 0.8;
        ctx.strokeRect(PAD_LEFT + 2, y, drawW * 0.76, blockH);
        continue;
      }

      if (item.kind === "quote") {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.72;
        ctx.fillRect(PAD_LEFT, y, 2, Math.max(1.8, lineStep * 0.88));
        ctx.fillStyle = textMuted;
        ctx.globalAlpha = 0.36;
        this.drawSegments(ctx, PAD_LEFT + 5, y, drawW - 5, lineStep, item.segments);
        continue;
      }

      if (item.kind === "list") {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.62;
        ctx.fillRect(baseX, y + 0.3, 1.8, Math.max(1.2, Math.min(2, lineStep * 0.7)));
        ctx.fillStyle = textMuted;
        ctx.globalAlpha = 0.34;
        this.drawSegments(ctx, baseX + 4, y, Math.max(6, availW - 4), lineStep, item.segments);
        continue;
      }

      if (item.kind === "code") {
        ctx.fillStyle = textMuted;
        ctx.globalAlpha = 0.38;
        this.drawSegments(ctx, PAD_LEFT + 4, y, drawW - 8, lineStep, item.segments);
        continue;
      }

      if (item.kind === "text") {
        ctx.fillStyle = textMuted;
        ctx.globalAlpha = 0.30;
        this.drawSegments(ctx, baseX, y, availW, lineStep, item.segments);
      }
    }

    ctx.globalAlpha = 1;
  }

  private drawGroupBackdrops(
    ctx: CanvasRenderingContext2D,
    lines: MiniLine[],
    lineStep: number,
    cssW: number
  ): void {
    const drawBlock = (targetKind: "frontmatter" | "code", fill: string, alpha: number) => {
      let startIdx = -1;
      for (let i = 0; i <= lines.length; i++) {
        const match =
          i < lines.length &&
          (lines[i].kind === targetKind ||
            (targetKind === "code" && lines[i].kind === "code-fence"));
        if (match && startIdx === -1) {
          startIdx = i;
        } else if (!match && startIdx !== -1) {
          const y = PAD_TOP + startIdx * lineStep - 1;
          const h = Math.max(4, (i - startIdx) * lineStep + 2);
          ctx.fillStyle = fill;
          ctx.globalAlpha = alpha;
          ctx.fillRect(PAD_LEFT - 2, y, cssW - PAD_LEFT - PAD_RIGHT + 4, h);
          startIdx = -1;
        }
      }
    };

    const textMuted = this.ownerWindow.getComputedStyle(this.railEl!).getPropertyValue("--text-muted").trim() || "#94a3b8";
    drawBlock("frontmatter", textMuted, 0.08);
    drawBlock("code", textMuted, 0.09);
  }

  private drawSegments(
    ctx: CanvasRenderingContext2D,
    startX: number,
    y: number,
    availW: number,
    lineStep: number,
    segments: Array<[number, number]>
  ): void {
    const barH = Math.max(1, Math.min(1.8, lineStep * 0.58));
    if (segments.length === 0) {
      ctx.fillRect(startX, y, availW * 0.4, barH);
      return;
    }
    for (const [sr, wr] of segments) {
      const sx = startX + sr * availW;
      const sw = Math.max(2, wr * availW);
      ctx.fillRect(sx, y, Math.min(sw, startX + availW - sx), barH);
    }
  }

  private bindMiniMapPointerEvents(rail: HTMLElement): void {
    rail.addEventListener("mouseenter", () => {
      this.isHovering = true;
      rail.classList.add("is-hovering");
      this.progressPillEl?.classList.add("is-visible");
    });

    rail.addEventListener("mouseleave", () => {
      this.isHovering = false;
      if (!this.isDragging) {
        rail.classList.remove("is-hovering");
        this.hoverLineEl?.classList.remove("is-visible");
        this.tooltipEl?.classList.remove("is-visible");
        if (!rail.classList.contains("is-scrolling")) {
          this.progressPillEl?.classList.remove("is-visible");
        }
      }
    });

    rail.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.isDragging = true;
      rail.classList.add("is-dragging");
      try {
        rail.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }
      this.updateHoverTooltipAtClientY(e.clientY);
      this.scrollToPointerClientY(e.clientY, true);
    });

    rail.addEventListener("pointermove", (e) => {
      this.updateHoverTooltipAtClientY(e.clientY);
      if (this.isDragging) {
        this.scrollToPointerClientY(e.clientY, false);
      }
    });

    const endDrag = (e: PointerEvent) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      rail.classList.remove("is-dragging");
      try {
        if (rail.hasPointerCapture(e.pointerId)) {
          rail.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      if (!this.isHovering) {
        rail.classList.remove("is-hovering");
        this.hoverLineEl?.classList.remove("is-visible");
        this.tooltipEl?.classList.remove("is-visible");
        if (!rail.classList.contains("is-scrolling")) {
          this.progressPillEl?.classList.remove("is-visible");
        }
      }
    };

    rail.addEventListener("pointerup", endDrag);
    rail.addEventListener("pointercancel", endDrag);
  }

  private scrollToPointerClientY(clientY: number, smooth: boolean): void {
    const scroller = this.currentScroller;
    const rail = this.railEl;
    if (!scroller || !rail) return;

    const scrollable = scroller.scrollHeight - scroller.clientHeight;
    if (scrollable <= 4) return;

    const rect = rail.getBoundingClientRect();
    const localY = clientY - rect.top;
    const span = Math.max(1, this.renderedHeight - this.lastViewportLensH);
    const ratio = Math.min(1, Math.max(0, (localY - PAD_TOP - this.lastViewportLensH / 2) / span));
    const targetTop = ratio * scrollable;

    if (smooth) {
      scroller.scrollTo({ top: targetTop, behavior: "smooth" });
    } else {
      scroller.scrollTop = targetTop;
    }
  }

  private updateHoverTooltipAtClientY(clientY: number): void {
    const rail = this.railEl;
    const hoverLine = this.hoverLineEl;
    const tooltip = this.tooltipEl;
    const badge = this.tooltipBadgeEl;
    const text = this.tooltipTextEl;
    if (!rail || !hoverLine || !tooltip || !badge || !text) return;

    const rect = rail.getBoundingClientRect();
    const localY = clientY - rect.top;
    const clampedY = Math.min(PAD_TOP + this.renderedHeight, Math.max(PAD_TOP, localY));
    hoverLine.style.top = `${Math.round(clampedY)}px`;
    hoverLine.classList.add("is-visible");

    const ratio =
      this.renderedHeight <= 0
        ? 0
        : Math.min(1, Math.max(0, (clampedY - PAD_TOP) / this.renderedHeight));

    const headings = this.parsedDoc?.headings ?? [];
    let matched: HeadingMarker | null = null;
    for (let i = headings.length - 1; i >= 0; i--) {
      if (headings[i].ratio <= ratio + 0.025) {
        matched = headings[i];
        break;
      }
    }

    if (matched) {
      badge.textContent = `H${matched.level}`;
      text.textContent = matched.heading;
    } else {
      badge.textContent = `${Math.round(ratio * 100)}%`;
      text.textContent = this.activeFile?.basename ?? "文档顶部";
    }

    const tipTop = Math.min(Math.max(18, clampedY), Math.max(18, rect.height - 24));
    tooltip.style.top = `${Math.round(tipTop)}px`;
    tooltip.classList.add("is-visible");
  }

  private updatePositions(showScrollPulse: boolean): void {
    const scroller = this.currentScroller;
    if (!scroller) return;

    const scrollable = scroller.scrollHeight - scroller.clientHeight;
    const ratio = scrollable <= 4 ? 0 : Math.min(1, Math.max(0, scroller.scrollTop / scrollable));
    const pct = Math.round(ratio * 100);

    if (this.topbarFillEl) {
      this.topbarFillEl.style.width = `${(ratio * 100).toFixed(2)}%`;
    }

    if (this.viewportEl) {
      const visibleFraction =
        scroller.scrollHeight <= 0 ? 1 : Math.min(1, scroller.clientHeight / scroller.scrollHeight);
      const lensH = Math.max(24, Math.min(this.renderedHeight, visibleFraction * this.renderedHeight));
      const lensTop = PAD_TOP + ratio * Math.max(0, this.renderedHeight - lensH);
      this.lastViewportLensH = lensH;
      this.viewportEl.style.height = `${lensH.toFixed(1)}px`;
      this.viewportEl.style.top = `${lensTop.toFixed(1)}px`;
    }

    if (this.progressPillEl) {
      this.progressPillEl.textContent = `${pct}%`;
    }

    if (showScrollPulse && this.railEl && this.progressPillEl) {
      this.railEl.classList.add("is-scrolling");
      this.progressPillEl.classList.add("is-visible");
      if (this.scrollFadeTimer !== null) {
        this.ownerWindow.clearTimeout(this.scrollFadeTimer);
      }
      this.scrollFadeTimer = this.ownerWindow.setTimeout(() => {
        this.railEl?.classList.remove("is-scrolling");
        if (!this.isHovering && !this.isDragging) {
          this.progressPillEl?.classList.remove("is-visible");
        }
        this.scrollFadeTimer = null;
      }, 1400);
    }
  }

  private resolveActiveScroller(container: HTMLElement, view: MarkdownView): HTMLElement | null {
    const isPreview = view.getMode() === "preview";
    const previewEl = container.querySelector(".markdown-preview-view") as HTMLElement | null;
    const editorEl = container.querySelector(".cm-scroller") as HTMLElement | null;
    if (isPreview) return previewEl || editorEl;
    return editorEl || previewEl;
  }
}
