import { WeChatThemeId } from "../../settings/types";

export interface WeChatThemeDef {
  id: WeChatThemeId;
  name: string;
  subtitle: string;
  accent: string;
  accentSoft: string;
  paperBg: string;
  text: string;
  muted: string;
  border: string;
  codeBg: string;
  footerBrand: string;
  footerSub: string;
  css: string;
}

/**
 * Shared structural inline CSS rules adapted from NoteToMP (`inline-css.ts`, MIT)
 * for Callouts, code frames, math formulas, tables, footnotes, and images.
 */
export const BASE_INLINE_CSS = `
.vp-mp {
  padding: 0;
  margin: 0 auto;
  word-break: break-word;
  overflow-wrap: break-word;
  -webkit-font-smoothing: antialiased;
}
.vp-mp-callout {
  border: none;
  padding: 13px 16px;
  display: flex;
  flex-direction: column;
  margin: 16px 0;
  border-radius: 8px;
}
.vp-mp-callout-title-wrap {
  display: flex;
  flex-direction: row;
  align-items: center;
  font-size: 15px;
  font-weight: 700;
  margin-bottom: 6px;
}
.vp-mp-callout-icon {
  display: inline-block;
  width: 17px;
  height: 17px;
  flex-shrink: 0;
}
.vp-mp-callout-title {
  margin-left: 7px;
  line-height: 1.4;
}
.vp-mp-callout-content {
  color: #262626;
  font-size: 14.5px;
  line-height: 1.72;
}
.vp-mp-callout-content p {
  margin: 4px 0;
}
.vp-mp-callout-note {
  color: #086ddd;
  background-color: rgba(8, 109, 221, 0.08);
  border-left: 3px solid #086ddd;
}
.vp-mp-callout-abstract {
  color: #0284c7;
  background-color: rgba(2, 132, 199, 0.08);
  border-left: 3px solid #0284c7;
}
.vp-mp-callout-success {
  color: #16a34a;
  background-color: rgba(22, 163, 74, 0.09);
  border-left: 3px solid #16a34a;
}
.vp-mp-callout-question {
  color: #d97706;
  background-color: rgba(217, 119, 6, 0.09);
  border-left: 3px solid #d97706;
}
.vp-mp-callout-failure {
  color: #dc2626;
  background-color: rgba(220, 38, 38, 0.08);
  border-left: 3px solid #dc2626;
}
.vp-mp-callout-example {
  color: #7c3aed;
  background-color: rgba(124, 58, 237, 0.08);
  border-left: 3px solid #7c3aed;
}
.vp-mp-callout-quote {
  color: #52525b;
  background-color: rgba(113, 113, 122, 0.09);
  border-left: 3px solid #71717a;
}
.vp-mp-code-wrap {
  margin: 16px 0;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid rgba(15, 23, 42, 0.10);
}
.vp-mp-code-macbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 13px;
  background: rgba(15, 23, 42, 0.05);
  border-bottom: 1px solid rgba(15, 23, 42, 0.07);
}
.vp-mp-code-macbar.is-dark {
  background: rgba(255, 255, 255, 0.05);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.vp-mp-code-dots {
  display: inline-block;
  line-height: 1;
}
.vp-mp-dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 6px;
}
.vp-mp-dot-r { background: #ff5f56; }
.vp-mp-dot-y { background: #ffbd2e; }
.vp-mp-dot-g { background: #27c93f; }
.vp-mp-code-lang {
  font-family: Menlo, Consolas, Monaco, monospace;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  opacity: 0.65;
}
.vp-mp pre.vp-mp-code {
  margin: 0;
  padding: 13px 15px;
  overflow-x: auto;
  font-family: Menlo, Consolas, Monaco, "Courier New", monospace;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre;
  word-break: normal;
}
.vp-mp pre.vp-mp-code.has-linenum {
  display: flex;
  align-items: flex-start;
  padding-left: 10px;
}
.vp-mp-code-linenums {
  flex-shrink: 0;
  padding-right: 11px;
  margin-right: 11px;
  border-right: 1px solid rgba(128, 128, 128, 0.22);
  text-align: right;
  user-select: none;
  opacity: 0.45;
  font-family: Menlo, Consolas, Monaco, monospace;
  font-size: 12.5px;
  line-height: 1.6;
}
.vp-mp-code-linenums span {
  display: block;
}
.vp-mp-code-body {
  flex: 1;
  min-width: 0;
  font-family: Menlo, Consolas, Monaco, "Courier New", monospace;
  font-size: 13px;
  line-height: 1.6;
}
.vp-mp-block-math {
  margin: 18px 0;
  text-align: center;
  overflow-x: auto;
}
.vp-mp-inline-math {
  display: inline-block;
  vertical-align: middle;
  margin: 0 2px;
}
.vp-mp figure.vp-mp-figure {
  margin: 18px 0;
  text-align: center;
}
.vp-mp figcaption.vp-mp-figcaption {
  margin-top: 8px;
  text-align: center;
  font-size: 12.5px;
  line-height: 1.5;
  opacity: 0.72;
}
.vp-mp img.vp-mp-img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
  border-radius: 6px;
}
.vp-mp img.vp-mp-img.has-frame {
  padding: 5px;
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.12);
  border-radius: 10px;
  box-shadow: 0 6px 20px -12px rgba(0, 0, 0, 0.22);
}
.vp-mp .vp-mp-footnotes {
  margin-top: 28px;
  padding-top: 16px;
  border-top: 1px solid rgba(15, 23, 42, 0.12);
}
.vp-mp .vp-mp-footnotes-title {
  margin: 0 0 10px;
  font-size: 12.5px;
  font-weight: 800;
  letter-spacing: 0.06em;
  opacity: 0.75;
}
.vp-mp .vp-mp-footnotes-item {
  font-size: 12.5px;
  line-height: 1.65;
  margin: 0 0 5px;
  word-break: break-all;
}
`;

function buildThemeCss(t: {
  paperBg: string;
  text: string;
  muted: string;
  heading: string;
  accent: string;
  accentSoft: string;
  border: string;
  quoteBg: string;
  quoteBorder: string;
  h1Css?: string;
  h2Css?: string;
  h3Css?: string;
  tableHeadBg: string;
  tableStripeBg: string;
  strongColor?: string;
}): string {
  return `
.vp-mp {
  background-color: ${t.paperBg};
  color: ${t.text};
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif;
  line-height: 1.82;
  letter-spacing: 0.015em;
}
.vp-mp h1 {
  margin: 26px 0 16px;
  font-size: 22px;
  font-weight: 800;
  line-height: 1.38;
  color: ${t.heading};
  ${t.h1Css ?? `padding-bottom: 10px; border-bottom: 2px solid ${t.accent};`}
}
.vp-mp h2 {
  margin: 26px 0 13px;
  font-size: 18.5px;
  font-weight: 800;
  line-height: 1.42;
  color: ${t.heading};
  ${t.h2Css ?? `padding-left: 11px; border-left: 4px solid ${t.accent};`}
}
.vp-mp h3 {
  margin: 20px 0 10px;
  font-size: 16.5px;
  font-weight: 700;
  line-height: 1.45;
  color: ${t.heading};
  ${t.h3Css ?? ""}
}
.vp-mp h4, .vp-mp h5, .vp-mp h6 {
  margin: 16px 0 8px;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.5;
  color: ${t.heading};
}
.vp-mp p {
  margin: 0 0 15px;
  color: ${t.text};
}
.vp-mp strong {
  font-weight: 700;
  color: ${t.strongColor ?? t.heading};
}
.vp-mp em {
  font-style: italic;
}
.vp-mp del {
  color: ${t.muted};
  text-decoration: line-through;
}
.vp-mp mark {
  background-color: ${t.accentSoft};
  color: ${t.heading};
  padding: 1px 5px;
  border-radius: 3px;
}
.vp-mp code.vp-mp-inline-code {
  font-family: Menlo, Consolas, Monaco, monospace;
  font-size: 0.88em;
  padding: 2px 6px;
  border-radius: 4px;
  background-color: ${t.accentSoft};
  color: ${t.accent};
  border: 1px solid ${t.border};
  word-break: break-all;
}
.vp-mp blockquote {
  margin: 16px 0;
  padding: 12px 15px;
  border-left: 3.5px solid ${t.quoteBorder};
  background-color: ${t.quoteBg};
  border-radius: 0 8px 8px 0;
  color: ${t.muted};
}
.vp-mp blockquote p:last-child {
  margin-bottom: 0;
}
.vp-mp ul, .vp-mp ol {
  margin: 12px 0 16px;
  padding-left: 22px;
  color: ${t.text};
}
.vp-mp li {
  margin: 5px 0;
  line-height: 1.75;
}
.vp-mp hr {
  border: none;
  height: 1px;
  background-color: ${t.border};
  margin: 24px 0;
}
.vp-mp table {
  width: 100%;
  border-collapse: collapse;
  margin: 18px 0;
  font-size: 13.5px;
  border: 1px solid ${t.border};
}
.vp-mp th {
  padding: 9px 11px;
  text-align: left;
  background-color: ${t.tableHeadBg};
  color: ${t.accent};
  font-weight: 700;
  border: 1px solid ${t.border};
}
.vp-mp td {
  padding: 8px 11px;
  border: 1px solid ${t.border};
  color: ${t.text};
}
.vp-mp tbody tr:nth-child(even) td {
  background-color: ${t.tableStripeBg};
}
.vp-mp a.vp-mp-link {
  color: ${t.accent};
  text-decoration: none;
  border-bottom: 1px solid ${t.accent};
}
.vp-mp sup.vp-mp-sup {
  color: ${t.accent};
  font-size: 11px;
  font-weight: 700;
  margin-left: 1px;
}
.vp-mp .vp-mp-footnotes-title {
  color: ${t.heading};
}
.vp-mp .vp-mp-footnotes-item {
  color: ${t.muted};
}
.vp-mp .vp-mp-footer-card {
  margin-top: 28px;
  padding: 15px 16px;
  border-radius: 10px;
  background-color: ${t.accentSoft};
  border: 1px solid ${t.border};
  text-align: center;
}
.vp-mp .vp-mp-footer-brand {
  font-size: 14px;
  font-weight: 800;
  color: ${t.accent};
  margin-bottom: 4px;
}
.vp-mp .vp-mp-footer-sub {
  font-size: 12.5px;
  color: ${t.muted};
}
`;
}

export const WECHAT_THEME_LIST: WeChatThemeDef[] = [
  {
    id: "obsidian-light",
    name: "Obsidian 默认清雅",
    subtitle: "经典笔记风 · 原汁原味",
    accent: "#5264d8",
    accentSoft: "#eef2ff",
    paperBg: "#ffffff",
    text: "#222222",
    muted: "#5f6b7a",
    border: "#e2e8f0",
    codeBg: "#f8fafc",
    footerBrand: "Obsidian Note · 知识沉淀手记",
    footerSub: "在本地保留灵感，优雅分发每一次思考",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#222222",
      muted: "#5f6b7a",
      heading: "#111827",
      accent: "#5264d8",
      accentSoft: "#eef2ff",
      border: "#e2e8f0",
      quoteBg: "#f8fafc",
      quoteBorder: "#5264d8",
      h2Css: "padding-bottom: 6px; border-bottom: 1px solid #e2e8f0;",
      tableHeadBg: "#eef2ff",
      tableStripeBg: "#f8fafc",
    }),
  },
  {
    id: "mason-green",
    name: "Mason 极客绿",
    subtitle: "极客深绿 · 工程实战",
    accent: "#16a34a",
    accentSoft: "#f0fdf4",
    paperBg: "#ffffff",
    text: "#18221d",
    muted: "#5b6d64",
    border: "#dce7e1",
    codeBg: "#0b0f0e",
    footerBrand: "Mason Builds · Build AI. Ship Real Things.",
    footerSub: "工程实战 · AI Agent · 独立产品构建手记",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#18221d",
      muted: "#5b6d64",
      heading: "#0b0f0e",
      accent: "#16a34a",
      accentSoft: "#f0fdf4",
      border: "#dce7e1",
      quoteBg: "#f0fdf4",
      quoteBorder: "#16a34a",
      tableHeadBg: "#f0fdf4",
      tableStripeBg: "#f8fcf9",
    }),
  },
  {
    id: "apple-minimal",
    name: "苹果极简白",
    subtitle: "Clean Apple · 精致留白",
    accent: "#0071e3",
    accentSoft: "#f2f7fd",
    paperBg: "#ffffff",
    text: "#1d1d1f",
    muted: "#6e6e73",
    border: "#e5e5ea",
    codeBg: "#f5f5f7",
    footerBrand: "Think Clean · 简洁数字阅读",
    footerSub: "Less, but better · 聚焦文字本身的张力",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#1d1d1f",
      muted: "#6e6e73",
      heading: "#000000",
      accent: "#0071e3",
      accentSoft: "#f2f7fd",
      border: "#e5e5ea",
      quoteBg: "#f5f5f7",
      quoteBorder: "#0071e3",
      h1Css: "letter-spacing: -0.02em; padding-bottom: 12px; border-bottom: 1px solid #e5e5ea;",
      h2Css: "letter-spacing: -0.015em; padding-left: 10px; border-left: 3px solid #0071e3;",
      tableHeadBg: "#f5f5f7",
      tableStripeBg: "#fafafa",
    }),
  },
  {
    id: "orange-heart",
    name: "橙心暖阳",
    subtitle: "OrangeHeart · 经典高赞",
    accent: "#ef7060",
    accentSoft: "#fff5f3",
    paperBg: "#ffffff",
    text: "#2c2c2c",
    muted: "#707070",
    border: "#f3ded9",
    codeBg: "#fdf5f3",
    footerBrand: "温暖洞察 · OrangeHeart 专栏",
    footerSub: "把复杂的洞见讲得清澈动人",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#2c2c2c",
      muted: "#707070",
      heading: "#222222",
      accent: "#ef7060",
      accentSoft: "#fff5f3",
      border: "#f3ded9",
      quoteBg: "#fff8f6",
      quoteBorder: "#ef7060",
      h2Css: "display: inline-block; padding: 3px 12px; border-radius: 6px; background: #ef7060; color: #ffffff;",
      h3Css: "padding-left: 8px; border-left: 3px solid #ef7060;",
      tableHeadBg: "#fff5f3",
      tableStripeBg: "#fffbfa",
      strongColor: "#d94f3d",
    }),
  },
  {
    id: "editorial-warm",
    name: "暖纸人文",
    subtitle: "暖纸陶土 · 深度阅读",
    accent: "#c2410c",
    accentSoft: "#fff7ed",
    paperBg: "#fbf8f3",
    text: "#2c2520",
    muted: "#7c7067",
    border: "#e8dfd5",
    codeBg: "#1e1a17",
    footerBrand: "阅读与思考沉淀 · Warm Editorial",
    footerSub: "保持独立思考，记录长期复利",
    css: buildThemeCss({
      paperBg: "#fbf8f3",
      text: "#2c2520",
      muted: "#7c7067",
      heading: "#1c1613",
      accent: "#c2410c",
      accentSoft: "#fff7ed",
      border: "#e8dfd5",
      quoteBg: "#fff7ed",
      quoteBorder: "#c2410c",
      tableHeadBg: "#fff7ed",
      tableStripeBg: "#f9f3eb",
    }),
  },
  {
    id: "cobalt-tech",
    name: "深海科技蓝",
    subtitle: "克制钴蓝 · 架构解析",
    accent: "#1d4ed8",
    accentSoft: "#eff6ff",
    paperBg: "#ffffff",
    text: "#1e293b",
    muted: "#64748b",
    border: "#dbe4f0",
    codeBg: "#0f172a",
    footerBrand: "Deep Tech & Systems · 技术深潜",
    footerSub: "架构拆解 · 工程规范 · 性能实测",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#1e293b",
      muted: "#64748b",
      heading: "#0f172a",
      accent: "#1d4ed8",
      accentSoft: "#eff6ff",
      border: "#dbe4f0",
      quoteBg: "#eff6ff",
      quoteBorder: "#1d4ed8",
      tableHeadBg: "#eff6ff",
      tableStripeBg: "#f8fafc",
    }),
  },
  {
    id: "minimal-magazine",
    name: "极简杂志黑白",
    subtitle: "瑞士单色 · 清晰留白",
    accent: "#18181b",
    accentSoft: "#f4f4f5",
    paperBg: "#ffffff",
    text: "#27272a",
    muted: "#71717a",
    border: "#e4e4e7",
    codeBg: "#141417",
    footerBrand: "MINIMAL MAGAZINE · 极简专栏",
    footerSub: "克制排版 · 信息密度与留白的平衡",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#27272a",
      muted: "#71717a",
      heading: "#09090b",
      accent: "#18181b",
      accentSoft: "#f4f4f5",
      border: "#e4e4e7",
      quoteBg: "#f4f4f5",
      quoteBorder: "#18181b",
      tableHeadBg: "#f4f4f5",
      tableStripeBg: "#fafafa",
    }),
  },
  {
    id: "mist-bamboo",
    name: "竹影清新",
    subtitle: "青竹微雾 · 柔和舒展",
    accent: "#2d6a4f",
    accentSoft: "#edf6f0",
    paperBg: "#fcfdfb",
    text: "#1f3028",
    muted: "#5f756a",
    border: "#d6e6dc",
    codeBg: "#13221c",
    footerBrand: "竹影清风 · 知识花园笔记",
    footerSub: "温和清晰的长文阅读体验",
    css: buildThemeCss({
      paperBg: "#fcfdfb",
      text: "#1f3028",
      muted: "#5f756a",
      heading: "#12261e",
      accent: "#2d6a4f",
      accentSoft: "#edf6f0",
      border: "#d6e6dc",
      quoteBg: "#edf6f0",
      quoteBorder: "#2d6a4f",
      tableHeadBg: "#edf6f0",
      tableStripeBg: "#f6faf7",
    }),
  },
  {
    id: "violet-grace",
    name: "优雅紫韵",
    subtitle: "Grace Violet · 质感专栏",
    accent: "#6d28d9",
    accentSoft: "#f5f3ff",
    paperBg: "#ffffff",
    text: "#272038",
    muted: "#6b647e",
    border: "#e9e3f5",
    codeBg: "#1a1728",
    footerBrand: "Violet Grace · 产品与美学思考",
    footerSub: "兼具逻辑深度与美学表达的写作风尚",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#272038",
      muted: "#6b647e",
      heading: "#19112b",
      accent: "#6d28d9",
      accentSoft: "#f5f3ff",
      border: "#e9e3f5",
      quoteBg: "#f5f3ff",
      quoteBorder: "#6d28d9",
      h2Css: "padding: 4px 12px; background: #f5f3ff; border-left: 4px solid #6d28d9; border-radius: 0 6px 6px 0;",
      tableHeadBg: "#f5f3ff",
      tableStripeBg: "#faf8ff",
    }),
  },
  {
    id: "rose-editorial",
    name: "蔷薇刊物",
    subtitle: "人文随笔 · 轻盈温柔",
    accent: "#be123c",
    accentSoft: "#fff1f2",
    paperBg: "#fffdfd",
    text: "#2d1f24",
    muted: "#7a636b",
    border: "#f3dfe4",
    codeBg: "#25171c",
    footerBrand: "Rose Journal · 生活与随笔集",
    footerSub: "缓慢而坚定地记录世界与自己",
    css: buildThemeCss({
      paperBg: "#fffdfd",
      text: "#2d1f24",
      muted: "#7a636b",
      heading: "#1f1216",
      accent: "#be123c",
      accentSoft: "#fff1f2",
      border: "#f3dfe4",
      quoteBg: "#fff1f2",
      quoteBorder: "#be123c",
      tableHeadBg: "#fff1f2",
      tableStripeBg: "#fff8f9",
    }),
  },
  {
    id: "indigo-classic",
    name: "学院靛蓝",
    subtitle: "学术周刊 · 清晰条目",
    accent: "#3730a3",
    accentSoft: "#eef2ff",
    paperBg: "#ffffff",
    text: "#1e2336",
    muted: "#5b647d",
    border: "#dde2f0",
    codeBg: "#0f172a",
    footerBrand: "Academic Digest · 深度周刊",
    footerSub: "结构化梳理方法论、论文笔记与一线实践",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#1e2336",
      muted: "#5b647d",
      heading: "#0f152a",
      accent: "#3730a3",
      accentSoft: "#eef2ff",
      border: "#dde2f0",
      quoteBg: "#eef2ff",
      quoteBorder: "#3730a3",
      h2Css: "border-bottom: 1.5px dashed #c7d2fe; padding-bottom: 6px;",
      tableHeadBg: "#eef2ff",
      tableStripeBg: "#f8faff",
    }),
  },
  {
    id: "custom",
    name: "自定义 CSS 笔记",
    subtitle: "读取库内 CSS 笔记",
    accent: "#0ea5e9",
    accentSoft: "#f0f9ff",
    paperBg: "#ffffff",
    text: "#1e293b",
    muted: "#64748b",
    border: "#e2e8f0",
    codeBg: "#0f172a",
    footerBrand: "Custom Editorial · 个性化样式",
    footerSub: "由库内自定义 CSS 笔记实时驱动渲染",
    css: buildThemeCss({
      paperBg: "#ffffff",
      text: "#1e293b",
      muted: "#64748b",
      heading: "#0f172a",
      accent: "#0ea5e9",
      accentSoft: "#f0f9ff",
      border: "#e2e8f0",
      quoteBg: "#f8fafc",
      quoteBorder: "#0ea5e9",
      tableHeadBg: "#f0f9ff",
      tableStripeBg: "#f8fafc",
    }),
  },
];

export const WECHAT_THEME_ORDER: WeChatThemeId[] = WECHAT_THEME_LIST.map((t) => t.id);

export const WECHAT_THEMES: Record<WeChatThemeId, WeChatThemeDef> = WECHAT_THEME_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<WeChatThemeId, WeChatThemeDef>
);
