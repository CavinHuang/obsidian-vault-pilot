import { Notice } from "obsidian";
import type VaultPilotPlugin from "../main";
import type { AIBackendType, WXLinkAgentSettings } from "../settings/types";
import type { InboundMessage } from "./core/types";
import type { WXLinkService } from "./WXLinkService";
import type { AIProviderChatMessage } from "../ai/AIProvider";
import { sanitizeTextForAI } from "../ai/SecretFilter";
import { extractLinks } from "./core/article";
import { stripSingleNoteMarker } from "./core/importer";
import { formatDate } from "../utils/dates";

export type WXLinkAgentAskScope = "auto" | "todo" | "digest" | "search";

export type WXLinkAgentRoute =
  | { kind: "clear" }
  | { kind: "help" }
  | { kind: "capture-todo"; body: string }
  | { kind: "capture-memo"; body: string }
  | { kind: "ask"; scope: WXLinkAgentAskScope; prompt: string; searchQuery?: string };

export interface WXLinkAgentLogItem {
  id: string;
  at: number;
  question: string;
  reply: string;
  backendLabel: string;
  durationMs: number;
  ok: boolean;
}

export interface WXLinkAgentStatus {
  busy: boolean;
  queueLength: number;
  activePrompt: string;
  memoryTurns: number;
  backendLabel: string;
  configured: boolean;
}

export interface WXLinkAgentPreviewResult {
  matched: boolean;
  ok: boolean;
  reply: string;
  backendLabel: string;
  durationMs: number;
}

interface QueuedWeChatTask {
  route: WXLinkAgentRoute;
  from: string;
  contextToken: string;
  rawText: string;
}

interface MemoryTurn {
  role: "user" | "assistant";
  content: string;
  at: number;
}

const CLI_BACKENDS = new Set<AIBackendType>([
  "claude-cli",
  "codex-cli",
  "zcode-cli",
  "opencode-cli",
  "gemini-cli",
  "pi-cli",
  "custom-cli",
]);

const DEFAULT_TODO_PROMPT =
  "请整理我今天的待办事项（今日 MIT、Tempo 今日/进行中/收件箱任务与库内活跃待办），按轻重缓急分组给出简洁行动清单。";
const DEFAULT_DIGEST_PROMPT =
  "请汇总我今天的进度脉搏、今日 MIT 完成情况、剩余高优待办与近期随手记要点。";

function isLinkOnlyText(text: string): boolean {
  const links = extractLinks(text);
  if (links.length === 0) return false;
  const tokens = text.trim().split(/\s+/);
  return tokens.length === links.length && tokens.every((tok, idx) => tok === links[idx]);
}

function matchCustomPrefix(trimmed: string, prefixes: string[]): string | null {
  // Sort longer prefixes first so "/ai" matches before "/" if ever configured
  const sorted = [...prefixes].map((p) => p.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  const lower = trimmed.toLowerCase();
  for (const prefix of sorted) {
    const pLower = prefix.toLowerCase();
    if (!lower.startsWith(pLower)) continue;
    const rest = trimmed.slice(prefix.length);
    const isAsciiWord = /^[a-z0-9@/_-]+$/i.test(prefix) && /[a-z0-9]$/i.test(prefix);
    if (isAsciiWord && rest.length > 0 && !/^[\s:：,，.。?？!！]/.test(rest)) {
      continue;
    }
    const cleanRest = rest.replace(/^[\s:：]+/, "").trim();
    if (!cleanRest) return null;
    return cleanRest;
  }
  return null;
}

/**
 * Pure message router for WeChat inbound messages.
 * Returns null when the message should be handled by native WXLink import.
 */
export function routeWeChatAgentMessage(
  text: string,
  hasAttachments: boolean,
  singleNoteMarker: string,
  agentCfg: WXLinkAgentSettings,
): WXLinkAgentRoute | null {
  if (!agentCfg.enabled) return null;
  if (hasAttachments) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Preserve native #单独保存 standalone note capture and pure link article fetching
  if (stripSingleNoteMarker(text, singleNoteMarker) !== null) return null;
  if (isLinkOnlyText(trimmed)) return null;

  if (agentCfg.allowQuickCommands) {
    if (/^\/(?:clear|reset)$/i.test(trimmed)) {
      return { kind: "clear" };
    }
    if (/^\/help$/i.test(trimmed)) {
      return { kind: "help" };
    }
    const todoCaptureMatch = /^t[：:]\s*(.+)$/is.exec(trimmed);
    if (todoCaptureMatch?.[1]?.trim()) {
      return { kind: "capture-todo", body: todoCaptureMatch[1].trim() };
    }
    const memoCaptureMatch = /^m[：:]\s*(.+)$/is.exec(trimmed);
    if (memoCaptureMatch?.[1]?.trim()) {
      return { kind: "capture-memo", body: memoCaptureMatch[1].trim() };
    }
    const todoCmdMatch = /^\/todo(?:\s+([\s\S]+))?$/i.exec(trimmed);
    if (todoCmdMatch) {
      return {
        kind: "ask",
        scope: "todo",
        prompt: todoCmdMatch[1]?.trim() || DEFAULT_TODO_PROMPT,
      };
    }
    const digestCmdMatch = /^\/digest(?:\s+([\s\S]+))?$/i.exec(trimmed);
    if (digestCmdMatch) {
      return {
        kind: "ask",
        scope: "digest",
        prompt: digestCmdMatch[1]?.trim() || DEFAULT_DIGEST_PROMPT,
      };
    }
    const searchCmdMatch = /^\/search\s+([\s\S]+)$/i.exec(trimmed);
    if (searchCmdMatch?.[1]?.trim()) {
      const q = searchCmdMatch[1].trim();
      return {
        kind: "ask",
        scope: "search",
        searchQuery: q,
        prompt: `请检索知识库中与「${q}」相关的笔记，提炼核心结论与要点。`,
      };
    }
  }

  if (agentCfg.triggerMode === "prefix") {
    const rest = matchCustomPrefix(trimmed, agentCfg.triggerPrefixes);
    if (!rest) return null;
    return { kind: "ask", scope: "auto", prompt: rest };
  }

  return { kind: "ask", scope: "auto", prompt: trimmed };
}

function buildSearchTerms(prompt: string, explicitQuery?: string): string {
  if (explicitQuery?.trim()) return explicitQuery.trim();
  return prompt
    .replace(/(请问|帮我|帮忙|查一下|看看|整理|总结|今天|今日|有哪些|有什么|我的|一下|吗|呢)/g, " ")
    .replace(/[?？!！。，,、]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export class WXLinkAgentBridge {
  private queue: QueuedWeChatTask[] = [];
  private processing = false;
  private activeAbort: AbortController | null = null;
  private activePrompt = "";
  private history: MemoryTurn[] = [];
  private recentLogs: WXLinkAgentLogItem[] = [];

  constructor(
    private plugin: VaultPilotPlugin,
    private wxlinkService: WXLinkService,
  ) {}

  get config(): WXLinkAgentSettings {
    return this.plugin.settings.wxlink.agent;
  }

  matchInbound(msg: InboundMessage): WXLinkAgentRoute | null {
    return routeWeChatAgentMessage(
      msg.text,
      msg.attachments.length > 0,
      this.plugin.settings.wxlink.singleNoteMarker,
      this.config,
    );
  }

  isBusy(): boolean {
    return this.processing || this.queue.length > 0;
  }

  clearHistory(): void {
    this.history = [];
    this.wxlinkService.emitStateChange();
  }

  getRecentLogs(): WXLinkAgentLogItem[] {
    return [...this.recentLogs];
  }

  getResolvedBackend(): AIBackendType | undefined {
    const b = this.config.backend;
    return b === "inherit" ? undefined : b;
  }

  getStatus(): WXLinkAgentStatus {
    this.pruneHistory();
    const backendOverride = this.getResolvedBackend();
    return {
      busy: this.isBusy(),
      queueLength: this.queue.length + (this.processing ? 1 : 0),
      activePrompt: this.activePrompt,
      memoryTurns: Math.floor(this.history.length / 2),
      backendLabel: this.plugin.aiProvider.getActiveDisplayLabel(backendOverride),
      configured: this.plugin.aiProvider.isConfigured(backendOverride),
    };
  }

  enqueueWeChatTask(
    route: WXLinkAgentRoute,
    from: string,
    contextToken: string,
    rawText: string,
  ): void {
    this.queue.push({ route, from, contextToken, rawText });
    this.wxlinkService.emitStateChange();
    if (!this.processing) {
      // 队列 owner 接住发送失败，避免后台拒绝逃逸；每项原有 finally 仍负责清理输入状态。
      void this.drainQueue().catch(() => {
        console.error("[VaultPilot] WXLink Agent queue failed");
        new Notice("微信 Agent 回复发送失败，请检查连接");
      });
    }
  }

  async runLocalPreview(rawText: string): Promise<WXLinkAgentPreviewResult> {
    const route = routeWeChatAgentMessage(
      rawText,
      false,
      this.plugin.settings.wxlink.singleNoteMarker,
      this.config,
    );
    const backendOverride = this.getResolvedBackend();
    const backendLabel = this.plugin.aiProvider.getActiveDisplayLabel(backendOverride);
    if (!route) {
      return {
        matched: false,
        ok: false,
        reply: "该输入未命中 Agent 路由规则（请检查是否需要 ? / @ai / /todo 等前缀，或已触发 #单独保存 / 纯链接规则）。",
        backendLabel,
        durationMs: 0,
      };
    }

    const started = Date.now();
    try {
      const res = await this.executeRoute(route, rawText);
      this.pushLog({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        at: Date.now(),
        question: rawText.trim(),
        reply: res.reply,
        backendLabel: res.backendLabel,
        durationMs: Date.now() - started,
        ok: true,
      });
      this.wxlinkService.emitStateChange();
      return {
        matched: true,
        ok: true,
        reply: res.reply,
        backendLabel: res.backendLabel,
        durationMs: Date.now() - started,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const reply = `⚠️ Agent 处理失败：${msg}`;
      this.pushLog({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        at: Date.now(),
        question: rawText.trim(),
        reply,
        backendLabel,
        durationMs: Date.now() - started,
        ok: false,
      });
      this.wxlinkService.emitStateChange();
      return {
        matched: true,
        ok: false,
        reply,
        backendLabel,
        durationMs: Date.now() - started,
      };
    }
  }

  dispose(): void {
    this.queue = [];
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.processing = false;
    this.activePrompt = "";
  }

  private async drainQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length > 0) {
        const task = this.queue.shift()!;
        this.activePrompt = task.rawText.trim().slice(0, 60);
        this.wxlinkService.emitStateChange();

        const started = Date.now();
        let heartbeat: number | null = null;
        if (task.route.kind === "ask") {
          void this.wxlinkService.keepTyping(task.from, task.contextToken);
          heartbeat = window.setInterval(() => {
            void this.wxlinkService.keepTyping(task.from, task.contextToken);
          }, 15_000);
        }

        const backendOverride = this.getResolvedBackend();
        const fallbackLabel = this.plugin.aiProvider.getActiveDisplayLabel(backendOverride);

        try {
          const res = await this.executeRoute(task.route, task.rawText);
          this.pushLog({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            at: Date.now(),
            question: task.rawText.trim(),
            reply: res.reply,
            backendLabel: res.backendLabel,
            durationMs: Date.now() - started,
            ok: true,
          });
          await this.wxlinkService.sendDirectText(res.reply);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const errReply = `⚠️ Agent 处理失败：${msg}`;
          this.pushLog({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            at: Date.now(),
            question: task.rawText.trim(),
            reply: errReply,
            backendLabel: fallbackLabel,
            durationMs: Date.now() - started,
            ok: false,
          });
          await this.wxlinkService.sendDirectText(errReply);
        } finally {
          if (heartbeat !== null) {
            window.clearInterval(heartbeat);
          }
          if (task.route.kind === "ask") {
            await this.wxlinkService.stopTyping(task.from);
          }
          this.activePrompt = "";
          this.wxlinkService.emitStateChange();
        }
      }
    } finally {
      this.processing = false;
      this.activePrompt = "";
      this.wxlinkService.emitStateChange();
    }
  }

  private async executeRoute(
    route: WXLinkAgentRoute,
    rawText: string,
  ): Promise<{ reply: string; backendLabel: string }> {
    const backendOverride = this.getResolvedBackend();
    const backendLabel = this.plugin.aiProvider.getActiveDisplayLabel(backendOverride);

    if (route.kind === "clear") {
      this.history = [];
      return {
        reply: "🧹 已清空微信 Agent 的短期多轮对话记忆，现在可以开始新话题。",
        backendLabel: "本地指令",
      };
    }

    if (route.kind === "help") {
      const prefixes = this.config.triggerPrefixes.join(" / ");
      return {
        reply: [
          "**VaultPilot 微信 Agent 指令速查**",
          "- `/todo`：整理今日 MIT、Tempo 与库内活跃待办",
          "- `/digest`：汇总今日写作/专注脉搏与待办",
          "- `/search 关键词`：检索并总结库内相关笔记",
          "- `t: 内容` / `m: 内容`：快速写入今日待办或随手记",
          "- `/clear`：清空多轮上下文记忆",
          this.config.triggerMode === "prefix"
            ? `- 自由提问：以 \`${prefixes}\` 开头即可直接问 Agent`
            : "- 自由提问：当前已开启自由对话，发送纯文字即可直接问 Agent",
        ].join("\n"),
        backendLabel: "本地指令",
      };
    }

    if (route.kind === "capture-todo") {
      const file = await this.plugin.captureService.capture({
        type: "todo",
        content: route.body,
        openAfter: false,
      });
      return {
        reply: `✅ 已记入今日待办（\`${file.path}\`）：\n- [ ] ${route.body}`,
        backendLabel: "快速捕捉",
      };
    }

    if (route.kind === "capture-memo") {
      const file = await this.plugin.captureService.capture({
        type: "memo",
        content: route.body,
        openAfter: false,
      });
      return {
        reply: `📝 已写入随手记（\`${file.path}\`）：\n> ${route.body}`,
        backendLabel: "快速捕捉",
      };
    }

    // Ask Agent
    if (!this.plugin.aiProvider.isConfigured(backendOverride)) {
      return {
        reply: `⚠️ 当前未配置可用的 AI 引擎（${backendLabel}）。请在 Obsidian 的 VaultPilot 设置中配置 CLI 或 API Key 后重试。`,
        backendLabel,
      };
    }

    this.pruneHistory();
    const { contextBlock } = await this.buildSmartContext(route.scope, route.prompt, route.searchQuery);
    const effectiveBackend = backendOverride ?? this.plugin.settings.ai.backend;
    const systemPrompt = this.buildSystemPrompt(effectiveBackend);

    const userContent = contextBlock
      ? `以下是当前知识库实时上下文（已做隐私与凭证脱敏）：\n\n${contextBlock}\n\n---\n\n我的问题：${route.prompt}`
      : route.prompt;

    const messages: AIProviderChatMessage[] = [
      ...this.history.map((h) => ({ role: h.role, content: h.content })),
      { role: "user", content: userContent },
    ];

    const controller = new AbortController();
    this.activeAbort = controller;
    const timeoutMs = Math.max(15, this.config.timeoutSec) * 1000;
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const rawReply = await this.plugin.aiProvider.chat(messages, {
        systemPrompt,
        overrideBackend: backendOverride,
        signal: controller.signal,
      });
      const safeReply = sanitizeTextForAI(rawReply).sanitized.trim() || "（Agent 未返回有效内容）";

      if (this.config.contextWindowTurns > 0) {
        const now = Date.now();
        this.history.push({ role: "user", content: rawText.trim(), at: now });
        this.history.push({ role: "assistant", content: safeReply, at: now });
        this.pruneHistory();
      }
      return { reply: safeReply, backendLabel };
    } finally {
      window.clearTimeout(timer);
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }

  private buildSystemPrompt(effectiveBackend: AIBackendType): string {
    const lines = [
      "你是 VaultPilot 微信端个人知识库 Agent 助理，正在通过微信一对一通道向用户手机回复。",
      `当前日期：${formatDate()}。`,
      "回复规范：",
      `1. **手机小屏友好**：结论先行，优先使用简短分组、加粗关键词和短列表，总长度尽量控制在 ${this.config.maxReplyChars} 字以内。`,
      "2. **严格基于事实**：仅依据提供的上下文回答，绝不编造不存在的任务、笔记标题或进度。",
      "3. **安全红线**：绝对不要输出任何 API Key、密码、私钥或敏感凭证。",
      "4. **引用清晰**：提及笔记时保留标题或路径便于回查。",
    ];
    if (CLI_BACKENDS.has(effectiveBackend)) {
      lines.push(
        "5. **只读保护**：当前为微信远程问答通道，请仅执行只读查询、检索与整理，不要创建、修改或删除工作区中的任何文件。",
      );
    }
    return lines.join("\n");
  }

  private async buildSmartContext(
    scope: WXLinkAgentAskScope,
    prompt: string,
    explicitSearchQuery?: string,
  ): Promise<{ contextBlock: string }> {
    const needTodo =
      scope === "todo" ||
      scope === "digest" ||
      /todo|待办|任务|清单|mit|今天|今日|做什么|安排|计划|优先级|进度|tempo|未完成/i.test(prompt);
    const needMemos =
      scope === "digest" || /随手记|速记|flomo|灵感|想法|备忘/i.test(prompt);
    const needPipeline =
      /公众号|选题|排期|文章|mason|发布|产线/i.test(prompt);
    const needHealth =
      /体检|健康|治理|重复|断链|归档|清理/i.test(prompt);
    const needSearch =
      scope === "search" || (!needTodo && !needMemos && !needPipeline && !needHealth);

    let attachedPaths: string[] = [];
    if (needSearch) {
      const q = buildSearchTerms(prompt, explicitSearchQuery);
      if (q) {
        const hits = this.plugin.vaultIndex.searchNotesQuick(q, 5);
        attachedPaths = hits.slice(0, 4).map((h) => h.path);
      }
    }

    const bundle = await this.plugin.vaultContextBuilder.build({
      includeMit: needTodo,
      includeMemos: needMemos,
      includeHealth: needHealth,
      attachedPaths,
      maxChars: 18000,
    });

    const extraSections: string[] = [];

    if (needTodo) {
      const tempoSnapshot = await this.buildTempoSnapshot();
      if (tempoSnapshot) extraSections.push(tempoSnapshot);
    }

    if (needPipeline) {
      const pipelineSnapshot = this.buildPipelineSnapshot();
      if (pipelineSnapshot) extraSections.push(pipelineSnapshot);
    }

    const parts = [bundle.contextText, ...extraSections].filter((s) => Boolean(s?.trim()));
    return { contextBlock: parts.join("\n\n---\n\n") };
  }

  private async buildTempoSnapshot(): Promise<string> {
    await this.plugin.tempoService.ensureInitialized();
    const counts = this.plugin.tempoService.getCounts();
    const projects = new Map(
      this.plugin.tempoService.getProjects(true).map((p) => [p.id, p.name]),
    );

    const todayTasks = this.plugin.tempoService.getFilteredTasks({ kind: "bucket", bucket: "today" });
    const inboxTasks = this.plugin.tempoService
      .getFilteredTasks({ kind: "bucket", bucket: "inbox" })
      .slice(0, 12);
    const waitingTasks = this.plugin.tempoService
      .getFilteredTasks({ kind: "bucket", bucket: "waiting" })
      .slice(0, 6);

    const fmtTask = (t: (typeof todayTasks)[number]): string => {
      const st = t.status === "in_progress" ? "进行中" : t.status === "waiting" ? "等待中" : "待办";
      const pri = t.priority > 0 ? `P${t.priority}` : "";
      const proj = t.projectId ? projects.get(t.projectId) ?? "" : "";
      const due = t.dueDate ? `截止 ${t.dueDate}` : "";
      const meta = [st, pri, proj, due].filter(Boolean).join(" · ");
      return `- [ ] ${sanitizeTextForAI(t.title).sanitized}${meta ? `（${meta}）` : ""}`;
    };

    const lines: string[] = [
      "### Tempo 任务中心实时快照",
      `概览：活跃 ${counts.totalActive} 项 · 今日 ${counts.today} 项 · 收件箱 ${counts.inbox} 项 · 进行中 ${counts.inProgress} 项 · 等待中 ${counts.waiting} 项 · 今日已完成 ${counts.todayDone} 项`,
    ];

    if (todayTasks.length > 0) {
      lines.push("\n**Tempo 今日清单**：");
      for (const t of todayTasks.slice(0, 20)) lines.push(fmtTask(t));
    } else {
      lines.push("\n**Tempo 今日清单**：暂无未完成任务。");
    }

    if (inboxTasks.length > 0) {
      lines.push("\n**Tempo 收件箱（近期）**：");
      for (const t of inboxTasks) lines.push(fmtTask(t));
    }

    if (waitingTasks.length > 0) {
      lines.push("\n**Tempo 等待跟进**：");
      for (const t of waitingTasks) lines.push(fmtTask(t));
    }

    return lines.join("\n");
  }

  private buildPipelineSnapshot(): string {
    const p = this.plugin.pipelineService.getPipelineSummary();
    const lines: string[] = [
      `### ${p.accountName} 公众号产线摘要`,
      `阶段统计：候选选题 ${p.stageCounts.candidate} · 已排期 ${p.stageCounts.scheduled} · 写作中 ${p.stageCounts.writing} · 审稿中 ${p.stageCounts.reviewing} · 排版中 ${p.stageCounts.layout} · 待发布 ${p.stageCounts.ready} · 已发布 ${p.stageCounts.published}`,
    ];
    if (p.activeArticles.length > 0) {
      lines.push("\n**推进中文章**：");
      for (const a of p.activeArticles.slice(0, 8)) {
        lines.push(
          `- ${sanitizeTextForAI(a.title).sanitized}（${a.stage}${a.plannedDate ? ` · 计划 ${a.plannedDate}` : ""} · ${a.column}）`,
        );
      }
    }
    if (p.topCandidates.length > 0) {
      lines.push("\n**高分候选选题**：");
      for (const c of p.topCandidates.slice(0, 6)) {
        lines.push(`- ${sanitizeTextForAI(c.title).sanitized}（${c.score}分 · ${c.column}）`);
      }
    }
    return lines.join("\n");
  }

  private pruneHistory(): void {
    const ttlMs = Math.max(5, this.config.sessionTtlMinutes) * 60_000;
    const cutoff = Date.now() - ttlMs;
    this.history = this.history.filter((h) => h.at >= cutoff);
    const maxItems = Math.max(0, this.config.contextWindowTurns) * 2;
    if (maxItems === 0) {
      this.history = [];
    } else if (this.history.length > maxItems) {
      this.history = this.history.slice(-maxItems);
    }
  }

  private pushLog(item: WXLinkAgentLogItem): void {
    this.recentLogs.unshift(item);
    if (this.recentLogs.length > 20) {
      this.recentLogs = this.recentLogs.slice(0, 20);
    }
  }
}
