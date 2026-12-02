import { uiAction } from "../utils/uiAction";
import { Modal, Notice, setIcon, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";
import { ExtractedRecallCard } from "../core/RecallService";
import { RecallCardState } from "../settings/types";

function previewNextIntervalDays(state: RecallCardState, rating: 1 | 2 | 3 | 4): number {
  if (rating === 1) return 1;
  if (state.repetitions === 0) return rating === 4 ? 3 : 1;
  if (state.repetitions === 1) return rating === 2 ? 3 : rating === 4 ? 7 : 5;
  const mult = rating === 2 ? 1.2 : rating === 4 ? state.easeFactor * 1.3 : state.easeFactor;
  return Math.max(1, Math.round(state.intervalDays * mult));
}

function formatIntervalLabel(days: number): string {
  if (days < 30) return `${days} 天`;
  const months = (days / 30).toFixed(1).replace(/\.0$/, "");
  return `${months} 个月`;
}

export class RecallModal extends Modal {
  private closed = false;
  private grading = false;
  private cards: ExtractedRecallCard[] = [];
  private idx = 0;
  private revealed = false;
  private goodCount = 0;
  private bodyEl!: HTMLElement;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(private plugin: VaultPilotPlugin, private scopeFile?: TFile) {
    super(plugin.app);
  }

  onOpen(): void {
    this.closed = false;
    uiAction(() => this.loadCards(), "复习卡片加载失败，请重试")();
  }

  private async loadCards(): Promise<void> {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vp-modal");

    // Crisp header
    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "brain");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    headText.createEl("h2", {
      text: this.scopeFile ? `间隔重复 · ${this.scopeFile.basename}` : "间隔重复抽认卡",
      cls: "vp-modal-title",
    });
    headText.createDiv({
      text: "SM-2 自适应排期 · Space 翻转揭示 · 1-4 键盘评分",
      cls: "vp-modal-sub",
    });

    this.bodyEl = contentEl.createDiv({ cls: "vp-recall-body" });
    const loading = this.bodyEl.createDiv({ cls: "vp-ai-status" });
    const spin = loading.createSpan({ cls: "vp-svg-icon vp-spin vp-accent-icon" });
    setIcon(spin, "loader-2");
    loading.createSpan({ text: "正在扫描 ==高亮== 与 {{c1::挖空}} 知识卡片…" });

    this.cards = await this.plugin.recallService.getDueCards(this.scopeFile);
    // 模态框可能在扫描期间关闭，此时不能再注册键盘监听或渲染。
    if (this.closed) return;
    this.renderCard();

    this.keyHandler = (e: KeyboardEvent) => {
      if (this.cards.length === 0 || this.idx >= this.cards.length) return;
      if (e.code === "Space" && !this.revealed) {
        e.preventDefault();
        this.revealed = true;
        this.renderCard();
      } else if (this.revealed && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        uiAction(() => this.grade(Number(e.key) as 1 | 2 | 3 | 4))();
      }
    };
    contentEl.win.addEventListener("keydown", this.keyHandler);
  }

  onClose(): void {
    this.closed = true;
    if (this.keyHandler) {
      this.contentEl.win.removeEventListener("keydown", this.keyHandler);
      this.keyHandler = null;
    }
  }

  private async grade(rating: 1 | 2 | 3 | 4): Promise<void> {
    if (this.grading || this.closed) return;
    const card = this.cards[this.idx];
    if (!card) return;
    // 键盘连按和按钮共享一次 admission，持久化成功后才推进进度。
    this.grading = true;
    try {
      await this.plugin.recallService.gradeCard(card, rating);
      if (this.closed) return;
      if (rating >= 3) this.goodCount++;
      this.idx++;
      this.revealed = false;
      this.renderCard();
    } finally {
      this.grading = false;
    }
  }

  private renderCard(): void {
    this.bodyEl.empty();

    if (this.cards.length === 0) {
      const empty = this.bodyEl.createDiv({ cls: "vp-recall-complete" });
      const ic = empty.createSpan({ cls: "vp-recall-complete-icon vp-svg-icon vp-accent-icon" });
      setIcon(ic, "check-circle-2");
      empty.createDiv({ text: "今日暂无待复习卡片", cls: "vp-recall-complete-title" });
      empty.createDiv({
        text: "在任意笔记中使用 ==高亮文本== 或 {{c1::挖空答案}} 即可自动提取为复习卡片。",
        cls: "vp-empty-inline",
      });
      return;
    }

    if (this.idx >= this.cards.length) {
      const rate = Math.round((this.goodCount / Math.max(1, this.cards.length)) * 100);
      const done = this.bodyEl.createDiv({ cls: "vp-recall-complete" });
      const ic = done.createSpan({ cls: "vp-recall-complete-icon vp-svg-icon vp-accent-icon" });
      setIcon(ic, "award");
      done.createDiv({ text: "本轮复习已完成", cls: "vp-recall-complete-title" });
      done.createDiv({
        text: `共完成 ${this.cards.length} 张卡片 · 掌握率 ${rate}% · 已按 SM-2 排期下次复习`,
        cls: "vp-recall-complete-stats vp-num",
      });
      const closeBtn = done.createEl("button", {
        type: "button",
        text: "返回工作区",
        cls: "vp-btn vp-btn-primary",
      });
      closeBtn.addEventListener("click", () => this.close());
      return;
    }

    const card = this.cards[this.idx];
    const pct = Math.round(((this.idx + (this.revealed ? 0.5 : 0)) / this.cards.length) * 100);

    // Progress bar + numeric counter + source breadcrumb
    const progressWrap = this.bodyEl.createDiv({ cls: "vp-recall-progress-wrap" });
    const progressHead = progressWrap.createDiv({ cls: "vp-recall-progress" });

    const counter = progressHead.createSpan({ cls: "vp-recall-counter vp-num" });
    counter.setText(`${this.idx + 1} / ${this.cards.length}`);

    const breadcrumb = progressHead.createEl("button", {
      type: "button",
      cls: "vp-recall-breadcrumb",
      attr: { title: `打开来源笔记：${card.filePath}` },
    });
    const bIc = breadcrumb.createSpan({ cls: "vp-svg-icon vp-muted-icon" });
    setIcon(bIc, "file-text");
    const folder = card.filePath.includes("/") ? card.filePath.slice(0, card.filePath.lastIndexOf("/")) : "根目录";
    breadcrumb.createSpan({ text: `${folder} / ${card.fileName}` });
    breadcrumb.addEventListener("click", uiAction(async () => {
      const f = this.plugin.app.vault.getAbstractFileByPath(card.filePath);
      if (f instanceof TFile) {
        await this.plugin.app.workspace.getLeaf(false).openFile(f);
        this.close();
      }
    }));

    const track = progressWrap.createDiv({ cls: "vp-progress-track" });
    const fill = track.createDiv({ cls: "vp-progress-fill" });
    fill.style.width = `${Math.max(4, pct)}%`;

    // Tactile flashcard stage
    const stage = this.bodyEl.createDiv({ cls: "vp-recall-stage" });
    const cardBox = stage.createDiv({
      cls: `vp-recall-card ${this.revealed ? "is-revealed" : ""}`,
    });

    const cardMeta = cardBox.createDiv({ cls: "vp-recall-card-meta" });
    const isCloze = card.id.startsWith("rc_");
    cardMeta.createSpan({
      text: isCloze ? "挖空卡片" : "高亮摘录",
      cls: "vp-badge vp-badge-accent",
    });
    cardMeta.createSpan({
      text:
        card.state.repetitions > 0
          ? `已复习 ${card.state.repetitions} 次 · 难度系数 ${card.state.easeFactor.toFixed(2)}`
          : "首次复习",
      cls: "vp-meta vp-num",
    });

    // Render prompt with styled cloze blank pill
    const promptEl = cardBox.createDiv({ cls: "vp-recall-prompt" });
    this.renderPromptWithBlank(promptEl, card.prompt);

    if (!this.revealed) {
      cardBox.addEventListener("click", () => {
        this.revealed = true;
        this.renderCard();
      });

      const revealBtn = this.bodyEl.createEl("button", {
        type: "button",
        cls: "vp-btn vp-btn-primary vp-recall-reveal-btn",
      });
      const eyeIc = revealBtn.createSpan({ cls: "vp-svg-icon" });
      setIcon(eyeIc, "eye");
      revealBtn.createSpan({ text: "翻转揭示答案" });
      revealBtn.createSpan({ text: "Space", cls: "vp-kbd" });
      revealBtn.addEventListener("click", () => {
        this.revealed = true;
        this.renderCard();
      });
    } else {
      const ans = cardBox.createDiv({ cls: "vp-recall-answer" });
      const ansHead = ans.createDiv({ cls: "vp-recall-answer-head" });
      const ansIc = ansHead.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
      setIcon(ansIc, "check-circle-2");
      ansHead.createSpan({ text: "参考答案" });
      ans.createDiv({ text: card.answer, cls: "vp-recall-answer-text" });

      // 4 color-coded SM-2 rating pills with next-interval preview
      const rateRow = this.bodyEl.createDiv({ cls: "vp-recall-rates" });
      const ratings: { r: 1 | 2 | 3 | 4; label: string; modCls: string }[] = [
        { r: 1, label: "重来", modCls: "is-again" },
        { r: 2, label: "困难", modCls: "is-hard" },
        { r: 3, label: "良好", modCls: "is-good" },
        { r: 4, label: "简单", modCls: "is-easy" },
      ];

      for (const item of ratings) {
        const nextDays = previewNextIntervalDays(card.state, item.r);
        const btn = rateRow.createEl("button", {
          type: "button",
          cls: `vp-recall-rate-btn ${item.modCls}`,
        });
        const top = btn.createDiv({ cls: "vp-recall-rate-top" });
        top.createEl("kbd", { text: String(item.r), cls: "vp-kbd" });
        top.createSpan({ text: item.label });
        btn.createDiv({
          text: formatIntervalLabel(nextDays),
          cls: "vp-recall-rate-interval vp-num",
        });
        btn.addEventListener("click", uiAction(() => this.grade(item.r)));
      }
    }
  }

  private renderPromptWithBlank(container: HTMLElement, prompt: string): void {
    const token = "[  ______  ]";
    const parts = prompt.split(token);
    for (let i = 0; i < parts.length; i++) {
      if (parts[i]) container.appendText(parts[i]);
      if (i < parts.length - 1) {
        container.createSpan({
          text: this.revealed ? this.cards[this.idx]?.answer ?? "…" : "待回忆",
          cls: `vp-recall-blank ${this.revealed ? "is-revealed" : ""}`,
        });
      }
    }
  }
}

export function toggleClozeMaskInReadingView(): void {
  const active = document.body.classList.toggle("vp-cloze-mask");
  new Notice(active ? "已开启阅读挖空遮罩（悬停或点击高亮揭示答案）" : "已关闭阅读挖空遮罩");
}
