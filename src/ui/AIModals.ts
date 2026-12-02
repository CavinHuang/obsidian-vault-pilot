import { uiAction } from "../utils/uiAction";
import { App, MarkdownView, Modal, normalizePath, Notice, setIcon, TFile } from "obsidian";
import type VaultPilotPlugin from "../main";
import { FilingSuggestion } from "../ai/FilingAdvisor";
import { LinkSuggestion } from "../ai/LinkRecommender";
import { TriageProposal } from "../ai/TriageAssistant";
import { daysAgo, formatDate, getIsoWeekLabel } from "../utils/dates";
import { sanitizeFileName } from "../utils/paths";

export class LinkSuggesterModal extends Modal {
  private suggestions: LinkSuggestion[] = [];
  private selected = new Set<string>();
  private listEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private countBadgeEl!: HTMLElement;

  constructor(private plugin: VaultPilotPlugin, private file: TFile) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vp-modal");

    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "git-branch");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    const titleRow = headText.createDiv({ cls: "vp-inline-flex" });
    titleRow.createEl("h2", { text: `双链推荐 · ${this.file.basename}`, cls: "vp-modal-title" });
    this.countBadgeEl = titleRow.createSpan({ text: "0 已选", cls: "vp-badge vp-badge-accent vp-num" });
    headText.createDiv({ text: "基于本地语义召回与可选 AI 深度精排，一键建立关联", cls: "vp-modal-sub" });

    this.statusEl = contentEl.createDiv({ cls: "vp-ai-status" });
    this.listEl = contentEl.createDiv({ cls: "vp-ai-list" });

    const footer = contentEl.createDiv({ cls: "vp-modal-footer" });
    const leftActions = footer.createDiv({ cls: "vp-modal-actions" });

    const aiBtn = leftActions.createEl("button", { type: "button", cls: "vp-btn" });
    const aiIc = aiBtn.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(aiIc, "sparkles");
    aiBtn.createSpan({ text: "AI 深度精排" });
    aiBtn.addEventListener("click", uiAction(() => this.loadSuggestions(true)));

    const copyBtn = leftActions.createEl("button", { type: "button", cls: "vp-btn vp-btn-ghost" });
    const copyIc = copyBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(copyIc, "copy");
    copyBtn.createSpan({ text: "复制所选" });
    copyBtn.addEventListener("click", uiAction(async () => {
      const picked = this.suggestions.filter((s) => this.selected.has(s.path));
      if (picked.length === 0) {
        new Notice("请至少勾选一条推荐笔记");
        return;
      }
      const md = picked.map((s) => `- [[${s.path.replace(/\.md$/, "")}|${s.basename}]] — ${s.reason}`).join("\n");
      await navigator.clipboard.writeText(md);
      new Notice(`已复制 ${picked.length} 条双链 Markdown`);
    }));

    const actions = footer.createDiv({ cls: "vp-modal-actions" });
    actions
      .createEl("button", { type: "button", text: "关闭", cls: "vp-btn vp-btn-ghost" })
      .addEventListener("click", () => this.close());

    const insertBtn = actions.createEl("button", { type: "button", cls: "vp-btn vp-btn-primary" });
    const insIc = insertBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(insIc, "link-2");
    insertBtn.createSpan({ text: "插入所选双链" });
    insertBtn.addEventListener("click", uiAction(async () => {
      const picked = this.suggestions.filter((s) => this.selected.has(s.path));
      if (picked.length === 0) {
        new Notice("请至少勾选一条推荐笔记");
        return;
      }
      await this.plugin.linkRecommender.insertLinksIntoFile(this.file, picked);
      this.close();
    }));

    uiAction(() => this.loadSuggestions(false))();
  }

  private setStatus(text: string, loading = false): void {
    this.statusEl.empty();
    if (loading) {
      const sp = this.statusEl.createSpan({ cls: "vp-svg-icon vp-spin vp-accent-icon" });
      setIcon(sp, "loader-2");
    }
    this.statusEl.createSpan({ text });
  }

  private updateCountBadge(): void {
    this.countBadgeEl.setText(`${this.selected.size} 已选`);
  }

  private async loadSuggestions(useAI: boolean): Promise<void> {
    this.setStatus(useAI ? "正在调用 AI 进行深度语义精排…" : "正在本地快速召回关联笔记…", true);
    this.listEl.empty();
    try {
      this.suggestions = await this.plugin.linkRecommender.suggestForFile(this.file, useAI);
      this.selected = new Set(this.suggestions.slice(0, 3).map((s) => s.path));
      this.updateCountBadge();
      this.setStatus(
        this.suggestions.length > 0
          ? `找到 ${this.suggestions.length} 篇高相关笔记（点击卡片勾选，插入至「## 相关笔记」）：`
          : "暂未找到高相关笔记，可补充正文关键词后再试。"
      );
      this.renderList();
    } catch (err) {
      this.setStatus(`推荐失败：${String(err)}`);
    }
  }

  private renderList(): void {
    this.listEl.empty();
    for (const s of this.suggestions) {
      const isSelected = this.selected.has(s.path);
      const card = this.listEl.createDiv({ cls: `vp-ai-card ${isSelected ? "is-selected" : ""}` });

      const cb = card.createEl("input", { type: "checkbox" });
      cb.checked = isSelected;

      const main = card.createDiv({ cls: "vp-ai-card-main" });
      const head = main.createDiv({ cls: "vp-ai-card-head" });
      head.createSpan({ text: s.basename, cls: "vp-ai-card-title" });
      head.createSpan({ text: `相关度 ${s.score.toFixed(1)}`, cls: "vp-score-pill vp-num" });
      main.createDiv({ text: s.path, cls: "vp-ai-card-meta" });
      main.createDiv({ text: s.reason, cls: "vp-ai-card-reason" });

      const actions = card.createDiv({ cls: "vp-ai-card-actions" });
      const copyOne = actions.createEl("button", {
        type: "button",
        cls: "vp-icon-btn",
        attr: { title: "复制单条双链" },
      });
      setIcon(copyOne, "copy");
      copyOne.addEventListener("click", uiAction(async (e) => {
        e.stopPropagation();
        await navigator.clipboard.writeText(`[[${s.path.replace(/\.md$/, "")}|${s.basename}]]`);
        new Notice(`已复制 [[${s.basename}]]`);
      }));

      const toggleSelection = (checked: boolean) => {
        if (checked) this.selected.add(s.path);
        else this.selected.delete(s.path);
        cb.checked = checked;
        card.toggleClass("is-selected", checked);
        this.updateCountBadge();
      };

      cb.addEventListener("change", () => toggleSelection(cb.checked));
      card.addEventListener("click", (e) => {
        if (e.target === cb) return;
        toggleSelection(!this.selected.has(s.path));
      });
    }
  }
}

export class SmartTriageModal extends Modal {
  private proposal: TriageProposal | null = null;
  private formEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private modeBadgeEl!: HTMLElement;

  constructor(private plugin: VaultPilotPlugin, private file: TFile) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vp-modal");

    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "sparkles");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    const titleRow = headText.createDiv({ cls: "vp-inline-flex" });
    titleRow.createEl("h2", { text: `智能归档整理 · ${this.file.basename}`, cls: "vp-modal-title" });
    this.modeBadgeEl = titleRow.createSpan({ text: "分析中", cls: "vp-badge" });
    headText.createDiv({ text: "生成标准文件名、目标目录、标签与一句话摘要（操作支持一键撤销）", cls: "vp-modal-sub" });

    this.statusEl = contentEl.createDiv({ cls: "vp-ai-status" });
    this.formEl = contentEl.createDiv({ cls: "vp-capture-extra" });

    const footer = contentEl.createDiv({ cls: "vp-modal-footer" });
    const leftActions = footer.createDiv({ cls: "vp-modal-actions" });

    const aiBtn = leftActions.createEl("button", { type: "button", cls: "vp-btn" });
    const aiIc = aiBtn.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(aiIc, "cpu");
    aiBtn.createSpan({ text: "AI 深度分析" });
    aiBtn.addEventListener("click", uiAction(() => this.loadProposal(true)));

    const copyBtn = leftActions.createEl("button", { type: "button", cls: "vp-btn vp-btn-ghost" });
    const copyIc = copyBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(copyIc, "copy");
    copyBtn.createSpan({ text: "复制建议" });
    copyBtn.addEventListener("click", uiAction(async () => {
      if (!this.proposal) return;
      const p = this.proposal;
      const text = `标题：${p.suggestedTitle}\n目录：${p.suggestedFolder}\n标签：${p.suggestedTags.join(", ")}\n摘要：${p.summary}`;
      await navigator.clipboard.writeText(text);
      new Notice("已复制整理建议");
    }));

    const actions = footer.createDiv({ cls: "vp-modal-actions" });
    actions
      .createEl("button", { type: "button", text: "取消", cls: "vp-btn vp-btn-ghost" })
      .addEventListener("click", () => this.close());

    const applyBtn = actions.createEl("button", { type: "button", cls: "vp-btn vp-btn-primary" });
    const appIc = applyBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(appIc, "folder-check");
    applyBtn.createSpan({ text: "确认执行（支持撤销）" });
    applyBtn.addEventListener("click", uiAction(async () => {
      if (!this.proposal) return;
      await this.plugin.triageAssistant.applyProposal(this.proposal);
      this.plugin.refreshOpenViews();
      this.close();
    }));

    uiAction(() => this.loadProposal(false))();
  }

  private setStatus(text: string, loading = false): void {
    this.statusEl.empty();
    if (loading) {
      const sp = this.statusEl.createSpan({ cls: "vp-svg-icon vp-spin vp-accent-icon" });
      setIcon(sp, "loader-2");
    }
    this.statusEl.createSpan({ text });
  }

  private async loadProposal(useAI: boolean): Promise<void> {
    this.setStatus(useAI ? "正在调用 AI 生成整理方案…" : "正在生成本地规则建议…", true);
    this.formEl.empty();
    try {
      this.proposal = await this.plugin.triageAssistant.proposeForFile(this.file, useAI);
      this.modeBadgeEl.setText(this.proposal.usedAI ? "AI 精排" : "本地规则");
      this.modeBadgeEl.className = this.proposal.usedAI ? "vp-badge vp-badge-accent" : "vp-badge";
      this.setStatus(
        this.proposal.usedAI
          ? "已由 AI 生成整理方案，微调后即可安全落盘："
          : "已由本地目录规则生成建议（可点左下角启用 AI 深度分析）："
      );
      this.renderForm();
    } catch (err) {
      this.setStatus(`分析失败：${String(err)}`);
    }
  }

  private renderForm(): void {
    if (!this.proposal) return;
    const p = this.proposal;
    this.formEl.empty();

    // Path diff preview card
    const diffCard = this.formEl.createDiv({ cls: "vp-triage-diff" });
    diffCard.createSpan({ text: this.file.path, cls: "vp-triage-path" });
    const arrow = diffCard.createSpan({ cls: "vp-triage-arrow vp-svg-icon vp-accent-icon" });
    setIcon(arrow, "arrow-right");
    const targetPathEl = diffCard.createSpan({
      text: `${p.suggestedFolder}/${p.suggestedTitle}.md`,
      cls: "vp-triage-path is-target",
    });

    const updateDiff = () => {
      targetPathEl.setText(`${p.suggestedFolder}/${p.suggestedTitle}.md`);
    };

    const formCard = this.formEl.createDiv({ cls: "vp-ai-card" });
    const fieldsWrap = formCard.createDiv({ cls: "vp-ai-card-main" });

    const addField = (label: string, value: string, onChange: (v: string) => void) => {
      const wrap = fieldsWrap.createDiv({ cls: "vp-field" });
      wrap.createEl("label", { text: label, cls: "vp-field-label" });
      const input = wrap.createEl("input", { type: "text", cls: "vp-input" });
      input.value = value;
      input.addEventListener("input", () => onChange(input.value));
    };

    addField("建议标题（文件名）", p.suggestedTitle, (v) => {
      p.suggestedTitle = v;
      updateDiff();
    });
    addField("建议目标目录", p.suggestedFolder, (v) => {
      p.suggestedFolder = v;
      updateDiff();
    });

    const tagPreview = fieldsWrap.createDiv({ cls: "vp-triage-tags-preview" });
    const renderTags = () => {
      tagPreview.empty();
      for (const t of p.suggestedTags) {
        tagPreview.createSpan({ text: `#${t}`, cls: "vp-badge vp-badge-accent" });
      }
    };

    addField("建议标签（逗号分隔）", p.suggestedTags.join(", "), (v) => {
      p.suggestedTags = v
        .split(/[,，]/)
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean);
      renderTags();
    });
    renderTags();

    addField("一句话摘要", p.summary, (v) => (p.summary = v));
  }
}

export class WeeklyDigestModal extends Modal {
  private markdownPreview = "";
  private previewEl!: HTMLElement;
  private kpiEl!: HTMLElement;
  private statusEl!: HTMLElement;

  constructor(private plugin: VaultPilotPlugin) {
    super(plugin.app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vp-modal");

    const weekLabel = getIsoWeekLabel();
    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "calendar-range");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    headText.createEl("h2", { text: `周度复盘预览 · ${weekLabel}`, cls: "vp-modal-title" });
    headText.createDiv({ text: "汇总本周更新笔记、管线推进、待办与健康度，支持复制或插入当前文档", cls: "vp-modal-sub" });

    this.statusEl = contentEl.createDiv({ cls: "vp-ai-status" });
    this.kpiEl = contentEl.createDiv({ cls: "vp-digest-kpis" });
    this.previewEl = contentEl.createEl("pre", { cls: "vp-digest-preview" });

    const footer = contentEl.createDiv({ cls: "vp-modal-footer" });
    const leftActions = footer.createDiv({ cls: "vp-modal-actions" });

    const copyBtn = leftActions.createEl("button", { type: "button", cls: "vp-btn" });
    const copyIc = copyBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(copyIc, "copy");
    copyBtn.createSpan({ text: "复制周报" });
    copyBtn.addEventListener("click", uiAction(async () => {
      if (!this.markdownPreview) return;
      await navigator.clipboard.writeText(this.markdownPreview);
      new Notice("已复制本周复盘 Markdown");
    }));

    const insertBtn = leftActions.createEl("button", { type: "button", cls: "vp-btn" });
    const insIc = insertBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(insIc, "file-plus");
    insertBtn.createSpan({ text: "插入当前笔记" });
    insertBtn.addEventListener("click", () => {
      const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || !this.markdownPreview) {
        new Notice("当前没有打开可编辑的 Markdown 笔记");
        return;
      }
      view.editor.replaceSelection(`\n${this.markdownPreview}\n`);
      new Notice("已插入周度复盘摘要到当前笔记");
      this.close();
    });

    const actions = footer.createDiv({ cls: "vp-modal-actions" });
    actions
      .createEl("button", { type: "button", text: "关闭", cls: "vp-btn vp-btn-ghost" })
      .addEventListener("click", () => this.close());

    const genBtn = actions.createEl("button", { type: "button", cls: "vp-btn vp-btn-primary" });
    const genIc = genBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(genIc, "file-output");
    genBtn.createSpan({ text: "生成完整周报文件" });
    genBtn.addEventListener("click", uiAction(async () => {
      await this.plugin.digestGenerator.generateWeeklyDigest(this.plugin.aiProvider.isConfigured());
      this.close();
    }));

    uiAction(() => this.buildPreview())();
  }

  private async buildPreview(): Promise<void> {
    this.statusEl.empty();
    const sp = this.statusEl.createSpan({ cls: "vp-svg-icon vp-spin vp-accent-icon" });
    setIcon(sp, "loader-2");
    this.statusEl.createSpan({ text: "正在聚合本周知识库活跃数据…" });

    const now = Date.now();
    const weekLabel = getIsoWeekLabel();
    const today = formatDate();
    const recentFiles = this.plugin.app.vault
      .getMarkdownFiles()
      .filter((f) => daysAgo(f.stat.mtime, now) <= 7 && !normalizePath(f.path).startsWith("_workbench/"))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);

    const [tasks, audit] = await Promise.all([
      this.plugin.taskService.scanAllTasks(),
      this.plugin.auditEngine.runFullAudit(),
    ]);
    const pipeline = this.plugin.pipelineService.getPipelineSummary();

    this.kpiEl.empty();
    const metrics = [
      { label: "近 7 天更新", val: `${recentFiles.length}` },
      { label: "活跃待办", val: `${tasks.active.length}` },
      { label: "管线推进中", val: `${pipeline.activeArticles.length}` },
      { label: "库健康度", val: `${audit.healthScore}` },
    ];
    for (const m of metrics) {
      const tile = this.kpiEl.createDiv({ cls: "vp-recessed-tile" });
      tile.createDiv({ text: m.val, cls: "vp-tile-val-sm vp-num" });
      tile.createDiv({ text: m.label, cls: "vp-meta" });
    }

    this.markdownPreview = [
      `## ${weekLabel} 周度复盘摘要（${today}）`,
      `- 知识库健康度：**${audit.healthScore}/100** · 近 7 天更新 **${recentFiles.length}** 篇笔记`,
      `- 公众号管线（${pipeline.accountName}）：候选 ${pipeline.stageCounts.candidate} · 推进中 ${pipeline.activeArticles.length} · 已发布 ${pipeline.stageCounts.published}`,
      `- 活跃待办：**${tasks.active.length}** 条（历史归档 ${tasks.archived.length} 条）`,
      "",
      "### 本周重点笔记",
      ...recentFiles.slice(0, 8).map((f) => `- [[${normalizePath(f.path).replace(/\.md$/, "")}|${f.basename}]]`),
    ].join("\n");

    this.previewEl.setText(this.markdownPreview);
    this.statusEl.empty();
    this.statusEl.createSpan({ text: "已生成本周结构化复盘预览，可直接复制、插入或落盘完整周报。" });
  }
}

export class FilingAdvisorModal extends Modal {
  private suggestion: FilingSuggestion | null = null;
  private targetFolder = "";
  private targetTitle = "";
  private selectedTags = new Set<string>();
  private writeTags = true;
  private isApplying = false;

  private statusEl!: HTMLElement;
  private bodyEl!: HTMLElement;
  private applyBtn!: HTMLButtonElement;
  private reanalyzeBtn!: HTMLButtonElement;

  constructor(
    app: App,
    private plugin: VaultPilotPlugin,
    private file: TFile,
    private onApplied?: () => void
  ) {
    super(app);
    this.targetTitle = file.basename;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("vp-modal");

    // Crisp modal header
    const header = contentEl.createDiv({ cls: "vp-modal-header" });
    const iconBadge = header.createSpan({ cls: "vp-modal-icon-badge vp-svg-icon vp-accent-icon" });
    setIcon(iconBadge, "folder-search-2");
    const headText = header.createDiv({ cls: "vp-modal-head-text" });
    const titleRow = headText.createDiv({ cls: "vp-inline-flex" });
    titleRow.createEl("h2", { text: "文档 AI 归属建议", cls: "vp-modal-title" });
    titleRow.createSpan({ text: this.file.path, cls: "vp-badge" });
    headText.createDiv({
      text: "结合目录角色、内容语义与双链上下文，推荐最合适的归属目录并支持一键保链移动",
      cls: "vp-modal-sub",
    });

    this.statusEl = contentEl.createDiv({ cls: "vp-ai-status" });
    this.bodyEl = contentEl.createDiv({ cls: "vp-filing-body" });

    // Footer CTAs
    const footer = contentEl.createDiv({ cls: "vp-modal-footer" });
    const leftActions = footer.createDiv({ cls: "vp-modal-actions" });

    this.reanalyzeBtn = leftActions.createEl("button", { type: "button", cls: "vp-btn" });
    const reIc = this.reanalyzeBtn.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(reIc, "sparkles");
    this.reanalyzeBtn.createSpan({ text: "重新让 AI 分析" });
    this.reanalyzeBtn.addEventListener("click", uiAction(() => this.loadSuggestion(true)));

    const actions = footer.createDiv({ cls: "vp-modal-actions" });
    actions
      .createEl("button", { type: "button", text: "取消", cls: "vp-btn vp-btn-ghost" })
      .addEventListener("click", () => this.close());

    this.applyBtn = actions.createEl("button", { type: "button", cls: "vp-btn vp-btn-primary" });
    const appIc = this.applyBtn.createSpan({ cls: "vp-svg-icon" });
    setIcon(appIc, "folder-check");
    this.applyBtn.createSpan({ text: "一键保链移动（可撤销）" });
    this.applyBtn.disabled = true;
    this.applyBtn.addEventListener("click", uiAction(() => this.applyMove()));

    uiAction(() => this.loadSuggestion(true))();
  }

  private setStatus(text: string, loading = false): void {
    this.statusEl.empty();
    if (loading) {
      const sp = this.statusEl.createSpan({ cls: "vp-svg-icon vp-spin vp-accent-icon" });
      setIcon(sp, "loader-2");
    }
    this.statusEl.createSpan({ text });
  }

  private async loadSuggestion(useAI: boolean): Promise<void> {
    this.applyBtn.disabled = true;
    this.reanalyzeBtn.disabled = true;
    this.setStatus(
      useAI ? "正在分析文档内容并由 AI 生成归属目录推荐…" : "正在运行本地目录规则分析…",
      true
    );
    this.bodyEl.empty();
    try {
      const s = await this.plugin.filingAdvisor.suggestForFile(this.file, useAI);
      this.suggestion = s;
      this.targetFolder = s.recommendedFolder;
      this.targetTitle = s.suggestedTitle?.trim() || this.file.basename;
      this.selectedTags = new Set(s.suggestedTags.map((t) => t.replace(/^#/, "")).filter(Boolean));
      this.writeTags = this.selectedTags.size > 0;

      this.setStatus(
        s.blockedBySecretGuard
          ? "已触发 Secret Guard 防火墙：跳过 AI 正文传输，仅使用本地文件名规则推荐。"
          : s.source === "ai"
          ? "AI 已完成文档归属分析，可直接使用或点击备选目录微调："
          : "已由本地目录规则生成归属建议（配置 AI 引擎后可获得更深语义推荐）："
      );
      this.renderBody();
      this.applyBtn.disabled = false;
    } catch (err) {
      this.setStatus(`归属分析失败：${String(err)}`);
    } finally {
      this.reanalyzeBtn.disabled = false;
    }
  }

  private renderBody(): void {
    if (!this.suggestion) return;
    const s = this.suggestion;
    this.bodyEl.empty();

    // Secret Guard shield notice banner
    if (s.blockedBySecretGuard) {
      const shield = this.bodyEl.createDiv({ cls: "vp-filing-secret-banner" });
      const shIc = shield.createSpan({ cls: "vp-svg-icon" });
      setIcon(shIc, "shield-alert");
      shield.createSpan({
        text: "检测到敏感凭证笔记，已禁止发送正文给 AI，仅基于文件名本地推理",
      });
    }

    // Primary Recommendation Hero Card
    const hero = this.bodyEl.createDiv({ cls: "vp-filing-hero" });
    const heroTop = hero.createDiv({ cls: "vp-filing-hero-top" });

    const folderPill = heroTop.createSpan({ cls: "vp-filing-folder-pill" });
    const fIc = folderPill.createSpan({ cls: "vp-svg-icon vp-accent-icon" });
    setIcon(fIc, "folder");
    folderPill.createSpan({ text: s.recommendedFolder || "根目录" });

    const pct = s.confidence <= 1 ? Math.round(s.confidence * 100) : Math.round(s.confidence);
    heroTop.createSpan({
      text: `${pct}% · ${s.source === "ai" ? "AI 推荐" : "本地规则"}`,
      cls: `vp-filing-confidence vp-badge ${s.source === "ai" ? "vp-badge-accent" : ""} vp-num`,
    });

    hero.createDiv({
      text: s.reason || "根据文档主题与当前知识库目录角色匹配推荐。",
      cls: "vp-filing-reason",
    });

    // Clickable Top-2 Alternative Folder Pills
    const alts = (s.alternatives ?? []).slice(0, 2);
    const altButtons: { folder: string; el: HTMLButtonElement }[] = [];
    let folderInputEl!: HTMLInputElement;
    let targetPathEl!: HTMLElement;

    const updateDiffAndAlts = () => {
      const cleanFolder = normalizePath(this.targetFolder.trim());
      const cleanBase = sanitizeFileName(this.targetTitle.trim() || this.file.basename) || this.file.basename;
      const destPath = cleanFolder
        ? `${cleanFolder}/${cleanBase}.${this.file.extension}`
        : `${cleanBase}.${this.file.extension}`;
      if (targetPathEl) targetPathEl.setText(destPath);
      for (const item of altButtons) {
        item.el.toggleClass("is-active", normalizePath(item.folder) === cleanFolder);
      }
    };

    if (alts.length > 0) {
      const altSection = this.bodyEl.createDiv({ cls: "vp-filing-alts-section" });
      altSection.createDiv({ text: "备选归属目录（点击快速切换）", cls: "vp-field-label" });
      const altRow = altSection.createDiv({ cls: "vp-filing-alts" });

      for (const alt of alts) {
        const btn = altRow.createEl("button", {
          type: "button",
          cls: "vp-filing-alt-pill",
          attr: { title: alt.reason || alt.folder },
        });
        const aIc = btn.createSpan({ cls: "vp-svg-icon vp-muted-icon" });
        setIcon(aIc, "folder-symlink");
        btn.createSpan({ text: alt.folder });
        if (alt.reason) {
          btn.createSpan({ text: `· ${alt.reason.slice(0, 26)}`, cls: "vp-filing-alt-reason" });
        }
        btn.addEventListener("click", () => {
          this.targetFolder = alt.folder;
          if (folderInputEl) folderInputEl.value = alt.folder;
          updateDiffAndAlts();
        });
        altButtons.push({ folder: alt.folder, el: btn });
      }
    }

    // Before -> After path diff chip
    const diffCard = this.bodyEl.createDiv({ cls: "vp-triage-diff" });
    diffCard.createSpan({ text: this.file.path, cls: "vp-triage-path" });
    const arrow = diffCard.createSpan({ cls: "vp-triage-arrow vp-svg-icon vp-accent-icon" });
    setIcon(arrow, "arrow-right");
    targetPathEl = diffCard.createSpan({ cls: "vp-triage-path is-target" });

    // Editable fields card
    const formCard = this.bodyEl.createDiv({ cls: "vp-ai-card" });
    const fieldsWrap = formCard.createDiv({ cls: "vp-ai-card-main" });

    // Target folder input + datalist of existing vault folders
    const folderField = fieldsWrap.createDiv({ cls: "vp-field" });
    folderField.createEl("label", { text: "目标目录", cls: "vp-field-label" });
    const listId = "vp-filing-folders-datalist";
    folderInputEl = folderField.createEl("input", {
      type: "text",
      cls: "vp-input",
      attr: { list: listId, placeholder: "输入或选择库内目标目录，例如 学习/AI" },
    });
    folderInputEl.value = this.targetFolder;
    folderInputEl.addEventListener("input", () => {
      this.targetFolder = folderInputEl.value;
      updateDiffAndAlts();
    });

    const datalist = folderField.createEl("datalist", { attr: { id: listId } });
    const vaultFolders = this.plugin.filingAdvisor.getVaultFolders();
    const allFolders = Array.from(
      new Set([s.recommendedFolder, ...alts.map((a) => a.folder), ...vaultFolders].filter(Boolean))
    );
    for (const folder of allFolders) {
      datalist.createEl("option", { value: folder });
    }

    // Optional suggested title input
    const titleField = fieldsWrap.createDiv({ cls: "vp-field" });
    titleField.createEl("label", {
      text:
        s.suggestedTitle && s.suggestedTitle !== this.file.basename
          ? "建议文件名（可微调）"
          : "文件名（可选重命名）",
      cls: "vp-field-label",
    });
    const titleInput = titleField.createEl("input", {
      type: "text",
      cls: "vp-input",
      attr: { placeholder: this.file.basename },
    });
    titleInput.value = this.targetTitle;
    titleInput.addEventListener("input", () => {
      this.targetTitle = titleInput.value;
      updateDiffAndAlts();
    });

    // Recommended tags selectable pills + frontmatter toggle
    if (s.suggestedTags.length > 0 && this.file.extension === "md") {
      const tagsWrap = fieldsWrap.createDiv({ cls: "vp-filing-tags-wrap" });
      const toggleLabel = tagsWrap.createEl("label", { cls: "vp-checkbox-label" });
      const cb = toggleLabel.createEl("input", { type: "checkbox" });
      cb.checked = this.writeTags;
      cb.addEventListener("change", () => (this.writeTags = cb.checked));
      toggleLabel.appendText("同时写入推荐标签到 Frontmatter");

      const tagsRow = tagsWrap.createDiv({ cls: "vp-filing-tags" });
      for (const rawTag of s.suggestedTags) {
        const tag = rawTag.replace(/^#/, "").trim();
        if (!tag) continue;
        const chip = tagsRow.createEl("button", {
          type: "button",
          text: `#${tag}`,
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
    }

    updateDiffAndAlts();
  }

  private async applyMove(): Promise<void> {
    if (this.isApplying) return;
    const folder = normalizePath(this.targetFolder.trim());
    if (!folder) {
      new Notice("请填写有效的目标目录");
      return;
    }

    this.isApplying = true;
    this.applyBtn.disabled = true;
    try {
      if (this.writeTags && this.selectedTags.size > 0 && this.file.extension === "md") {
        const tagsToAdd = Array.from(this.selectedTags);
        await this.app.fileManager.processFrontMatter(this.file, (fm) => {
          const existing = Array.isArray(fm.tags)
            ? fm.tags.map((t: unknown) => String(t).replace(/^#/, ""))
            : typeof fm.tags === "string" && fm.tags.trim()
            ? [fm.tags.trim().replace(/^#/, "")]
            : [];
          fm.tags = Array.from(new Set([...existing, ...tagsToAdd]));
        });
      }

      const finalBase = sanitizeFileName(this.targetTitle.trim() || this.file.basename) || this.file.basename;
      const finalName = `${finalBase}.${this.file.extension}`;
      await this.plugin.auditEngine.moveFileSafely(this.file.path, folder, finalName);
      new Notice(`已保链移动到：${folder}/${finalName}`);
      this.onApplied?.();
      this.plugin.refreshOpenViews();
      this.close();
    } catch (err) {
      new Notice(`移动失败：${String(err)}`);
      this.applyBtn.disabled = false;
    } finally {
      this.isApplying = false;
    }
  }
}
