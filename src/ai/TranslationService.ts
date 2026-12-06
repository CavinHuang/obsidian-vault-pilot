import { parseYaml, stringifyYaml } from "obsidian";
import type { AIProvider } from "./AIProvider";

export type TranslationStyle = "tech-editorial" | "faithful" | "concise";
export type TranslationOutputMode = "new-note" | "bilingual" | "replace";

export interface TranslateProgressInfo {
  current: number;
  total: number;
  partialMarkdown: string;
}

export interface TranslateArticleOptions {
  title: string;
  style: TranslationStyle;
  bilingual?: boolean;
  contextHint?: string;
  signal?: AbortSignal;
  onProgress?: (info: TranslateProgressInfo) => void;
}

export interface TranslateSelectionOptions {
  articleTitle?: string;
  style: TranslationStyle;
  contextHint?: string;
  signal?: AbortSignal;
  onChunk?: (partialText: string) => void;
}

export type AlignedBlockKind =
  | "heading"
  | "paragraph"
  | "list"
  | "quote"
  | "table"
  | "code"
  | "media"
  | "hr";

export interface AlignedBlock {
  id: number;
  kind: AlignedBlockKind;
  source: string;
  translation: string;
  translatable: boolean;
}

export interface TranslateBlocksOptions {
  title: string;
  style: TranslationStyle;
  contextHint?: string;
  signal?: AbortSignal;
  onUpdate?: (info: {
    blocks: AlignedBlock[];
    currentBatch: number;
    totalBatches: number;
    doneBlocks: number;
    totalTranslatable: number;
  }) => void;
}

export interface RetranslateBlockOptions {
  title: string;
  style: TranslationStyle;
  contextHint?: string;
  prevSource?: string;
  prevTranslation?: string;
  nextSource?: string;
  signal?: AbortSignal;
}

const STYLE_PROMPTS: Record<TranslationStyle, string> = {
  "tech-editorial":
    "你是一位深耕 AI、软件工程与前沿科技的中英资深技术编辑。请将英文原文意译为地道、精准、符合中文阅读习惯的技术精读中文：拒绝生硬逐词直译（翻译腔），按中文语序重组长定语从句与被动语态；常见英文专业术语（如 Agent、Skill、LLM、MCP、eval、Context 等）可自然保留英文或在首次出现时括号附注中文。",
  faithful:
    "你是一位严谨的中英双语专业译者。请完整、准确地将英文原文翻译为流畅自然的中文，忠实保留原文全部细节、数据、语气、引用与论证逻辑，不删减、不自行扩写，注意专有名词前后译法统一。",
  concise:
    "你是一位注重可读性的资深中文编辑。请在准确传达核心事实与逻辑的前提下，用凝练、明快、易读的现代中文长短句重新组织表达，去掉冗余修饰语和英文腔过渡词，让中文读者一气呵成读完。",
};

export function splitFrontmatter(raw: string): { frontmatter: string; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { frontmatter: "", body: normalized };
  }
  const endMatch = /^---[ \t]*(?:\n|$)/m.exec(normalized.slice(4));
  if (!endMatch) {
    return { frontmatter: "", body: normalized };
  }
  const cut = 4 + endMatch.index + endMatch[0].length;
  return {
    frontmatter: normalized.slice(0, cut),
    body: normalized.slice(cut),
  };
}

/**
 * Shields fenced code blocks, display math, Obsidian embeds (![[...]]), and Markdown image links (![...](...))
 * so AI translation never corrupts media references or code snippets.
 */
export function protectMarkdownTokens(text: string): { protectedText: string; tokens: string[] } {
  const tokens: string[] = [];
  const stash = (match: string): string => {
    const id = tokens.length;
    tokens.push(match);
    return `@@VP_T${id}@@`;
  };

  let out = text;
  // 1. Fenced code blocks (``` or ~~~)
  out = out.replace(/^ {0,3}((`|~)\2{2,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1\2*[ \t]*(?=\n|$)|(?![\s\S]))/gm, stash);
  // 2. Display math $$...$$
  out = out.replace(/\$\$[\s\S]+?\$\$/g, stash);
  // 3. Obsidian wikilink embeds ![[...]]
  out = out.replace(/!\[\[[^\]]+\]\]/g, stash);
  // 4. Markdown image links ![alt](url)
  out = out.replace(/!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)/g, stash);

  return { protectedText: out, tokens };
}

export function restoreMarkdownTokens(text: string, tokens: string[]): string {
  if (tokens.length === 0) return text;
  return text.replace(/@@VP_T(\d+)@@/g, (full, idxStr: string) => {
    const idx = Number(idxStr);
    return Number.isInteger(idx) && idx >= 0 && idx < tokens.length ? tokens[idx] : full;
  });
}

export function extractArticleOutline(body: string): string[] {
  const headings: string[] = [];
  let inFence = false;
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    if (/^(?:```|~~~)/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{1,3})\s+(.+)$/.exec(line.trim());
    if (m) {
      headings.push(`${m[1]} ${m[2].trim()}`);
    }
  }
  return headings;
}

/**
 * Splits Markdown body into coherent chunks <= maxChars along headings and paragraph boundaries,
 * never breaking inside fenced code blocks.
 */
export function splitMarkdownIntoChunks(body: string, maxChars = 3000): string[] {
  const normalized = body.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  // Group lines into atomic paragraphs/blocks first (keeping code fences intact)
  const units: string[] = [];
  let current: string[] = [];
  let fence = "";

  const flushUnit = () => {
    if (current.length > 0) {
      const joined = current.join("\n").trim();
      if (joined) units.push(joined);
      current = [];
    }
  };

  for (const line of normalized.split("\n")) {
    const trimmed = line.trim();
    if (fence) {
      current.push(line);
      if (trimmed.startsWith(fence) && [...trimmed].every((char) => char === fence[0])) {
        fence = "";
        flushUnit();
      }
      continue;
    }
    const opener = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (opener) {
      flushUnit();
      fence = opener[1];
      current.push(line);
      continue;
    }
    if (!trimmed) {
      flushUnit();
      continue;
    }
    if (/^#{1,3}\s+/.test(trimmed) && current.length > 0) {
      flushUnit();
    }
    current.push(line);
  }
  flushUnit();

  const chunks: string[] = [];
  let bucket = "";

  for (const unit of units) {
    if (/^(?:`{3,}|~{3,})/.test(unit)) {
      if (bucket) chunks.push(bucket);
      chunks.push(unit);
      bucket = "";
      continue;
    }
    if (unit.length > maxChars) {
      if (bucket.trim()) {
        chunks.push(bucket.trim());
        bucket = "";
      }
      // Hard-split oversized single block by lines
      let part = "";
      for (const ln of unit.split("\n")) {
        if (part && part.length + ln.length + 1 > maxChars) {
          chunks.push(part.trim());
          part = ln;
        } else {
          part = part ? `${part}\n${ln}` : ln;
        }
      }
      if (part.trim()) chunks.push(part.trim());
      continue;
    }

    const startsWithHeading = /^#{1,3}\s+/.test(unit);
    if (bucket && (bucket.length + unit.length + 2 > maxChars || (startsWithHeading && bucket.length > maxChars * 0.45))) {
      chunks.push(bucket.trim());
      bucket = unit;
    } else {
      bucket = bucket ? `${bucket}\n\n${unit}` : unit;
    }
  }

  if (bucket.trim()) {
    chunks.push(bucket.trim());
  }
  return chunks;
}

export function buildTranslatedFrontmatter(
  originalFrontmatter: string,
  sourceBasename: string,
  translatedTitle?: string
): string {
  try {
    const yaml = originalFrontmatter.replace(/^---\n/, "").replace(/^---[ \t]*\n?$/m, "");
    const properties = (yaml.trim() ? parseYaml(yaml) : null) as unknown;
    if (properties != null && (typeof properties !== "object" || Array.isArray(properties))) {
      return originalFrontmatter;
    }
    const translatedProperties: Record<string, unknown> = {
      ...(properties as Record<string, unknown> | null),
      translated_from: `[[${sourceBasename}]]`,
      translated_at: new Date().toISOString().slice(0, 10),
    };
    if (translatedTitle?.trim()) translatedProperties.title = translatedTitle.trim();
    return `---\n${stringifyYaml(translatedProperties).trimEnd()}\n---\n`;
  } catch {
    return originalFrontmatter;
  }
}

function buildSystemPrompt(style: TranslationStyle): string {
  return [
    STYLE_PROMPTS[style],
    "输出要求：",
    "1. 只输出译文 Markdown 正文，不要加“以下是译文：”等客套前缀或多余说明；",
    "2. 原文中出现的 `@@VP_T0@@`、`@@VP_T1@@` 等占位符（代表图片或代码块）必须原样保留在对应位置，绝不要修改或翻译占位符编号；",
    "3. 保留原有 Markdown 标题层级（# / ## / ###）、列表缩进、引用（>）、加粗与超链接 `[文字](url)` 结构。",
  ].join("\n");
}

export function cleanAiOutput(raw: string): string {
  return raw.replace(/\r\n/g, "\n").trim();
}

/** Deterministic 32-bit FNV-1a hex hash for fast note cache invalidation. */
export function hashTextFNV1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Determines whether a Markdown document is predominantly non-CJK foreign prose
 * (excluding code blocks, URLs, and embeds) and warrants automatic Chinese translation.
 */
export function shouldAutoTranslateMarkdown(rawMarkdown: string): boolean {
  const { body } = splitFrontmatter(rawMarkdown);
  const prose = body
    .replace(/^(?:```|~~~)[^\n]*\n[\s\S]*?\n(?:```|~~~)[ \t]*$/gm, " ")
    .replace(/\$\$[\s\S]+?\$\$/g, " ")
    .replace(/!\[\[[^\]]+\]\]/g, " ")
    .replace(/`[^`\n]+`/g, " ")
    .replace(/\]\([^)]+\)/g, ")")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/<[^>]+>/g, " ");

  const cjkCount = prose.match(/[\u4e00-\u9fff]/g)?.length ?? 0;
  const latinCount = prose.match(/[A-Za-z]/g)?.length ?? 0;
  if (latinCount < 180) return false;
  return cjkCount / (cjkCount + latinCount) < 0.15;
}

/** Checks if an inbound WeChat message explicitly asks to translate the attached link. */
export function hasExplicitTranslateKeyword(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/#翻译\b/i.test(trimmed) || trimmed.includes("#翻译")) return true;
  return /(?:^|[\s#])(?:翻译|译成中文|转中文|translate)(?:$|[\s:：,，。!！])/i.test(trimmed);
}

const STANDALONE_WIKI_MEDIA_RE = /^!\[\[[^\]]+\]\]$/;
const STANDALONE_MD_MEDIA_RE = /^!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)$/;
const HR_RE = /^(?:[-*_]\s*){3,}$/;
const HEADING_RE = /^#{1,6}\s+/;
const QUOTE_RE = /^\s*>/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const LIST_ITEM_START_RE = /^(?:[-*+]\s+|\d+[.)]\s+)/;

function isStandaloneMediaLine(trimmed: string): boolean {
  return STANDALONE_WIKI_MEDIA_RE.test(trimmed) || STANDALONE_MD_MEDIA_RE.test(trimmed);
}

/**
 * Splits Markdown body into semantically aligned blocks (headings, prose paragraphs,
 * list items, blockquotes, tables, code fences, math blocks, media embeds, rules).
 * Non-translatable media/code/hr blocks pass through untouched.
 */
export function parseMarkdownToAlignedBlocks(body: string): AlignedBlock[] {
  const normalized = body.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks: AlignedBlock[] = [];

  const pushBlock = (kind: AlignedBlockKind, sourceLines: string[], translatable: boolean) => {
    const source = sourceLines.join("\n").trim();
    if (!source) return;
    blocks.push({
      id: blocks.length,
      kind,
      source,
      translation: translatable ? "" : source,
      translatable,
    });
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 1. Fenced code block (``` or ~~~)
    const fenceMatch = /^(```|~~~)/.exec(trimmed);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const buf = [line];
      i++;
      while (i < lines.length) {
        buf.push(lines[i]);
        if (lines[i].trim().startsWith(fence)) {
          i++;
          break;
        }
        i++;
      }
      pushBlock("code", buf, false);
      continue;
    }

    // 2. Display math block ($$ ... $$)
    if (trimmed.startsWith("$$")) {
      const buf = [line];
      const closedOnSameLine = trimmed.length > 2 && trimmed.endsWith("$$");
      i++;
      if (!closedOnSameLine) {
        while (i < lines.length) {
          buf.push(lines[i]);
          if (lines[i].trim().endsWith("$$")) {
            i++;
            break;
          }
          i++;
        }
      }
      pushBlock("code", buf, false);
      continue;
    }

    // 3. Horizontal rule
    if (HR_RE.test(trimmed)) {
      pushBlock("hr", [line], false);
      i++;
      continue;
    }

    // 4. Standalone media / Obsidian embed
    if (isStandaloneMediaLine(trimmed)) {
      pushBlock("media", [line], false);
      i++;
      continue;
    }

    // 5. Heading
    if (HEADING_RE.test(trimmed)) {
      pushBlock("heading", [line], true);
      i++;
      continue;
    }

    // 6. Blockquote
    if (QUOTE_RE.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim() && QUOTE_RE.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      pushBlock("quote", buf, true);
      continue;
    }

    // 7. Markdown table
    if (TABLE_ROW_RE.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim() && TABLE_ROW_RE.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      pushBlock("table", buf, true);
      continue;
    }

    // 8. Top-level list item (with indented continuation / sub-bullets)
    if (LIST_ITEM_START_RE.test(line)) {
      const buf = [line];
      i++;
      while (i < lines.length) {
        const next = lines[i];
        const nextTrim = next.trim();
        if (!nextTrim) break;
        if (
          HEADING_RE.test(nextTrim) ||
          HR_RE.test(nextTrim) ||
          isStandaloneMediaLine(nextTrim) ||
          /^(```|~~~|\$\$)/.test(nextTrim) ||
          QUOTE_RE.test(next) ||
          TABLE_ROW_RE.test(next)
        ) {
          break;
        }
        // New top-level list item starts its own aligned block
        if (/^\S/.test(next) && LIST_ITEM_START_RE.test(next)) {
          break;
        }
        // Indented sub-item or wrapped continuation belongs to current list item
        if (/^\s+/.test(next)) {
          buf.push(next);
          i++;
          continue;
        }
        break;
      }
      pushBlock("list", buf, true);
      continue;
    }

    // 9. Prose paragraph
    const buf: string[] = [];
    while (i < lines.length) {
      const next = lines[i];
      const nextTrim = next.trim();
      if (!nextTrim) break;
      if (
        HEADING_RE.test(nextTrim) ||
        HR_RE.test(nextTrim) ||
        isStandaloneMediaLine(nextTrim) ||
        /^(```|~~~|\$\$)/.test(nextTrim) ||
        QUOTE_RE.test(next) ||
        TABLE_ROW_RE.test(next) ||
        LIST_ITEM_START_RE.test(next)
      ) {
        break;
      }
      buf.push(next);
      i++;
    }
    pushBlock("paragraph", buf, true);
  }

  return blocks;
}

/** Groups translatable blocks into context-preserving batches. */
export function groupAlignedBlocksIntoBatches(
  blocks: AlignedBlock[],
  maxChars = 2600,
  maxBlocksPerBatch = 12
): AlignedBlock[][] {
  const translatable = blocks.filter((b) => b.translatable);
  if (translatable.length === 0) return [];

  const batches: AlignedBlock[][] = [];
  let current: AlignedBlock[] = [];
  let currentChars = 0;

  for (const blk of translatable) {
    const blkChars = blk.source.length + 14;
    const isHeading = blk.kind === "heading";
    const exceedsCount = current.length >= maxBlocksPerBatch;
    const exceedsChars = current.length > 0 && currentChars + blkChars > maxChars;
    const splitAtHeading = current.length > 0 && isHeading && currentChars > maxChars * 0.45;

    if (exceedsCount || exceedsChars || splitAtHeading) {
      batches.push(current);
      current = [];
      currentChars = 0;
    }

    current.push(blk);
    currentChars += blkChars;
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

/**
 * Parses model output tagged with `<<<P12>>>` or `[P12]` back into a blockId -> text map.
 * Gracefully degrades to paragraph-sequential fallback if markers were omitted.
 */
export function parseMarkedBatchTranslation(
  rawOutput: string,
  expectedIds: number[]
): Map<number, string> {
  const result = new Map<number, string>();
  const expectedSet = new Set(expectedIds);
  const cleaned = cleanAiOutput(rawOutput);
  if (!cleaned || expectedIds.length === 0) return result;

  const markerRe = /(?:^|\n)\s*(?:<<<\s*P(\d+)\s*>>>|\[\s*P(\d+)\s*\])(?:[ \t]*(.*))?/gi;
  const matches: Array<{ id: number; index: number; bodyStart: number; inlineRest: string }> = [];

  let m: RegExpExecArray | null;
  while ((m = markerRe.exec(cleaned)) !== null) {
    const id = Number(m[1] ?? m[2]);
    if (!expectedSet.has(id)) continue;
    matches.push({
      id,
      index: m.index,
      bodyStart: m.index + m[0].length,
      inlineRest: (m[3] ?? "").trim(),
    });
  }

  if (matches.length > 0) {
    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const nextStart = i + 1 < matches.length ? matches[i + 1].index : cleaned.length;
      const tail = cleaned.slice(cur.bodyStart, nextStart).trim();
      const combined = cur.inlineRest
        ? tail
          ? `${cur.inlineRest}\n${tail}`
          : cur.inlineRest
        : tail;
      if (combined) {
        result.set(cur.id, combined);
      }
    }
    return result;
  }

  // Fallback when AI omitted all block markers
  if (expectedIds.length === 1) {
    result.set(expectedIds[0], cleaned);
    return result;
  }

  const segments = cleaned
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return result;

  const limit = Math.min(expectedIds.length, segments.length);
  for (let i = 0; i < limit; i++) {
    if (i === expectedIds.length - 1 && segments.length > expectedIds.length) {
      result.set(expectedIds[i], segments.slice(i).join("\n\n"));
    } else {
      result.set(expectedIds[i], segments[i]);
    }
  }
  return result;
}

/** Assembles aligned blocks into clean Chinese or interleaved bilingual Markdown. */
export function assembleAlignedMarkdown(
  blocks: AlignedBlock[],
  mode: "zh" | "bilingual"
): string {
  const parts: string[] = [];
  for (const b of blocks) {
    const src = b.source.trim();
    const zh = b.translation.trim();
    if (!b.translatable) {
      if (src) parts.push(src);
      continue;
    }
    if (mode === "zh") {
      parts.push(zh || src);
    } else {
      if (src && zh) {
        parts.push(`${src}\n\n${zh}`);
      } else {
        parts.push(zh || src);
      }
    }
  }
  return parts.filter(Boolean).join("\n\n").trim();
}

function buildAlignedSystemPrompt(style: TranslationStyle): string {
  return [
    STYLE_PROMPTS[style],
    "分段对齐输出要求（非常重要）：",
    "1. 输入内容被划分为多个带编号的段落标记，例如 `<<<P0>>>`、`<<<P1>>>`；",
    "2. 输出时必须按完全相同的顺序和编号，在每段译文前单独一行保留对应的 `<<<P数字>>>` 标记，切勿修改、合并、漏掉或翻译标记；",
    "3. 请通读整批段落后再意译，确保段落之间的代词、术语、因果与语气连贯流畅，不要因为分段标记而变成机械直译；",
    "4. 原文中出现的 `@@VP_T0@@`、`@@VP_T1@@` 等占位符（代表内联图片或公式）必须原样保留在对应位置；",
    "5. 保留原有 Markdown 标题层级（# / ## / ###）、列表符号、引用（>）、加粗与超链接 `[文字](url)` 结构；不要添加任何开场白或总结。",
  ].join("\n");
}

export class TranslationService {
  constructor(private ai: AIProvider) {}

  async translateSelection(text: string, opts: TranslateSelectionOptions): Promise<string> {
    const trimmed = text.trim();
    if (!trimmed) return "";

    const { protectedText, tokens } = protectMarkdownTokens(trimmed);
    const contextParts: string[] = [];
    if (opts.articleTitle?.trim()) contextParts.push(`所属文章标题：${opts.articleTitle.trim()}`);
    if (opts.contextHint?.trim()) contextParts.push(`补充语境/术语要求：${opts.contextHint.trim()}`);
    const userPrompt = [
      contextParts.length > 0 ? contextParts.join("\n") : "",
      "请将以下 Markdown 片段翻译为自然地道、符合上下文语境的中文：",
      "",
      protectedText,
    ]
      .filter(Boolean)
      .join("\n");

    let latest = "";
    const reply = await this.ai.streamChat(
      [{ role: "user", content: userPrompt }],
      (delta) => {
        latest += delta;
        opts.onChunk?.(restoreMarkdownTokens(latest, tokens));
      },
      {
        systemPrompt: buildSystemPrompt(opts.style),
        temperature: 0.2,
        signal: opts.signal,
      }
    );
    return cleanAiOutput(restoreMarkdownTokens(reply || latest, tokens));
  }

  async translateArticle(
    rawMarkdown: string,
    opts: TranslateArticleOptions
  ): Promise<{ markdown: string; translatedTitle: string; chunkCount: number }> {
    const { body } = splitFrontmatter(rawMarkdown);
    const chunks = splitMarkdownIntoChunks(body, 3000);
    if (chunks.length === 0) {
      return { markdown: body, translatedTitle: opts.title, chunkCount: 0 };
    }

    const outline = extractArticleOutline(body).slice(0, 24);
    const systemPrompt = buildSystemPrompt(opts.style);
    const translatedChunks: string[] = [];
    let rollingTail = "";

    for (let i = 0; i < chunks.length; i++) {
      if (opts.signal?.aborted) {
        const err = new Error("已停止生成");
        err.name = "AbortError";
        throw err;
      }

      const rawChunk = chunks[i];
      const { protectedText, tokens } = protectMarkdownTokens(rawChunk);
      if (tokens.length === 1 && protectedText.trim() === "@@VP_T0@@") {
        translatedChunks.push(rawChunk);
        continue;
      }

      const contextLines: string[] = [
        `文章标题：${opts.title}`,
        `进度：第 ${i + 1} / ${chunks.length} 部分`,
      ];
      if (outline.length > 0) {
        contextLines.push(`全文目录大纲：\n${outline.join("\n")}`);
      }
      if (opts.contextHint?.trim()) {
        contextLines.push(`术语与语境要求：${opts.contextHint.trim()}`);
      }
      if (rollingTail) {
        contextLines.push(`上一段译文结尾（供衔接语气与术语，无需重复翻译）：\n${rollingTail}`);
      }

      const baseUserPrompt = [
        contextLines.join("\n\n"),
        "请翻译以下本段正文内容：",
        "",
        protectedText,
      ].join("\n\n");

      const retryHint =
        tokens.length > 0
          ? `\n\n【重要提醒】上一次输出遗漏了受保护占位符，请务必原样保留全部占位符：${tokens
              .map((_, idx) => `@@VP_T${idx}@@`)
              .join("、")}`
          : "\n\n【重要提醒】上一次输出为空，请完整输出本段中文译文。";

      let reply = "";
      let isComplete = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (opts.signal?.aborted) {
          const err = new Error("已停止生成");
          err.name = "AbortError";
          throw err;
        }
        const userPrompt = attempt === 0 ? baseUserPrompt : `${baseUserPrompt}${retryHint}`;
        let chunkAcc = "";
        const rawReply = await this.ai.streamChat(
          [{ role: "user", content: userPrompt }],
          (delta) => {
            chunkAcc += delta;
            const partialCurrent = cleanAiOutput(restoreMarkdownTokens(chunkAcc, tokens));
            const previewBody = this.assembleBody(
              chunks.slice(0, i + 1),
              [...translatedChunks, partialCurrent],
              Boolean(opts.bilingual)
            );
            opts.onProgress?.({
              current: i + 1,
              total: chunks.length,
              partialMarkdown: previewBody,
            });
          },
          {
            systemPrompt,
            temperature: 0.2,
            signal: opts.signal,
          }
        );

        reply = rawReply || chunkAcc;
        isComplete = Boolean(reply.trim()) && tokens.every((_, index) => reply.includes(`@@VP_T${index}@@`));
        if (isComplete) break;
      }

      if (!isComplete) {
        throw new Error("模型返回的译文不完整，缺少正文、代码或媒体内容，请重试");
      }
      const finalChunk = cleanAiOutput(restoreMarkdownTokens(reply, tokens));
      translatedChunks.push(finalChunk);
      rollingTail = finalChunk.slice(-320).trim();

      opts.onProgress?.({
        current: i + 1,
        total: chunks.length,
        partialMarkdown: this.assembleBody(
          chunks.slice(0, i + 1),
          translatedChunks,
          Boolean(opts.bilingual)
        ),
      });
    }

    const translatedBody = this.assembleBody(chunks, translatedChunks, Boolean(opts.bilingual));
    const firstH1 = /^#\s+(.+)$/m.exec(translatedBody)?.[1]?.trim();
    const translatedTitle = firstH1 || opts.title;

    return {
      markdown: translatedBody,
      translatedTitle,
      chunkCount: chunks.length,
    };
  }

  /**
   * Translates full Markdown note into paragraph/block-aligned pairs while preserving
   * article outline, batch cohesion, and rolling cross-batch terminology continuity.
   */
  async translateBlocksAligned(
    rawMarkdown: string,
    opts: TranslateBlocksOptions
  ): Promise<{ blocks: AlignedBlock[]; translatedTitle: string; batchCount: number }> {
    const { body } = splitFrontmatter(rawMarkdown);
    const blocks = parseMarkdownToAlignedBlocks(body);
    const batches = groupAlignedBlocksIntoBatches(blocks);
    const totalTranslatable = blocks.filter((b) => b.translatable).length;

    if (batches.length === 0) {
      return { blocks, translatedTitle: opts.title, batchCount: 0 };
    }

    const outline = extractArticleOutline(body).slice(0, 24);
    const systemPrompt = buildAlignedSystemPrompt(opts.style);
    const blockById = new Map<number, AlignedBlock>(blocks.map((b) => [b.id, b]));
    let rollingTail = "";

    const countTranslated = (): number =>
      blocks.filter((b) => b.translatable && b.translation.trim().length > 0).length;

    for (let bi = 0; bi < batches.length; bi++) {
      if (opts.signal?.aborted) {
        const err = new Error("已停止生成");
        err.name = "AbortError";
        throw err;
      }

      const batch = batches[bi];
      const expectedIds = batch.map((b) => b.id);
      const tokenMap = new Map<number, string[]>();
      const markedInputs: string[] = [];

      for (const blk of batch) {
        const { protectedText, tokens } = protectMarkdownTokens(blk.source);
        tokenMap.set(blk.id, tokens);
        markedInputs.push(`<<<P${blk.id}>>>\n${protectedText}`);
      }

      const contextLines: string[] = [
        `文章标题：${opts.title}`,
        `进度：第 ${bi + 1} / ${batches.length} 批（共 ${expectedIds.length} 段）`,
      ];
      if (outline.length > 0) {
        contextLines.push(`全文目录大纲：\n${outline.join("\n")}`);
      }
      if (opts.contextHint?.trim()) {
        contextLines.push(`术语与语境要求：${opts.contextHint.trim()}`);
      }
      if (rollingTail) {
        contextLines.push(`前文末尾译文（供术语与语气衔接，无需重复翻译）：\n${rollingTail}`);
      }

      const userPrompt = [
        contextLines.join("\n\n"),
        "请按 `<<<P编号>>>` 对齐翻译以下段落：",
        "",
        markedInputs.join("\n\n"),
      ].join("\n\n");

      const applyParsed = (rawText: string) => {
        const parsed = parseMarkedBatchTranslation(rawText, expectedIds);
        for (const [id, text] of parsed) {
          const target = blockById.get(id);
          if (!target) continue;
          const tokens = tokenMap.get(id) ?? [];
          target.translation = cleanAiOutput(restoreMarkdownTokens(text, tokens));
        }
      };

      let batchAcc = "";
      let lastEmitAt = 0;
      const rawReply = await this.ai.streamChat(
        [{ role: "user", content: userPrompt }],
        (delta) => {
          batchAcc += delta;
          const now = Date.now();
          if (now - lastEmitAt >= 120) {
            lastEmitAt = now;
            applyParsed(batchAcc);
            opts.onUpdate?.({
              blocks,
              currentBatch: bi + 1,
              totalBatches: batches.length,
              doneBlocks: countTranslated(),
              totalTranslatable,
            });
          }
        },
        {
          systemPrompt,
          temperature: 0.2,
          signal: opts.signal,
        }
      );

      applyParsed(rawReply || batchAcc);

      // Targeted single-block repair if model skipped 1-3 markers in a multi-block batch
      const missingIds = expectedIds.filter((id) => !(blockById.get(id)?.translation.trim()));
      if (missingIds.length > 0 && missingIds.length <= 3 && !opts.signal?.aborted) {
        for (const mid of missingIds) {
          if (opts.signal?.aborted) break;
          const idx = blocks.findIndex((b) => b.id === mid);
          if (idx < 0) continue;
          const blk = blocks[idx];
          const prev = [...blocks.slice(0, idx)].reverse().find((b) => b.translatable);
          const next = blocks.slice(idx + 1).find((b) => b.translatable);
          blk.translation = await this.retranslateSingleBlock(blk.source, {
            title: opts.title,
            style: opts.style,
            contextHint: opts.contextHint,
            prevSource: prev?.source,
            prevTranslation: prev?.translation,
            nextSource: next?.source,
            signal: opts.signal,
          });
        }
      }

      // Update rolling tail from the last non-empty block in this batch
      for (let j = expectedIds.length - 1; j >= 0; j--) {
        const zh = blockById.get(expectedIds[j])?.translation.trim();
        if (zh) {
          rollingTail = zh.slice(-280).trim();
          break;
        }
      }

      opts.onUpdate?.({
        blocks,
        currentBatch: bi + 1,
        totalBatches: batches.length,
        doneBlocks: countTranslated(),
        totalTranslatable,
      });
    }

    const firstHeading = blocks.find((b) => b.kind === "heading" && b.translation.trim());
    const translatedTitle =
      firstHeading?.translation.replace(/^#+\s*/, "").trim() || opts.title;

    return {
      blocks,
      translatedTitle,
      batchCount: batches.length,
    };
  }

  /** Re-translates a single aligned block using its surrounding blocks as语境锚点. */
  async retranslateSingleBlock(
    source: string,
    opts: RetranslateBlockOptions
  ): Promise<string> {
    const trimmed = source.trim();
    if (!trimmed) return "";

    const { protectedText, tokens } = protectMarkdownTokens(trimmed);
    const contextParts: string[] = [`所属文章标题：${opts.title}`];
    if (opts.contextHint?.trim()) {
      contextParts.push(`术语与语境要求：${opts.contextHint.trim()}`);
    }
    if (opts.prevSource?.trim()) {
      contextParts.push(
        `上一段参考：\n原文：${opts.prevSource.trim().slice(0, 240)}${
          opts.prevTranslation?.trim() ? `\n译文：${opts.prevTranslation.trim().slice(0, 240)}` : ""
        }`
      );
    }
    if (opts.nextSource?.trim()) {
      contextParts.push(`下一段参考原文：\n${opts.nextSource.trim().slice(0, 240)}`);
    }

    const userPrompt = [
      contextParts.join("\n\n"),
      "请结合前后文语境，将以下这一段重新意译为更加自然地道、精准的中文（只输出该段译文）：",
      "",
      protectedText,
    ].join("\n\n");

    let latest = "";
    const reply = await this.ai.streamChat(
      [{ role: "user", content: userPrompt }],
      (delta) => {
        latest += delta;
      },
      {
        systemPrompt: buildSystemPrompt(opts.style),
        temperature: 0.25,
        signal: opts.signal,
      }
    );
    return cleanAiOutput(restoreMarkdownTokens(reply || latest, tokens));
  }

  private assembleBody(originals: string[], translations: string[], bilingual: boolean): string {
    if (!bilingual) {
      return translations.filter(Boolean).join("\n\n").trim();
    }
    const pairs: string[] = [];
    for (let i = 0; i < translations.length; i++) {
      const orig = originals[i]?.trim();
      const zh = translations[i]?.trim();
      if (orig && zh && orig !== zh) {
        pairs.push(`${orig}\n\n---\n\n${zh}`);
      } else if (zh || orig) {
        pairs.push(zh || orig || "");
      }
    }
    return pairs.join("\n\n").trim();
  }
}
