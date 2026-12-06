import { createDeflate } from "node:zlib";
import { domToCanvas } from "modern-screenshot";
import { App, Component, MarkdownRenderer, normalizePath, requestUrl, TFile } from "obsidian";
import { AlignedBlock, parseMarkdownToAlignedBlocks, splitFrontmatter } from "../ai/TranslationService";
import { ensureFolderExists, getUniqueFilePath, sanitizeFileName } from "../utils/paths";

export type ShareExportContentMode =
  | "note"
  | "bilingual-split"
  | "bilingual-stacked"
  | "bilingual-zh";

export type ShareExportTheme = "obsidian" | "paper" | "warm" | "dark" | "frame";

export type ShareExportPagination = "single-long" | "auto-long" | "paged";

export interface ShareExportOptions {
  title: string;
  subtitle?: string;
  sourcePath: string;
  contentMode: ShareExportContentMode;
  markdownBody?: string;
  blocks?: AlignedBlock[];
  theme: ShareExportTheme;
  widthPx: number;
  scale: number;
  pagination: ShareExportPagination;
  showHeader: boolean;
  showFooter: boolean;
  footerText: string;
  onProgress?: (message: string) => void;
}

export interface ExportedImagePage {
  index: number;
  total: number;
  width: number;
  height: number;
  blob: Blob;
  arrayBuffer: ArrayBuffer;
}

const SHARE_IMAGE_FOLDER = "附件/share-images";
const MAX_CANVAS_SCALED_HEIGHT = 13600;
const CHROME_OVERHEAD_PX = 240;

const EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
};

/**
 * Partitions ordered block heights into page index groups without splitting any single block.
 */
export function partitionBlocksByHeight(
  heights: number[],
  maxContentHeight: number,
  gapPx = 10
): number[][] {
  if (heights.length === 0) return [];
  const budget = Math.max(200, maxContentHeight);
  const pages: number[][] = [];
  let current: number[] = [];
  let accHeight = 0;

  for (let i = 0; i < heights.length; i++) {
    const h = Math.max(1, heights[i]);
    const nextHeight = current.length === 0 ? h : accHeight + gapPx + h;
    if (current.length > 0 && nextHeight > budget) {
      pages.push(current);
      current = [i];
      accHeight = h;
    } else {
      current.push(i);
      accHeight = nextHeight;
    }
  }
  if (current.length > 0) {
    pages.push(current);
  }
  return pages;
}

function arrayBufferToDataUrl(buf: ArrayBuffer, mime = "image/png"): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function inferMimeFromNameOrHeader(nameOrUrl: string, contentType?: string): string {
  const cleanHeader = contentType?.split(";")[0]?.trim().toLowerCase();
  if (cleanHeader && cleanHeader.startsWith("image/")) {
    return cleanHeader;
  }
  const cleanPath = nameOrUrl.split(/[?#]/)[0].toLowerCase();
  const dot = cleanPath.lastIndexOf(".");
  if (dot >= 0) {
    const ext = cleanPath.slice(dot + 1);
    if (EXT_TO_MIME[ext]) return EXT_TO_MIME[ext];
  }
  return "image/png";
}

/**
 * Extracts vault-lookup candidate paths from a relative image src, decoding
 * percent-encoded characters safely without throwing on malformed sequences.
 */
export function extractRelativeImagePathCandidates(rawSrc: string): string[] {
  const relativePath = rawSrc.split(/[?#]/)[0];
  if (!relativePath) return [];
  try {
    const decoded = decodeURIComponent(relativePath);
    return decoded !== relativePath ? [decoded, relativePath] : [relativePath];
  } catch {
    return [relativePath];
  }
}

function findVaultImageFile(app: App, img: HTMLImageElement, sourcePath: string): TFile | null {
  const candidates: string[] = [];
  const embedSrc = img.closest(".internal-embed")?.getAttribute("src")?.trim();
  if (embedSrc) candidates.push(embedSrc.split("|")[0].trim());

  const rawSrc = img.getAttribute("src") ?? img.src ?? "";
  if (rawSrc && !rawSrc.startsWith("data:") && !/^https?:/i.test(rawSrc)) {
    try {
      const urlObj = new URL(rawSrc);
      const decodedPath = decodeURIComponent(urlObj.pathname).replace(/^\/+/, "");
      if (decodedPath) candidates.push(decodedPath);
    } catch {
      candidates.push(...extractRelativeImagePathCandidates(rawSrc));
    }
  }

  for (const cand of candidates) {
    const linked = app.metadataCache.getFirstLinkpathDest(cand, sourcePath);
    if (linked instanceof TFile) return linked;
  }

  const allFiles = app.vault.getFiles();
  for (const cand of candidates) {
    const normCand = cand.replace(/\\/g, "/").toLowerCase();
    const matched = allFiles.find((f) => {
      const fp = f.path.toLowerCase();
      return normCand === fp || normCand.endsWith(`/${fp}`) || fp.endsWith(`/${normCand}`);
    });
    if (matched) return matched;
  }
  return null;
}

/**
 * Inlines Vault local images and CORS-restricted remote images as Base64 Data URLs
 * and waits for image decode before Canvas snapshot.
 */
export async function inlineImagesInContainer(
  app: App,
  container: HTMLElement,
  sourcePath: string
): Promise<void> {
  const imgs = Array.from(container.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      img.loading = "eager";
      img.decoding = "sync";
      const rawSrc = img.getAttribute("src") ?? img.src ?? "";
      if (rawSrc.startsWith("data:")) return;

      // 1. Prefer reading Vault binary directly for local/app:// assets
      const vaultFile = /^https?:\/\//i.test(img.src) ? null : findVaultImageFile(app, img, sourcePath);
      if (vaultFile) {
        try {
          const buf = await app.vault.readBinary(vaultFile);
          const mime = inferMimeFromNameOrHeader(vaultFile.name);
          img.src = arrayBufferToDataUrl(buf, mime);
          return;
        } catch {
          // Fall through to HTTP/fetch
        }
      }

      // 2. Remote HTTP(S) images via Obsidian requestUrl (bypasses CORS)
      if (/^https?:\/\//i.test(rawSrc)) {
        try {
          const resp = await requestUrl({ url: rawSrc, method: "GET", throw: false });
          if (resp.status >= 200 && resp.status < 300 && resp.arrayBuffer?.byteLength) {
            const ct = resp.headers?.["content-type"] ?? resp.headers?.["Content-Type"];
            const mime = inferMimeFromNameOrHeader(rawSrc, ct);
            img.src = arrayBufferToDataUrl(resp.arrayBuffer, mime);
            return;
          }
        } catch {
          // Fall through
        }
      }

      // 3. Last-resort browser fetch for app:// or blob:// URLs
      if (rawSrc) {
        try {
          const res = await fetch(rawSrc);
          if (res.ok) {
            const buf = await res.arrayBuffer();
            const mime = inferMimeFromNameOrHeader(rawSrc, res.headers.get("content-type") ?? undefined);
            img.src = arrayBufferToDataUrl(buf, mime);
          }
        } catch {
          // Keep original src if unreachable
        }
      }
    })
  );

  // Wait for image dimensions to settle
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) {
            resolve();
            return;
          }
          const timer = window.setTimeout(resolve, 4000);
          const done = () => {
            window.clearTimeout(timer);
            resolve();
          };
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
        })
    )
  );
}

function buildCardShell(opts: ShareExportOptions): {
  cardEl: HTMLElement;
  bodyEl: HTMLElement;
} {
  const cardEl = document.createElement("div");
  cardEl.className = [
    "vp-share-card",
    `vp-share-theme-${opts.theme}`,
    `vp-share-mode-${opts.contentMode}`,
  ].join(" ");
  cardEl.style.width = `${opts.widthPx}px`;

  if (opts.theme === "frame") {
    cardEl.classList.add("has-frame");
  }

  const innerEl = cardEl.createDiv({ cls: "vp-share-sheet" });
  const bodyEl = innerEl.createDiv({
    cls: "vp-share-body markdown-preview-view markdown-rendered",
  });
  return { cardEl, bodyEl };
}

function appendCardHeader(sheetEl: HTMLElement, opts: ShareExportOptions): void {
  if (!opts.showHeader) return;
  const head = document.createElement("div");
  head.className = "vp-share-header";

  if (opts.subtitle?.trim()) {
    head.createDiv({ cls: "vp-share-kicker", text: opts.subtitle.trim() });
  }
  head.createEl("h1", { cls: "vp-share-title", text: opts.title });

  if (opts.contentMode === "bilingual-split") {
    const colHead = head.createDiv({ cls: "vp-share-bi-col-head" });
    colHead.createDiv({ text: "原文 · Original" });
    colHead.createDiv({ text: "中文译文 · Translation" });
  }

  sheetEl.insertBefore(head, sheetEl.firstChild);
}

function appendCardFooter(
  sheetEl: HTMLElement,
  opts: ShareExportOptions,
  pageIdx: number,
  totalPages: number
): void {
  if (!opts.showFooter && totalPages <= 1) return;
  const foot = sheetEl.createDiv({ cls: "vp-share-footer" });
  foot.createSpan({
    cls: "vp-share-footer-brand",
    text: opts.showFooter ? opts.footerText.trim() || "VaultPilot · Obsidian" : "",
  });
  if (totalPages > 1) {
    foot.createSpan({
      cls: "vp-share-footer-page",
      text: `${pageIdx + 1} / ${totalPages}`,
    });
  }
}

function getSourceBlocksForExport(opts: ShareExportOptions): AlignedBlock[] {
  if (opts.contentMode !== "note" && opts.blocks && opts.blocks.length > 0) {
    return opts.blocks;
  }
  const { body } = splitFrontmatter(opts.markdownBody ?? "");
  return parseMarkdownToAlignedBlocks(body);
}

async function renderBlocksForExport(
  app: App,
  opts: ShareExportOptions,
  container: HTMLElement,
  renderComp: Component
): Promise<HTMLElement[]> {
  const blocks = getSourceBlocksForExport(opts);
  const blockEls: HTMLElement[] = [];

  for (const blk of blocks) {
    if (opts.contentMode === "note") {
      const el = container.createDiv({
        cls: `vp-share-block vp-share-note-block vp-share-kind-${blk.kind}`,
      });
      await MarkdownRenderer.render(app, blk.source, el, opts.sourcePath, renderComp);
      blockEls.push(el);
      continue;
    }

    if (!blk.translatable) {
      const el = container.createDiv({
        cls: `vp-share-block vp-share-block-shared vp-share-kind-${blk.kind}`,
      });
      await MarkdownRenderer.render(app, blk.source, el, opts.sourcePath, renderComp);
      blockEls.push(el);
      continue;
    }

    const zhText = blk.translation.trim() || blk.source;

    if (opts.contentMode === "bilingual-zh") {
      const el = container.createDiv({
        cls: `vp-share-block vp-share-zh-block vp-share-kind-${blk.kind}`,
      });
      await MarkdownRenderer.render(app, zhText, el, opts.sourcePath, renderComp);
      blockEls.push(el);
      continue;
    }

    if (opts.contentMode === "bilingual-stacked") {
      const row = container.createDiv({
        cls: `vp-share-block vp-share-bi-stacked-row vp-share-kind-${blk.kind}`,
      });
      const origEl = row.createDiv({ cls: "vp-share-bi-orig-top" });
      await MarkdownRenderer.render(app, blk.source, origEl, opts.sourcePath, renderComp);
      const zhEl = row.createDiv({ cls: "vp-share-bi-zh-bottom" });
      await MarkdownRenderer.render(app, zhText, zhEl, opts.sourcePath, renderComp);
      blockEls.push(row);
      continue;
    }

    // bilingual-split (Left Original + Right Chinese)
    const row = container.createDiv({
      cls: `vp-share-block vp-share-bi-split-row vp-share-kind-${blk.kind}`,
    });
    const srcCell = row.createDiv({ cls: "vp-share-bi-cell-src" });
    await MarkdownRenderer.render(app, blk.source, srcCell, opts.sourcePath, renderComp);
    const zhCell = row.createDiv({ cls: "vp-share-bi-cell-zh" });
    await MarkdownRenderer.render(app, zhText, zhCell, opts.sourcePath, renderComp);
    blockEls.push(row);
  }

  return blockEls;
}

/**
 * Renders a live interactive preview element for ShareImageExportModal without converting to PNG.
 */
export async function buildSharePreviewDom(
  app: App,
  opts: ShareExportOptions,
  renderComp: Component
): Promise<{ cardEl: HTMLElement; blockEls: HTMLElement[] }> {
  const { cardEl, bodyEl } = buildCardShell(opts);
  const sheetEl = cardEl.firstElementChild as HTMLElement;
  appendCardHeader(sheetEl, opts);
  const blockEls = await renderBlocksForExport(app, opts, bodyEl, renderComp);
  appendCardFooter(sheetEl, opts, 0, 1);

  await inlineImagesInContainer(app, cardEl, opts.sourcePath);
  return {
    cardEl,
    blockEls,
  };
}

function resolveOpaqueBackground(cardEl: HTMLElement, theme: ShareExportTheme): string {
  const fallbackByTheme: Record<ShareExportTheme, string> = {
    obsidian: document.body.classList.contains("theme-dark") ? "#181a1f" : "#ffffff",
    paper: "#fcfcfa",
    warm: "#f7f1e5",
    dark: "#161922",
    frame: "#eef2f9",
  };
  const bg = getComputedStyle(cardEl).backgroundColor;
  if (!bg || bg === "transparent" || bg === "rgba(0, 0, 0, 0)") {
    return fallbackByTheme[theme];
  }
  return bg;
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<{ blob: Blob; arrayBuffer: ArrayBuffer }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error("Canvas 导出 PNG 失败"));
        return;
      }
      const arrayBuffer = await blob.arrayBuffer();
      resolve({ blob, arrayBuffer });
    }, "image/png");
  });
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crcVal = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crcVal, false);
  return chunk;
}

/**
 * Vertically stitches multiple RGBA slices into a single standard PNG binary
 * via streaming zlib deflate to keep memory low even on ultra-tall articles.
 */
export async function encodeStitchedRgbaToPng(
  slices: ReadonlyArray<{ width: number; height: number; rgba: Uint8Array }>
): Promise<{ width: number; height: number; png: Uint8Array }> {
  if (slices.length === 0) {
    throw new Error("没有可拼接的图片切片");
  }
  const width = slices[0].width;
  const totalHeight = slices.reduce((sum, s) => sum + s.height, 0);
  if (width <= 0 || totalHeight <= 0) {
    throw new Error("无效的图片尺寸");
  }

  const deflated = await new Promise<Uint8Array>((resolve, reject) => {
    const deflate = createDeflate({ level: 6 });
    const chunks: Uint8Array[] = [];
    deflate.on("data", (c: Uint8Array) => chunks.push(c));
    deflate.on("error", reject);
    deflate.on("end", () => {
      const total = chunks.reduce((n, c) => n + c.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        out.set(c, offset);
        offset += c.length;
      }
      resolve(out);
    });

    (async () => {
      const rowStride = width * 4;
      const scanlineLen = 1 + rowStride;
      const batchRows = 64;
      const batchBuf = new Uint8Array(scanlineLen * batchRows);

      for (const slice of slices) {
        let row = 0;
        while (row < slice.height) {
          const take = Math.min(batchRows, slice.height - row);
          const byteCount = take * scanlineLen;
          for (let r = 0; r < take; r++) {
            const dstOff = r * scanlineLen;
            batchBuf[dstOff] = 0; // PNG filter type 0 (None)
            const srcRow = row + r;
            const srcOff = srcRow * slice.width * 4;
            const copyBytes = Math.min(rowStride, slice.width * 4);
            batchBuf.set(slice.rgba.subarray(srcOff, srcOff + copyBytes), dstOff + 1);
          }
          const view = batchBuf.subarray(0, byteCount);
          const ok = deflate.write(Buffer.from(view));
          if (!ok) {
            await new Promise<void>((res) => deflate.once("drain", res));
          }
          row += take;
        }
      }
      deflate.end();
    })().catch(reject);
  });

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, totalHeight, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  const ihdrChunk = makePngChunk("IHDR", ihdrData);
  const idatChunk = makePngChunk("IDAT", deflated);
  const iendChunk = makePngChunk("IEND", new Uint8Array(0));

  const png = new Uint8Array(
    signature.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  );
  let pos = 0;
  for (const part of [signature, ihdrChunk, idatChunk, iendChunk]) {
    png.set(part, pos);
    pos += part.length;
  }

  return { width, height: totalHeight, png };
}

async function stitchSlicesToSinglePage(
  slices: ReadonlyArray<{ width: number; height: number; rgba: Uint8Array }>,
  singleCanvas?: HTMLCanvasElement
): Promise<ExportedImagePage> {
  if (slices.length === 1 && singleCanvas) {
    const { blob, arrayBuffer } = await canvasToPng(singleCanvas);
    return {
      index: 0,
      total: 1,
      width: singleCanvas.width,
      height: singleCanvas.height,
      blob,
      arrayBuffer,
    };
  }
  const { width, height, png } = await encodeStitchedRgbaToPng(slices);
  const arrayBuffer = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], { type: "image/png" });
  return {
    index: 0,
    total: 1,
    width,
    height,
    blob,
    arrayBuffer,
  };
}

/**
 * Renders the full Markdown note or aligned bilingual blocks offscreen in Obsidian's live styling,
 * inlines local/remote images, paginates safely at block boundaries, and captures crisp PNG pages.
 */
export async function exportArticleToImages(
  app: App,
  opts: ShareExportOptions
): Promise<ExportedImagePage[]> {
  const renderComp = new Component();
  renderComp.load();

  const stage = document.createElement("div");
  stage.className = "vp-share-offscreen-stage";
  document.body.appendChild(stage);

  try {
    opts.onProgress?.("正在按 Obsidian 排版渲染全文内容…");
    const { cardEl, bodyEl } = buildCardShell(opts);
    stage.appendChild(cardEl);

    const blockEls = await renderBlocksForExport(app, opts, bodyEl, renderComp);

    opts.onProgress?.("正在内联本地与外链图片资源…");
    await inlineImagesInContainer(app, cardEl, opts.sourcePath);

    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    if (cardEl.querySelector(".mermaid svg")) {
      await new Promise<void>((r) => window.setTimeout(r, 160));
    }

    const heights = blockEls.map((el) => Math.max(12, Math.ceil(el.getBoundingClientRect().height)));
    const isSingleLong = opts.pagination === "single-long";
    const safeBudgetSlice = Math.max(
      1400,
      Math.floor((isSingleLong ? 11000 : MAX_CANVAS_SCALED_HEIGHT) / Math.max(1, opts.scale)) -
        CHROME_OVERHEAD_PX
    );
    const pagedBudget = Math.max(900, Math.round(opts.widthPx * 1.85) - CHROME_OVERHEAD_PX);
    const maxContentHeight = opts.pagination === "paged" ? pagedBudget : safeBudgetSlice;

    const groups = partitionBlocksByHeight(heights, maxContentHeight, 10);
    if (groups.length === 0) {
      groups.push([]);
    }

    const pages: ExportedImagePage[] = [];
    const total = groups.length;
    const rgbaSlices: Array<{ width: number; height: number; rgba: Uint8Array }> = [];
    let soleCanvas: HTMLCanvasElement | undefined;

    for (let p = 0; p < total; p++) {
      opts.onProgress?.(
        isSingleLong
          ? total > 1
            ? `正在无缝渲染长图切片 ${p + 1} / ${total}…`
            : "正在生成高清完整长图…"
          : `正在生成高清图片第 ${p + 1} / ${total} 张…`
      );
      const pageShell = buildCardShell(opts);
      if (isSingleLong && total > 1) {
        if (p === 0) pageShell.cardEl.addClass("is-stitch-top");
        else if (p === total - 1) pageShell.cardEl.addClass("is-stitch-bottom");
        else pageShell.cardEl.addClass("is-stitch-mid");
      }

      stage.replaceChildren(pageShell.cardEl);
      const sheetEl = pageShell.cardEl.firstElementChild as HTMLElement;

      if (p === 0) {
        appendCardHeader(sheetEl, opts);
      } else if (!isSingleLong && opts.contentMode === "bilingual-split") {
        const colHead = document.createElement("div");
        colHead.className = "vp-share-bi-col-head vp-share-bi-col-head-cont";
        colHead.createDiv({ text: "原文 · Original" });
        colHead.createDiv({ text: "中文译文 · Translation" });
        sheetEl.insertBefore(colHead, sheetEl.firstChild);
      }

      for (const idx of groups[p]) {
        const blockNode = blockEls[idx];
        if (blockNode) pageShell.bodyEl.appendChild(blockNode);
      }

      if (isSingleLong) {
        if (p === total - 1) {
          appendCardFooter(sheetEl, opts, 0, 1);
        }
      } else {
        appendCardFooter(sheetEl, opts, p, total);
      }
      await new Promise<void>((r) => requestAnimationFrame(() => r()));

      const bgColor = resolveOpaqueBackground(pageShell.cardEl, opts.theme);
      const canvas = await domToCanvas(pageShell.cardEl, {
        scale: opts.scale,
        backgroundColor: bgColor,
        font: false,
        features: {
          removeControlCharacter: true,
        },
        fetchFn: async (url: string) => {
          if (url.startsWith("data:")) return url;
          if (/^https?:\/\//i.test(url)) {
            try {
              const resp = await requestUrl({ url, method: "GET", throw: false });
              if (resp.status >= 200 && resp.status < 300 && resp.arrayBuffer?.byteLength) {
                const ct = resp.headers?.["content-type"] ?? resp.headers?.["Content-Type"];
                return arrayBufferToDataUrl(resp.arrayBuffer, inferMimeFromNameOrHeader(url, ct));
              }
            } catch {
              return false;
            }
          }
          return false;
        },
      });

      if (isSingleLong) {
        if (total === 1) {
          soleCanvas = canvas;
          rgbaSlices.push({ width: canvas.width, height: canvas.height, rgba: new Uint8Array(0) });
        } else {
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("无法读取长图切片像素");
          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          rgbaSlices.push({
            width: canvas.width,
            height: canvas.height,
            rgba: new Uint8Array(
              imgData.data.buffer,
              imgData.data.byteOffset,
              imgData.data.byteLength
            ),
          });
          // Free GPU canvas memory immediately once pixel buffer is extracted
          canvas.width = 0;
          canvas.height = 0;
        }
      } else {
        const { blob, arrayBuffer } = await canvasToPng(canvas);
        pages.push({
          index: p,
          total,
          width: canvas.width,
          height: canvas.height,
          blob,
          arrayBuffer,
        });
      }
    }

    if (isSingleLong) {
      if (total > 1) opts.onProgress?.("正在无损拼接为单张高清长图…");
      return [await stitchSlicesToSinglePage(rgbaSlices, soleCanvas)];
    }

    return pages;
  } finally {
    stage.remove();
    renderComp.unload();
  }
}

export async function saveImagesToVault(
  app: App,
  pages: ExportedImagePage[],
  baseTitle: string
): Promise<TFile[]> {
  await ensureFolderExists(app, SHARE_IMAGE_FOLDER);
  const dateStr = new Date().toISOString().slice(0, 10);
  const safeBase = sanitizeFileName(baseTitle) || "note";
  const created: TFile[] = [];

  for (let i = 0; i < pages.length; i++) {
    const suffix = pages.length > 1 ? `-${String(i + 1).padStart(2, "0")}` : "";
    const desired = normalizePath(`${SHARE_IMAGE_FOLDER}/${dateStr}-${safeBase}${suffix}.png`);
    const targetPath = await getUniqueFilePath(app, desired);
    const file = await app.vault.createBinary(targetPath, pages[i].arrayBuffer);
    created.push(file);
  }
  return created;
}

export async function copyImageBlobToClipboard(blob: Blob): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("当前环境不支持图片剪贴板写入，请使用「保存到 Vault」或「下载 PNG」");
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

export function downloadImagePages(pages: ExportedImagePage[], baseTitle: string): void {
  const safeBase = sanitizeFileName(baseTitle) || "note";
  for (let i = 0; i < pages.length; i++) {
    const suffix = pages.length > 1 ? `-${String(i + 1).padStart(2, "0")}` : "";
    const url = URL.createObjectURL(pages[i].blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeBase}${suffix}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
