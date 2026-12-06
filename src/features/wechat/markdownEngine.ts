import hljs from "highlight.js/lib/common";
import { Marked, Tokens } from "marked";
import {
  App,
  Component,
  finishRenderMath,
  loadMathJax,
  MarkdownRenderer,
  renderMath,
  TFile,
} from "obsidian";
import {
  WeChatHeadingStyle,
  WeChatHighlightId,
  WeChatOptions,
  WeChatThemeId,
} from "../../settings/types";
import { BASE_INLINE_CSS, WECHAT_THEMES } from "./themes";
import { WECHAT_HIGHLIGHT_MAP } from "./highlights";
import { inlineCssForWeChat } from "./cssInliner";
import { buildFramedImagePreviewHtml } from "./imageFrameRenderer";
import {
  DEFAULT_EXPERT_SETTINGS,
  loadExpertSettings,
  resolveNoteFrontmatterMeta,
  WeChatExpertSettings,
} from "./expertSettings";

export interface WeChatArticleMeta {
  title: string;
  author: string;
  digest: string;
  cover: string;
  thumbMediaId?: string;
  contentSourceUrl: string;
  theme?: WeChatThemeId;
  highlight?: WeChatHighlightId;
  appid?: string;
  picCrop235_1?: string;
  picCrop1_1?: string;
  cssNote?: string;
  disableImageBackground?: boolean;
  needOpenComment: boolean;
  onlyFansCanComment: boolean;
}

export interface WeChatLocalImageRef {
  path: string;
  alt: string;
  resUrl: string;
}

export interface WeChatRenderResult {
  scopedHtml: string;
  inlinedHtml: string;
  scopedCss: string;
  meta: WeChatArticleMeta;
  plainWordCount: number;
  readMinutes: number;
  imageCount: number;
  footnoteCount: number;
  localImages: WeChatLocalImageRef[];
}

export interface WeChatRenderInput {
  markdown: string;
  themeId: WeChatThemeId;
  options: Partial<WeChatOptions>;
  customCss?: string;
  filePath?: string;
  expertSettings?: WeChatExpertSettings;
  metaOverrides?: Partial<WeChatArticleMeta>;
  resolveImage?: (linkOrPath: string) => { resUrl: string; filePath: string } | null;
  resolveEmbed?: (target: string, depth: number) => Promise<string | null>;
  renderMathSvg?: (latex: string, display: boolean) => Promise<string | null>;
  renderMermaidPng?: (code: string) => Promise<string | null>;
}

const CALLOUT_KIND_MAP: Record<
  string,
  { cls: string; label: string; svg: string }
> = {
  note: {
    cls: "vp-mp-callout-note",
    label: "Note",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`,
  },
  info: {
    cls: "vp-mp-callout-note",
    label: "Info",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>`,
  },
  todo: {
    cls: "vp-mp-callout-note",
    label: "Todo",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`,
  },
  abstract: {
    cls: "vp-mp-callout-abstract",
    label: "Abstract",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>`,
  },
  summary: {
    cls: "vp-mp-callout-abstract",
    label: "Summary",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>`,
  },
  tip: {
    cls: "vp-mp-callout-abstract",
    label: "Tip",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`,
  },
  hint: {
    cls: "vp-mp-callout-abstract",
    label: "Hint",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>`,
  },
  success: {
    cls: "vp-mp-callout-success",
    label: "Success",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
  },
  important: {
    cls: "vp-mp-callout-example",
    label: "Important",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v10"/><path d="M12 18h.01"/></svg>`,
  },
  warning: {
    cls: "vp-mp-callout-question",
    label: "Warning",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
  },
  caution: {
    cls: "vp-mp-callout-failure",
    label: "Caution",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
  },
  danger: {
    cls: "vp-mp-callout-failure",
    label: "Danger",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`,
  },
  question: {
    cls: "vp-mp-callout-question",
    label: "Question",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>`,
  },
  example: {
    cls: "vp-mp-callout-example",
    label: "Example",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg>`,
  },
  quote: {
    cls: "vp-mp-callout-quote",
    label: "Quote",
    svg: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/></svg>`,
  },
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function unquoteYaml(val: string): string {
  return val.trim().replace(/^["']|["']$/g, "");
}

export function parseFrontmatter(
  markdown: string,
  expert: WeChatExpertSettings = DEFAULT_EXPERT_SETTINGS
): {
  meta: Partial<WeChatArticleMeta>;
  body: string;
} {
  const fmMatch = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!fmMatch) {
    return { meta: {}, body: markdown };
  }
  const yamlBlock = fmMatch[1];
  const body = markdown.slice(fmMatch[0].length);
  const raw: Record<string, string> = {};
  for (const line of yamlBlock.split(/\r?\n/)) {
    const m = line.match(/^([^:\r\n]+?)\s*:\s*(.*)$/);
    if (!m) continue;
    raw[m[1].trim().toLowerCase()] = unquoteYaml(m[2]);
  }
  const fk = expert.frontmatter;
  const pick = (cn: string, ...en: string[]): string => {
    const cVal = raw[cn.toLowerCase()];
    if (cVal !== undefined && cVal !== "") return cVal;
    for (const k of en) {
      const v = raw[k.toLowerCase()];
      if (v !== undefined && v !== "") return v;
    }
    return "";
  };

  const meta: Partial<WeChatArticleMeta> = {};
  const title = pick(fk.title, "title");
  if (title) meta.title = title;

  const author = pick(fk.author, "author");
  if (author) meta.author = author;

  const digest = pick(fk.digest, "digest", "description", "summary");
  if (digest) meta.digest = digest;

  const cover = pick(fk.cover, "cover", "banner", "image");
  if (cover) meta.cover = cover;

  const thumbId = pick(fk.thumb_media_id, "thumb_media_id");
  if (thumbId) meta.thumbMediaId = thumbId;

  const sourceUrl = pick(fk.content_source_url, "content_source_url", "source_url", "url");
  if (sourceUrl) meta.contentSourceUrl = sourceUrl;

  const themeRaw = pick(fk.theme, "theme");
  if (themeRaw) {
    if (themeRaw in WECHAT_THEMES) {
      meta.theme = themeRaw as WeChatThemeId;
    } else {
      const byName = Object.values(WECHAT_THEMES).find((t) => t.name === themeRaw);
      if (byName) meta.theme = byName.id;
    }
  }

  const hlRaw = pick(fk.highlight, "highlight");
  if (hlRaw) {
    if (hlRaw in WECHAT_HIGHLIGHT_MAP) {
      meta.highlight = hlRaw as WeChatHighlightId;
    } else {
      const byName = Object.values(WECHAT_HIGHLIGHT_MAP).find(
        (h) => h.name.toLowerCase() === hlRaw.toLowerCase()
      );
      if (byName) meta.highlight = byName.id;
    }
  }

  const appid = pick(fk.appid, "appid");
  if (appid) meta.appid = appid;

  const cssNote = pick(fk.css, "css");
  if (cssNote) meta.cssNote = cssNote;

  const cropVal = pick(fk.crop, "crop");
  if (cropVal === "1" || cropVal.toLowerCase() === "true") {
    meta.picCrop235_1 = "0_0_1_0.5";
    meta.picCrop1_1 = "0_0.525_0.404_1";
  }

  const disableBg = pick(fk.disable_image_background, "disable_image_background");
  if (disableBg) {
    meta.disableImageBackground = disableBg === "1" || disableBg.toLowerCase() === "true";
  }

  const commentRaw = pick(fk.need_open_comment, "need_open_comment");
  if (commentRaw) {
    meta.needOpenComment = commentRaw === "1" || commentRaw.toLowerCase() === "true";
  }

  const fansRaw = pick(fk.only_fans_can_comment, "only_fans_can_comment");
  if (fansRaw) {
    meta.onlyFansCanComment = fansRaw === "1" || fansRaw.toLowerCase() === "true";
  }

  return { meta, body };
}

function extractArticleTitle(body: string, fmTitle?: string, filePath?: string): string {
  if (fmTitle) return fmTitle;
  const h1 = body.match(/^#\s+(.+)$/m);
  if (h1) return h1[1].trim();
  if (filePath) {
    const parts = filePath.split("/");
    return (parts[parts.length - 1] || "未命名文章").replace(/\.md$/i, "");
  }
  return "未命名文章";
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

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

/**
 * Core NoteToMP-compatible Markdown -> Scoped & Inlined WeChat HTML engine.
 */
export async function renderMarkdownToWeChatHtml(
  input: WeChatRenderInput
): Promise<WeChatRenderResult> {
  const parsedFm = parseFrontmatter(input.markdown, input.expertSettings ?? DEFAULT_EXPERT_SETTINGS);
  const rawBody = parsedFm.body;
  const fmMeta: Partial<WeChatArticleMeta> = {
    ...parsedFm.meta,
    ...(input.metaOverrides ?? {}),
  };
  const resolvedThemeId: WeChatThemeId =
    fmMeta.theme && WECHAT_THEMES[fmMeta.theme]
      ? fmMeta.theme
      : WECHAT_THEMES[input.themeId]
      ? input.themeId
      : "mason-green";
  const theme = WECHAT_THEMES[resolvedThemeId] ?? WECHAT_THEMES["mason-green"];

  const highlightId: WeChatHighlightId =
    fmMeta.highlight && WECHAT_HIGHLIGHT_MAP[fmMeta.highlight]
      ? fmMeta.highlight
      : input.options.highlightTheme && WECHAT_HIGHLIGHT_MAP[input.options.highlightTheme]
      ? input.options.highlightTheme
      : "xcode";
  const highlight = WECHAT_HIGHLIGHT_MAP[highlightId] ?? WECHAT_HIGHLIGHT_MAP.xcode;

  const linkStyle =
    input.options.linkStyle ??
    (input.options.linkFootnotes === false ? "inline" : "footnote");
  const headingStyle: WeChatHeadingStyle = input.options.headingStyle ?? "bar";
  const macCodeBlock = input.options.macCodeBlock ?? true;
  const lineNumber = input.options.lineNumber ?? true;
  const useFigcaption = input.options.useFigcaption ?? true;
  const imageFrame = input.options.imageFrame ?? true;
  const showFooterCard = input.options.showFooterCard ?? true;
  const enableEmptyLine = input.options.enableEmptyLine ?? false;
  const fontSizePx = input.options.fontSizePx ?? 15.5;
  const relaxedLineHeight = input.options.relaxedLineHeight ?? false;

  const title = extractArticleTitle(rawBody, fmMeta.title, input.filePath);
  const meta: WeChatArticleMeta = {
    title,
    author: fmMeta.author || input.options.defaultAuthor || "",
    digest: fmMeta.digest || "",
    cover: fmMeta.cover || "",
    thumbMediaId: fmMeta.thumbMediaId,
    contentSourceUrl: fmMeta.contentSourceUrl || "",
    theme: resolvedThemeId,
    highlight: highlightId,
    appid: fmMeta.appid,
    picCrop235_1: fmMeta.picCrop235_1,
    picCrop1_1: fmMeta.picCrop1_1,
    cssNote: fmMeta.cssNote,
    disableImageBackground: fmMeta.disableImageBackground ?? false,
    needOpenComment: fmMeta.needOpenComment ?? true,
    onlyFansCanComment: fmMeta.onlyFansCanComment ?? false,
  };

  // Preprocess Obsidian comments `%%...%%` outside fenced code
  let md = rawBody.replace(/%%[\s\S]*?%%/g, "");

  // Protect block math `$$...$$`, inline math `$...$`, and mermaid blocks cleanly
  const placeholders = new Map<string, string>();
  let phIdx = 0;
  const makePh = (prefix: string, value: string): string => {
    const token = `VPMP_PH_${prefix}_${++phIdx}_END`;
    placeholders.set(token, value);
    return token;
  };

  // Extract fenced Mermaid blocks before Marked parses them if a renderer is provided
  const mermaidTokens: { token: string; code: string }[] = [];
  if (input.renderMermaidPng) {
    md = md.replace(/```mermaid[ \t]*\r?\n([\s\S]*?)```/gi, (_, code) => {
      const tok = makePh("MERMAID", "");
      mermaidTokens.push({ token: tok, code: String(code).trim() });
      return `\n\n${tok}\n\n`;
    });
  }

  // Extract block math $$...$$
  const blockMathTokens: { token: string; latex: string }[] = [];
  md = md.replace(/\$\$([\s\S]+?)\$\$/g, (_, latex) => {
    const tok = makePh("BMATH", "");
    blockMathTokens.push({ token: tok, latex: String(latex).trim() });
    return `\n\n${tok}\n\n`;
  });

  // Extract inline math $...$ (skipping fenced code blocks by working linewise around ``` )
  const inlineMathTokens: { token: string; latex: string }[] = [];
  {
    const lines = md.split("\n");
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      lines[i] = line.replace(/(?<!\\)\$([^\n$`]{1,220}?)(?<!\\)\$/g, (full, latex) => {
        if (/^\s*$/.test(latex) || /^\d/.test(latex.trim()) && /[\d.,]+$/.test(latex.trim())) {
          return full;
        }
        const tok = makePh("IMATH", "");
        inlineMathTokens.push({ token: tok, latex: String(latex).trim() });
        return tok;
      });
    }
    md = lines.join("\n");
  }

  // Extract reference-style footnote definitions `[^id]: content`
  const refDefs = new Map<string, string>();
  md = md.replace(/^\[\^([^\]]+)\]:\s*(.+)$/gm, (_, id, content) => {
    refDefs.set(String(id).trim(), String(content).trim());
    return "";
  });

  // Expand Obsidian embeds ![[target]] / ![[target|alt]]
  const embedTokens: { token: string; html: string }[] = [];
  const localImages: WeChatLocalImageRef[] = [];
  const seenLocal = new Set<string>();
  let imageCount = 0;

  const trackLocalImage = (filePath: string, alt: string, resUrl: string) => {
    if (!seenLocal.has(filePath)) {
      seenLocal.add(filePath);
      localImages.push({ path: filePath, alt, resUrl });
    }
  };

  const makeImageHtml = (src: string, altText: string, localPath?: string): string => {
    imageCount += 1;
    const frameCfg = !meta.disableImageBackground ? input.options.imageFrameConfig : null;
    if (frameCfg) {
      const framed = buildFramedImagePreviewHtml(src, altText || "article-image", frameCfg);
      if (useFigcaption && altText.trim()) {
        return `<figure class="vp-mp-figure">${framed}<figcaption class="vp-mp-figcaption">${escapeHtml(
          altText.trim()
        )}</figcaption></figure>`;
      }
      return `<figure class="vp-mp-figure">${framed}</figure>`;
    }
    const frameClass = imageFrame ? "vp-mp-img has-frame" : "vp-mp-img";
    const localAttr = localPath ? ` data-vp-local-path="${escapeHtml(localPath)}"` : "";
    const imgTag = `<img class="${frameClass}" src="${escapeHtml(src)}" alt="${escapeHtml(
      altText || "article-image"
    )}"${localAttr} />`;
    if (useFigcaption && altText.trim()) {
      return `<figure class="vp-mp-figure">${imgTag}<figcaption class="vp-mp-figcaption">${escapeHtml(
        altText.trim()
      )}</figcaption></figure>`;
    }
    return `<figure class="vp-mp-figure">${imgTag}</figure>`;
  };

  // Replace Obsidian ![[...]] embeds
  const embedMatches = [...md.matchAll(/!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g)];
  for (const m of embedMatches) {
    const fullMatch = m[0];
    const targetRaw = String(m[1]).trim();
    const alias = m[2] ? String(m[2]).trim() : "";

    let replacementHtml = "";
    if (IMAGE_EXT_RE.test(targetRaw) || (input.resolveImage && input.resolveImage(targetRaw))) {
      const resolved = input.resolveImage ? input.resolveImage(targetRaw) : null;
      if (resolved) {
        trackLocalImage(resolved.filePath, alias || targetRaw, resolved.resUrl);
        replacementHtml = makeImageHtml(resolved.resUrl, alias, resolved.filePath);
      } else {
        imageCount += 1;
        replacementHtml = `<figure class="vp-mp-figure"><div class="vp-mp-callout vp-mp-callout-note"><div class="vp-mp-callout-title-wrap"><span class="vp-mp-callout-title">[本地图片：${escapeHtml(
          targetRaw
        )}]</span></div></div></figure>`;
      }
    } else if (input.resolveEmbed) {
      const embeddedMd = await input.resolveEmbed(targetRaw, 0);
      if (embeddedMd !== null) {
        const subResult = await renderMarkdownToWeChatHtml({
          ...input,
          markdown: embeddedMd,
          options: { ...input.options, showFooterCard: false, linkStyle: "inline" },
        });
        const embedStyle = input.options.embedStyle ?? "content";
        if (embedStyle === "quote") {
          replacementHtml = `<blockquote class="vp-mp-embed-quote"><p><strong>${escapeHtml(
            alias || targetRaw
          )}</strong></p>${subResult.scopedHtml}</blockquote>`;
        } else if (embedStyle === "card") {
          replacementHtml = `<div class="vp-mp-callout vp-mp-callout-note"><div class="vp-mp-callout-title-wrap"><span class="vp-mp-callout-title">${escapeHtml(
            alias || targetRaw
          )}</span></div><div class="vp-mp-callout-content">${subResult.scopedHtml}</div></div>`;
        } else {
          replacementHtml = subResult.scopedHtml;
        }
      }
    }

    if (!replacementHtml) {
      replacementHtml = `<blockquote><p>[嵌入笔记：${escapeHtml(alias || targetRaw)}]</p></blockquote>`;
    }
    const tok = makePh("EMBED", "");
    embedTokens.push({ token: tok, html: replacementHtml });
    md = md.replace(fullMatch, `\n\n${tok}\n\n`);
  }

  // Convert Obsidian ==highlight== and [^ref] syntax outside code spans/blocks
  {
    const lines = md.split("\n");
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*```/.test(lines[i])) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      lines[i] = lines[i].replace(/==([^=\n]+)==/g, "<mark>$1</mark>");
    }
    md = lines.join("\n");
  }

  if (enableEmptyLine) {
    md = md.replace(/\n{3,}/g, (match) => {
      const extra = match.length - 2;
      return `\n\n${"<p><br /></p>\n".repeat(Math.min(4, extra))}\n`;
    });
  }

  // Link footnote accumulator
  const footnotes: { index: number; label: string; url: string }[] = [];
  const footnoteMap = new Map<string, number>();
  const registerFootnote = (label: string, url: string): number => {
    const existing = footnoteMap.get(url);
    if (existing !== undefined) return existing;
    const index = footnotes.length + 1;
    footnoteMap.set(url, index);
    footnotes.push({ index, label, url });
    return index;
  };

  let h2Counter = 0;
  const markedInstance = new Marked({ gfm: true, breaks: false });
  markedInstance.use({
    renderer: {
      heading(this, token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens);
        const level = token.depth;
        if (level === 2) {
          h2Counter += 1;
          if (headingStyle === "center") {
            return `<section style="margin:26px 0 14px;text-align:center;"><h2 style="margin:0 0 8px;padding:0;border:none;text-align:center;">${inner}</h2><div style="width:36px;height:3px;background:${theme.accent};border-radius:999px;margin:0 auto;"></div></section>\n`;
          }
          if (headingStyle === "numbered") {
            const num = String(h2Counter).padStart(2, "0");
            return `<h2 style="display:flex;align-items:center;gap:8px;padding-left:0;border-left:none;"><span style="display:inline-block;padding:2px 7px;border-radius:6px;background:${theme.accentSoft};color:${theme.accent};border:1px solid ${theme.border};font-family:Menlo,Consolas,monospace;font-size:12px;font-weight:800;line-height:1.3;">${num}</span><span>${inner}</span></h2>\n`;
          }
          if (headingStyle === "clean") {
            return `<h2 style="padding-left:0;border-left:none;border-bottom:none;">${inner}</h2>\n`;
          }
          if (headingStyle === "bar") {
            return `<h2 style="padding-left:11px;border-left:4px solid ${theme.accent};border-bottom:none;">${inner}</h2>\n`;
          }
        }
        return `<h${level}>${inner}</h${level}>\n`;
      },

      code({ text, lang }: Tokens.Code) {
        const language = (lang || "").trim().toLowerCase();
        const highlighted =
          language && hljs.getLanguage(language)
            ? hljs.highlight(text, { language }).value
            : hljs.highlightAuto(text).value;

        const lines = highlighted.split(/\r?\n/);
        const lineNumHtml = lineNumber
          ? `<div class="vp-mp-code-linenums">${lines
              .map((_, i) => `<span>${i + 1}</span>`)
              .join("")}</div>`
          : "";

        const macBarHtml = macCodeBlock
          ? `<div class="vp-mp-code-macbar ${highlight.isDark ? "is-dark" : ""}" style="background:${
              highlight.bg
            };color:${highlight.fg};"><span class="vp-mp-code-dots"><span class="vp-mp-dot vp-mp-dot-r"></span><span class="vp-mp-dot vp-mp-dot-y"></span><span class="vp-mp-dot vp-mp-dot-g"></span></span><span class="vp-mp-code-lang">${escapeHtml(
              language || "CODE"
            )}</span></div>`
          : "";

        return `<div class="vp-mp-code-wrap" style="background:${highlight.bg};">${macBarHtml}<pre class="vp-mp-code ${
          lineNumber ? "has-linenum" : ""
        }" style="background:${highlight.bg};color:${highlight.fg};">${lineNumHtml}<code class="hljs vp-mp-code-body">${highlighted}</code></pre></div>\n`;
      },

      codespan({ text }: Tokens.Codespan) {
        return `<code class="vp-mp-inline-code">${escapeHtml(text)}</code>`;
      },

      blockquote(this, token: Tokens.Blockquote) {
        const rawFirst = token.raw || "";
        const calloutMatch = rawFirst.match(/^>\s*\[!([a-zA-Z0-9_-]+)\][+-]?(?:[ \t]+([^\r\n]*))?/);
        if (calloutMatch) {
          const kindKey = calloutMatch[1].toLowerCase();
          const info = CALLOUT_KIND_MAP[kindKey] ?? {
            cls: "vp-mp-callout-note",
            label: kindKey.toUpperCase(),
            svg: CALLOUT_KIND_MAP.note.svg,
          };
          const customTitle = (calloutMatch[2] || "").trim() || info.label;
          // Render inner blockquote without the entire [!type] title line
          const stripped = rawFirst
            .replace(/^>\s*\[![^\r\n]*(?:\r?\n|$)/, "")
            .replace(/^>\s?/gm, "");
          const innerHtml = stripped.trim()
            ? String(markedInstance.parse(stripped))
            : "";
          return `<div class="vp-mp-callout ${info.cls}"><div class="vp-mp-callout-title-wrap"><span class="vp-mp-callout-icon">${info.svg}</span><span class="vp-mp-callout-title">${escapeHtml(
            customTitle
          )}</span></div>${
            innerHtml ? `<div class="vp-mp-callout-content">${innerHtml}</div>` : ""
          }</div>\n`;
        }
        const bodyHtml = this.parser.parse(token.tokens);
        return `<blockquote>${bodyHtml}</blockquote>\n`;
      },

      link(this, token: Tokens.Link) {
        const labelHtml = this.parser.parseInline(token.tokens);
        const href = token.href || "";
        if (!href) return labelHtml;
        if (linkStyle === "footnote" && /^https?:\/\//i.test(href)) {
          const idx = registerFootnote(token.text || href, href);
          return `<span class="vp-mp-link">${labelHtml}</span><sup class="vp-mp-sup">[${idx}]</sup>`;
        }
        return `<a class="vp-mp-link" href="${escapeHtml(href)}">${labelHtml}</a>`;
      },

      image({ href, text }: Tokens.Image) {
        const alt = text || "";
        const cleanHref = (href || "").trim();
        if (cleanHref && !/^(https?:|data:|blob:)/i.test(cleanHref) && input.resolveImage) {
          const resolved = input.resolveImage(decodeURIComponent(cleanHref));
          if (resolved) {
            trackLocalImage(resolved.filePath, alt || resolved.filePath, resolved.resUrl);
            return makeImageHtml(resolved.resUrl, alt, resolved.filePath);
          }
        }
        return makeImageHtml(cleanHref, alt);
      },
    },
  });

  let htmlBody = String(markedInstance.parse(md));

  // Replace note reference footnotes `[^id]`
  htmlBody = htmlBody.replace(/\[\^([^\]]+)\]/g, (_, id) => {
    const key = String(id).trim();
    const def = refDefs.get(key);
    if (!def) return `<sup>[${escapeHtml(key)}]</sup>`;
    const idx = registerFootnote(key, def);
    return `<sup class="vp-mp-sup">[${idx}]</sup>`;
  });

  // Resolve math placeholders
  for (const item of blockMathTokens) {
    let rendered = `<div class="vp-mp-block-math"><code class="vp-mp-inline-code">${escapeHtml(
      item.latex
    )}</code></div>`;
    if (input.renderMathSvg) {
      const svg = await input.renderMathSvg(item.latex, true);
      if (svg) rendered = `<div class="vp-mp-block-math">${svg}</div>`;
    }
    htmlBody = htmlBody.replace(item.token, rendered);
  }
  for (const item of inlineMathTokens) {
    let rendered = `<code class="vp-mp-inline-code">${escapeHtml(item.latex)}</code>`;
    if (input.renderMathSvg) {
      const svg = await input.renderMathSvg(item.latex, false);
      if (svg) rendered = `<span class="vp-mp-inline-math">${svg}</span>`;
    }
    htmlBody = htmlBody.replace(item.token, rendered);
  }
  for (const item of mermaidTokens) {
    let rendered = `<pre class="vp-mp-code"><code>${escapeHtml(item.code)}</code></pre>`;
    if (input.renderMermaidPng) {
      const pngUrl = await input.renderMermaidPng(item.code);
      if (pngUrl) rendered = makeImageHtml(pngUrl, "Mermaid 图表");
    }
    htmlBody = htmlBody.replace(item.token, rendered);
  }
  for (const item of embedTokens) {
    htmlBody = htmlBody.replace(item.token, item.html);
  }

  // Append numbered footnotes
  if (footnotes.length > 0) {
    const rows = footnotes
      .map(
        (f) =>
          `<p class="vp-mp-footnotes-item">[${f.index}] ${escapeHtml(f.label)}：<span>${escapeHtml(
            f.url
          )}</span></p>`
      )
      .join("");
    htmlBody += `<div class="vp-mp-footnotes"><div class="vp-mp-footnotes-title">参考链接</div>${rows}</div>`;
  }

  // Append footer card
  if (showFooterCard) {
    const brand = input.options.footerBrand?.trim() || theme.footerBrand;
    const sub = input.options.footerSub?.trim() || theme.footerSub;
    htmlBody += `<div class="vp-mp-footer-card"><div class="vp-mp-footer-brand">${escapeHtml(
      brand
    )}</div><div class="vp-mp-footer-sub">${escapeHtml(sub)}</div></div>`;
  }

  const rawBaseCss = (input.options.baseCSS ?? "").trim();
  const normalizedBaseCss = rawBaseCss
    ? rawBaseCss.includes("{")
      ? rawBaseCss.replace(/^\s*(?!\.vp-mp|@|\/\*|})(?=[a-zA-Z#.])/gm, ".vp-mp ")
      : `.vp-mp { ${rawBaseCss} }`
    : "";

  const scopedHtml = `<section class="vp-mp">${htmlBody}</section>`;
  const scopedCss = [
    BASE_INLINE_CSS,
    theme.css,
    highlight.css,
    normalizedBaseCss,
    input.customCss || "",
  ]
    .filter(Boolean)
    .join("\n");

  const inlinedHtml = inlineCssForWeChat(
    scopedHtml,
    scopedCss,
    fontSizePx,
    relaxedLineHeight
  );

  const plainWordCount = countPlainWords(rawBody);
  const readMinutes = Math.max(1, Math.round(plainWordCount / 360));

  return {
    scopedHtml,
    inlinedHtml,
    scopedCss,
    meta,
    plainWordCount,
    readMinutes,
    imageCount,
    footnoteCount: footnotes.length,
    localImages,
  };
}

/**
 * Loads optional custom CSS or LESS/markdown note from the vault (`wechatOptions.customCssNote`).
 */
export async function loadCustomCssNote(app: App, notePath: string): Promise<string> {
  const clean = notePath.trim();
  if (!clean) return "";
  const file =
    app.metadataCache.getFirstLinkpathDest(clean.replace(/\.md$/i, ""), "") ??
    app.vault.getAbstractFileByPath(clean);
  if (!(file instanceof TFile)) return "";
  const raw = await app.vault.cachedRead(file);
  const stripped = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const codeBlockMatch = stripped.match(/```(?:css|scss|less)?\r?\n([\s\S]*?)```/i);
  const css = codeBlockMatch ? codeBlockMatch[1] : stripped;
  // Scope plain rules inside `.vp-mp` if user wrote bare selectors like `h2 { ... }`
  return css.replace(/^\s*(?!\.vp-mp|@|\/\*|})(?=[a-zA-Z#.])/gm, ".vp-mp ");
}

/**
 * Obsidian-integrated article renderer with live MathJax -> SVG, Mermaid -> PNG canvas rasterization,
 * WikiLink image resolution, and recursive note embeds (`![[note]]`, depth <= 2).
 */
export async function renderVaultNoteForWeChat(
  app: App,
  file: TFile | null,
  markdown: string,
  themeId: WeChatThemeId,
  options: Partial<WeChatOptions>,
  customCss = ""
): Promise<WeChatRenderResult> {
  const basePath = file ? file.path : "";
  const visitedEmbeds = new Set<string>(basePath ? [basePath] : []);

  const resolveImage = (linkOrPath: string): { resUrl: string; filePath: string } | null => {
    const clean = linkOrPath.split("#")[0].trim();
    if (!clean) return null;
    const hit = app.metadataCache.getFirstLinkpathDest(clean, basePath);
    if (hit instanceof TFile) {
      return { resUrl: app.vault.getResourcePath(hit), filePath: hit.path };
    }
    const direct = app.vault.getFileByPath(clean);
    if (direct) {
      return { resUrl: app.vault.getResourcePath(direct), filePath: direct.path };
    }
    const attachDir =
      (app.vault as unknown as { config?: { attachmentFolderPath?: string } }).config
        ?.attachmentFolderPath || "";
    if (attachDir) {
      const inAttach = app.vault.getFileByPath(`${attachDir.replace(/\/+$/, "")}/${clean}`);
      if (inAttach) {
        return { resUrl: app.vault.getResourcePath(inAttach), filePath: inAttach.path };
      }
    }
    return null;
  };

  const resolveEmbed = async (target: string, depth: number): Promise<string | null> => {
    if (depth >= 2) return null;
    const [noteName, heading] = target.split("#");
    const targetFile = app.metadataCache.getFirstLinkpathDest(noteName.trim(), basePath);
    if (!(targetFile instanceof TFile) || targetFile.extension !== "md") return null;
    if (visitedEmbeds.has(targetFile.path)) return null;
    visitedEmbeds.add(targetFile.path);
    const content = await app.vault.cachedRead(targetFile);
    const stripped = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
    if (!heading?.trim()) return stripped;
    const hEsc = heading.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const secRe = new RegExp(`^(#{1,6})\\s+${hEsc}\\s*$([\\s\\S]*?)(?=^#{1,6}\\s|$)`, "m");
    const m = stripped.match(secRe);
    return m ? m[0] : stripped;
  };

  let mathReady = false;
  const renderMathSvg = async (latex: string, display: boolean): Promise<string | null> => {
    try {
      if (!mathReady) {
        await loadMathJax();
        mathReady = true;
      }
      const el = renderMath(latex, display);
      await finishRenderMath();
      const svg = el.querySelector("svg");
      if (!svg) return null;
      const clone = svg.cloneNode(true) as SVGElement;
      clone.removeAttribute("class");
      clone.setAttribute("style", display ? "max-width:100%;height:auto;" : "vertical-align:middle;");
      return clone.outerHTML;
    } catch {
      return null;
    }
  };

  const renderMermaidPng = async (code: string): Promise<string | null> => {
    if (typeof document === "undefined") return null;
    const holder = document.createElement("div");
    holder.className = "vp-wechat-mermaid-offscreen";
    document.body.appendChild(holder);
    const comp = new Component();
    comp.load();
    try {
      await MarkdownRenderer.render(app, "```mermaid\n" + code + "\n```", holder, basePath, comp);
      await new Promise((r) => window.setTimeout(r, 120));
      const svg = holder.querySelector("svg");
      if (!svg) return null;
      const box = svg.getBoundingClientRect();
      const w = Math.max(200, Math.round(box.width || 640));
      const h = Math.max(100, Math.round(box.height || 320));
      const serialized = new XMLSerializer().serializeToString(svg);
      const svgBlob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
      const blobUrl = URL.createObjectURL(svgBlob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error("mermaid image load failed"));
          im.src = blobUrl;
        });
        const canvas = document.createElement("canvas");
        canvas.width = w * 2;
        canvas.height = h * 2;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/png");
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    } catch {
      return null;
    } finally {
      comp.unload();
      holder.remove();
    }
  };

  const expert = options.expertSettingsNote
    ? await loadExpertSettings(app, options.expertSettingsNote)
    : DEFAULT_EXPERT_SETTINGS;
  const metaOverrides = resolveNoteFrontmatterMeta(
    app,
    file,
    options.accounts ?? [],
    expert
  );
  let effectiveCustomCss = customCss;
  if (metaOverrides.cssNote) {
    const noteCss = await loadCustomCssNote(app, metaOverrides.cssNote);
    if (noteCss) effectiveCustomCss = noteCss;
  }

  return renderMarkdownToWeChatHtml({
    markdown,
    themeId,
    options,
    customCss: effectiveCustomCss,
    filePath: basePath,
    expertSettings: expert,
    metaOverrides,
    resolveImage,
    resolveEmbed,
    renderMathSvg,
    renderMermaidPng,
  });
}

/**
 * Platform renderer for Zhihu (`知乎`), Toutiao (`头条`), and X Articles (`𝕏 文章`).
 */
export async function renderPlatformHtml(
  app: App,
  file: TFile | null,
  markdown: string,
  _platform: "zhihu" | "toutiao" | "twitter" = "zhihu"
): Promise<WeChatRenderResult> {
  return renderVaultNoteForWeChat(app, file, markdown, "obsidian-light", {
    headingStyle: "theme",
    linkStyle: "inline",
    linkFootnotes: false,
    macCodeBlock: true,
    lineNumber: true,
    showFooterCard: false,
    useFigcaption: false,
    imageFrame: false,
  });
}

/** Compatibility alias for earlier callers. */
export const renderCleanPlatformHtml = renderPlatformHtml;

/** Extracts clean article text (skipping image figcaptions) for RedBook/newspic descriptions. */
export function extractPlainArticleText(htmlOrScoped: string): string {
  return htmlOrScoped
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<figcaption[\s\S]*?<\/figcaption>/gi, "")
    .replace(/<(?:\/p|\/div|\/li|\/h[1-6]|\/blockquote|br\s*\/?)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
