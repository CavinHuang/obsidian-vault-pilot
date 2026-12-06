import { App, MarkdownView, Modal, Notice } from "obsidian";
import React from "react";
import { createRoot, Root } from "react-dom/client";

interface WidgetPreset {
  id: string;
  name: string;
  desc: string;
  snippet: string;
}

const WIDGET_PRESETS: WidgetPreset[] = [
  {
    id: "callout-tip",
    name: "核心提示卡片",
    desc: "高亮重点结论，微信内自动转成圆角提示框",
    snippet: `\n> [!tip] 核心要点\n> 在这里写一段精炼的关键总结，阅读时一眼抓住核心。\n`,
  },
  {
    id: "callout-warning",
    name: "避坑警告卡片",
    desc: "琥珀色注意事项块",
    snippet: `\n> [!warning] 注意事项\n> 请确保公众号后台「IP 白名单」已配置本机出口公网 IP。\n`,
  },
  {
    id: "quote-golden",
    name: "金句引言条",
    desc: "竖线左边框引言格式",
    snippet: `\n> 真正的高效不是做得更快，而是只做真正重要且可持续沉淀的事情。\n`,
  },
  {
    id: "table-compare",
    name: "核心对比表格",
    desc: "自带公众号斑马纹表头配色",
    snippet: `\n| 维度 | 传统方案 | VaultPilot NoteToMP |\n| --- | --- | --- |\n| 排版耗时 | 手动调格式 20 分钟 | 一键纯内联样式 1 秒生成 |\n| 主题切换 | 单一固定 | 本地内置 12 套精选主题 |\n| 图片背景 | 需外链在线生成 | 本地画布实时合成渐变 + macOS 边框 |\n`,
  },
  {
    id: "divider-page",
    name: "贴图卡片分页线",
    desc: "在「贴图」模式「按分割线切片」下自动分成独立卡片",
    snippet: `\n---\n\n## 下一张卡片标题\n\n`,
  },
  {
    id: "frontmatter-full",
    name: "文章发布元信息头",
    desc: "完整声明标题、作者、摘要、封面与主题锁定",
    snippet: `---\n标题: \n作者: \n摘要: \n封面: \n样式: mason-green\n代码高亮: xcode\n---\n\n`,
  },
];

/** Local zero-iframe style widget picker modal (replaces NoteToMP WidgetsModal). */
export class WidgetsModal extends Modal {
  private root: Root | null = null;

  constructor(app: App) {
    super(app);
  }

  private insertMarkdown(snippet: string): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view?.editor) {
      new Notice("请先打开并聚焦一篇 Markdown 笔记编辑窗口");
      return;
    }
    view.editor.replaceSelection(snippet);
    new Notice("已插入样式小部件");
    this.close();
  }

  onOpen(): void {
    this.setTitle("插入样式小部件");
    this.modalEl.addClass("nmp-modal-widgets");
    this.root = createRoot(this.contentEl);
    this.root.render(
      <div className="nmp-widgets-grid">
        {WIDGET_PRESETS.map((w) => (
          <button
            key={w.id}
            type="button"
            className="nmp-widget-card"
            onClick={() => this.insertMarkdown(w.snippet)}
          >
            <div className="nmp-widget-name">{w.name}</div>
            <div className="nmp-widget-desc">{w.desc}</div>
            <pre className="nmp-widget-code">{w.snippet.trim()}</pre>
          </button>
        ))}
      </div>
    );
  }

  onClose(): void {
    this.root?.unmount();
    this.root = null;
    this.contentEl.empty();
  }
}
