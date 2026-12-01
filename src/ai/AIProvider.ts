import { Notice, requestUrl } from "obsidian";
import { spawn } from "child_process";
import * as fs from "fs";
import { StringDecoder } from "string_decoder";
import { AI_PROVIDER_PRESETS, DEFAULT_AI_SYSTEM_PROMPT } from "../settings/defaults";
import { AIBackendType, AISettings } from "../settings/types";
import { sanitizeTextForAI } from "./SecretFilter";

export interface AIProviderChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AIChatOptions {
  systemPrompt?: string;
  temperature?: number;
  signal?: AbortSignal;
  overrideBackend?: AIBackendType;
  disableFallback?: boolean;
  onRedacted?: (info: { count: number; kinds: string[] }) => void;
}

export interface AITestConnectionResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  preview?: string;
  error?: string;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  return e.name === "AbortError" || /aborted|已停止生成/i.test(String(e.message ?? ""));
}

function makeAbortError(): Error {
  const err = new Error("已停止生成");
  err.name = "AbortError";
  return err;
}

function isLocalUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?/i.test(url.trim());
}

function inferOpenAIProviderName(baseUrl: string): string {
  const lower = baseUrl.trim().toLowerCase();
  for (const preset of AI_PROVIDER_PRESETS) {
    try {
      const host = new URL(preset.baseUrl).hostname.toLowerCase();
      if (lower.includes(host)) return preset.label;
    } catch {
      // ignore malformed preset URL
    }
  }
  if (isLocalUrl(lower)) return "本地 Ollama";
  return "OpenAI 兼容";
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? "未知错误");
}

function extractHttpError(status: number, rawBody: string): Error {
  let detail = rawBody.trim().slice(0, 260);
  try {
    const parsed = JSON.parse(rawBody);
    const msg =
      parsed?.error?.message ??
      parsed?.message ??
      parsed?.detail ??
      (typeof parsed?.error === "string" ? parsed.error : undefined);
    if (msg) detail = String(msg);
  } catch {
    // keep raw snippet
  }
  return new Error(`API 请求失败 (HTTP ${status})：${detail || "请检查接口地址、密钥或模型名称"}`);
}

function normalizeAlternatingMessages(
  messages: { role: "user" | "assistant"; content: string }[]
): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const m of messages) {
    const text = m.content.trim();
    if (!text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role) {
      prev.content = `${prev.content}\n\n${text}`;
    } else {
      out.push({ role: m.role, content: text });
    }
  }
  if (out.length === 0) {
    out.push({ role: "user", content: "请开始。" });
  } else if (out[0].role !== "user") {
    out.unshift({ role: "user", content: "请继续。" });
  }
  return out;
}

function splitArgString(raw: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

interface NdjsonParsedEvent {
  delta?: string;
  fallbackText?: string;
  error?: string;
}

function extractTextFromContentBlocks(blocks: unknown): string {
  if (!Array.isArray(blocks)) return "";
  return blocks
    .filter(
      (b): b is { type?: string; text?: string } =>
        Boolean(b && typeof b === "object" && (b as { type?: string }).type === "text")
    )
    .map((b) => (typeof b.text === "string" ? b.text : ""))
    .join("");
}

function parsePiNdjsonEvent(ev: Record<string, unknown>): NdjsonParsedEvent {
  const type = ev.type;
  if (type === "message_update") {
    const ame = ev.assistantMessageEvent as Record<string, unknown> | undefined;
    if (!ame || typeof ame !== "object") return {};
    if (ame.type === "text_delta" && typeof ame.delta === "string" && ame.delta.length > 0) {
      return { delta: ame.delta };
    }
    if (ame.type === "text_end" && typeof ame.content === "string" && ame.content.trim()) {
      return { fallbackText: ame.content };
    }
    if (ame.type === "error") {
      const errObj = ame.error as Record<string, unknown> | undefined;
      return {
        error: String(errObj?.errorMessage ?? errObj?.message ?? ame.reason ?? "Pi 流式输出异常"),
      };
    }
    return {};
  }

  if (type === "message_end" || type === "turn_end") {
    const msg = ev.message as Record<string, unknown> | undefined;
    if (msg && msg.role === "assistant") {
      if (typeof msg.errorMessage === "string" && msg.errorMessage.trim()) {
        return { error: msg.errorMessage.trim() };
      }
      const text = extractTextFromContentBlocks(msg.content);
      if (text.trim()) return { fallbackText: text };
    }
    return {};
  }

  if (type === "agent_end" && Array.isArray(ev.messages)) {
    const msgs = ev.messages as Record<string, unknown>[];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m && m.role === "assistant") {
        const text = extractTextFromContentBlocks(m.content);
        if (text.trim()) return { fallbackText: text };
      }
    }
    return {};
  }

  if (type === "error") {
    return { error: String(ev.message ?? ev.error ?? "Pi 执行失败") };
  }

  return {};
}

function parseClaudeNdjsonEvent(ev: Record<string, unknown>): NdjsonParsedEvent {
  const type = ev.type;
  if (type === "stream_event") {
    const inner = ev.event as Record<string, unknown> | undefined;
    if (inner?.type === "content_block_delta") {
      const deltaObj = inner.delta as Record<string, unknown> | undefined;
      if (
        deltaObj?.type === "text_delta" &&
        typeof deltaObj.text === "string" &&
        deltaObj.text.length > 0
      ) {
        return { delta: deltaObj.text };
      }
    }
    return {};
  }

  if (type === "assistant") {
    const msg = ev.message as Record<string, unknown> | undefined;
    const text = extractTextFromContentBlocks(msg?.content);
    if (text.trim()) return { fallbackText: text };
    return {};
  }

  if (type === "result") {
    if (ev.is_error) {
      return { error: String(ev.result ?? "Claude Code CLI 返回错误") };
    }
    if (typeof ev.result === "string" && ev.result.trim()) {
      return { fallbackText: ev.result };
    }
    return {};
  }

  if (type === "error") {
    const errObj = ev.error as Record<string, unknown> | undefined;
    return { error: String(errObj?.message ?? ev.message ?? "Claude Code CLI 执行失败") };
  }

  return {};
}

export class AIProvider {
  public lastRedactionStats: { count: number; kinds: string[]; timestamp: number } | null = null;

  constructor(
    private getAISettings: () => AISettings,
    private getVaultRootPath?: () => string | undefined
  ) {}

  isConfigured(overrideBackend?: AIBackendType): boolean {
    const cfg = this.getAISettings();
    const backend = overrideBackend ?? cfg.backend;
    switch (backend) {
      case "heuristic-only":
        return false;
      case "claude-cli":
        return Boolean(cfg.claudeCliPath?.trim());
      case "codex-cli":
        return Boolean(cfg.codexCliPath?.trim());
      case "zcode-cli":
        return Boolean(cfg.zcodeCliPath?.trim());
      case "opencode-cli":
        return Boolean(cfg.opencodeCliPath?.trim());
      case "gemini-cli":
        return Boolean(cfg.geminiCliPath?.trim());
      case "pi-cli":
        return Boolean(cfg.piCliPath?.trim());
      case "custom-cli":
        return Boolean(cfg.customCliCommand?.trim());
      case "ollama":
        return Boolean(cfg.ollamaBaseUrl?.trim() && cfg.ollamaModel?.trim());
      case "anthropic":
        return Boolean(
          cfg.anthropicBaseUrl?.trim() &&
            cfg.anthropicApiKey?.trim() &&
            cfg.anthropicModel?.trim()
        );
      case "gemini":
        return Boolean(
          cfg.geminiBaseUrl?.trim() &&
            cfg.geminiApiKey?.trim() &&
            cfg.geminiModel?.trim()
        );
      case "openai-compatible": {
        const base = cfg.openaiBaseUrl?.trim() ?? "";
        const model = cfg.openaiModel?.trim() ?? "";
        const key = cfg.openaiApiKey?.trim() ?? "";
        if (!base || !model) return false;
        return isLocalUrl(base) ? true : Boolean(key);
      }
      default:
        return false;
    }
  }

  getActiveModelName(overrideBackend?: AIBackendType): string {
    const cfg = this.getAISettings();
    const backend = overrideBackend ?? cfg.backend;
    switch (backend) {
      case "claude-cli":
        return "claude-cli";
      case "codex-cli":
        return "codex-cli";
      case "zcode-cli":
        return "zcode-cli";
      case "opencode-cli":
        return "opencode-cli";
      case "gemini-cli":
        return "gemini-cli";
      case "pi-cli":
        return cfg.piCliModel?.trim() || "pi-cli";
      case "custom-cli":
        return cfg.customCliCommand?.trim() || "custom-cli";
      case "ollama":
        return cfg.ollamaModel?.trim() || "qwen2.5:7b";
      case "anthropic":
        return cfg.anthropicModel?.trim() || "claude-3-5-sonnet-latest";
      case "gemini":
        return cfg.geminiModel?.trim() || "gemini-2.5-flash";
      case "openai-compatible":
        return cfg.openaiModel?.trim() || "deepseek-chat";
      default:
        return "heuristic-only";
    }
  }

  getActiveDisplayLabel(overrideBackend?: AIBackendType): string {
    const cfg = this.getAISettings();
    const backend = overrideBackend ?? cfg.backend;
    if (!this.isConfigured(backend)) {
      return backend === "heuristic-only" ? "离线规则模式" : "未配置 AI";
    }
    switch (backend) {
      case "claude-cli":
        return "Claude Code CLI";
      case "codex-cli":
        return "Codex CLI";
      case "zcode-cli":
        return "ZCode CLI";
      case "opencode-cli":
        return "OpenCode CLI";
      case "gemini-cli":
        return "Gemini CLI";
      case "pi-cli":
        return cfg.piCliModel?.trim() ? `Pi · ${cfg.piCliModel.trim()}` : "Pi CLI";
      case "custom-cli":
        return `自定义 CLI · ${cfg.customCliCommand.trim().split(/[\\/]/).pop() ?? "cli"}`;
      case "ollama":
        return `Ollama · ${cfg.ollamaModel.trim()}`;
      case "anthropic":
        return `Claude · ${cfg.anthropicModel.trim()}`;
      case "gemini":
        return `Gemini · ${cfg.geminiModel.trim()}`;
      case "openai-compatible": {
        const provider = inferOpenAIProviderName(cfg.openaiBaseUrl);
        return `${provider} · ${cfg.openaiModel.trim()}`;
      }
      default:
        return "未配置 AI";
    }
  }

  /**
   * 100% backwards-compatible single-turn completion used by LinkRecommender,
   * TriageAssistant, DigestGenerator, and inline ASR AI polish.
   */
  async complete(systemPrompt: string, userPrompt: string): Promise<string> {
    return this.chat([{ role: "user", content: userPrompt }], {
      systemPrompt,
      temperature: 0.2,
    });
  }

  async chat(messages: AIProviderChatMessage[], options: AIChatOptions = {}): Promise<string> {
    const cfg = this.getAISettings();
    const primary = options.overrideBackend ?? cfg.backend;
    if (options.signal?.aborted) throw makeAbortError();

    try {
      return await this.executeBackend(primary, messages, options, undefined);
    } catch (err) {
      if (isAbortError(err) || options.signal?.aborted || options.disableFallback) {
        throw err;
      }
      const fb = cfg.fallbackBackend;
      if (fb && fb !== "heuristic-only" && fb !== primary && this.isConfigured(fb)) {
        new Notice(
          `主 AI 引擎（${this.getActiveDisplayLabel(primary)}）失败，已自动回退至 ${this.getActiveDisplayLabel(fb)}`
        );
        return this.executeBackend(fb, messages, { ...options, disableFallback: true }, undefined);
      }
      throw err;
    }
  }

  async streamChat(
    messages: AIProviderChatMessage[],
    onChunk: (delta: string) => void,
    options: AIChatOptions = {}
  ): Promise<string> {
    const cfg = this.getAISettings();
    const primary = options.overrideBackend ?? cfg.backend;
    if (options.signal?.aborted) throw makeAbortError();

    try {
      return await this.executeBackend(primary, messages, options, onChunk);
    } catch (err) {
      if (isAbortError(err) || options.signal?.aborted || options.disableFallback) {
        throw err;
      }
      const fb = cfg.fallbackBackend;
      if (fb && fb !== "heuristic-only" && fb !== primary && this.isConfigured(fb)) {
        new Notice(
          `主 AI 引擎（${this.getActiveDisplayLabel(primary)}）失败，已自动回退至 ${this.getActiveDisplayLabel(fb)}`
        );
        return this.executeBackend(fb, messages, { ...options, disableFallback: true }, onChunk);
      }
      throw err;
    }
  }

  async testConnection(overrideBackend?: AIBackendType): Promise<AITestConnectionResult> {
    const started = Date.now();
    const cfg = this.getAISettings();
    const target = overrideBackend ?? cfg.backend;
    const model = this.getActiveModelName(target);
    if (!this.isConfigured(target)) {
      return {
        ok: false,
        latencyMs: 0,
        model,
        error: "尚未配置完整参数（请检查后端类型、CLI 路径、接口地址或 API 密钥）",
      };
    }

    try {
      const reply = await this.chat(
        [{ role: "user", content: "连接测试：请只回复 OK" }],
        {
          systemPrompt: "You are a connection health check. Reply concisely with OK.",
          temperature: 0,
          overrideBackend: target,
          disableFallback: true,
        }
      );
      return {
        ok: true,
        latencyMs: Math.max(1, Date.now() - started),
        model,
        preview: reply.trim().slice(0, 100),
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.max(1, Date.now() - started),
        model,
        error: formatErrorMessage(err),
      };
    }
  }

  private async executeBackend(
    backend: AIBackendType,
    messages: AIProviderChatMessage[],
    options: AIChatOptions,
    onChunk?: (delta: string) => void
  ): Promise<string> {
    const cfg = this.getAISettings();
    const { systemPrompt: rawSystemPrompt, turns: rawTurns } = this.splitMessages(
      messages,
      options.systemPrompt,
      cfg
    );
    const temperature =
      typeof options.temperature === "number" ? options.temperature : cfg.temperature ?? 0.3;

    // MANDATORY Outbound Secret & Password Firewall Gate (runs before EVERY backend!)
    let systemPrompt = rawSystemPrompt;
    let turns = rawTurns;
    if (cfg.redactSecrets !== false) {
      let totalRedacted = 0;
      const kindSet = new Set<string>();

      const sysSan = sanitizeTextForAI(rawSystemPrompt);
      systemPrompt = sysSan.sanitized;
      totalRedacted += sysSan.redactedCount;
      for (const k of sysSan.kinds) kindSet.add(k);

      turns = rawTurns.map((t) => {
        const res = sanitizeTextForAI(t.content);
        totalRedacted += res.redactedCount;
        for (const k of res.kinds) kindSet.add(k);
        return { ...t, content: res.sanitized };
      });

      if (totalRedacted > 0) {
        const kinds = Array.from(kindSet);
        this.lastRedactionStats = { count: totalRedacted, kinds, timestamp: Date.now() };
        options.onRedacted?.({ count: totalRedacted, kinds });
      }
    }

    switch (backend) {
      case "claude-cli": {
        const prompt = this.formatCliPrompt(systemPrompt, turns);
        if (onChunk) {
          return this.runNdjsonCliProcess(
            "Claude Code CLI",
            cfg.claudeCliPath,
            ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages"],
            prompt,
            cfg.passVaultCwd !== false,
            onChunk,
            parseClaudeNdjsonEvent,
            options.signal
          );
        }
        return this.runCliProcess(
          "Claude Code CLI",
          cfg.claudeCliPath,
          ["-p", "--output-format", "text"],
          prompt,
          true,
          cfg.passVaultCwd !== false,
          undefined,
          options.signal
        );
      }
      case "codex-cli":
        return this.runCliProcess(
          "Codex CLI",
          cfg.codexCliPath,
          ["exec", "-"],
          this.formatCliPrompt(systemPrompt, turns),
          true,
          cfg.passVaultCwd !== false,
          onChunk,
          options.signal
        );
      case "zcode-cli":
        return this.runCliProcess(
          "ZCode CLI",
          cfg.zcodeCliPath,
          ["-p"],
          this.formatCliPrompt(systemPrompt, turns),
          true,
          cfg.passVaultCwd !== false,
          onChunk,
          options.signal
        );
      case "opencode-cli":
        return this.runCliProcess(
          "OpenCode CLI",
          cfg.opencodeCliPath,
          ["run"],
          this.formatCliPrompt(systemPrompt, turns),
          true,
          cfg.passVaultCwd !== false,
          onChunk,
          options.signal
        );
      case "gemini-cli":
        return this.runCliProcess(
          "Gemini CLI",
          cfg.geminiCliPath,
          ["-p", ""],
          this.formatCliPrompt(systemPrompt, turns),
          true,
          cfg.passVaultCwd !== false,
          onChunk,
          options.signal
        );
      case "pi-cli": {
        const prompt = this.formatCliPrompt(systemPrompt, turns);
        const model = cfg.piCliModel?.trim();
        if (onChunk) {
          const streamArgs = ["-p", "--no-session", "--mode", "json", "--no-tools"];
          if (model) streamArgs.push("--model", model);
          return this.runNdjsonCliProcess(
            "Pi CLI",
            cfg.piCliPath,
            streamArgs,
            prompt,
            cfg.passVaultCwd !== false,
            onChunk,
            parsePiNdjsonEvent,
            options.signal
          );
        }
        const textArgs = ["-p", "--no-session", "--mode", "text", "--no-tools"];
        if (model) textArgs.push("--model", model);
        return this.runCliProcess(
          "Pi CLI",
          cfg.piCliPath,
          textArgs,
          prompt,
          true,
          cfg.passVaultCwd !== false,
          undefined,
          options.signal
        );
      }
      case "custom-cli": {
        const fullPrompt = this.formatCliPrompt(systemPrompt, turns);
        const rawArgs = splitArgString(cfg.customCliArgs ?? "");
        const hasPlaceholder = rawArgs.some((a) => a.includes("{prompt}"));
        const finalArgs = hasPlaceholder
          ? rawArgs.map((a) => a.replace(/\{prompt\}/g, fullPrompt))
          : rawArgs;
        return this.runCliProcess(
          "自定义 CLI",
          cfg.customCliCommand,
          finalArgs,
          fullPrompt,
          !hasPlaceholder,
          cfg.passVaultCwd !== false,
          onChunk,
          options.signal
        );
      }
      case "ollama":
        return onChunk
          ? this.runOllamaStream(cfg, systemPrompt, turns, temperature, onChunk, options.signal)
          : this.runOllamaNonStream(cfg, systemPrompt, turns, temperature);
      case "openai-compatible":
        return onChunk
          ? this.runOpenAIStream(cfg, systemPrompt, turns, temperature, onChunk, options.signal)
          : this.runOpenAINonStream(cfg, systemPrompt, turns, temperature);
      case "anthropic":
        return onChunk
          ? this.runAnthropicStream(cfg, systemPrompt, turns, temperature, onChunk, options.signal)
          : this.runAnthropicNonStream(cfg, systemPrompt, turns, temperature);
      case "gemini":
        return onChunk
          ? this.runGeminiStream(cfg, systemPrompt, turns, temperature, onChunk, options.signal)
          : this.runGeminiNonStream(cfg, systemPrompt, turns, temperature);
      default:
        throw new Error(
          "当前 AI 引擎为「仅本地规则（离线）」模式，请在 Agent 接入中心或设置中启用本机 CLI / Ollama / 云端 API"
        );
    }
  }

  private splitMessages(
    messages: AIProviderChatMessage[],
    explicitSystem: string | undefined,
    cfg: AISettings
  ): {
    systemPrompt: string;
    turns: { role: "user" | "assistant"; content: string }[];
  } {
    const sysParts: string[] = [];
    if (explicitSystem?.trim()) {
      sysParts.push(explicitSystem.trim());
    } else if (cfg.systemPrompt?.trim()) {
      sysParts.push(cfg.systemPrompt.trim());
    } else {
      sysParts.push(DEFAULT_AI_SYSTEM_PROMPT);
    }

    const turns: { role: "user" | "assistant"; content: string }[] = [];
    for (const m of messages) {
      if (m.role === "system") {
        if (m.content.trim()) sysParts.push(m.content.trim());
      } else {
        turns.push({ role: m.role, content: m.content });
      }
    }

    return {
      systemPrompt: sysParts.join("\n\n"),
      turns,
    };
  }

  private formatCliPrompt(
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[]
  ): string {
    const bodyPrompt =
      turns.length === 1 && turns[0].role === "user"
        ? turns[0].content
        : turns
            .map((t) => `${t.role === "user" ? "用户" : "助手"}：\n${t.content}`)
            .join("\n\n---\n\n");
    return `${systemPrompt}\n\n---\n\n${bodyPrompt}`;
  }

  // =========================================================================
  // 1. Unified Local CLI Agent Runner (Claude / Codex / ZCode / OpenCode / Gemini / Custom)
  // =========================================================================
  private runCliProcess(
    label: string,
    cliPath: string,
    args: string[],
    promptText: string,
    pipeStdin: boolean,
    passVaultCwd: boolean,
    onChunk?: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const trimmedPath = cliPath?.trim();
      if (!trimmedPath) {
        reject(new Error(`未配置 ${label} 路径`));
        return;
      }
      if (signal?.aborted) {
        reject(makeAbortError());
        return;
      }

      const isWinCmd =
        process.platform === "win32" &&
        (/\.(cmd|bat)$/i.test(trimmedPath) || !/[\\/]|\.exe$/i.test(trimmedPath));
      let cwd: string | undefined;
      if (passVaultCwd && this.getVaultRootPath) {
        const candidate = this.getVaultRootPath();
        if (candidate && fs.existsSync(candidate)) {
          cwd = candidate;
        }
      }

      const child = spawn(trimmedPath, args, {
        shell: isWinCmd,
        windowsHide: true,
        ...(cwd ? { cwd } : {}),
      });

      const stdoutDecoder = new StringDecoder("utf8");
      const stderrDecoder = new StringDecoder("utf8");
      let stdout = "";
      let stderr = "";
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          child.kill();
        } catch {
          // ignore
        }
        reject(makeAbortError());
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          child.kill();
        } catch {
          // ignore
        }
        reject(new Error(`${label} 调用超时（120s）`));
      }, 120000);

      child.stdout.on("data", (chunk: Buffer | string) => {
        const text = typeof chunk === "string" ? chunk : stdoutDecoder.write(chunk);
        stdout += text;
        if (text && onChunk) {
          onChunk(text);
        }
      });

      child.stderr.on("data", (chunk: Buffer | string) => {
        stderr += typeof chunk === "string" ? chunk : stderrDecoder.write(chunk);
      });

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`${label} 启动失败：${err.message}`));
      });

      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        cleanup();
        const tailOut = stdoutDecoder.end();
        if (tailOut) {
          stdout += tailOut;
          if (onChunk) onChunk(tailOut);
        }
        stderr += stderrDecoder.end();
        if (code === 0 && stdout.trim()) {
          resolve(stdout.trim());
        } else if (stdout.trim() && signal?.aborted) {
          reject(makeAbortError());
        } else {
          reject(new Error(stderr.trim() || `${label} 退出码 ${code}`));
        }
      });

      if (pipeStdin) {
        child.stdin.write(promptText, "utf8");
      }
      child.stdin.end();
    });
  }

  private runNdjsonCliProcess(
    label: string,
    cliPath: string,
    args: string[],
    promptText: string,
    passVaultCwd: boolean,
    onChunk: (delta: string) => void,
    parseEvent: (ev: Record<string, unknown>) => NdjsonParsedEvent,
    signal?: AbortSignal
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const trimmedPath = cliPath?.trim();
      if (!trimmedPath) {
        reject(new Error(`未配置 ${label} 路径`));
        return;
      }
      if (signal?.aborted) {
        reject(makeAbortError());
        return;
      }

      const isWinCmd =
        process.platform === "win32" &&
        (/\.(cmd|bat)$/i.test(trimmedPath) || !/[\\/]|\.exe$/i.test(trimmedPath));
      let cwd: string | undefined;
      if (passVaultCwd && this.getVaultRootPath) {
        const candidate = this.getVaultRootPath();
        if (candidate && fs.existsSync(candidate)) {
          cwd = candidate;
        }
      }

      const child = spawn(trimmedPath, args, {
        shell: isWinCmd,
        windowsHide: true,
        ...(cwd ? { cwd } : {}),
      });

      const stdoutDecoder = new StringDecoder("utf8");
      const stderrDecoder = new StringDecoder("utf8");
      let lineBuffer = "";
      let streamedText = "";
      let fallbackText = "";
      let streamError = "";
      let stderr = "";
      let settled = false;

      const processLine = (rawLine: string) => {
        const line = rawLine.replace(/\r$/, "").trim();
        if (!line || !line.startsWith("{")) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return;
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
        const res = parseEvent(parsed as Record<string, unknown>);
        if (res.delta) {
          streamedText += res.delta;
          onChunk(res.delta);
        }
        if (res.fallbackText) {
          fallbackText = res.fallbackText;
        }
        if (res.error) {
          streamError = res.error;
        }
      };

      const cleanup = () => {
        clearTimeout(timer);
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          child.kill();
        } catch {
          // ignore
        }
        reject(makeAbortError());
      };

      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          child.kill();
        } catch {
          // ignore
        }
        reject(new Error(`${label} 流式调用超时（120s）`));
      }, 120000);

      child.stdout.on("data", (chunk: Buffer | string) => {
        const text = typeof chunk === "string" ? chunk : stdoutDecoder.write(chunk);
        if (!text) return;
        lineBuffer += text;
        const lines = lineBuffer.split("\n");
        lineBuffer = lines.pop() ?? "";
        for (const raw of lines) {
          processLine(raw);
        }
      });

      child.stderr.on("data", (chunk: Buffer | string) => {
        stderr += typeof chunk === "string" ? chunk : stderrDecoder.write(chunk);
      });

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`${label} 启动失败：${err.message}`));
      });

      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        cleanup();
        const tail = stdoutDecoder.end();
        if (tail) lineBuffer += tail;
        if (lineBuffer.trim()) {
          for (const raw of lineBuffer.split("\n")) {
            processLine(raw);
          }
        }
        stderr += stderrDecoder.end();

        if (signal?.aborted) {
          reject(makeAbortError());
          return;
        }
        if (streamedText.trim()) {
          resolve(streamedText.trim());
          return;
        }
        if (fallbackText.trim()) {
          const cleanFallback = fallbackText.trim();
          onChunk(cleanFallback);
          resolve(cleanFallback);
          return;
        }
        reject(new Error(streamError || stderr.trim() || `${label} 退出码 ${code}`));
      });

      child.stdin.write(promptText, "utf8");
      child.stdin.end();
    });
  }

  // =========================================================================
  // 2. Local Ollama (/api/chat NDJSON stream + requestUrl fallback)
  // =========================================================================
  private getOllamaBase(cfg: AISettings): string {
    return (cfg.ollamaBaseUrl?.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "");
  }

  private async runOllamaNonStream(
    cfg: AISettings,
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number
  ): Promise<string> {
    const base = this.getOllamaBase(cfg);
    const res = await requestUrl({
      url: `${base}/api/chat`,
      method: "POST",
      throw: false,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: cfg.ollamaModel.trim(),
        stream: false,
        options: { temperature },
        messages: [
          ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
          ...turns,
        ],
      }),
    });

    if (res.status < 200 || res.status >= 300) {
      throw extractHttpError(res.status, res.text ?? "");
    }
    const content = res.json?.message?.content;
    if (!content) {
      throw new Error("Ollama 未返回有效文本");
    }
    return String(content).trim();
  }

  private async runOllamaStream(
    cfg: AISettings,
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number,
    onChunk: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    const base = this.getOllamaBase(cfg);
    const url = `${base}/api/chat`;
    const body = JSON.stringify({
      model: cfg.ollamaModel.trim(),
      stream: true,
      options: { temperature },
      messages: [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        ...turns,
      ],
    });

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal,
      });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw makeAbortError();
      const full = await this.runOllamaNonStream(cfg, systemPrompt, turns, temperature);
      if (signal?.aborted) throw makeAbortError();
      onChunk(full);
      return full;
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw extractHttpError(response.status, errText);
    }

    if (!response.body) {
      const full = await this.runOllamaNonStream(cfg, systemPrompt, turns, temperature);
      if (signal?.aborted) throw makeAbortError();
      onChunk(full);
      return full;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let full = "";

    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw makeAbortError();
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          try {
            const parsed = JSON.parse(line);
            const delta = parsed?.message?.content;
            if (typeof delta === "string" && delta.length > 0) {
              full += delta;
              onChunk(delta);
            }
          } catch {
            // ignore partial NDJSON line
          }
        }
      }
      if (buffer.trim()) {
        try {
          const parsed = JSON.parse(buffer.trim());
          const delta = parsed?.message?.content;
          if (typeof delta === "string" && delta.length > 0) {
            full += delta;
            onChunk(delta);
          }
        } catch {
          // ignore
        }
      }
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw makeAbortError();
      throw err;
    } finally {
      reader.releaseLock();
    }

    return full.trim();
  }

  // =========================================================================
  // 3. OpenAI-Compatible (DeepSeek / OpenAI / OpenRouter / Kimi / Qwen / GLM)
  // =========================================================================
  private buildOpenAIHeaders(cfg: AISettings): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const key = cfg.openaiApiKey?.trim();
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }
    return headers;
  }

  private async runOpenAINonStream(
    cfg: AISettings,
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number
  ): Promise<string> {
    const base = cfg.openaiBaseUrl.trim().replace(/\/+$/, "");
    const res = await requestUrl({
      url: `${base}/chat/completions`,
      method: "POST",
      throw: false,
      headers: this.buildOpenAIHeaders(cfg),
      body: JSON.stringify({
        model: cfg.openaiModel.trim(),
        temperature,
        messages: [
          ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
          ...turns,
        ],
      }),
    });

    if (res.status < 200 || res.status >= 300) {
      throw extractHttpError(res.status, res.text ?? "");
    }

    const content = res.json?.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error("AI 接口未返回有效文本");
    }
    return String(content).trim();
  }

  private async runOpenAIStream(
    cfg: AISettings,
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number,
    onChunk: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    const base = cfg.openaiBaseUrl.trim().replace(/\/+$/, "");
    const url = `${base}/chat/completions`;
    const body = JSON.stringify({
      model: cfg.openaiModel.trim(),
      temperature,
      stream: true,
      messages: [
        ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
        ...turns,
      ],
    });

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: this.buildOpenAIHeaders(cfg),
        body,
        signal,
      });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw makeAbortError();
      const full = await this.runOpenAINonStream(cfg, systemPrompt, turns, temperature);
      if (signal?.aborted) throw makeAbortError();
      onChunk(full);
      return full;
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw extractHttpError(response.status, errText);
    }

    if (!response.body) {
      const full = await this.runOpenAINonStream(cfg, systemPrompt, turns, temperature);
      if (signal?.aborted) throw makeAbortError();
      onChunk(full);
      return full;
    }

    return this.consumeSseStream(response.body, signal, (dataStr) => {
      if (dataStr === "[DONE]") return "";
      const parsed = JSON.parse(dataStr);
      const delta = parsed?.choices?.[0]?.delta?.content;
      if (typeof delta === "string" && delta.length > 0) {
        onChunk(delta);
        return delta;
      }
      return "";
    });
  }

  // =========================================================================
  // 4. Anthropic Claude API
  // =========================================================================
  private getAnthropicEndpoint(cfg: AISettings): string {
    const base = (cfg.anthropicBaseUrl?.trim() || "https://api.anthropic.com").replace(/\/+$/, "");
    return base.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
  }

  private buildAnthropicHeaders(cfg: AISettings): Record<string, string> {
    return {
      "Content-Type": "application/json",
      "x-api-key": cfg.anthropicApiKey.trim(),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    };
  }

  private async runAnthropicNonStream(
    cfg: AISettings,
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number
  ): Promise<string> {
    const res = await requestUrl({
      url: this.getAnthropicEndpoint(cfg),
      method: "POST",
      throw: false,
      headers: this.buildAnthropicHeaders(cfg),
      body: JSON.stringify({
        model: cfg.anthropicModel.trim(),
        max_tokens: 4096,
        temperature,
        ...(systemPrompt ? { system: systemPrompt } : {}),
        messages: normalizeAlternatingMessages(turns),
      }),
    });

    if (res.status < 200 || res.status >= 300) {
      throw extractHttpError(res.status, res.text ?? "");
    }

    const blocks = Array.isArray(res.json?.content) ? res.json.content : [];
    const text = blocks
      .filter((b: { type?: string; text?: string }) => b?.type === "text" && typeof b.text === "string")
      .map((b: { text: string }) => b.text)
      .join("");
    if (!text.trim()) {
      throw new Error("Anthropic 接口未返回有效文本");
    }
    return text.trim();
  }

  private async runAnthropicStream(
    cfg: AISettings,
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number,
    onChunk: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    const url = this.getAnthropicEndpoint(cfg);
    const body = JSON.stringify({
      model: cfg.anthropicModel.trim(),
      max_tokens: 4096,
      temperature,
      stream: true,
      ...(systemPrompt ? { system: systemPrompt } : {}),
      messages: normalizeAlternatingMessages(turns),
    });

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: this.buildAnthropicHeaders(cfg),
        body,
        signal,
      });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw makeAbortError();
      const full = await this.runAnthropicNonStream(cfg, systemPrompt, turns, temperature);
      if (signal?.aborted) throw makeAbortError();
      onChunk(full);
      return full;
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw extractHttpError(response.status, errText);
    }

    if (!response.body) {
      const full = await this.runAnthropicNonStream(cfg, systemPrompt, turns, temperature);
      if (signal?.aborted) throw makeAbortError();
      onChunk(full);
      return full;
    }

    return this.consumeSseStream(response.body, signal, (dataStr) => {
      const parsed = JSON.parse(dataStr);
      if (
        parsed?.type === "content_block_delta" &&
        parsed?.delta?.type === "text_delta" &&
        typeof parsed.delta.text === "string"
      ) {
        onChunk(parsed.delta.text);
        return parsed.delta.text;
      }
      return "";
    });
  }

  // =========================================================================
  // 5. Google Gemini API
  // =========================================================================
  private buildGeminiPayload(
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number
  ): Record<string, unknown> {
    const normalized = normalizeAlternatingMessages(turns);
    return {
      ...(systemPrompt
        ? { systemInstruction: { parts: [{ text: systemPrompt }] } }
        : {}),
      contents: normalized.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      generationConfig: {
        temperature,
      },
    };
  }

  private getGeminiBase(cfg: AISettings): { base: string; model: string; key: string } {
    const base = (
      cfg.geminiBaseUrl?.trim() || "https://generativelanguage.googleapis.com/v1beta"
    ).replace(/\/+$/, "");
    const model = (cfg.geminiModel?.trim() || "gemini-2.5-flash").replace(/^models\//, "");
    const key = cfg.geminiApiKey.trim();
    return { base, model, key };
  }

  private async runGeminiNonStream(
    cfg: AISettings,
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number
  ): Promise<string> {
    const { base, model, key } = this.getGeminiBase(cfg);
    const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await requestUrl({
      url,
      method: "POST",
      throw: false,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(this.buildGeminiPayload(systemPrompt, turns, temperature)),
    });

    if (res.status < 200 || res.status >= 300) {
      throw extractHttpError(res.status, res.text ?? "");
    }

    const parts = res.json?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p: { text?: string }) => (typeof p?.text === "string" ? p.text : "")).join("")
      : "";
    if (!text.trim()) {
      throw new Error("Gemini 接口未返回有效文本");
    }
    return text.trim();
  }

  private async runGeminiStream(
    cfg: AISettings,
    systemPrompt: string,
    turns: { role: "user" | "assistant"; content: string }[],
    temperature: number,
    onChunk: (delta: string) => void,
    signal?: AbortSignal
  ): Promise<string> {
    const { base, model, key } = this.getGeminiBase(cfg);
    const url = `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`;
    const body = JSON.stringify(this.buildGeminiPayload(systemPrompt, turns, temperature));

    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal,
      });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw makeAbortError();
      const full = await this.runGeminiNonStream(cfg, systemPrompt, turns, temperature);
      if (signal?.aborted) throw makeAbortError();
      onChunk(full);
      return full;
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw extractHttpError(response.status, errText);
    }

    if (!response.body) {
      const full = await this.runGeminiNonStream(cfg, systemPrompt, turns, temperature);
      if (signal?.aborted) throw makeAbortError();
      onChunk(full);
      return full;
    }

    return this.consumeSseStream(response.body, signal, (dataStr) => {
      const parsed = JSON.parse(dataStr);
      const parts = parsed?.candidates?.[0]?.content?.parts;
      if (!Array.isArray(parts)) return "";
      const text = parts
        .map((p: { text?: string }) => (typeof p?.text === "string" ? p.text : ""))
        .join("");
      if (text) {
        onChunk(text);
        return text;
      }
      return "";
    });
  }

  // =========================================================================
  // Shared SSE stream reader
  // =========================================================================
  private async consumeSseStream(
    stream: ReadableStream<Uint8Array>,
    signal: AbortSignal | undefined,
    extractDelta: (dataPayload: string) => string
  ): Promise<string> {
    const reader = stream.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let full = "";

    try {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw makeAbortError();
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.replace(/\r$/, "").trim();
          if (!line || !line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const delta = extractDelta(payload);
            if (delta) full += delta;
          } catch {
            // ignore partial/keepalive frames
          }
        }
      }
      const tail = buffer.replace(/\r$/, "").trim();
      if (tail.startsWith("data:")) {
        const payload = tail.slice(5).trim();
        if (payload && payload !== "[DONE]") {
          try {
            const delta = extractDelta(payload);
            if (delta) full += delta;
          } catch {
            // ignore
          }
        }
      }
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw makeAbortError();
      throw err;
    } finally {
      reader.releaseLock();
    }

    return full.trim();
  }
}
