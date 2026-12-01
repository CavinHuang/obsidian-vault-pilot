import { WeChatHeadingStyle, WeChatOptions, WeChatThemeId } from "../settings/types";

export interface WeChatThemeTokens {
  label: string;
  subtitle: string;
  accent: string;
  accentBright: string;
  accentSoft: string;
  paperBg: string;
  text: string;
  muted: string;
  codeBg: string;
  codeText: string;
  border: string;
  h1Color: string;
  accountName: string;
  footerBrand: string;
  footerSub: string;
}

export interface WeChatFormatInputOptions extends Partial<WeChatOptions> {
  fontSizePx?: number;
  relaxedLineHeight?: boolean;
  imageFrame?: boolean;
}

export interface WeChatFormatResult {
  html: string;
  plainWordCount: number;
  readMinutes: number;
  imageCount: number;
  footnoteCount: number;
}

export const WECHAT_THEME_ORDER: WeChatThemeId[] = [
  "mason-green",
  "editorial-warm",
  "minimal-magazine",
  "cobalt-tech",
  "mist-bamboo",
];

export const WECHAT_THEMES: Record<WeChatThemeId, WeChatThemeTokens> = {
  "mason-green": {
    label: "Mason 极客绿",
    subtitle: "极客深绿 · 工程干货",
    accent: "#16a34a",
    accentBright: "#22e67d",
    accentSoft: "#f0fdf4",
    paperBg: "#ffffff",
    text: "#18221d",
    muted: "#5b6d64",
    codeBg: "#0b0f0e",
    codeText: "#e6f4ee",
    border: "#dce7e1",
    h1Color: "#0b0f0e",
    accountName: "Mason Builds",
    footerBrand: "Mason Builds · Build AI. Ship Real Things.",
    footerSub: "工程实战 · AI Agent · 独立产品构建手记",
  },
  "editorial-warm": {
    label: "暖纸人文",
    subtitle: "暖纸陶土 · 深度阅读",
    accent: "#c2410c",
    accentBright: "#ea580c",
    accentSoft: "#fff7ed",
    paperBg: "#fbf8f3",
    text: "#2c2520",
    muted: "#7c7067",
    codeBg: "#1e1a17",
    codeText: "#f5efe6",
    border: "#e8dfd5",
    h1Color: "#1c1613",
    accountName: "Mason Builds",
    footerBrand: "阅读与思考沉淀 · Warm Editorial",
    footerSub: "保持独立思考，记录长期复利",
  },
  "minimal-magazine": {
    label: "极简杂志",
    subtitle: "瑞士单色 · 清晰留白",
    accent: "#18181b",
    accentBright: "#3f3f46",
    accentSoft: "#f4f4f5",
    paperBg: "#ffffff",
    text: "#27272a",
    muted: "#71717a",
    codeBg: "#141417",
    codeText: "#f4f4f5",
    border: "#e4e4e7",
    h1Color: "#09090b",
    accountName: "Mason Builds",
    footerBrand: "MINIMAL MAGAZINE · 极简专栏",
    footerSub: "克制排版 · 信息密度与留白的平衡",
  },
  "cobalt-tech": {
    label: "深海科技",
    subtitle: "克制钴蓝 · 架构解析",
    accent: "#1d4ed8",
    accentBright: "#3b82f6",
    accentSoft: "#eff6ff",
    paperBg: "#ffffff",
    text: "#1e293b",
    muted: "#64748b",
    codeBg: "#0f172a",
    codeText: "#e2e8f0",
    border: "#dbe4f0",
    h1Color: "#0f172a",
    accountName: "Mason Builds",
    footerBrand: "Deep Tech & Systems · 技术深潜",
    footerSub: "架构拆解 · 工程规范 · 性能实测",
  },
  "mist-bamboo": {
    label: "竹影清新",
    subtitle: "青竹微雾 · 柔和舒展",
    accent: "#2d6a4f",
    accentBright: "#52b788",
    accentSoft: "#edf6f0",
    paperBg: "#fcfdfb",
    text: "#1f3028",
    muted: "#5f756a",
    codeBg: "#13221c",
    codeText: "#e3f2ea",
    border: "#d6e6dc",
    h1Color: "#12261e",
    accountName: "Mason Builds",
    footerBrand: "竹影清风 · 知识花园笔记",
    footerSub: "温和清晰的长文阅读体验",
  },
};

interface CalloutStyle {
  badge: string;
  border: string;
  bg: string;
  titleColor: string;
}

const CALLOUT_STYLES: Record<string, CalloutStyle> = {
  note: {
    badge: "NOTE",
    border: "#2563eb",
    bg: "#eff6ff",
    titleColor: "#1d4ed8",
  },
  info: {
    badge: "INFO",
    border: "#0284c7",
    bg: "#f0f9ff",
    titleColor: "#0369a1",
  },
  tip: {
    badge: "TIP",
    border: "#16a34a",
    bg: "#f0fdf4",
    titleColor: "#15803d",
  },
  important: {
    badge: "IMPORTANT",
    border: "#7c3aed",
    bg: "#f5f3ff",
    titleColor: "#6d28d9",
  },
  warning: {
    badge: "WARNING",
    border: "#d97706",
    bg: "#fffbeb",
    titleColor: "#b45309",
  },
  caution: {
    badge: "CAUTION",
    border: "#dc2626",
    bg: "#fef2f2",
    titleColor: "#b91c1c",
  },
  quote: {
    badge: "QUOTE",
    border: "#64748b",
    bg: "#f8fafc",
    titleColor: "#334155",
  },
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function countPlainWords(body: string): number {
  const cleaned = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]+`/g, " ")
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/!?\[\[[^\]]+\]\]/g, " ")
    .replace(/[#>*_\-|~]/g, " ");
  const cjk = (cleaned.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  const en = (cleaned.match(/[a-zA-Z0-9_]+/g) ?? []).length;
  return cjk + en;
}

interface RenderContext {
  theme: WeChatThemeTokens;
  linkFootnotes: boolean;
  imageFrame: boolean;
  footnotes: { index: number; label: string; url: string }[];
  footnoteMap: Map<string, number>;
  imageCount: number;
}

function registerFootnote(ctx: RenderContext, label: string, url: string): number {
  const existing = ctx.footnoteMap.get(url);
  if (existing !== undefined) return existing;
  const index = ctx.footnotes.length + 1;
  ctx.footnoteMap.set(url, index);
  ctx.footnotes.push({ index, label, url });
  return index;
}

function renderImageCard(
  src: string,
  caption: string,
  isLocalEmbed: boolean,
  ctx: RenderContext
): string {
  ctx.imageCount += 1;
  const t = ctx.theme;
  const capHtml = caption
    ? `<figcaption style="margin-top:8px;text-align:center;font-size:12.5px;color:${t.muted};line-height:1.5;">${escapeHtml(
        caption
      )}</figcaption>`
    : "";

  const frameStyle = ctx.imageFrame
    ? `padding:8px;background:#ffffff;border:1px solid ${t.border};border-radius:10px;box-shadow:0 6px 20px -12px rgba(0,0,0,0.22);`
    : `border-radius:8px;overflow:hidden;`;

  if (isLocalEmbed) {
    return (
      `<figure style="margin:18px 0;text-align:center;">` +
      `<div style="${frameStyle}padding:18px 14px;background:${t.accentSoft};border:1px dashed ${t.accent};color:${t.accent};font-size:13px;font-weight:600;">` +
      `[本地配图：${escapeHtml(src)}]` +
      `</div>${capHtml}</figure>`
    );
  }

  return (
    `<figure style="margin:18px 0;text-align:center;">` +
    `<div style="${frameStyle}">` +
    `<img src="${escapeHtml(src)}" alt="${escapeHtml(
      caption || "article-image"
    )}" style="display:block;max-width:100%;height:auto;margin:0 auto;border-radius:6px;" />` +
    `</div>${capHtml}</figure>`
  );
}

function renderInline(raw: string, ctx: RenderContext): string {
  const t = ctx.theme;
  let s = escapeHtml(raw);
  // Strip Obsidian comments %%...%%
  s = s.replace(/%%[\s\S]*?%%/g, "");

  // Inline Markdown images ![alt](url)
  s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, url) => {
    ctx.imageCount += 1;
    const frameCss = ctx.imageFrame
      ? `padding:5px;background:#ffffff;border:1px solid ${t.border};border-radius:8px;`
      : `border-radius:6px;`;
    return `<img src="${url}" alt="${alt}" style="display:block;max-width:100%;height:auto;margin:10px auto;${frameCss}" />`;
  });

  // Obsidian image embeds ![[file|caption]] or ![[file]]
  s = s.replace(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, name, alias) => {
    ctx.imageCount += 1;
    const label = alias ? `${name} (${alias})` : name;
    const frameCss = ctx.imageFrame
      ? `padding:6px 10px;background:#ffffff;border:1px solid ${t.border};border-radius:8px;box-shadow:0 4px 12px -8px rgba(0,0,0,0.18);`
      : `padding:2px 8px;border-radius:4px;background:${t.accentSoft};`;
    return `<span style="display:inline-block;${frameCss}color:${t.accent};font-size:13px;font-weight:600;">[本地配图：${label}]</span>`;
  });

  // WikiLinks [[target|alias]] or [[target]]
  s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
  s = s.replace(/\[\[([^\]]+)\]\]/g, "$1");

  // Inline code
  s = s.replace(
    /`([^`]+)`/g,
    `<code style="font-family:Menlo,Consolas,Monaco,monospace;font-size:13.5px;padding:2px 6px;border-radius:4px;background:${t.accentSoft};color:${t.accent};border:1px solid ${t.border};">$1</code>`
  );

  // Bold + italic + strikethrough
  s = s.replace(
    /\*\*([^*]+)\*\*/g,
    `<strong style="font-weight:700;color:${t.h1Color};">$1</strong>`
  );
  s = s.replace(/\*([^*]+)\*/g, `<em style="font-style:italic;">$1</em>`);
  s = s.replace(/~~([^~]+)~~/g, `<del style="color:${t.muted};">$1</del>`);

  // Highlight ==text==
  s = s.replace(
    /==([^=]+)==/g,
    `<mark style="background:${t.accentSoft};color:${t.h1Color};padding:1px 5px;border-radius:3px;">$1</mark>`
  );

  // External Markdown links [text](https://...)
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, (_, label, url) => {
    if (ctx.linkFootnotes) {
      const idx = registerFootnote(ctx, label, url);
      return `<span style="color:${t.accent};border-bottom:1px solid ${t.accent};">${label}</span><sup style="color:${t.accent};font-size:11px;font-weight:700;margin-left:1px;">[${idx}]</sup>`;
    }
    return `<span style="color:${t.accent};border-bottom:1px solid ${t.accent};">${label}</span>`;
  });

  return s;
}

function renderHeading(
  level: number,
  contentHtml: string,
  h2Counter: number,
  style: WeChatHeadingStyle,
  t: WeChatThemeTokens
): string {
  if (level === 1) {
    return (
      `<h1 style="margin:26px 0 16px;font-size:22px;font-weight:800;line-height:1.35;color:${t.h1Color};padding-bottom:10px;border-bottom:2px solid ${t.accent};">` +
      `${contentHtml}</h1>`
    );
  }

  if (level === 2) {
    if (style === "center") {
      return (
        `<section style="margin:30px 0 16px;text-align:center;">` +
        `<h2 style="margin:0 0 8px;font-size:18px;font-weight:800;line-height:1.4;color:${t.h1Color};letter-spacing:0.02em;">${contentHtml}</h2>` +
        `<div style="width:36px;height:3px;background:${t.accent};border-radius:999px;margin:0 auto;"></div>` +
        `</section>`
      );
    }
    if (style === "numbered") {
      const num = String(h2Counter).padStart(2, "0");
      return (
        `<h2 style="margin:28px 0 14px;font-size:18px;font-weight:800;line-height:1.4;color:${t.h1Color};display:flex;align-items:center;gap:8px;">` +
        `<span style="display:inline-block;padding:2px 7px;border-radius:6px;background:${t.accentSoft};color:${t.accent};border:1px solid ${t.border};font-family:Menlo,Consolas,monospace;font-size:12px;font-weight:800;line-height:1.3;">${num}</span>` +
        `<span>${contentHtml}</span></h2>`
      );
    }
    if (style === "clean") {
      return (
        `<h2 style="margin:28px 0 12px;font-size:18.5px;font-weight:800;line-height:1.4;color:${t.h1Color};padding-bottom:6px;border-bottom:1px solid ${t.border};">` +
        `${contentHtml}</h2>`
      );
    }
    // default "bar"
    return (
      `<h2 style="margin:28px 0 13px;font-size:18px;font-weight:800;line-height:1.4;color:${t.h1Color};padding-left:11px;border-left:3.5px solid ${t.accent};">` +
      `${contentHtml}</h2>`
    );
  }

  if (level === 3) {
    return (
      `<h3 style="margin:22px 0 9px;font-size:16px;font-weight:700;line-height:1.45;color:${t.h1Color};">` +
      `${contentHtml}</h3>`
    );
  }

  return (
    `<h4 style="margin:18px 0 6px;font-size:15px;font-weight:700;line-height:1.5;color:${t.muted};">` +
    `${contentHtml}</h4>`
  );
}

export function formatMarkdownForWeChatDetailed(
  markdown: string,
  themeId: WeChatThemeId,
  options: WeChatFormatInputOptions = {}
): WeChatFormatResult {
  const t = WECHAT_THEMES[themeId] ?? WECHAT_THEMES["mason-green"];
  const headingStyle: WeChatHeadingStyle = options.headingStyle ?? "bar";
  const linkFootnotes = options.linkFootnotes ?? true;
  const macCodeBlock = options.macCodeBlock ?? true;
  const showFooterCard = options.showFooterCard ?? true;
  const fontSizePx = options.fontSizePx ?? 15.5;
  const lineHeight = options.relaxedLineHeight ? 1.94 : 1.8;
  const imageFrame = options.imageFrame ?? true;

  const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const lines = body.split(/\r?\n/);

  const ctx: RenderContext = {
    theme: t,
    linkFootnotes,
    imageFrame,
    footnotes: [],
    footnoteMap: new Map(),
    imageCount: 0,
  };

  const blocks: string[] = [];
  let h2Counter = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block (Mac-Style card or clean card)
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;

      const headerBar = macCodeBlock
        ? `<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 13px;background:rgba(255,255,255,0.04);border-bottom:1px solid rgba(255,255,255,0.08);">` +
          `<div style="display:flex;align-items:center;gap:6px;">` +
          `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#ff5f56;"></span>` +
          `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#ffbd2e;"></span>` +
          `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:#27c93f;"></span>` +
          `</div>` +
          (lang
            ? `<span style="font-size:11px;color:#94a3b8;font-family:Menlo,Consolas,monospace;text-transform:lowercase;">${escapeHtml(
                lang
              )}</span>`
            : `<span style="font-size:11px;color:#64748b;font-family:Menlo,Consolas,monospace;">code</span>`) +
          `</div>`
        : lang
        ? `<div style="padding:6px 14px;font-size:11px;color:#94a3b8;border-bottom:1px solid rgba(255,255,255,0.08);font-family:Menlo,Consolas,monospace;">${escapeHtml(
            lang
          )}</div>`
        : "";

      blocks.push(
        `<section style="margin:18px 0;border-radius:10px;overflow:hidden;background:${t.codeBg};border:1px solid rgba(255,255,255,0.08);">` +
          headerBar +
          `<pre style="margin:0;padding:14px 15px;overflow-x:auto;font-family:Menlo,Consolas,Monaco,monospace;font-size:13px;line-height:1.68;color:${t.codeText};"><code>${escapeHtml(
            codeLines.join("\n")
          )}</code></pre></section>`
      );
      continue;
    }

    // Standalone Markdown Image ![caption](url)
    const standaloneImg = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (standaloneImg) {
      blocks.push(renderImageCard(standaloneImg[2].trim(), standaloneImg[1].trim(), false, ctx));
      i++;
      continue;
    }

    // Standalone Obsidian Image Embed ![[file|caption]]
    const standaloneEmbed = trimmed.match(/^!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/);
    if (standaloneEmbed) {
      blocks.push(
        renderImageCard(
          standaloneEmbed[1].trim(),
          (standaloneEmbed[2] || "").trim(),
          true,
          ctx
        )
      );
      i++;
      continue;
    }

    // Headings H1-H4
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      if (level === 2) h2Counter += 1;
      const contentHtml = renderInline(hMatch[2], ctx);
      blocks.push(renderHeading(level, contentHtml, h2Counter, headingStyle, t));
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$|^\*\*\*+$/.test(trimmed)) {
      blocks.push(
        `<hr style="border:none;border-top:1px solid ${t.border};margin:26px auto;width:85%;" />`
      );
      i++;
      continue;
    }

    // Blockquote OR Obsidian Callout (> [!note|tip|important|warning|quote] Title)
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }

      const calloutMatch = qLines[0]?.match(/^\[!([a-zA-Z0-9_-]+)\][+-]?\s*(.*)$/);
      if (calloutMatch) {
        const rawType = calloutMatch[1].toLowerCase();
        const style = CALLOUT_STYLES[rawType] ?? {
          badge: rawType.toUpperCase(),
          border: t.accent,
          bg: t.accentSoft,
          titleColor: t.accent,
        };
        const titleText = calloutMatch[2]?.trim() || style.badge;
        const bodyLines = qLines.slice(1).filter((l) => l.trim().length > 0);
        blocks.push(
          `<section style="margin:18px 0;padding:13px 16px;border-left:3.5px solid ${style.border};background:${style.bg};border-radius:0 10px 10px 0;">` +
            `<div style="display:flex;align-items:center;gap:8px;margin-bottom:${
              bodyLines.length > 0 ? "8px" : "0"
            };">` +
            `<span style="display:inline-block;padding:1px 6px;border-radius:4px;background:${style.border};color:#ffffff;font-size:10.5px;font-weight:700;letter-spacing:0.05em;">${escapeHtml(
              style.badge
            )}</span>` +
            `<strong style="font-size:14.5px;font-weight:700;color:${style.titleColor};">${renderInline(
              titleText,
              ctx
            )}</strong>` +
            `</div>` +
            bodyLines
              .map(
                (l) =>
                  `<p style="margin:5px 0;font-size:14.5px;line-height:1.75;color:${t.text};">${renderInline(
                    l,
                    ctx
                  )}</p>`
              )
              .join("") +
            `</section>`
        );
      } else {
        blocks.push(
          `<blockquote style="margin:16px 0;padding:12px 16px;border-left:3.5px solid ${t.accent};background:${t.accentSoft};border-radius:0 10px 10px 0;color:${t.text};font-size:14.5px;line-height:1.78;">` +
            qLines
              .filter((l) => l.trim().length > 0)
              .map((l) => `<p style="margin:5px 0;">${renderInline(l, ctx)}</p>`)
              .join("") +
            `</blockquote>`
        );
      }
      continue;
    }

    // Markdown Table
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\|[\s:-]+\|/.test(lines[i + 1].trim())
    ) {
      const headers = trimmed
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim());
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        bodyRows.push(
          lines[i]
            .trim()
            .split("|")
            .slice(1, -1)
            .map((c) => c.trim())
        );
        i++;
      }
      const thead = `<tr>${headers
        .map(
          (h) =>
            `<th style="padding:9px 11px;text-align:left;background:${t.accentSoft};color:${t.h1Color};font-weight:700;border-bottom:1px solid ${t.border};font-size:13.5px;">${renderInline(
              h,
              ctx
            )}</th>`
        )
        .join("")}</tr>`;
      const tbody = bodyRows
        .map(
          (row, rIdx) =>
            `<tr style="background:${rIdx % 2 === 1 ? t.paperBg : "transparent"};">${row
              .map(
                (c) =>
                  `<td style="padding:8px 11px;border-bottom:1px solid ${t.border};font-size:13.5px;color:${t.text};line-height:1.6;">${renderInline(
                    c,
                    ctx
                  )}</td>`
              )
              .join("")}</tr>`
        )
        .join("");
      blocks.push(
        `<section style="margin:18px 0;overflow-x:auto;border:1px solid ${t.border};border-radius:10px;">` +
          `<table style="width:100%;border-collapse:collapse;"><thead>${thead}</thead><tbody>${tbody}</tbody></table></section>`
      );
      continue;
    }

    // Unordered or ordered list
    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const isOrdered = /^\d+\.\s+/.test(trimmed);
      const listItems: string[] = [];
      while (
        i < lines.length &&
        (isOrdered ? /^\d+\.\s+/.test(lines[i].trim()) : /^[-*]\s+/.test(lines[i].trim()))
      ) {
        const itemText = lines[i].trim().replace(/^(?:[-*]|\d+\.)\s+/, "");
        listItems.push(
          `<li style="margin:6px 0;line-height:${lineHeight};color:${t.text};">${renderInline(
            itemText,
            ctx
          )}</li>`
        );
        i++;
      }
      const tag = isOrdered ? "ol" : "ul";
      blocks.push(
        `<${tag} style="margin:12px 0;padding-left:22px;font-size:${fontSizePx}px;">${listItems.join(
          ""
        )}</${tag}>`
      );
      continue;
    }

    // Standard paragraph
    const pLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith(">") &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("|") &&
      !/^!\[/.test(lines[i].trim()) &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      `<p style="margin:13px 0;font-size:${fontSizePx}px;line-height:${lineHeight};color:${t.text};letter-spacing:0.02em;">${renderInline(
        pLines.join(" "),
        ctx
      )}</p>`
    );
  }

  // Footnotes section ("参考链接")
  let footnoteHtml = "";
  if (linkFootnotes && ctx.footnotes.length > 0) {
    const fnRows = ctx.footnotes
      .map(
        (fn) =>
          `<div style="margin:5px 0;font-size:12px;line-height:1.6;color:${t.muted};word-break:break-all;">` +
          `<strong style="color:${t.accent};margin-right:5px;">[${fn.index}]</strong>` +
          `<span style="color:${t.text};">${escapeHtml(fn.label)}</span>` +
          `<span style="margin:0 4px;">:</span>` +
          `<span style="font-family:Menlo,Consolas,monospace;font-size:11.5px;">${escapeHtml(
            fn.url
          )}</span>` +
          `</div>`
      )
      .join("");

    footnoteHtml =
      `<section style="margin:28px 0 14px;padding:14px 16px;border-radius:10px;background:${t.accentSoft};border:1px solid ${t.border};">` +
      `<div style="font-size:12.5px;font-weight:700;color:${t.h1Color};margin-bottom:8px;letter-spacing:0.04em;">参考链接</div>` +
      fnRows +
      `</section>`;
  }

  // Optional Brand Footer Card
  const footerCardHtml = showFooterCard
    ? `<section style="margin-top:30px;padding:16px 18px;border-radius:12px;background:${t.accentSoft};border:1px solid ${t.border};text-align:center;">` +
      `<div style="width:28px;height:2.5px;background:${t.accent};border-radius:999px;margin:0 auto 10px;"></div>` +
      `<div style="font-size:13.5px;font-weight:700;color:${t.h1Color};letter-spacing:0.02em;">${escapeHtml(
        t.footerBrand
      )}</div>` +
      `<div style="margin-top:4px;font-size:12px;color:${t.muted};">${escapeHtml(
        t.footerSub
      )}</div>` +
      `</section>`
    : "";

  const html =
    `<section style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;padding:8px 4px;background:${t.paperBg};color:${t.text};">` +
    blocks.join("\n") +
    footnoteHtml +
    footerCardHtml +
    `</section>`;

  const plainWordCount = countPlainWords(body);
  const readMinutes = Math.max(1, Math.round(plainWordCount / 380));

  return {
    html,
    plainWordCount,
    readMinutes,
    imageCount: ctx.imageCount,
    footnoteCount: ctx.footnotes.length,
  };
}

export function formatMarkdownForWeChat(
  markdown: string,
  themeId: WeChatThemeId,
  options?: WeChatFormatInputOptions
): string {
  return formatMarkdownForWeChatDetailed(markdown, themeId, options).html;
}
