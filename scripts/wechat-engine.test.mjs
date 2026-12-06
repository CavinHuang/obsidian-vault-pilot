import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const { outputFiles } = await build({
  stdin: {
    contents: `
      export {
        renderMarkdownToWeChatHtml,
        parseFrontmatter,
        WECHAT_THEME_ORDER,
        WECHAT_THEMES,
        WECHAT_HIGHLIGHT_LIST,
        inlineCssForWeChat,
        DEFAULT_IMAGE_FRAME_CONFIG,
        buildFramedImagePreviewHtml,
        expertSettingsFromString,
      } from "./src/features/WeChatFormatter";
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  write: false,
  format: "esm",
  plugins: [
    {
      name: "obsidian-stub",
      setup(builder) {
        builder.onResolve({ filter: /^obsidian$/ }, () => ({
          path: "obsidian",
          namespace: "stub",
        }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: `
            export class Notice {}
            export class TFile {}
            export class Component { load() {} unload() {} }
            export const MarkdownRenderer = { async render() {} };
            export function normalizePath(p) { return String(p || "").replace(/\\\\/g, "/"); }
            export function parseYaml(raw) {
              const out = {};
              const lines = String(raw || "").split(/\\r?\\n/);
              for (const line of lines) {
                const m = line.match(/^([^:#\\s]+):\\s*(.+)$/);
                if (m) out[m[1].trim()] = m[2].trim();
              }
              return out;
            }
            export async function loadMathJax() {}
            export function renderMath() { return { querySelector: () => null }; }
            export async function finishRenderMath() {}
            export async function requestUrl() { return { status: 200, json: {} }; }
          `,
        }));
      },
    },
  ],
});

const mod = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`
);

test("WeChat engine bundles 12 themes and 8 code highlight skins locally", () => {
  assert.equal(mod.WECHAT_THEME_ORDER.length, 12);
  assert.equal(mod.WECHAT_HIGHLIGHT_LIST.length, 8);
  for (const id of mod.WECHAT_THEME_ORDER) {
    assert.ok(mod.WECHAT_THEMES[id]?.css.includes(".vp-mp"), `Missing CSS for theme ${id}`);
  }
});

test("parseFrontmatter extracts metadata and theme override cleanly", () => {
  const sample = `---
title: 构建高可靠 Agent 流水线
author: Mason
digest: 实战总结
cover: 附件/cover.jpg
theme: orange-heart
highlight: github-dark
need_open_comment: true
only_fans_can_comment: false
---

## 第一章
正文内容
`;
  const parsed = mod.parseFrontmatter(sample);
  assert.equal(parsed.meta.title, "构建高可靠 Agent 流水线");
  assert.equal(parsed.meta.author, "Mason");
  assert.equal(parsed.meta.digest, "实战总结");
  assert.equal(parsed.meta.cover, "附件/cover.jpg");
  assert.equal(parsed.meta.theme, "orange-heart");
  assert.equal(parsed.meta.highlight, "github-dark");
  assert.equal(parsed.meta.needOpenComment, true);
  assert.equal(parsed.meta.onlyFansCanComment, false);
  assert.match(parsed.body.trim(), /^## 第一章/);
});

test("renderMarkdownToWeChatHtml renders Callouts, hljs code blocks with line numbers, tables, math & footnotes", async () => {
  const md = `---
title: 测试 NoteToMP 渲染
---

> [!tip] 关键实践
> 使用内联样式保证微信公众号兼容。

\`\`\`ts
const greet = (name: string): string => \`Hello \${name}\`;
\`\`\`

这里是一个公式 $E = mc^2$ 和外链 [Obsidian 官网](https://obsidian.md)。

| 列1 | 列2 |
| --- | --- |
| A | B |
`;

  const res = await mod.renderMarkdownToWeChatHtml({
    markdown: md,
    themeId: "mason-green",
    options: {
      highlightTheme: "atom-one-dark",
      headingStyle: "numbered",
      linkStyle: "footnote",
      macCodeBlock: true,
      lineNumber: true,
      showFooterCard: true,
      fontSizePx: 15.5,
    },
  });

  assert.equal(res.meta.title, "测试 NoteToMP 渲染");
  assert.equal(res.footnoteCount, 1);
  assert.ok(res.scopedHtml.includes("vp-mp-callout-abstract"), "Should render tip callout");
  assert.ok(
    res.scopedHtml.includes('<span class="vp-mp-callout-title">关键实践</span>'),
    "Should render custom callout title once in header"
  );
  const calloutContentMatch = res.scopedHtml.match(
    /<div class="vp-mp-callout-content">([\s\S]*?)<\/div>/
  );
  assert.ok(calloutContentMatch, "Should render callout body");
  assert.ok(
    !calloutContentMatch[1].includes("关键实践"),
    "Callout custom title must not be repeated inside callout content"
  );
  assert.ok(res.scopedHtml.includes("hljs-keyword"), "Should syntax-highlight TypeScript keywords");
  assert.ok(res.scopedHtml.includes("vp-mp-code-linenums"), "Should include line numbers");
  assert.ok(res.scopedHtml.includes("vp-mp-code-macbar"), "Should include Mac code dots header");
  assert.ok(res.scopedHtml.includes("<table>"), "Should render GFM table");
  assert.ok(res.scopedHtml.includes("https://obsidian.md"), "Should extract external link footnote");
  assert.ok(res.scopedHtml.includes("vp-mp-footer-card"), "Should append footer card");
  assert.ok(res.inlinedHtml.includes('style="font-size:15.5px'), "Should inline root typography");
});

test("parseFrontmatter supports localized NoteToMP Chinese keys & crops", () => {
  const md = `---
标题: 中文工作流文章
作者: 孙博士
摘要: 摘要信息
封面: cover.png
样式: orange-heart
代码高亮: nord
封面裁剪: true
禁用图片背景: true
---

正文内容
`;
  const parsed = mod.parseFrontmatter(md);
  assert.equal(parsed.meta.title, "中文工作流文章");
  assert.equal(parsed.meta.author, "孙博士");
  assert.equal(parsed.meta.digest, "摘要信息");
  assert.equal(parsed.meta.cover, "cover.png");
  assert.equal(parsed.meta.theme, "orange-heart");
  assert.equal(parsed.meta.highlight, "nord");
  assert.equal(parsed.meta.picCrop235_1, "0_0_1_0.5");
  assert.equal(parsed.meta.picCrop1_1, "0_0.525_0.404_1");
  assert.equal(parsed.meta.disableImageBackground, true);
});

test("buildFramedImagePreviewHtml renders macOS dots bar, gradient frame and watermark", async () => {
  const html = mod.buildFramedImagePreviewHtml(
    "https://example.com/demo.png",
    "示例图片",
    mod.DEFAULT_IMAGE_FRAME_CONFIG
  );
  assert.ok(html.includes("#ff5f56"), "Includes macOS red close dot");
  assert.ok(html.includes("linear-gradient("), "Includes gradient wrapper");
  assert.ok(html.includes("VaultPilot"), "Includes configured watermark text");

  const rendered = await mod.renderMarkdownToWeChatHtml({
    markdown: "![pic](https://example.com/demo.png)",
    themeId: "mason-green",
    options: { imageFrameConfig: mod.DEFAULT_IMAGE_FRAME_CONFIG },
  });
  assert.ok(rendered.scopedHtml.includes("#ff5f56"), "Image renders with macOS frame");

  const disabled = await mod.renderMarkdownToWeChatHtml({
    markdown: "---\n禁用图片背景: true\n---\n\n![pic](https://example.com/demo.png)",
    themeId: "mason-green",
    options: { imageFrameConfig: mod.DEFAULT_IMAGE_FRAME_CONFIG },
  });
  assert.ok(!disabled.scopedHtml.includes("#ff5f56"), "Respects disable_image_background");
});

test("expertSettingsFromString merges custom frontmatter key aliases", () => {
  const exp = mod.expertSettingsFromString("frontmatter:\n  title: custom_title\n");
  assert.ok(exp.frontmatter.title);
  assert.equal(exp.frontmatter.author, "作者");
});
