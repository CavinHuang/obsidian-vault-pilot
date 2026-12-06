import { App, parseYaml, TFile } from "obsidian";
import { WeChatHighlightId, WeChatMpAccount, WeChatThemeId } from "../../settings/types";
import { WECHAT_HIGHLIGHT_MAP } from "./highlights";
import { WECHAT_THEMES } from "./themes";

export interface WeChatExpertFrontmatterMap {
  title: string;
  author: string;
  digest: string;
  content_source_url: string;
  cover: string;
  thumb_media_id: string;
  need_open_comment: string;
  only_fans_can_comment: string;
  appid: string;
  theme: string;
  highlight: string;
  crop: string;
  css: string;
  disable_image_background: string;
}

export interface WeChatExpertRenderOptions {
  h1?: string | number | Record<string, unknown>;
  h2?: string | number | Record<string, unknown>;
  h3?: string | number | Record<string, unknown>;
  code?: number;
  callout?: Record<string, unknown>;
}

export interface WeChatExpertSettings {
  render?: WeChatExpertRenderOptions;
  frontmatter: WeChatExpertFrontmatterMap;
}

export const DEFAULT_EXPERT_SETTINGS: WeChatExpertSettings = {
  render: undefined,
  frontmatter: {
    title: "标题",
    author: "作者",
    digest: "摘要",
    content_source_url: "原文地址",
    cover: "封面",
    thumb_media_id: "封面素材ID",
    need_open_comment: "打开评论",
    only_fans_can_comment: "仅粉丝可评论",
    appid: "公众号",
    theme: "样式",
    highlight: "代码高亮",
    crop: "封面裁剪",
    css: "自定义样式笔记",
    disable_image_background: "禁用图片背景",
  },
};

/** Parses expert YAML configuration note content. */
export function expertSettingsFromString(content: string): WeChatExpertSettings {
  const cleaned = content.replace(/```ya?ml/gi, "").replace(/```/g, "").trim();
  let parsed: Partial<WeChatExpertSettings> = {};
  try {
    const res = parseYaml(cleaned);
    if (res && typeof res === "object") {
      parsed = res as Partial<WeChatExpertSettings>;
    }
  } catch {
    parsed = {};
  }
  return {
    render: parsed.render,
    frontmatter: {
      ...DEFAULT_EXPERT_SETTINGS.frontmatter,
      ...(parsed.frontmatter || {}),
    },
  };
}

/** Loads optional expert settings from a vault markdown note. */
export async function loadExpertSettings(
  app: App,
  notePath: string
): Promise<WeChatExpertSettings> {
  const clean = notePath.trim();
  if (!clean) return DEFAULT_EXPERT_SETTINGS;
  const file =
    app.metadataCache.getFirstLinkpathDest(clean.replace(/\.md$/i, ""), "") ??
    app.vault.getAbstractFileByPath(clean);
  if (!(file instanceof TFile)) return DEFAULT_EXPERT_SETTINGS;
  const raw = await app.vault.cachedRead(file);
  return expertSettingsFromString(raw);
}

function pickFrontmatterValue(
  fm: Record<string, unknown>,
  localizedKey: string,
  englishFallbackKey: string
): unknown {
  const raw = fm[localizedKey] !== undefined ? fm[localizedKey] : fm[englishFallbackKey];
  if (Array.isArray(raw)) return raw[0];
  return raw;
}

function strVal(val: unknown): string {
  return typeof val === "string" ? val.trim() : typeof val === "number" ? String(val) : "";
}

/** Resolves NoteToMP metadata from Obsidian metadataCache supporting localized + English frontmatter keys. */
export function resolveNoteFrontmatterMeta(
  app: App,
  file: TFile | null,
  accounts: WeChatMpAccount[],
  expert: WeChatExpertSettings = DEFAULT_EXPERT_SETTINGS
): {
  title?: string;
  author?: string;
  digest?: string;
  cover?: string;
  thumbMediaId?: string;
  contentSourceUrl?: string;
  needOpenComment?: boolean;
  onlyFansCanComment?: boolean;
  appid?: string;
  theme?: WeChatThemeId;
  highlight?: WeChatHighlightId;
  picCrop235_1?: string;
  picCrop1_1?: string;
  cssNote?: string;
  disableImageBackground?: boolean;
} {
  if (!file) return {};
  const fm = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
  if (!fm) return {};
  const keys = expert.frontmatter;

  const title = strVal(pickFrontmatterValue(fm, keys.title, "title"));
  const author = strVal(pickFrontmatterValue(fm, keys.author, "author"));
  const digest = strVal(
    pickFrontmatterValue(fm, keys.digest, "digest") ?? fm.summary ?? fm.description
  );
  const cover = strVal(pickFrontmatterValue(fm, keys.cover, "cover") ?? fm.banner);
  const thumbMediaId = strVal(pickFrontmatterValue(fm, keys.thumb_media_id, "thumb_media_id"));
  const contentSourceUrl = strVal(
    pickFrontmatterValue(fm, keys.content_source_url, "content_source_url")
  );
  const rawComment = pickFrontmatterValue(fm, keys.need_open_comment, "need_open_comment");
  const rawFans = pickFrontmatterValue(fm, keys.only_fans_can_comment, "only_fans_can_comment");

  let appid = strVal(pickFrontmatterValue(fm, keys.appid, "appid"));
  if (appid && !appid.startsWith("wx")) {
    const matched = accounts.find((a) => a.name === appid || a.id === appid);
    if (matched) appid = matched.appid;
  }

  const rawTheme = strVal(pickFrontmatterValue(fm, keys.theme, "theme"));
  let theme: WeChatThemeId | undefined;
  if (rawTheme) {
    if (rawTheme in WECHAT_THEMES) {
      theme = rawTheme as WeChatThemeId;
    } else {
      const byName = Object.values(WECHAT_THEMES).find((t) => t.name === rawTheme);
      if (byName) theme = byName.id;
    }
  }

  const rawHighlight = strVal(pickFrontmatterValue(fm, keys.highlight, "highlight"));
  let highlight: WeChatHighlightId | undefined;
  if (rawHighlight) {
    if (rawHighlight in WECHAT_HIGHLIGHT_MAP) {
      highlight = rawHighlight as WeChatHighlightId;
    } else {
      const byName = Object.values(WECHAT_HIGHLIGHT_MAP).find(
        (h) => h.name.toLowerCase() === rawHighlight.toLowerCase()
      );
      if (byName) highlight = byName.id;
    }
  }

  const cropRaw = pickFrontmatterValue(fm, keys.crop, "crop");
  const picCrop235_1 = cropRaw ? "0_0_1_0.5" : undefined;
  const picCrop1_1 = cropRaw ? "0_0.525_0.404_1" : undefined;

  const cssNote = strVal(pickFrontmatterValue(fm, keys.css, "css"));
  const disableBgRaw = pickFrontmatterValue(
    fm,
    keys.disable_image_background,
    "disable_image_background"
  );

  return {
    title: title || undefined,
    author: author || undefined,
    digest: digest || undefined,
    cover: cover || undefined,
    thumbMediaId: thumbMediaId || undefined,
    contentSourceUrl: contentSourceUrl || undefined,
    needOpenComment: rawComment !== undefined ? Boolean(rawComment) : undefined,
    onlyFansCanComment: rawFans !== undefined ? Boolean(rawFans) : undefined,
    appid: appid || undefined,
    theme,
    highlight,
    picCrop235_1,
    picCrop1_1,
    cssNote: cssNote || undefined,
    disableImageBackground: disableBgRaw !== undefined ? Boolean(disableBgRaw) : undefined,
  };
}
