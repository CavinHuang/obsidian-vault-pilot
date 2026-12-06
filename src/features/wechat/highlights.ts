import { WeChatHighlightId } from "../../settings/types";

export interface WeChatHighlightDef {
  id: WeChatHighlightId;
  name: string;
  isDark: boolean;
  bg: string;
  fg: string;
  css: string;
}

export const WECHAT_HIGHLIGHT_LIST: WeChatHighlightDef[] = [
  {
    id: "xcode",
    name: "Xcode Clean",
    isDark: false,
    bg: "#f8fafc",
    fg: "#1e293b",
    css: `
.vp-mp pre.vp-mp-code, .vp-mp .hljs { background: #f8fafc; color: #1e293b; }
.vp-mp .hljs-comment, .vp-mp .hljs-quote { color: #007400; font-style: italic; }
.vp-mp .hljs-keyword, .vp-mp .hljs-selector-tag, .vp-mp .hljs-literal, .vp-mp .hljs-name, .vp-mp .hljs-tag { color: #aa0d91; font-weight: 600; }
.vp-mp .hljs-string, .vp-mp .hljs-meta .hljs-string { color: #c41a16; }
.vp-mp .hljs-number, .vp-mp .hljs-symbol { color: #1c00cf; }
.vp-mp .hljs-title, .vp-mp .hljs-section, .vp-mp .hljs-attr, .vp-mp .hljs-attribute { color: #26474b; }
.vp-mp .hljs-built_in, .vp-mp .hljs-type, .vp-mp .hljs-class .hljs-title { color: #5c2699; }
.vp-mp .hljs-variable, .vp-mp .hljs-template-variable { color: #3f6e74; }
.vp-mp .hljs-meta { color: #643820; }
.vp-mp .hljs-addition { color: #15803d; background: #dcfce7; }
.vp-mp .hljs-deletion { color: #b91c1c; background: #fee2e2; }
`,
  },
  {
    id: "github",
    name: "GitHub Light",
    isDark: false,
    bg: "#f6f8fa",
    fg: "#24292e",
    css: `
.vp-mp pre.vp-mp-code, .vp-mp .hljs { background: #f6f8fa; color: #24292e; }
.vp-mp .hljs-comment, .vp-mp .hljs-quote { color: #6a737d; font-style: italic; }
.vp-mp .hljs-keyword, .vp-mp .hljs-selector-tag, .vp-mp .hljs-subst { color: #d73a49; font-weight: 600; }
.vp-mp .hljs-string, .vp-mp .hljs-doctag { color: #032f62; }
.vp-mp .hljs-number, .vp-mp .hljs-literal, .vp-mp .hljs-variable, .vp-mp .hljs-template-variable { color: #005cc5; }
.vp-mp .hljs-title, .vp-mp .hljs-section, .vp-mp .hljs-built_in { color: #6f42c1; }
.vp-mp .hljs-attr, .vp-mp .hljs-attribute { color: #005cc5; }
.vp-mp .hljs-tag, .vp-mp .hljs-name { color: #22863a; }
.vp-mp .hljs-meta { color: #735c0f; }
.vp-mp .hljs-addition { color: #22863a; background: #f0fff4; }
.vp-mp .hljs-deletion { color: #b31d28; background: #ffeef0; }
`,
  },
  {
    id: "atom-one-dark",
    name: "Atom One Dark",
    isDark: true,
    bg: "#1e222a",
    fg: "#abb2bf",
    css: `
.vp-mp pre.vp-mp-code, .vp-mp .hljs { background: #1e222a; color: #abb2bf; }
.vp-mp .hljs-comment, .vp-mp .hljs-quote { color: #7f848e; font-style: italic; }
.vp-mp .hljs-keyword, .vp-mp .hljs-selector-tag, .vp-mp .hljs-doctag { color: #c678dd; font-weight: 600; }
.vp-mp .hljs-string, .vp-mp .hljs-regexp, .vp-mp .hljs-addition { color: #98c379; }
.vp-mp .hljs-number, .vp-mp .hljs-literal, .vp-mp .hljs-attr, .vp-mp .hljs-variable, .vp-mp .hljs-template-variable { color: #d19a66; }
.vp-mp .hljs-title, .vp-mp .hljs-section { color: #61aeee; }
.vp-mp .hljs-built_in, .vp-mp .hljs-type, .vp-mp .hljs-class .hljs-title { color: #e5c07b; }
.vp-mp .hljs-name, .vp-mp .hljs-tag, .vp-mp .hljs-deletion { color: #e06c75; }
.vp-mp .hljs-meta { color: #56b6c2; }
`,
  },
  {
    id: "github-dark",
    name: "GitHub Dark",
    isDark: true,
    bg: "#0d1117",
    fg: "#e6edf3",
    css: `
.vp-mp pre.vp-mp-code, .vp-mp .hljs { background: #0d1117; color: #e6edf3; }
.vp-mp .hljs-comment, .vp-mp .hljs-quote { color: #8b949e; font-style: italic; }
.vp-mp .hljs-keyword, .vp-mp .hljs-selector-tag, .vp-mp .hljs-type { color: #ff7b72; font-weight: 600; }
.vp-mp .hljs-string, .vp-mp .hljs-meta .hljs-string { color: #a5d6ff; }
.vp-mp .hljs-number, .vp-mp .hljs-literal, .vp-mp .hljs-attr, .vp-mp .hljs-variable { color: #79c0ff; }
.vp-mp .hljs-title, .vp-mp .hljs-section { color: #d2a8ff; }
.vp-mp .hljs-built_in, .vp-mp .hljs-symbol { color: #ffa657; }
.vp-mp .hljs-name, .vp-mp .hljs-tag { color: #7ee787; }
.vp-mp .hljs-meta { color: #79c0ff; }
.vp-mp .hljs-addition { color: #aff5b4; background: #033a16; }
.vp-mp .hljs-deletion { color: #ffdcd7; background: #67060c; }
`,
  },
  {
    id: "atom-one-light",
    name: "Atom One Light",
    isDark: false,
    bg: "#fafafa",
    fg: "#383a42",
    css: `
.vp-mp pre.vp-mp-code, .vp-mp .hljs { background: #fafafa; color: #383a42; }
.vp-mp .hljs-comment, .vp-mp .hljs-quote { color: #a0a1a7; font-style: italic; }
.vp-mp .hljs-keyword, .vp-mp .hljs-selector-tag { color: #a626a4; font-weight: 600; }
.vp-mp .hljs-string, .vp-mp .hljs-addition { color: #50a14f; }
.vp-mp .hljs-number, .vp-mp .hljs-literal, .vp-mp .hljs-attr, .vp-mp .hljs-variable { color: #986801; }
.vp-mp .hljs-title, .vp-mp .hljs-section { color: #4078f2; }
.vp-mp .hljs-built_in, .vp-mp .hljs-type { color: #c18401; }
.vp-mp .hljs-name, .vp-mp .hljs-tag, .vp-mp .hljs-deletion { color: #e45649; }
.vp-mp .hljs-meta { color: #0184bc; }
`,
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    isDark: true,
    bg: "#1a1b26",
    fg: "#c0caf5",
    css: `
.vp-mp pre.vp-mp-code, .vp-mp .hljs { background: #1a1b26; color: #c0caf5; }
.vp-mp .hljs-comment, .vp-mp .hljs-quote { color: #565f89; font-style: italic; }
.vp-mp .hljs-keyword, .vp-mp .hljs-selector-tag { color: #bb9af7; font-weight: 600; }
.vp-mp .hljs-string, .vp-mp .hljs-addition { color: #9ece6a; }
.vp-mp .hljs-number, .vp-mp .hljs-literal { color: #ff9e64; }
.vp-mp .hljs-title, .vp-mp .hljs-section { color: #7aa2f7; }
.vp-mp .hljs-built_in, .vp-mp .hljs-type { color: #2ac3de; }
.vp-mp .hljs-attr, .vp-mp .hljs-variable { color: #7dcfff; }
.vp-mp .hljs-name, .vp-mp .hljs-tag, .vp-mp .hljs-deletion { color: #f7768e; }
.vp-mp .hljs-meta { color: #e0af68; }
`,
  },
  {
    id: "nord",
    name: "Nord Arctic",
    isDark: true,
    bg: "#2e3440",
    fg: "#d8dee9",
    css: `
.vp-mp pre.vp-mp-code, .vp-mp .hljs { background: #2e3440; color: #d8dee9; }
.vp-mp .hljs-comment, .vp-mp .hljs-quote { color: #7b88a1; font-style: italic; }
.vp-mp .hljs-keyword, .vp-mp .hljs-selector-tag { color: #81a1c1; font-weight: 600; }
.vp-mp .hljs-string, .vp-mp .hljs-addition { color: #a3be8c; }
.vp-mp .hljs-number, .vp-mp .hljs-literal { color: #b48ead; }
.vp-mp .hljs-title, .vp-mp .hljs-section, .vp-mp .hljs-built_in { color: #88c0d0; }
.vp-mp .hljs-attr, .vp-mp .hljs-type { color: #8fbcbb; }
.vp-mp .hljs-name, .vp-mp .hljs-tag, .vp-mp .hljs-deletion { color: #bf616a; }
.vp-mp .hljs-meta { color: #ebcb8b; }
`,
  },
  {
    id: "solarized-light",
    name: "Solarized Warm",
    isDark: false,
    bg: "#fdf6e3",
    fg: "#586e75",
    css: `
.vp-mp pre.vp-mp-code, .vp-mp .hljs { background: #fdf6e3; color: #586e75; }
.vp-mp .hljs-comment, .vp-mp .hljs-quote { color: #93a1a1; font-style: italic; }
.vp-mp .hljs-keyword, .vp-mp .hljs-selector-tag, .vp-mp .hljs-addition { color: #859900; font-weight: 600; }
.vp-mp .hljs-string, .vp-mp .hljs-number, .vp-mp .hljs-literal { color: #2aa198; }
.vp-mp .hljs-title, .vp-mp .hljs-section { color: #268bd2; }
.vp-mp .hljs-built_in, .vp-mp .hljs-type { color: #b58900; }
.vp-mp .hljs-attr, .vp-mp .hljs-variable { color: #cb4b16; }
.vp-mp .hljs-name, .vp-mp .hljs-tag, .vp-mp .hljs-deletion { color: #dc322f; }
.vp-mp .hljs-meta { color: #6c71c4; }
`,
  },
];

export const WECHAT_HIGHLIGHT_MAP: Record<WeChatHighlightId, WeChatHighlightDef> =
  WECHAT_HIGHLIGHT_LIST.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<WeChatHighlightId, WeChatHighlightDef>
  );
