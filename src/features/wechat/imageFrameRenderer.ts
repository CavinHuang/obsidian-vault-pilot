import { App, TFile } from "obsidian";
import { WeChatImageFrameConfig } from "../../settings/types";

export const IMAGE_BG_GRADIENTS: { id: string; label: string; colors: [string, string] }[] = [
  { id: "g1", label: "薄荷翡翠", colors: ["#14b8a6", "#22c55e"] },
  { id: "g2", label: "日落橙桃", colors: ["#f59e0b", "#fb7185"] },
  { id: "g3", label: "极光紫粉", colors: ["#f97316", "#c026d3"] },
  { id: "g4", label: "晴空蔚蓝", colors: ["#38bdf8", "#6366f1"] },
  { id: "g5", label: "暮色梅红", colors: ["#be185d", "#6d28d9"] },
  { id: "g6", label: "暖阳金橘", colors: ["#facc15", "#f97316"] },
  { id: "g7", label: "深海青靛", colors: ["#0f766e", "#2563eb"] },
  { id: "g8", label: "草莓珊瑚", colors: ["#f43f5e", "#ec4899"] },
  { id: "g9", label: "薰衣草蓝", colors: ["#818cf8", "#a855f7"] },
  { id: "g10", label: "琥珀森林", colors: ["#10b981", "#059669"] },
  { id: "g11", label: "浅樱奶油", colors: ["#fbcfe8", "#fde68a"] },
  { id: "g12", label: "清晨薄雾", colors: ["#e2e8f0", "#cbd5e1"] },
  { id: "g13", label: "焦糖赤陶", colors: ["#b45309", "#dc2626"] },
  { id: "g14", label: "冰川天青", colors: ["#06b6d4", "#3b82f6"] },
  { id: "g15", label: "星夜紫罗兰", colors: ["#312e81", "#9333ea"] },
];

export const IMAGE_BG_SOLIDS: string[] = [
  "#f1f5f9",
  "#ffffff",
  "#e2e8f0",
  "#fef3c7",
  "#fce7f3",
  "#dcfce7",
  "#dbeafe",
  "#ede9fe",
  "#ffedd5",
  "#fae8ff",
  "#0f172a",
  "#1e293b",
  "#334155",
  "#14b8a6",
  "#6366f1",
];

export const IMAGE_BG_DIRECTIONS: { id: string; symbol: string; angleDeg: number }[] = [
  { id: "to top", symbol: "↑", angleDeg: 0 },
  { id: "to top right", symbol: "↗", angleDeg: 45 },
  { id: "to right", symbol: "→", angleDeg: 90 },
  { id: "to bottom right", symbol: "↘", angleDeg: 135 },
  { id: "to bottom", symbol: "↓", angleDeg: 180 },
  { id: "to bottom left", symbol: "↙", angleDeg: 225 },
  { id: "to left", symbol: "←", angleDeg: 270 },
  { id: "to top left", symbol: "↖", angleDeg: 315 },
];

export const DEFAULT_IMAGE_FRAME_CONFIG: WeChatImageFrameConfig = {
  backgroundMode: "gradient",
  gradient: "linear-gradient(135deg, #f59e0b 0%, #c026d3 100%)",
  solidColor: "#f1f5f9",
  direction: "to bottom right",
  padding: 56,
  backgroundRadius: 0,
  borderStyle: "macos",
  borderRadius: 12,
  showShadow: true,
  watermark: {
    text: "VaultPilot",
    font: "sans-serif",
    size: 13,
    color: "rgba(255,255,255,0.88)",
    position: "bottom-right",
    opacity: 0.88,
  },
};

export function resolveGradientCss(cfg: WeChatImageFrameConfig): string {
  if (cfg.backgroundMode === "solid") return cfg.solidColor || "#f1f5f9";
  const dir = IMAGE_BG_DIRECTIONS.find((d) => d.id === cfg.direction)?.id || "to bottom right";
  const raw = cfg.gradient || DEFAULT_IMAGE_FRAME_CONFIG.gradient;
  if (/linear-gradient\(/i.test(raw)) {
    return raw.replace(/linear-gradient\(\s*([^,]+),/i, `linear-gradient(${dir},`);
  }
  return raw;
}

function escapeAttr(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Builds clean inline-styled HTML preview matching NoteToMP image frame (ScreenShot03.png). */
export function buildFramedImagePreviewHtml(
  imgSrc: string,
  alt: string,
  cfg: WeChatImageFrameConfig
): string {
  const bg = resolveGradientCss(cfg);
  const pad = Math.max(0, Math.round(cfg.padding || 0));
  const outerRadius = Math.max(0, Math.round(cfg.backgroundRadius || 0));
  const innerRadius = Math.max(0, Math.round(cfg.borderRadius || 0));
  const shadow = cfg.showShadow
    ? "0 18px 42px rgba(15, 23, 42, 0.28)"
    : "none";

  let borderCss = "none";
  if (cfg.borderStyle === "light") borderCss = "4px solid rgba(255, 255, 255, 0.92)";
  else if (cfg.borderStyle === "dark") borderCss = "4px solid rgba(15, 23, 42, 0.92)";

  const macHeader =
    cfg.borderStyle === "macos"
      ? `<div style="display:flex;align-items:center;gap:6px;padding:10px 14px;background:#ffffff;border-radius:${innerRadius}px ${innerRadius}px 0 0;border-bottom:1px solid #f1f5f9;">
          <span style="width:10px;height:10px;border-radius:50%;background:#ff5f56;display:inline-block;"></span>
          <span style="width:10px;height:10px;border-radius:50%;background:#ffbd2e;display:inline-block;"></span>
          <span style="width:10px;height:10px;border-radius:50%;background:#27c93f;display:inline-block;"></span>
        </div>`
      : "";

  const imgRadiusCss =
    cfg.borderStyle === "macos" ? `0 0 ${innerRadius}px ${innerRadius}px` : `${innerRadius}px`;

  const wm = cfg.watermark;
  let wmHtml = "";
  if (wm?.text?.trim()) {
    let posCss = "right:12px;bottom:8px;";
    if (wm.position === "bottom-left") posCss = "left:12px;bottom:8px;";
    else if (wm.position === "top-right") posCss = "right:12px;top:8px;";
    else if (wm.position === "top-left") posCss = "left:12px;top:8px;";
    else if (wm.position === "center") posCss = "left:50%;top:50%;transform:translate(-50%,-50%);";
    wmHtml = `<div style="position:absolute;${posCss}font-size:${Math.max(10, wm.size || 13)}px;font-family:${escapeAttr(
      wm.font || "sans-serif"
    )};color:${escapeAttr(wm.color || "rgba(255,255,255,0.88)")};opacity:${Math.min(
      1,
      Math.max(0.1, wm.opacity ?? 0.88)
    )};font-weight:600;pointer-events:none;text-shadow:0 1px 3px rgba(0,0,0,0.3);">${escapeAttr(
      wm.text.trim()
    )}</div>`;
  }

  return `<div style="position:relative;margin:16px auto;padding:${pad}px;background:${escapeAttr(
    bg
  )};border-radius:${outerRadius}px;box-sizing:border-box;overflow:hidden;">
    <div style="border-radius:${innerRadius}px;box-shadow:${shadow};border:${borderCss};overflow:hidden;background:#ffffff;">
      ${macHeader}
      <img src="${escapeAttr(imgSrc)}" alt="${escapeAttr(
        alt
      )}" style="display:block;width:100%;height:auto;margin:0;border-radius:${imgRadiusCss};" />
    </div>
    ${wmHtml}
  </div>`;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function extractGradientStops(raw: string): string[] {
  const matches = raw.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)/g);
  if (matches && matches.length >= 2) return [matches[0], matches[matches.length - 1]];
  return ["#f59e0b", "#c026d3"];
}

/** Composites image + gradient/solid background + border/macOS bar + shadow + text watermark into PNG bytes. */
export async function renderFramedImageToBytes(
  sourceBytes: ArrayBuffer,
  sourceMime: string,
  cfg: WeChatImageFrameConfig
): Promise<{ bytes: ArrayBuffer; mime: string; filenameSuffix: string } | null> {
  if (typeof document === "undefined") return null;
  const blobUrl = URL.createObjectURL(new Blob([sourceBytes], { type: sourceMime || "image/png" }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error("image load failed"));
      im.src = blobUrl;
    });

    const imgW = img.naturalWidth || img.width || 800;
    const imgH = img.naturalHeight || img.height || 450;
    const pad = Math.max(0, Math.round(cfg.padding || 0));
    const macBarH = cfg.borderStyle === "macos" ? 36 : 0;
    const frameBorder = cfg.borderStyle === "light" || cfg.borderStyle === "dark" ? 6 : 0;
    const totalW = imgW + (pad + frameBorder) * 2;
    const totalH = imgH + macBarH + (pad + frameBorder) * 2;

    const canvas = document.createElement("canvas");
    canvas.width = totalW;
    canvas.height = totalH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    // 1. Outer background
    drawRoundedRectPath(ctx, 0, 0, totalW, totalH, cfg.backgroundRadius || 0);
    ctx.clip();
    if (cfg.backgroundMode === "solid") {
      ctx.fillStyle = cfg.solidColor || "#f1f5f9";
      ctx.fillRect(0, 0, totalW, totalH);
    } else {
      const [c1, c2] = extractGradientStops(cfg.gradient || "");
      const dir = IMAGE_BG_DIRECTIONS.find((d) => d.id === cfg.direction)?.angleDeg ?? 135;
      const rad = ((dir - 90) * Math.PI) / 180;
      const dx = Math.cos(rad) * (totalW / 2);
      const dy = Math.sin(rad) * (totalH / 2);
      const grad = ctx.createLinearGradient(
        totalW / 2 - dx,
        totalH / 2 - dy,
        totalW / 2 + dx,
        totalH / 2 + dy
      );
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, totalW, totalH);
    }

    // 2. Card Shadow & Border
    const cardX = pad;
    const cardY = pad;
    const cardW = imgW + frameBorder * 2;
    const cardH = imgH + macBarH + frameBorder * 2;
    ctx.save();
    if (cfg.showShadow) {
      ctx.shadowColor = "rgba(15, 23, 42, 0.32)";
      ctx.shadowBlur = 36;
      ctx.shadowOffsetY = 14;
    }
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, cfg.borderRadius || 0);
    ctx.fillStyle =
      cfg.borderStyle === "dark" ? "#0f172a" : "#ffffff";
    ctx.fill();
    ctx.restore();

    // 3. Clipped inner window chrome + image
    ctx.save();
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, cfg.borderRadius || 0);
    ctx.clip();

    if (cfg.borderStyle === "macos") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cardX, cardY, cardW, macBarH);
      const dots = ["#ff5f56", "#ffbd2e", "#27c93f"];
      for (let i = 0; i < dots.length; i++) {
        ctx.beginPath();
        ctx.arc(cardX + 18 + i * 18, cardY + macBarH / 2, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = dots[i];
        ctx.fill();
      }
    }

    ctx.drawImage(img, cardX + frameBorder, cardY + frameBorder + macBarH, imgW, imgH);
    ctx.restore();

    // 4. Watermark text
    const wm = cfg.watermark;
    if (wm?.text?.trim()) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, Math.max(0.1, wm.opacity ?? 0.88));
      const fontSize = Math.max(12, Math.round((wm.size || 13) * (totalW / 600)));
      ctx.font = `600 ${fontSize}px ${wm.font || "sans-serif"}`;
      ctx.fillStyle = wm.color || "rgba(255,255,255,0.88)";
      ctx.shadowColor = "rgba(0,0,0,0.35)";
      ctx.shadowBlur = 4;
      const txt = wm.text.trim();
      const metrics = ctx.measureText(txt);
      let wx = totalW - metrics.width - 18;
      let wy = totalH - 16;
      if (wm.position === "bottom-left") {
        wx = 18;
      } else if (wm.position === "top-right") {
        wy = fontSize + 14;
      } else if (wm.position === "top-left") {
        wx = 18;
        wy = fontSize + 14;
      } else if (wm.position === "center") {
        wx = (totalW - metrics.width) / 2;
        wy = totalH / 2;
      }
      ctx.fillText(txt, wx, wy);
      ctx.restore();
    }

    const outBlob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!outBlob) return null;
    return {
      bytes: await outBlob.arrayBuffer(),
      mime: "image/png",
      filenameSuffix: "-framed.png",
    };
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/** Applies vault PNG watermark image overlay at bottom-right when configured. */
export async function applyVaultImageWatermark(
  app: App,
  sourceBytes: ArrayBuffer,
  sourceMime: string,
  watermarkPathOrName: string
): Promise<ArrayBuffer> {
  const clean = watermarkPathOrName.trim();
  if (!clean || typeof document === "undefined") return sourceBytes;
  const wmFile =
    app.metadataCache.getFirstLinkpathDest(clean, "") ?? app.vault.getAbstractFileByPath(clean);
  if (!(wmFile instanceof TFile)) return sourceBytes;

  const wmBytes = await app.vault.readBinary(wmFile);
  const srcUrl = URL.createObjectURL(new Blob([sourceBytes], { type: sourceMime || "image/png" }));
  const wmUrl = URL.createObjectURL(new Blob([wmBytes], { type: "image/png" }));
  try {
    const loadImg = (u: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error("img failed"));
        im.src = u;
      });
    const [baseImg, wmImg] = await Promise.all([loadImg(srcUrl), loadImg(wmUrl)]);
    const w = baseImg.naturalWidth || baseImg.width;
    const h = baseImg.naturalHeight || baseImg.height;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return sourceBytes;
    ctx.drawImage(baseImg, 0, 0, w, h);

    const maxWmW = Math.min(wmImg.naturalWidth || 160, Math.round(w * 0.28));
    const scale = maxWmW / Math.max(1, wmImg.naturalWidth || maxWmW);
    const drawW = Math.round((wmImg.naturalWidth || maxWmW) * scale);
    const drawH = Math.round((wmImg.naturalHeight || 48) * scale);
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.drawImage(wmImg, w - drawW - 18, h - drawH - 16, drawW, drawH);
    ctx.restore();

    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, sourceMime || "image/png"));
    return out ? await out.arrayBuffer() : sourceBytes;
  } finally {
    URL.revokeObjectURL(srcUrl);
    URL.revokeObjectURL(wmUrl);
  }
}
