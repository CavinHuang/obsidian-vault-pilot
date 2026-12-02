import { uiAction } from "../utils/uiAction";
import { Editor, Modal, Notice, setIcon, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";

const HIGHLIGHT_COLORS = [
  { id: "emerald", label: "森绿", hex: "#1E7E57", bg: "rgba(30,126,87,0.18)" },
  { id: "amber", label: "琥珀", hex: "#D97706", bg: "rgba(217,119,6,0.2)" },
  { id: "sky", label: "晴蓝", hex: "#2563EB", bg: "rgba(37,99,235,0.18)" },
  { id: "rose", label: "陶红", hex: "#D95B38", bg: "rgba(217,91,56,0.2)" },
];

const QUICK_TAGS = ["#批注", "#金句", "#灵感", "#待深挖", "#复盘"];

export class AnnotationModal extends Modal {
  private noteText = "";
  private colorId = "emerald";
  private markSource = true;
  private sendToMemo = true;
  private selectedTags = new Set<string>(["#批注"]);

  private focusTimer: number | null = null;

  constructor(
    private plugin: VaultPilotPlugin,
    private editor: Editor,
    private file: TFile,
    private selection: string
  ) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vp-modal");

    // Crisp modal header
    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "highlighter");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    headText.createEl("h2", { text: "划词批注与摘录", cls: "vp-modal-title" });
    headText.createDiv({ text: "保留原文上下文，一键推送至速记台", cls: "vp-modal-sub" });

    // Editorial quote preview card with source file badge
    const quoteCard = contentEl.createDiv({ cls: "vp-anno-quote-card" });
    const quoteHead = quoteCard.createDiv({ cls: "vp-anno-quote-head" });
    const srcBadge = quoteHead.createSpan({ cls: "vp-anno-source-badge" });
    const srcIc = srcBadge.createSpan({ cls: "vp-svg-icon vp-muted-icon" });
    setIcon(srcIc, "file-text");
    srcBadge.createSpan({ text: this.file.basename });

    const charCount = quoteHead.createSpan({
      text: `${this.selection.length} 字`,
      cls: "vp-meta vp-num",
    });
    charCount.setAttribute("aria-label", "选中字数");

    const quoteText = quoteCard.createDiv({ cls: "vp-anno-quote-text" });
    quoteText.setText(this.selection.slice(0, 280) + (this.selection.length > 280 ? "…" : ""));

    const updateQuoteAccent = () => {
      const col = HIGHLIGHT_COLORS.find((c) => c.id === this.colorId) ?? HIGHLIGHT_COLORS[0];
      quoteCard.style.borderLeftColor = col.hex;
    };
    updateQuoteAccent();

    // Highlight color chips
    const colorRow = contentEl.createDiv({ cls: "vp-anno-colors" });
    colorRow.createSpan({ text: "标记色", cls: "vp-meta" });
    const colorBtns: HTMLButtonElement[] = [];
    for (const c of HIGHLIGHT_COLORS) {
      const btn = colorRow.createEl("button", {
        type: "button",
        cls: `vp-color-chip ${c.id === this.colorId ? "is-active" : ""}`,
      });
      const dot = btn.createSpan({ cls: "vp-color-dot" });
      dot.style.background = c.hex;
      btn.createSpan({ text: c.label });
      btn.addEventListener("click", () => {
        this.colorId = c.id;
        colorBtns.forEach((b) => b.removeClass("is-active"));
        btn.addClass("is-active");
        updateQuoteAccent();
      });
      colorBtns.push(btn);
    }

    // Clean note textarea
    const textarea = contentEl.createEl("textarea", {
      cls: "vp-textarea",
      attr: { rows: "4", placeholder: "写下你的思考、疑问或批注（Ctrl+Enter 立即推送）…" },
    });
    textarea.addEventListener("input", () => (this.noteText = textarea.value));
    textarea.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        uiAction(() => this.submit())();
      }
    });

    // Quick #tag chips
    const tagRow = contentEl.createDiv({ cls: "vp-anno-tags" });
    const tagLabel = tagRow.createSpan({ cls: "vp-meta vp-inline-flex" });
    const tagIc = tagLabel.createSpan({ cls: "vp-svg-icon vp-muted-icon" });
    setIcon(tagIc, "hash");
    tagLabel.createSpan({ text: "快捷标签" });

    for (const tag of QUICK_TAGS) {
      const chip = tagRow.createEl("button", {
        type: "button",
        text: tag,
        cls: `vp-tag-chip ${this.selectedTags.has(tag) ? "is-active" : ""}`,
      });
      chip.addEventListener("click", () => {
        if (this.selectedTags.has(tag)) {
          this.selectedTags.delete(tag);
          chip.removeClass("is-active");
        } else {
          this.selectedTags.add(tag);
          chip.addClass("is-active");
        }
      });
    }

    // Options
    const opts = contentEl.createDiv({ cls: "vp-anno-opts" });
    const opt1 = opts.createEl("label", { cls: "vp-checkbox-label" });
    const cb1 = opt1.createEl("input", { type: "checkbox" });
    cb1.checked = this.markSource;
    cb1.addEventListener("change", () => (this.markSource = cb1.checked));
    opt1.appendText("在原文中保留高亮标记与行内批注");

    const opt2 = opts.createEl("label", { cls: "vp-checkbox-label" });
    const cb2 = opt2.createEl("input", { type: "checkbox" });
    cb2.checked = this.sendToMemo;
    cb2.addEventListener("change", () => (this.sendToMemo = cb2.checked));
    opt2.appendText("同步推送至速记台（自动附带出处双链与所选标签）");

    // Footer with push-to-memo CTA
    const footer = contentEl.createDiv({ cls: "vp-modal-footer" });
    const kbdHint = footer.createSpan({ cls: "vp-meta vp-inline-flex" });
    kbdHint.createSpan({ text: "快捷键" });
    kbdHint.createSpan({ text: "Ctrl+Enter", cls: "vp-kbd" });

    const actions = footer.createDiv({ cls: "vp-modal-actions" });
    actions
      .createEl("button", { type: "button", text: "取消", cls: "vp-btn vp-btn-ghost" })
      .addEventListener("click", () => this.close());

    const submitBtn = actions.createEl("button", { type: "button", cls: "vp-btn vp-btn-primary" });
    const subIc = submitBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(subIc, "send");
    submitBtn.createSpan({ text: "推送至速记并保存" });
    submitBtn.addEventListener("click", uiAction(() => this.submit()));

    // 焦点计时器归属当前模态窗口，关闭后不能继续操作已销毁的输入框。
    this.focusTimer = contentEl.win.setTimeout(() => {
      this.focusTimer = null;
      if (textarea.isConnected) textarea.focus();
    }, 20);
  }

  onClose(): void {
    if (this.focusTimer !== null) this.contentEl.win.clearTimeout(this.focusTimer);
    this.focusTimer = null;
  }

  private async submit(): Promise<void> {
    const note = this.noteText.trim();
    if (this.markSource && this.selection) {
      const col = HIGHLIGHT_COLORS.find((c) => c.id === this.colorId) ?? HIGHLIGHT_COLORS[0];
      const replacement =
        this.colorId === "emerald"
          ? `==${this.selection}==${note ? ` %% 批注：${note} %%` : ""}`
          : `<mark style="background:${col.bg};padding:1px 4px;border-radius:4px;">${this.selection}</mark>${
              note ? ` %% 批注：${note} %%` : ""
            }`;
      this.editor.replaceSelection(replacement);
    }

    if (this.sendToMemo) {
      const excerpt = this.selection.replace(/\r?\n/g, " ").slice(0, 140);
      const link = `[[${this.file.path.replace(/\.md$/, "")}|${this.file.basename}]]`;
      const tagStr =
        this.selectedTags.size > 0
          ? Array.from(this.selectedTags).join(" ")
          : note
          ? "#批注"
          : "#摘录";
      const memoBody = note
        ? `${note} — 摘录「${excerpt}」 ${link} ${tagStr}`
        : `摘录「${excerpt}」 ${link} ${tagStr}`;
      await this.plugin.captureService.capture({
        type: "memo",
        content: memoBody,
        openAfter: false,
      });
    }

    new Notice(this.sendToMemo ? "已完成批注并推送至速记台" : "已完成原文高亮批注");
    this.plugin.refreshOpenViews();
    this.close();
  }
}
