import { setTimeout as setProcessTimeout, clearTimeout as clearProcessTimeout } from "node:timers";
import { App, requestUrl } from "obsidian";
import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { AIBackendType, AISettings } from "../settings/types";

export type AgentCategory = "cli-agent" | "local-runtime" | "cloud-api";

export interface DetectedAgentInfo {
  id: AIBackendType;
  name: string;
  category: AgentCategory;
  available: boolean;
  detectedPath?: string;
  version?: string;
  models?: string[];
  recommendedRank: number;
  summary: string;
  bestFor: string;
  installCmd?: string;
  setupGuide: string;
  isConfigured: boolean;
}

export interface AgentRecommendation {
  primary: DetectedAgentInfo;
  reason: string;
  alternatives: DetectedAgentInfo[];
}

interface CliAgentDescriptor {
  id: AIBackendType;
  name: string;
  binNames: string[];
  settingsPathKey:
    | "claudeCliPath"
    | "codexCliPath"
    | "zcodeCliPath"
    | "opencodeCliPath"
    | "geminiCliPath"
    | "piCliPath";
  recommendedRank: number;
  summary: string;
  bestFor: string;
  installCmd: string;
  setupGuide: string;
}

const CLI_AGENTS: CliAgentDescriptor[] = [
  {
    id: "claude-cli",
    name: "Claude Code CLI",
    binNames: process.platform === "win32" ? ["claude.cmd", "claude.exe", "claude"] : ["claude"],
    settingsPathKey: "claudeCliPath",
    recommendedRank: 1,
    summary: "Anthropic 官方终端 Agent，原生读取 Vault 根目录 AGENTS.md，免单独配置 API 密钥。",
    bestFor: "长文深度推理、跨笔记综合分析、工作流协作",
    installCmd: "npm install -g @anthropic-ai/claude-code",
    setupGuide: "安装后在终端执行一次 `claude` 完成登录即可在 VaultPilot 中免密钥直连。",
  },
  {
    id: "pi-cli",
    name: "Pi Coding Agent (pi)",
    binNames: process.platform === "win32" ? ["pi.cmd", "pi.exe", "pi"] : ["pi"],
    settingsPathKey: "piCliPath",
    recommendedRank: 2,
    summary:
      "极简终端 Coding Agent（@mariozechner/pi-coding-agent），轻量高速，原生支持 Vault AGENTS.md 与多模型路由。",
    bestFor: "极速轻量推理 · 本地/云端混合路由 · AGENTS.md 协作",
    installCmd: "npm i -g @mariozechner/pi-coding-agent",
    setupGuide: "安装后在终端运行 pi 配置鉴权或虚拟模型，即可在 VaultPilot 中零配置一键启用。",
  },
  {
    id: "codex-cli",
    name: "OpenAI Codex CLI",
    binNames: process.platform === "win32" ? ["codex.cmd", "codex.exe", "codex"] : ["codex"],
    settingsPathKey: "codexCliPath",
    recommendedRank: 3,
    summary: "OpenAI 官方 CLI Agent，通过 `codex exec` 无头执行，支持阅读当前知识库上下文。",
    bestFor: "技术方案拆解、代码审阅、结构化总结",
    installCmd: "npm install -g @openai/codex",
    setupGuide: "安装后在终端运行 `codex` 登录 ChatGPT/OpenAI 账号即可使用。",
  },
  {
    id: "opencode-cli",
    name: "OpenCode CLI",
    binNames:
      process.platform === "win32" ? ["opencode.exe", "opencode.cmd", "opencode"] : ["opencode"],
    settingsPathKey: "opencodeCliPath",
    recommendedRank: 4,
    summary: "开源多模型终端 Agent，支持自由切换多家模型提供商并理解仓库结构。",
    bestFor: "多模型灵活切换、开源可控工作流",
    installCmd: "npm install -g opencode-ai",
    setupGuide: "安装后运行 `opencode` 绑定任一模型提供商，随后即可在 VaultPilot 中一键调用。",
  },
  {
    id: "zcode-cli",
    name: "ZCode CLI",
    binNames: process.platform === "win32" ? ["zcode.cmd", "zcode.exe", "zcode"] : ["zcode"],
    settingsPathKey: "zcodeCliPath",
    recommendedRank: 5,
    summary: "轻量高效的中文工程与知识 CLI Agent，支持本地快速响应与目录级理解。",
    bestFor: "中文技术文档整理、工程 TODO 推进",
    installCmd: "npm install -g zcode-cli",
    setupGuide: "确认 `zcode` 在系统 PATH 中或手动填写可执行文件路径即可启用。",
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    binNames: process.platform === "win32" ? ["gemini.cmd", "gemini.exe", "gemini"] : ["gemini"],
    settingsPathKey: "geminiCliPath",
    recommendedRank: 6,
    summary: "Google 官方开源终端 Agent，提供超大上下文窗口与免费额度支持。",
    bestFor: "超长笔记消化、资料综述与多文档提炼",
    installCmd: "npm install -g @google/gemini-cli",
    setupGuide: "安装后在终端运行 `gemini` 登录 Google 账号即可直接使用。",
  },
];

function isLocalUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)?/i.test(url.trim());
}

function stripAnsi(s: string): string {
  // eslint-disable-next-line no-control-regex -- CLI 输出的 ANSI 转义序列包含实际控制字符，需要先移除再解析。
  return s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim();
}

function getSearchDirs(): string[] {
  const dirs: string[] = [];
  const home = os.homedir();
  const isWin = process.platform === "win32";

  if (isWin) {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    dirs.push(
      "E:\\volta\\bin",
      path.join(home, ".volta", "bin"),
      path.join(appData, "npm"),
      path.join(localAppData, "pnpm"),
      path.join(localAppData, "Programs"),
      path.join(localAppData, "Programs", "opencode"),
      path.join(home, ".local", "bin"),
      path.join(home, ".cargo", "bin"),
      path.join(home, "go", "bin"),
      path.join(home, "scoop", "shims")
    );
  } else {
    dirs.push(
      path.join(home, ".volta", "bin"),
      path.join(home, ".local", "bin"),
      path.join(home, ".npm-global", "bin"),
      path.join(home, ".cargo", "bin"),
      "/opt/homebrew/bin",
      "/usr/local/bin"
    );
  }

  const envPath = process.env.PATH || "";
  for (const p of envPath.split(path.delimiter)) {
    const trimmed = p.trim().replace(/^"|"$/g, "");
    if (trimmed) dirs.push(trimmed);
  }

  return Array.from(new Set(dirs));
}

function runQuickProcess(
  command: string,
  args: string[],
  timeoutMs = 2500
): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    const isWinCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(command);
    let settled = false;
    let stdout = "";
    let child: ReturnType<typeof spawn> | null = null;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearProcessTimeout(timer);
      resolve({ ok, stdout: stripAnsi(stdout) });
    };

    // 子进程探测跟随 Node 进程，不能绑定可能关闭的弹出窗口。
    const timer = setProcessTimeout(() => {
      try {
        child?.kill();
      } catch {
        // ignore
      }
      finish(false);
    }, timeoutMs);

    try {
      child = spawn(command, args, {
        shell: isWinCmd,
        windowsHide: true,
      });
      child.stdout?.on("data", (d: Buffer | string) => {
        stdout += typeof d === "string" ? d : d.toString("utf8");
      });
      child.on("error", () => finish(false));
      child.on("close", (code) => finish(code === 0));
    } catch {
      finish(false);
    }
  });
}

async function locateExecutable(
  configuredPath: string | undefined,
  binNames: string[]
): Promise<string | undefined> {
  const cfgTrim = configuredPath?.trim();
  if (cfgTrim) {
    try {
      if (fs.existsSync(cfgTrim) && fs.statSync(cfgTrim).isFile()) {
        return cfgTrim;
      }
    } catch {
      // fall through
    }
  }

  const dirs = getSearchDirs();
  for (const dir of dirs) {
    for (const bin of binNames) {
      const candidate = path.join(dir, bin);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore permission/stat error
      }
    }
  }

  // Fallback to system `where` / `which`
  const locator = process.platform === "win32" ? "where" : "which";
  const baseBin = binNames[binNames.length - 1].replace(/\.(cmd|exe)$/i, "");
  const res = await runQuickProcess(locator, [baseBin], 2000);
  if (res.ok && res.stdout) {
    const first = res.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => Boolean(l));
    if (first) return first;
  }

  return undefined;
}

async function probeCliVersion(exePath: string): Promise<string | undefined> {
  const res = await runQuickProcess(exePath, ["--version"], 2500);
  if (!res.ok || !res.stdout) return undefined;
  const firstLine = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => Boolean(l));
  return firstLine ? firstLine.slice(0, 48) : undefined;
}

export class AgentDetector {
  private cache: DetectedAgentInfo[] = [];
  private lastScannedAt: number | null = null;
  private scanningPromise: Promise<DetectedAgentInfo[]> | null = null;

  constructor(
    private app: App,
    private getAISettings: () => AISettings
  ) {}

  getCachedResults(): DetectedAgentInfo[] {
    return this.cache;
  }

  getLastScannedAt(): number | null {
    return this.lastScannedAt;
  }

  getReadyCount(results?: DetectedAgentInfo[]): number {
    const list = results ?? this.cache;
    return list.filter((a) => a.available).length;
  }

  async scanAll(force = false): Promise<DetectedAgentInfo[]> {
    if (
      !force &&
      this.cache.length > 0 &&
      this.lastScannedAt !== null &&
      Date.now() - this.lastScannedAt < 30_000
    ) {
      return this.cache;
    }
    if (this.scanningPromise) {
      return this.scanningPromise;
    }

    this.scanningPromise = (async () => {
      const ids: AIBackendType[] = [
        "claude-cli",
        "pi-cli",
        "codex-cli",
        "opencode-cli",
        "zcode-cli",
        "gemini-cli",
        "ollama",
        "openai-compatible",
        "anthropic",
        "gemini",
      ];
      const results = await Promise.all(ids.map((id) => this.probeAgent(id)));
      this.cache = results;
      this.lastScannedAt = Date.now();
      return results;
    })();

    try {
      return await this.scanningPromise;
    } finally {
      this.scanningPromise = null;
    }
  }

  async detectSingle(id: AIBackendType): Promise<DetectedAgentInfo> {
    const info = await this.probeAgent(id);
    const idx = this.cache.findIndex((x) => x.id === id);
    if (idx >= 0) {
      this.cache = [...this.cache.slice(0, idx), info, ...this.cache.slice(idx + 1)];
    } else {
      this.cache = [...this.cache, info];
    }
    this.lastScannedAt = Date.now();
    return info;
  }

  getRecommended(results?: DetectedAgentInfo[]): AgentRecommendation {
    const list = results && results.length > 0 ? results : this.cache;
    const ready = list
      .filter((a) => a.available)
      .sort((a, b) => a.recommendedRank - b.recommendedRank);

    if (ready.length > 0) {
      const primary = ready[0];
      let reason = "";
      if (primary.category === "cli-agent") {
        reason = `已检测到本机安装 ${primary.name}${
          primary.version ? ` (${primary.version})` : ""
        }，免额外 API 密钥且原生读取知识库 AGENTS.md 协定。`;
      } else if (primary.category === "local-runtime") {
        const count = primary.models?.length ?? 0;
        reason = `本地 Ollama 正在运行${
          count > 0 ? `（已就绪 ${count} 个本地模型）` : ""
        }，全程离线零外发，隐私安全最佳。`;
      } else {
        reason = `已检测到 ${primary.name} 配置完整，可直接用于流式对话、双链推荐与文稿润色。`;
      }
      return {
        primary,
        reason,
        alternatives: ready.slice(1, 4),
      };
    }

    const fallbackPrimary: DetectedAgentInfo =
      list.find((a) => a.id === "claude-cli") ?? {
        id: "claude-cli",
        name: "Claude Code CLI",
        category: "cli-agent",
        available: false,
        recommendedRank: 1,
        summary: "推荐安装 Claude Code CLI 或配置 DeepSeek / OpenAI 兼容 API。",
        bestFor: "知识库问答、笔记总结与结构化写作",
        installCmd: "npm install -g @anthropic-ai/claude-code",
        setupGuide: "安装 CLI Agent 或在设置中填入 DeepSeek / OpenAI API 密钥即可立即启用。",
        isConfigured: false,
      };

    return {
      primary: fallbackPrimary,
      reason:
        "暂未检测到本机 CLI Agent 或已配置云端 API。推荐安装 Claude Code CLI，或在设置中一键配置 DeepSeek API。",
      alternatives: list
        .filter((a) => a.id !== fallbackPrimary.id)
        .sort((a, b) => a.recommendedRank - b.recommendedRank)
        .slice(0, 3),
    };
  }

  private async probeAgent(id: AIBackendType): Promise<DetectedAgentInfo> {
    const cfg = this.getAISettings();

    const cliDesc = CLI_AGENTS.find((c) => c.id === id);
    if (cliDesc) {
      const configuredPath = cfg[cliDesc.settingsPathKey];
      const foundPath = await locateExecutable(configuredPath, cliDesc.binNames);
      const version = foundPath ? await probeCliVersion(foundPath) : undefined;
      return {
        id: cliDesc.id,
        name: cliDesc.name,
        category: "cli-agent",
        available: Boolean(foundPath),
        detectedPath: foundPath,
        version,
        recommendedRank: cliDesc.recommendedRank,
        summary: cliDesc.summary,
        bestFor: cliDesc.bestFor,
        installCmd: cliDesc.installCmd,
        setupGuide: cliDesc.setupGuide,
        isConfigured: Boolean(configuredPath?.trim() || foundPath),
      };
    }

    if (id === "ollama") {
      const base = (cfg.ollamaBaseUrl?.trim() || "http://127.0.0.1:11434").replace(/\/+$/, "");
      const probe = await this.probeOllama(base);
      return {
        id: "ollama",
        name: "本地 Ollama",
        category: "local-runtime",
        available: probe.available,
        detectedPath: probe.available ? base : undefined,
        version: probe.models.length > 0 ? `${probe.models.length} 个本地模型` : undefined,
        models: probe.models,
        recommendedRank: 6,
        summary: "100% 本地运行开源大模型，知识库内容完全不出本机，零 API 费用。",
        bestFor: "敏感资料分析、离线随手记梳理与隐私优先场景",
        installCmd: "ollama pull qwen2.5:7b",
        setupGuide: "安装并启动 Ollama（默认端口 11434），拉取 `qwen2.5:7b` 等模型后重新扫描即可。",
        isConfigured: probe.available && Boolean(cfg.ollamaModel?.trim() || probe.models.length > 0),
      };
    }

    if (id === "openai-compatible") {
      const base = cfg.openaiBaseUrl?.trim() ?? "";
      const model = cfg.openaiModel?.trim() ?? "";
      const key = cfg.openaiApiKey?.trim() ?? "";
      const ready = Boolean(base && model && (isLocalUrl(base) || key));
      return {
        id: "openai-compatible",
        name: "OpenAI 兼容 API（DeepSeek / Kimi / Qwen 等）",
        category: "cloud-api",
        available: ready,
        detectedPath: ready ? base : undefined,
        version: ready ? model : undefined,
        recommendedRank: 7,
        summary: "一键预设支持 DeepSeek、OpenAI、OpenRouter、Kimi、通义千问与智谱 GLM。",
        bestFor: "高性价比中文写作、高速流式对话与日常润色",
        setupGuide: "在 VaultPilot 设置中选择服务商预设并填入 API Key 即可立即启用。",
        isConfigured: ready,
      };
    }

    if (id === "anthropic") {
      const base = cfg.anthropicBaseUrl?.trim() ?? "";
      const model = cfg.anthropicModel?.trim() ?? "";
      const key = cfg.anthropicApiKey?.trim() ?? "";
      const ready = Boolean(base && model && key);
      return {
        id: "anthropic",
        name: "Anthropic Claude API",
        category: "cloud-api",
        available: ready,
        detectedPath: ready ? base : undefined,
        version: ready ? model : undefined,
        recommendedRank: 8,
        summary: "直连 Claude 3.5 / 3.7 Sonnet 等模型，原生 SSE 流式输出。",
        bestFor: "高质量长文精编、公众号深度润色与复杂逻辑推演",
        setupGuide: "在 VaultPilot 设置中填入 Anthropic API Key（`sk-ant-...`）即可启用。",
        isConfigured: ready,
      };
    }

    if (id === "gemini") {
      const base = cfg.geminiBaseUrl?.trim() ?? "";
      const model = cfg.geminiModel?.trim() ?? "";
      const key = cfg.geminiApiKey?.trim() ?? "";
      const ready = Boolean(base && model && key);
      return {
        id: "gemini",
        name: "Google Gemini API",
        category: "cloud-api",
        available: ready,
        detectedPath: ready ? base : undefined,
        version: ready ? model : undefined,
        recommendedRank: 9,
        summary: "直连 Gemini 2.5 Flash / Pro，具备超大上下文与极速响应。",
        bestFor: "整目录项目汇总、大段语音转写整理与快速问答",
        setupGuide: "在 VaultPilot 设置中填入 Gemini API Key 即可启用。",
        isConfigured: ready,
      };
    }

    // Fallback for custom-cli or heuristic-only
    const customCmd = cfg.customCliCommand?.trim() ?? "";
    return {
      id,
      name: id === "custom-cli" ? "自定义 CLI Agent" : "本地规则模式",
      category: "cli-agent",
      available: id === "custom-cli" ? Boolean(customCmd) : false,
      detectedPath: id === "custom-cli" ? customCmd || undefined : undefined,
      recommendedRank: 10,
      summary:
        id === "custom-cli"
          ? "自定义任意本地命令行工具，支持 `{prompt}` 占位符或标准输入管道。"
          : "离线本地规则引擎（不调用外部大模型）。",
      bestFor: "自研脚本或特殊本地 Agent 桥接",
      setupGuide: "在设置中填写命令路径及参数模板（如 `-p` 或 `run {prompt}`）。",
      isConfigured: id === "custom-cli" ? Boolean(customCmd) : true,
    };
  }

  private async probeOllama(
    baseUrl: string
  ): Promise<{ available: boolean; models: string[] }> {
    const reqPromise = requestUrl({
      url: `${baseUrl}/api/tags`,
      method: "GET",
      throw: false,
    })
      .then((res) => {
        if (res.status < 200 || res.status >= 300) {
          return { available: false, models: [] as string[] };
        }
        const rawModels = Array.isArray(res.json?.models) ? res.json.models : [];
        const models = rawModels
          .map((m: { name?: string }) => String(m?.name ?? "").trim())
          .filter(Boolean);
        return { available: true, models };
      })
      .catch(() => ({ available: false, models: [] as string[] }));

    let timer: number | undefined;
    const timeoutPromise = new Promise<{ available: boolean; models: string[] }>((resolve) => {
      timer = window.setTimeout(() => resolve({ available: false, models: [] }), 2500);
    });

    try {
      return await Promise.race([reqPromise, timeoutPromise]);
    } finally {
      // 网络先完成时也要取消探测截止计时器。
      window.clearTimeout(timer);
    }
  }
}
