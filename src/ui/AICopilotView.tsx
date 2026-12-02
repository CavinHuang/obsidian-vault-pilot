import { uiAction } from "../utils/uiAction";
import {
  ItemView,
  MarkdownView,
  normalizePath,
  Notice,
  TFile,
  WorkspaceLeaf,
} from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { AIProviderChatMessage } from "../ai/AIProvider";
import { AgentCategory, DetectedAgentInfo } from "../ai/AgentDetector";
import { isSensitiveNote } from "../ai/SecretFilter";
import { AIBackendType, AIChatSession, ChatMessage } from "../settings/types";
import { formatDate, formatTime } from "../utils/dates";
import { ensureFolderExists, getUniqueFilePath, sanitizeFileName, shortRandomId } from "../utils/paths";
import { Icon } from "./components/Icon";

export const VIEW_TYPE_AI_COPILOT = "vault-pilot-ai-copilot";
export const VAULT_PILOT_AI_COPILOT_VIEW = VIEW_TYPE_AI_COPILOT;

export interface OpenAICopilotOptions {
  prompt?: string;
  autoSend?: boolean;
  attachActiveNote?: boolean;
  attachProject?: string;
  attachMit?: boolean;
  attachMemos?: boolean;
  attachHealth?: boolean;
  attachPaths?: string[];
  inMainLeaf?: boolean;
  initialTab?: "chat" | "agents";
}

interface PendingLaunch {
  id: number;
  options: OpenAICopilotOptions;
  sourceFile: TFile | null;
}

interface ContextState {
  includeActiveNote: boolean;
  includeMit: boolean;
  includeMemos: boolean;
  includeHealth: boolean;
  attachedProject: string | null;
  attachedPaths: string[];
}

interface QuickPromptDef {
  id: string;
  label: string;
  icon: string;
  prompt: string;
  ctx: Partial<ContextState>;
}

const QUICK_PROMPTS: QuickPromptDef[] = [
  {
    id: "summarize-note",
    label: "总结当前笔记",
    icon: "file-text",
    prompt: "请为当前笔记生成结构化摘要：提炼核心结论、3-5 条关键要点，以及 2 个值得继续深挖的问题。",
    ctx: { includeActiveNote: true },
  },
  {
    id: "plan-mit",
    label: "规划今日 3 条 MIT",
    icon: "target",
    prompt: "请结合我的今日 MIT、活跃待办与近期节奏，帮我提炼今天最重要的 3 条核心意图（MIT），并说明每条的优先级理由与第一步行动。",
    ctx: { includeMit: true },
  },
  {
    id: "find-links",
    label: "挖掘双链关联",
    icon: "git-branch",
    prompt: "请分析当前笔记的核心概念与论点，给出 5 个最值得在知识库中建立 [[双链]] 的概念主题或关联方向，并说明关联逻辑。",
    ctx: { includeActiveNote: true },
  },
  {
    id: "wechat-outline",
    label: "提炼公众号大纲",
    icon: "pen-tool",
    prompt: "请基于附带素材为 Mason Builds 提炼一份公众号文章大纲：给出 3 个克制有力的候选标题、开篇切入导语、3-4 个核心小节及结尾收束。",
    ctx: { includeActiveNote: true },
  },
  {
    id: "polish-note",
    label: "润色与结构优化",
    icon: "wand-2",
    prompt: "请审阅当前笔记的结构与表达：指出逻辑断点或冗长处，并给出可直接替换的优化建议与精炼重写片段。",
    ctx: { includeActiveNote: true },
  },
  {
    id: "daily-review",
    label: "今日知识复盘",
    icon: "sparkles",
    prompt: "请结合我今日的 MIT、活跃待办与近期随手记，生成一份简洁的今日复盘：已完成亮点、未闭环事项提醒、以及明日首要建议。",
    ctx: { includeMit: true, includeMemos: true },
  },
];

const AGENT_GROUP_META: { category: AgentCategory; label: string; icon: string }[] = [
  { category: "cli-agent", label: "本地 CLI Agent（原生读取 AGENTS.md）", icon: "terminal" },
  { category: "local-runtime", label: "本地模型运行时（100% 离线隐私）", icon: "cpu" },
  { category: "cloud-api", label: "云端大模型 API", icon: "cloud" },
];

const SWITCHER_BACKENDS: { id: AIBackendType; label: string }[] = [
  { id: "claude-cli", label: "Claude Code CLI" },
  { id: "pi-cli", label: "Pi Coding Agent (pi)" },
  { id: "codex-cli", label: "Codex CLI" },
  { id: "opencode-cli", label: "OpenCode CLI" },
  { id: "zcode-cli", label: "ZCode CLI" },
  { id: "gemini-cli", label: "Gemini CLI" },
  { id: "ollama", label: "本地 Ollama" },
  { id: "openai-compatible", label: "OpenAI 兼容 API" },
  { id: "anthropic", label: "Anthropic Claude API" },
  { id: "gemini", label: "Google Gemini API" },
  { id: "custom-cli", label: "自定义 CLI" },
];

function createEmptySession(): AIChatSession {
  const now = new Date().toISOString();
  return {
    id: shortRandomId("chat"),
    title: "新对话",
    createdAt: now,
    updatedAt: now,
    messages: [],
    attachedPaths: [],
  };
}

function renderInlineMarkdown(
  text: string,
  onOpenWikiLink: (target: string) => void
): React.ReactNode[] {
  const tokenRe =
    /(\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\*\*([^*]+)\*\*|`([^`]+)`)/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[2]) {
      const target = match[2].trim();
      const alias = (match[3] ?? match[2]).trim();
      nodes.push(
        <button
          key={`wl_${keyIdx++}`}
          type="button"
          className="vp-ai-wikilink"
          title={`打开笔记：${target}`}
          onClick={() => onOpenWikiLink(target)}
        >
          {alias}
        </button>
      );
    } else if (match[4]) {
      nodes.push(<strong key={`b_${keyIdx++}`}>{match[4]}</strong>);
    } else if (match[5]) {
      nodes.push(<code key={`c_${keyIdx++}`}>{match[5]}</code>);
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const MarkdownMessageBody: React.FC<{
  content: string;
  onOpenWikiLink: (target: string) => void;
}> = React.memo(({ content, onOpenWikiLink }) => {
  const blocks = useMemo(() => {
    const lines = content.split(/\r?\n/);
    const out: React.ReactNode[] = [];
    let i = 0;
    let key = 0;

    while (i < lines.length) {
      const raw = lines[i];
      const trimmed = raw.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      if (trimmed.startsWith("```")) {
        const lang = trimmed.slice(3).trim();
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push(
          <pre key={`code_${key++}`} data-lang={lang || undefined}>
            <code>{codeLines.join("\n")}</code>
          </pre>
        );
        continue;
      }

      if (/^[-*_]{3,}$/.test(trimmed)) {
        out.push(<hr key={`hr_${key++}`} />);
        i++;
        continue;
      }

      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const inner = renderInlineMarkdown(headingMatch[2], onOpenWikiLink);
        if (level === 1) out.push(<h2 key={`h_${key++}`}>{inner}</h2>);
        else if (level === 2) out.push(<h3 key={`h_${key++}`}>{inner}</h3>);
        else out.push(<h4 key={`h_${key++}`}>{inner}</h4>);
        i++;
        continue;
      }

      if (trimmed.startsWith(">")) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        out.push(
          <blockquote key={`bq_${key++}`}>
            {quoteLines.map((ql, idx) => (
              <p key={idx}>{renderInlineMarkdown(ql, onOpenWikiLink)}</p>
            ))}
          </blockquote>
        );
        continue;
      }

      if (/^[-*+]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
          i++;
        }
        out.push(
          <ul key={`ul_${key++}`}>
            {items.map((it, idx) => (
              <li key={idx}>{renderInlineMarkdown(it, onOpenWikiLink)}</li>
            ))}
          </ul>
        );
        continue;
      }

      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
          i++;
        }
        out.push(
          <ol key={`ol_${key++}`}>
            {items.map((it, idx) => (
              <li key={idx}>{renderInlineMarkdown(it, onOpenWikiLink)}</li>
            ))}
          </ol>
        );
        continue;
      }

      // GFM Pipe Table: header row containing '|' followed by separator row |---|---|
      if (
        trimmed.includes("|") &&
        i + 1 < lines.length &&
        /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(lines[i + 1].trim())
      ) {
        const splitCells = (line: string): string[] => {
          let s = line.trim();
          if (s.startsWith("|")) s = s.slice(1);
          if (s.endsWith("|")) s = s.slice(0, -1);
          return s.split("|").map((c) => c.trim());
        };
        const headers = splitCells(raw);
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          bodyRows.push(splitCells(lines[i]));
          i++;
        }
        out.push(
          <div key={`tbl_${key++}`} className="vp-ai-table-wrap">
            <table className="vp-ai-table">
              <thead>
                <tr>
                  {headers.map((h, hIdx) => (
                    <th key={hIdx}>{renderInlineMarkdown(h, onOpenWikiLink)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {headers.map((_, cIdx) => (
                      <td key={cIdx}>
                        {renderInlineMarkdown(row[cIdx] ?? "", onOpenWikiLink)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith("```") &&
        !/^#{1,4}\s+/.test(lines[i].trim()) &&
        !/^[-*+]\s+/.test(lines[i].trim()) &&
        !/^\d+\.\s+/.test(lines[i].trim()) &&
        !lines[i].trim().startsWith(">") &&
        !/^[-*_]{3,}$/.test(lines[i].trim()) &&
        !(
          lines[i].includes("|") &&
          i + 1 < lines.length &&
          /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(lines[i + 1].trim())
        )
      ) {
        paraLines.push(lines[i]);
        i++;
      }
      out.push(
        <p key={`p_${key++}`}>
          {paraLines.map((pl, idx) => (
            <React.Fragment key={idx}>
              {idx > 0 && <br />}
              {renderInlineMarkdown(pl, onOpenWikiLink)}
            </React.Fragment>
          ))}
        </p>
      );
    }

    return out;
  }, [content, onOpenWikiLink]);

  return <div className="vp-ai-msg-body">{blocks}</div>;
});

interface CopilotAppProps {
  plugin: VaultPilotPlugin;
  refreshSignal: number;
  pendingLaunch: PendingLaunch | null;
}

const AICopilotApp: React.FC<CopilotAppProps> = ({
  plugin,
  refreshSignal,
  pendingLaunch,
}) => {
  const [sessions, setSessions] = useState<AIChatSession[]>(() => {
    const saved = plugin.settings.aiChatSessions ?? [];
    return saved.length > 0 ? saved : [createEmptySession()];
  });

  const [activeTab, setActiveTab] = useState<"chat" | "agents">("chat");
  const [activeSessionId, setActiveSessionId] = useState<string>(() => sessions[0].id);

  const [ctx, setCtx] = useState<ContextState>({
    includeActiveNote: true,
    includeMit: false,
    includeMemos: false,
    includeHealth: false,
    attachedProject: null,
    attachedPaths: [],
  });

  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [excludedSensitive, setExcludedSensitive] = useState<string[]>([]);
  const [redactedAlert, setRedactedAlert] = useState<{ count: number; kinds: string[] } | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState("");
  const [activeNoteFile, setActiveNoteFile] = useState<TFile | null>(
    () => plugin.getLastActiveMarkdownFile()
  );

  // Agent Radar state
  const [agents, setAgents] = useState<DetectedAgentInfo[]>(
    () => plugin.agentDetector.getCachedResults()
  );
  const [scanningAgents, setScanningAgents] = useState(false);
  const [agentTests, setAgentTests] = useState<
    Record<string, { state: "testing" | "ok" | "err"; text: string }>
  >({});
  const [backendVersion, setBackendVersion] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pickerInputRef = useRef<HTMLInputElement | null>(null);
  const handledLaunchRef = useRef<number>(0);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0],
    [sessions, activeSessionId]
  );

  const aiConfigured = useMemo(
    () => {
      // AI 配置与检测缓存可原地更新，保留显式刷新版本。
      void refreshSignal; void backendVersion;
      return plugin.aiProvider.isConfigured();
    },
    [plugin, refreshSignal, backendVersion]
  );
  const aiLabel = useMemo(
    () => {
      void refreshSignal; void backendVersion;
      return plugin.aiProvider.getActiveDisplayLabel();
    },
    [plugin, refreshSignal, backendVersion]
  );
  const currentBackend = plugin.settings.ai.backend;
  const redactSecretsEnabled = plugin.settings.ai.redactSecrets !== false;
  const activeNoteIsSensitive = useMemo(
    () => {
      // 敏感标记来自可变元数据，刷新后必须重新校验。
      void refreshSignal;
      return Boolean(
        redactSecretsEnabled &&
          activeNoteFile &&
          (isSensitiveNote(plugin.app, activeNoteFile, plugin.settings) ||
            plugin.vaultContextBuilder.isSensitiveFile(activeNoteFile))
      );
    },
    [redactSecretsEnabled, activeNoteFile, plugin, refreshSignal]
  );
  const readyAgentCount = useMemo(
    () => agents.filter((a) => a.available).length,
    [agents]
  );
  const recommendation = useMemo(
    () => plugin.agentDetector.getRecommended(agents),
    [plugin, agents]
  );

  const mountedRef = useRef(false);
  const agentScanRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const runAgentScan = useCallback(
    async (force = false) => {
      const request = ++agentScanRef.current;
      setScanningAgents(true);
      try {
        const res = await plugin.agentDetector.scanAll(force);
        if (mountedRef.current && request === agentScanRef.current) setAgents(res);
      } catch {
        if (mountedRef.current && request === agentScanRef.current) setErrorText("检测 Agent 失败，请重试");
      } finally {
        if (mountedRef.current && request === agentScanRef.current) setScanningAgents(false);
      }
    },
    [plugin]
  );

  // Initial warm load for Agent Radar
  useEffect(() => {
    void runAgentScan(false);
  }, [runAgentScan]);

  useEffect(() => {
    setActiveNoteFile(plugin.getLastActiveMarkdownFile());
    const cached = plugin.agentDetector.getCachedResults();
    if (cached.length > 0) setAgents(cached);
  }, [refreshSignal, plugin]);

  useEffect(() => {
    const ref = plugin.app.workspace.on("active-leaf-change", () => {
      const f = plugin.getLastActiveMarkdownFile();
      if (f) setActiveNoteFile(f);
    });
    return () => {
      plugin.app.workspace.offref(ref);
    };
  }, [plugin]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeSession?.messages.length, streamingContent, isStreaming]);

  useEffect(() => {
    if (pickerOpen) {
      const viewWindow = pickerInputRef.current?.ownerDocument.defaultView ?? window;
      const timer = viewWindow.setTimeout(() => pickerInputRef.current?.focus(), 20);
      return () => viewWindow.clearTimeout(timer);
    }
  }, [pickerOpen]);

  // 切换到聊天或新会话后再聚焦，等待 React 提交真实输入框，不用计时器猜测挂载时序。
  useEffect(() => {
    if (activeTab === "chat") textareaRef.current?.focus();
  }, [activeTab, activeSessionId]);

  const persistSessions = useCallback(
    async (nextSessions: AIChatSession[]) => {
      const nonEmptyOrFirst = nextSessions.slice(0, 20);
      const previous = plugin.settings.aiChatSessions;
      const saved = nonEmptyOrFirst.filter(
        (s, idx) => s.messages.length > 0 || idx === 0
      );
      plugin.settings.aiChatSessions = saved;
      try {
        await plugin.saveSettings();
      } catch (err) {
        // 写盘失败时恢复本次修改，不能覆盖随后已提交的新会话状态。
        if (plugin.settings.aiChatSessions === saved) plugin.settings.aiChatSessions = previous;
        throw err;
      }
    },
    [plugin]
  );

  const openAISettings = useCallback(() => {
    const settingApi = (plugin.app as unknown as {
      setting?: { open?: () => void; openTabById?: (id: string) => void };
    }).setting;
    settingApi?.open?.();
    settingApi?.openTabById?.(plugin.manifest.id);
  }, [plugin]);

  const applyDetectedAgent = useCallback(
    async (agent: DetectedAgentInfo, switchToChat = false) => {
      const ai = plugin.settings.ai;
      ai.backend = agent.id;
      if (agent.detectedPath) {
        if (agent.id === "claude-cli") ai.claudeCliPath = agent.detectedPath;
        else if (agent.id === "codex-cli") ai.codexCliPath = agent.detectedPath;
        else if (agent.id === "zcode-cli") ai.zcodeCliPath = agent.detectedPath;
        else if (agent.id === "opencode-cli") ai.opencodeCliPath = agent.detectedPath;
        else if (agent.id === "gemini-cli") ai.geminiCliPath = agent.detectedPath;
        else if (agent.id === "pi-cli") ai.piCliPath = agent.detectedPath;
        else if (agent.id === "ollama") ai.ollamaBaseUrl = agent.detectedPath;
      }
      if (agent.id === "ollama" && agent.models && agent.models.length > 0 && !ai.ollamaModel) {
        ai.ollamaModel = agent.models[0];
      }
      await plugin.saveSettings();
      setBackendVersion((v) => v + 1);
      setErrorText(null);
      plugin.refreshOpenViews();
      new Notice(`已切换主 AI 引擎：${agent.name}`);
      if (switchToChat) {
        setActiveTab("chat");
      }
    },
    [plugin]
  );

  const handleQuickSwitchBackend = uiAction(async (nextBackend: AIBackendType) => {
    const detected = agents.find((a) => a.id === nextBackend);
    if (detected && detected.available) {
      await applyDetectedAgent(detected, false);
      return;
    }
    plugin.settings.ai.backend = nextBackend;
    await plugin.saveSettings();
    setBackendVersion((v) => v + 1);
    plugin.refreshOpenViews();
    new Notice(`已切换 AI 后端：${plugin.aiProvider.getActiveDisplayLabel(nextBackend)}`);
  }, "AI 操作失败，请重试并确认更改已保存");

  const handleTestAgent = uiAction(async (agent: DetectedAgentInfo) => {
    // Sync detected path/model before testing so test works even before enabling
    const ai = plugin.settings.ai;
    if (agent.detectedPath) {
      if (agent.id === "claude-cli" && !ai.claudeCliPath) ai.claudeCliPath = agent.detectedPath;
      else if (agent.id === "codex-cli" && !ai.codexCliPath) ai.codexCliPath = agent.detectedPath;
      else if (agent.id === "zcode-cli" && !ai.zcodeCliPath) ai.zcodeCliPath = agent.detectedPath;
      else if (agent.id === "opencode-cli" && !ai.opencodeCliPath) ai.opencodeCliPath = agent.detectedPath;
      else if (agent.id === "gemini-cli" && !ai.geminiCliPath) ai.geminiCliPath = agent.detectedPath;
      else if (agent.id === "pi-cli" && (!ai.piCliPath || ai.piCliPath === "pi")) ai.piCliPath = agent.detectedPath;
    }
    if (agent.id === "ollama" && agent.models && agent.models.length > 0 && !ai.ollamaModel) {
      ai.ollamaModel = agent.models[0];
    }

    setAgentTests((prev) => ({
      ...prev,
      [agent.id]: { state: "testing", text: "正在测试连通性…" },
    }));
    let res;
    try {
      res = await plugin.aiProvider.testConnection(agent.id);
    } catch (err) {
      if (mountedRef.current) setAgentTests((prev) => ({
        ...prev,
        [agent.id]: { state: "err", text: "测试失败，请重试" },
      }));
      throw err;
    }
    if (!mountedRef.current) return;
    setAgentTests((prev) => ({
      ...prev,
      [agent.id]: res.ok
        ? { state: "ok", text: `连接成功 · ${res.latencyMs}ms` }
        : { state: "err", text: res.error || "连接失败" },
    }));
  }, "AI 操作失败，请重试并确认更改已保存");

  const handleOpenWikiLink = useCallback(
    async (target: string) => {
      const sourcePath = activeNoteFile?.path ?? "";
      let dest = plugin.app.metadataCache.getFirstLinkpathDest(target, sourcePath);
      if (!dest) {
        const clean = normalizePath(target.endsWith(".md") ? target : `${target}.md`);
        const exact = plugin.app.vault.getAbstractFileByPath(clean);
        if (exact instanceof TFile) dest = exact;
      }
      if (!dest) {
        const lower = target.toLowerCase();
        dest =
          plugin.app.vault
            .getMarkdownFiles()
            .find((f) => f.basename.toLowerCase() === lower) ?? null;
      }
      if (dest instanceof TFile) {
        await plugin.app.workspace.getLeaf(false).openFile(dest);
      } else {
        new Notice(`未找到库内笔记：${target}`);
      }
    },
    [plugin, activeNoteFile]
  );

  const handleSend = useCallback(
    async (
      rawPrompt?: string,
      overrideCtx?: ContextState,
      targetSession?: AIChatSession,
      overrideSourceFile?: TFile | null
    ) => {
      const prompt = (rawPrompt ?? input).trim();
      if (!prompt || (!targetSession && (isStreaming || abortRef.current))) return;

      if (!plugin.aiProvider.isConfigured()) {
        setErrorText("当前尚未配置 AI 引擎，请切换到「Agent 接入中心」一键启用本机 Agent 或配置 API。");
        return;
      }

      const useCtx = overrideCtx ?? ctx;
      const baseSession = targetSession ?? activeSession ?? createEmptySession();
      const sourceFile = overrideSourceFile ?? activeNoteFile ?? plugin.getLastActiveMarkdownFile();

      setErrorText(null);
      setRedactedAlert(null);

      // 在异步构建上下文前占用发送槽，避免双击或外部启动并发发送。
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setIsStreaming(true);
      setStreamingContent("");
      let accumulated = "";
      let updatedSessionWithUser: AIChatSession | null = null;
      try {
        // 外部启动可覆盖当前笔记，敏感判断必须以本次实际来源为准。
        const sourceIsSensitive = sourceFile === activeNoteFile
          ? activeNoteIsSensitive
          : Boolean(plugin.settings.ai.redactSecrets !== false && sourceFile &&
              (isSensitiveNote(plugin.app, sourceFile, plugin.settings) ||
                plugin.vaultContextBuilder.isSensitiveFile(sourceFile)));
        const bundle = await plugin.vaultContextBuilder.build({
          includeActiveNote: useCtx.includeActiveNote && !sourceIsSensitive,
          activeFile: sourceFile,
          attachedPaths: useCtx.attachedPaths,
          projectFolderOrGroup: useCtx.attachedProject,
          includeMit: useCtx.includeMit,
          includeMemos: useCtx.includeMemos,
          includeHealth: useCtx.includeHealth,
        });

        if (!mountedRef.current || abortRef.current !== controller) return;
        if (controller.signal.aborted) {
          const error = new Error("已停止生成");
          error.name = "AbortError";
          throw error;
        }
        // 上下文准备失败时保留输入；准备期间新写的草稿也不能被清空。
        if (rawPrompt === undefined) setInput((current) => current === input ? "" : current);
        setExcludedSensitive(bundle.excludedSensitivePaths);
        let turnRedactedCount = bundle.redactedCount;
        const turnRedactedKinds = new Set<string>(bundle.redactedKinds);
        if (turnRedactedCount > 0) {
          setRedactedAlert({
            count: turnRedactedCount,
            kinds: Array.from(turnRedactedKinds),
          });
        }

        const userMsg: ChatMessage = {
          id: shortRandomId("u"),
          role: "user",
          content: prompt,
          createdAt: new Date().toISOString(),
          contextLabels: bundle.attachedItems.map((i) => i.label),
        };

        const nextTitle =
          baseSession.messages.length === 0
            ? prompt.replace(/\s+/g, " ").slice(0, 26)
            : baseSession.title;

        updatedSessionWithUser = {
          ...baseSession,
          title: nextTitle,
          updatedAt: userMsg.createdAt,
          messages: [...baseSession.messages, userMsg],
          attachedPaths: useCtx.attachedPaths,
        };

        const sessionWithUser = updatedSessionWithUser;
        setSessions((prev) => {
          const filtered = prev.filter((s) => s.id !== sessionWithUser.id);
          return [sessionWithUser, ...filtered].slice(0, 20);
        });
        setActiveSessionId(updatedSessionWithUser.id);

        const historyMessages: AIProviderChatMessage[] = updatedSessionWithUser.messages
          .slice(-12)
          .map((m) => ({ role: m.role, content: m.content }));

        const systemParts: string[] = [];
        if (plugin.settings.ai.systemPrompt?.trim()) {
          systemParts.push(plugin.settings.ai.systemPrompt.trim());
        }
        if (bundle.contextText) {
          systemParts.push(
            "以下是用户当前附带的 Obsidian 知识库上下文（已通过 Secret Guard 敏感脱敏检查）：\n\n" +
              bundle.contextText
          );
        }

        const finalReply = await plugin.aiProvider.streamChat(
          historyMessages,
          (delta) => {
            if (!mountedRef.current || abortRef.current !== controller || controller.signal.aborted) return;
            accumulated += delta;
            setStreamingContent(accumulated);
          },
          {
            systemPrompt: systemParts.join("\n\n---\n\n"),
            temperature: plugin.settings.ai.temperature,
            signal: controller.signal,
            onRedacted: (info) => {
              if (!mountedRef.current || abortRef.current !== controller) return;
              turnRedactedCount += info.count;
              for (const k of info.kinds) turnRedactedKinds.add(k);
              setRedactedAlert({
                count: turnRedactedCount,
                kinds: Array.from(turnRedactedKinds),
              });
            },
          }
        );

        if (!mountedRef.current || abortRef.current !== controller) return;
        const contentToSave = (finalReply || accumulated).trim();
        if (contentToSave) {
          const assistantMsg: ChatMessage = {
            id: shortRandomId("a"),
            role: "assistant",
            content: contentToSave,
            createdAt: new Date().toISOString(),
            modelLabel: plugin.aiProvider.getActiveDisplayLabel(),
          };

          const completedSession: AIChatSession = {
            ...updatedSessionWithUser,
            updatedAt: assistantMsg.createdAt,
            messages: [...updatedSessionWithUser.messages, assistantMsg],
          };

          setSessions((prev) => {
            const next = [
              completedSession,
              ...prev.filter((s) => s.id !== completedSession.id),
            ].slice(0, 20);
            void persistSessions(next).catch(() => new Notice("保存 AI 会话失败，请重试"));
            return next;
          });
        }
      } catch (err) {
        if (!mountedRef.current || controller.signal.reason === "session-cleared") return;
        const isAbort =
          err instanceof Error &&
          (err.name === "AbortError" || /已停止生成|aborted/i.test(err.message));
        if (abortRef.current !== controller && !isAbort) return;

        if (isAbort) {
          if (accumulated.trim() && updatedSessionWithUser) {
            const partialMsg: ChatMessage = {
              id: shortRandomId("a"),
              role: "assistant",
              content: `${accumulated.trim()}\n\n*（已手动停止生成）*`,
              createdAt: new Date().toISOString(),
              modelLabel: plugin.aiProvider.getActiveDisplayLabel(),
            };
            const partialSession: AIChatSession = {
              ...updatedSessionWithUser,
              updatedAt: partialMsg.createdAt,
              messages: [...updatedSessionWithUser.messages, partialMsg],
            };
            setSessions((prev) => {
              const next = [
                partialSession,
                ...prev.filter((s) => s.id !== partialSession.id),
              ].slice(0, 20);
              void persistSessions(next).catch(() => new Notice("保存 AI 会话失败，请重试"));
              return next;
            });
          }
        } else {
          setErrorText(err instanceof Error ? err.message : String(err));
        }
      } finally {
        // 被新启动取代的旧请求不能清理新请求的流式状态。
        if (mountedRef.current && abortRef.current === controller) {
          abortRef.current = null;
          setIsStreaming(false);
          setStreamingContent("");
        }
      }
    },
    [input, isStreaming, plugin, ctx, activeSession, activeNoteFile, activeNoteIsSensitive, persistSessions]
  );

  // External launch requests
  const launchHandler = (launch: PendingLaunch) => {
    const opts = launch.options;
    const srcFile = launch.sourceFile ?? plugin.getLastActiveMarkdownFile();
    if (srcFile) setActiveNoteFile(srcFile);

    if (opts.initialTab === "agents") {
      setActiveTab("agents");
      void runAgentScan(true);
      return;
    }

    setActiveTab("chat");

    const hasExplicitContext =
      opts.attachActiveNote !== undefined ||
      opts.attachMit !== undefined ||
      opts.attachMemos !== undefined ||
      opts.attachHealth !== undefined ||
      opts.attachProject !== undefined ||
      (opts.attachPaths && opts.attachPaths.length > 0);

    const nextCtx: ContextState = hasExplicitContext
      ? {
          includeActiveNote: Boolean(opts.attachActiveNote),
          includeMit: Boolean(opts.attachMit),
          includeMemos: Boolean(opts.attachMemos),
          includeHealth: Boolean(opts.attachHealth),
          attachedProject: opts.attachProject ?? null,
          attachedPaths: Array.from(
            new Set((opts.attachPaths ?? []).map((p) => normalizePath(p)))
          ),
        }
      : ctx;

    setCtx(nextCtx);

    if (opts.prompt && opts.autoSend) {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const targetSession =
        activeSession && activeSession.messages.length === 0
          ? activeSession
          : createEmptySession();
      if (targetSession.id !== activeSession?.id) {
        setSessions((prev) => [targetSession, ...prev].slice(0, 20));
        setActiveSessionId(targetSession.id);
      }
      void handleSend(opts.prompt, nextCtx, targetSession, srcFile);
    } else if (opts.prompt) {
      setInput(opts.prompt);
      textareaRef.current?.focus();
    } else {
      textareaRef.current?.focus();
    }
  };
  const launchHandlerRef = useRef(launchHandler);
  // 先发布最新上下文和发送函数，再消费一次性启动请求；普通重渲染不重放请求。
  useEffect(() => { launchHandlerRef.current = launchHandler; });
  useEffect(() => {
    if (!pendingLaunch || pendingLaunch.id === handledLaunchRef.current) return;
    handledLaunchRef.current = pendingLaunch.id;
    launchHandlerRef.current(pendingLaunch);
  }, [pendingLaunch]);

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleNewSession = () => {
    if (isStreaming) handleStop();
    const fresh = createEmptySession();
    setSessions((prev) => [fresh, ...prev].slice(0, 20));
    setActiveSessionId(fresh.id);
    setActiveTab("chat");
    setErrorText(null);
    setExcludedSensitive([]);

  };

  const handleClearSession = uiAction(async () => {
    // 清空与手动停止不同：丢弃旧回复，避免停止回调把刚清空的消息恢复。
    abortRef.current?.abort("session-cleared");
    abortRef.current = null;
    setIsStreaming(false);
    setStreamingContent("");
    if (!activeSession) return;
    const cleared: AIChatSession = {
      ...activeSession,
      title: "新对话",
      messages: [],
      updatedAt: new Date().toISOString(),
    };
    const next = sessions.map((s) => (s.id === cleared.id ? cleared : s));
    setSessions(next);
    setErrorText(null);
    try {
      await persistSessions(next);
    } catch (err) {
      // 清空未保存成功时恢复旧记录；用户之后的新操作保持优先。
      setSessions((current) => current === next ? sessions : current);
      throw err;
    }
    new Notice("已清空当前对话");
  }, "AI 操作失败，请重试并确认更改已保存");

  const handleQuickPrompt = (qp: QuickPromptDef) => {
    const nextCtx: ContextState = {
      ...ctx,
      includeActiveNote: qp.ctx.includeActiveNote ?? ctx.includeActiveNote,
      includeMit: qp.ctx.includeMit ?? ctx.includeMit,
      includeMemos: qp.ctx.includeMemos ?? ctx.includeMemos,
      includeHealth: qp.ctx.includeHealth ?? ctx.includeHealth,
    };
    setCtx(nextCtx);
    void handleSend(qp.prompt, nextCtx);
  };

  const handleCopyMessage = uiAction(async (text: string) => {
    await navigator.clipboard.writeText(text);
    new Notice("已复制回复内容");
  }, "AI 操作失败，请重试并确认更改已保存");

  const handleInsertToNote = uiAction(async (text: string) => {
    const mdLeaves = plugin.app.workspace.getLeavesOfType("markdown");
    let targetLeaf = mdLeaves.find((l) => {
      const view = l.view;
      return view instanceof MarkdownView && activeNoteFile && view.file?.path === activeNoteFile.path;
    });
    if (!targetLeaf && mdLeaves.length > 0) {
      targetLeaf = mdLeaves[0];
    }

    if (targetLeaf && targetLeaf.view instanceof MarkdownView && targetLeaf.view.editor) {
      const editor = targetLeaf.view.editor;
      editor.replaceSelection(`\n${text}\n`);
      new Notice(`已插入到「${targetLeaf.view.file?.basename ?? "当前笔记"}」光标处`);
      return;
    }

    if (activeNoteFile instanceof TFile) {
      await plugin.app.vault.append(activeNoteFile, `\n\n${text}\n`);
      new Notice(`已追加到笔记：${activeNoteFile.basename}`);
      return;
    }

    new Notice("请先打开一篇 Markdown 笔记再执行插入");
  }, "AI 操作失败，请重试并确认更改已保存");

  const handleSaveToMemo = uiAction(async (text: string) => {
    await plugin.captureService.capture({
      type: "memo",
      content: `${text.trim()} #AI副驾驶`,
      openAfter: false,
    });
    plugin.refreshOpenViews();
  }, "AI 操作失败，请重试并确认更改已保存");

  const handleSaveAsNewNote = uiAction(async (text: string) => {
    const today = formatDate();
    const firstLine =
      text
        .split(/\r?\n/)
        .map((l) => l.replace(/^#+\s*/, "").trim())
        .find((l) => l.length >= 2) ?? "AI 笔记";
    const title = sanitizeFileName(firstLine.slice(0, 36));
    const folder = normalizePath(plugin.settings.memoFolder || "随手记");
    await ensureFolderExists(plugin.app, folder);
    const targetPath = await getUniqueFilePath(plugin.app, `${folder}/${today}-AI-${title}.md`);
    const md = [
      "---",
      `title: ${title}`,
      "type: ai-note",
      `created: ${today}`,
      `model: ${plugin.aiProvider.getActiveDisplayLabel()}`,
      "tags:",
      "  - AI副驾驶",
      "---",
      "",
      text.trim(),
      "",
    ].join("\n");
    const created = await plugin.app.vault.create(targetPath, md);
    await plugin.app.workspace.getLeaf(false).openFile(created);
    new Notice(`已存为新笔记：${created.path}`);
  }, "AI 操作失败，请重试并确认更改已保存");

  const pickerResults = useMemo(() => {
    if (!pickerOpen) return [];
    const q = pickerQuery.trim();
    if (q) {
      return plugin.vaultIndex.searchNotesQuick(q, 8);
    }
    return plugin.app.vault
      .getMarkdownFiles()
      .filter((f) => {
        const p = normalizePath(f.path);
        return !p.startsWith("_workbench/") && !/\.excalidraw\.md$/i.test(p);
      })
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .slice(0, 8)
      .map((f) => {
        const p = normalizePath(f.path);
        const slash = p.lastIndexOf("/");
        return {
          path: p,
          basename: f.basename,
          folder: slash > 0 ? p.slice(0, slash) : "根目录",
          mtime: f.stat.mtime,
          score: 1,
        };
      });
  }, [pickerOpen, pickerQuery, plugin]);

  const attachPath = (path: string) => {
    const norm = normalizePath(path);
    setCtx((prev) => ({
      ...prev,
      attachedPaths: prev.attachedPaths.includes(norm)
        ? prev.attachedPaths
        : [...prev.attachedPaths, norm],
    }));
    setPickerOpen(false);
    setPickerQuery("");
  };

  const removeAttachedPath = (path: string) => {
    setCtx((prev) => ({
      ...prev,
      attachedPaths: prev.attachedPaths.filter((p) => p !== path),
    }));
  };

  const messages = activeSession?.messages ?? [];

  return (
    <div className="vp-copilot vp-ai-root">
      {/* 1. Header: 2-Tab Switch (对话 | Agent 接入中心) + Actions */}
      <header className="vp-ai-header">
        <div className="vp-ai-header-left">
          <div className="vp-segmented vp-ai-view-tabs">
            <button
              type="button"
              className={`vp-segmented-btn ${activeTab === "chat" ? "is-active" : ""}`}
              onClick={() => setActiveTab("chat")}
            >
              <Icon name="message-square" size={12} />
              <span>对话</span>
            </button>
            <button
              type="button"
              className={`vp-segmented-btn ${activeTab === "agents" ? "is-active" : ""}`}
              onClick={() => {
                setActiveTab("agents");
                if (agents.length === 0) void runAgentScan(true);
              }}
            >
              <Icon name="cpu" size={12} />
              <span>Agent 接入中心</span>
              <span className="vp-agent-count-badge vp-num">{readyAgentCount}</span>
            </button>
          </div>

          {activeTab === "chat" && sessions.length > 1 && (
            <select
              className="vp-ai-session-select"
              value={activeSessionId}
              onChange={(e) => {
                if (isStreaming) handleStop();
                setActiveSessionId(e.target.value);
                setErrorText(null);
              }}
              aria-label="切换历史会话"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} ({s.messages.length})
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="vp-ai-header-actions">
          {activeTab === "chat" && (
            <>
              <button
                type="button"
                className="vp-btn vp-btn-xs"
                onClick={handleNewSession}
                title="开启新对话"
              >
                <Icon name="plus" size={13} />
                <span>新对话</span>
              </button>
              <button
                type="button"
                className="vp-icon-btn"
                onClick={handleClearSession}
                title="清空当前对话"
                disabled={messages.length === 0 && !isStreaming}
              >
                <Icon name="trash-2" size={13} />
              </button>
            </>
          )}
          <button
            type="button"
            className="vp-icon-btn"
            onClick={openAISettings}
            title="AI 引擎与脱敏设置"
          >
            <Icon name="settings" size={13} />
          </button>
        </div>
      </header>

      {/* ================================================================= */}
      {/* TAB A: AGENT 接入中心 (Detection & Recommendation Radar)           */}
      {/* ================================================================= */}
      {activeTab === "agents" ? (
        <div className="vp-agent-center">
          {/* Smart Top Recommendation Hero */}
          <section className="vp-agent-hero">
            <div className="vp-agent-hero-head">
              <div>
                <span className="vp-badge vp-badge-accent">智能接入推荐</span>
                <h3 className="vp-agent-hero-title">{recommendation.primary.name}</h3>
              </div>
              <span
                className={`vp-ai-status-pill ${aiConfigured ? "is-ready" : "is-unconfigured"}`}
              >
                <span className="vp-ai-status-dot" />
                <span>当前：{aiLabel}</span>
              </span>
            </div>
            <p className="vp-agent-hero-reason">{recommendation.reason}</p>
            <div className="vp-agent-hero-actions">
              {recommendation.primary.available ? (
                <button
                  type="button"
                  className="vp-btn vp-btn-sm vp-btn-primary"
                  onClick={uiAction(() => applyDetectedAgent(recommendation.primary, true), "操作失败，请重试并确认更改已保存")}
                >
                  <Icon name="zap" size={13} />
                  <span>一键启用推荐方案</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="vp-btn vp-btn-sm vp-btn-primary"
                  onClick={openAISettings}
                >
                  <Icon name="settings" size={13} />
                  <span>前往配置 AI 引擎</span>
                </button>
              )}
              <button
                type="button"
                className="vp-btn vp-btn-sm"
                onClick={() => { void runAgentScan(true); }}
                disabled={scanningAgents}
              >
                <Icon name="refresh-cw" size={13} />
                <span>{scanningAgents ? "正在扫描本机…" : "重新扫描"}</span>
              </button>
            </div>
          </section>

          {/* Toolbar summary */}
          <div className="vp-agent-toolbar">
            <span className="vp-meta vp-num">
              已就绪 {readyAgentCount} / {agents.length || 10} 个引擎
              {plugin.agentDetector.getLastScannedAt()
                ? ` · 上次扫描 ${formatTime(new Date(plugin.agentDetector.getLastScannedAt()!))}`
                : ""}
            </span>
            <button
              type="button"
              className="vp-btn vp-btn-xs"
              onClick={openAISettings}
            >
              <Icon name="sliders-horizontal" size={12} />
              <span>高级参数配置</span>
            </button>
          </div>

          {/* Grouped Agent Detection Cards */}
          {AGENT_GROUP_META.map((grp) => {
            const list = agents.filter((a) => a.category === grp.category);
            if (list.length === 0) return null;
            return (
              <section key={grp.category} className="vp-agent-group">
                <div className="vp-agent-group-title">
                  <Icon name={grp.icon} size={13} />
                  <span>{grp.label}</span>
                </div>
                <div className="vp-agent-grid">
                  {list.map((agent) => {
                    const isCurrent = currentBackend === agent.id;
                    const testState = agentTests[agent.id];
                    return (
                      <article
                        key={agent.id}
                        className={`vp-agent-card ${
                          agent.available ? "is-available" : "is-unavailable"
                        } ${isCurrent ? "is-active" : ""}`}
                      >
                        <div className="vp-agent-card-head">
                          <div className="vp-agent-card-title">
                            <span
                              className={`vp-agent-dot ${
                                agent.available ? "is-ready" : "is-missing"
                              }`}
                            />
                            <span>{agent.name}</span>
                          </div>
                          <span className="vp-agent-card-badge">
                            {isCurrent ? "当前启用" : agent.available ? "已就绪" : "未检测到"}
                          </span>
                        </div>

                        {(agent.detectedPath || agent.version) && (
                          <div className="vp-agent-card-meta">
                            {agent.version && (
                              <span className="vp-agent-model-pill vp-num">{agent.version}</span>
                            )}
                            {agent.detectedPath && (
                              <span className="vp-meta" title={agent.detectedPath}>
                                {agent.detectedPath}
                              </span>
                            )}
                          </div>
                        )}

                        {agent.models && agent.models.length > 0 && (
                          <div className="vp-agent-card-meta">
                            {agent.models.slice(0, 4).map((m) => (
                              <span key={m} className="vp-agent-model-pill vp-num">
                                {m}
                              </span>
                            ))}
                          </div>
                        )}

                        <p className="vp-agent-card-summary">{agent.summary}</p>
                        <div className="vp-agent-card-best">
                          <Icon name="compass" size={11} />
                          <span>适合：{agent.bestFor}</span>
                        </div>

                        {!agent.available && (
                          <div className="vp-agent-card-guide">{agent.setupGuide}</div>
                        )}

                        {testState && (
                          <div className={`vp-agent-test-status is-${testState.state}`}>
                            <Icon
                              name={
                                testState.state === "ok"
                                  ? "check-circle"
                                  : testState.state === "err"
                                  ? "alert-circle"
                                  : "loader"
                              }
                              size={12}
                            />
                            <span>{testState.text}</span>
                          </div>
                        )}

                        <div className="vp-agent-card-actions">
                          {agent.available ? (
                            <>
                              <button
                                type="button"
                                className={`vp-btn vp-btn-xs ${
                                  isCurrent ? "" : "vp-btn-primary"
                                }`}
                                onClick={uiAction(() => applyDetectedAgent(agent, true), "操作失败，请重试并确认更改已保存")}
                              >
                                <Icon name={isCurrent ? "check" : "zap"} size={12} />
                                <span>{isCurrent ? "使用中 · 去对话" : "一键启用"}</span>
                              </button>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={() => handleTestAgent(agent)}
                                disabled={testState?.state === "testing"}
                              >
                                <Icon name="activity" size={12} />
                                <span>实测连通</span>
                              </button>
                            </>
                          ) : (
                            <>
                              {agent.installCmd && (
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs"
                                  onClick={uiAction(async () => {
                                    await navigator.clipboard.writeText(agent.installCmd!);
                                    new Notice(`已复制安装命令：${agent.installCmd}`);
                                  }, "操作失败，请重试并确认更改已保存")}
                                >
                                  <Icon name="copy" size={12} />
                                  <span>复制安装命令</span>
                                </button>
                              )}
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={openAISettings}
                              >
                                <Icon name="settings" size={12} />
                                <span>手动配置</span>
                              </button>
                            </>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        /* ================================================================= */
        /* TAB B: 对话 (Interactive Multi-Turn Streaming Chat)                */
        /* ================================================================= */
        <>
          {/* Context Bar */}
          <div className="vp-ai-context-bar">
            <div className="vp-ai-context-toggles">
              {activeNoteIsSensitive ? (
                <span
                  className="vp-ai-blocked-pill"
                  title={`敏感凭证笔记（${activeNoteFile?.path}）已被 Secret Guard 自动拦截，禁止作为上下文发送给 AI`}
                >
                  <Icon name="shield-alert" size={12} />
                  <span>已拦截敏感笔记 · 禁止发给 AI</span>
                </span>
              ) : (
                <button
                  type="button"
                  className={`vp-ai-ctx-chip ${ctx.includeActiveNote ? "is-active" : ""}`}
                  onClick={() =>
                    setCtx((prev) => ({ ...prev, includeActiveNote: !prev.includeActiveNote }))
                  }
                  title={
                    activeNoteFile
                      ? `附带当前笔记：${activeNoteFile.path}`
                      : "暂无打开的 Markdown 笔记"
                  }
                >
                  <Icon name="file-text" size={12} />
                  <span>
                    当前笔记
                    {ctx.includeActiveNote && activeNoteFile
                      ? ` · ${activeNoteFile.basename.slice(0, 14)}`
                      : ""}
                  </span>
                </button>
              )}

              <button
                type="button"
                className={`vp-ai-ctx-chip ${ctx.includeMit ? "is-active" : ""}`}
                onClick={() => setCtx((prev) => ({ ...prev, includeMit: !prev.includeMit }))}
                title="附带今日 MIT、活跃待办与今日写作/专注脉搏"
              >
                <Icon name="target" size={12} />
                <span>今日 MIT &amp; 待办</span>
              </button>

              <button
                type="button"
                className={`vp-ai-ctx-chip ${ctx.includeMemos ? "is-active" : ""}`}
                onClick={() => setCtx((prev) => ({ ...prev, includeMemos: !prev.includeMemos }))}
                title="附带近期随手记（Flomo 速记）"
              >
                <Icon name="sticky-note" size={12} />
                <span>随手记</span>
              </button>

              <button
                type="button"
                className={`vp-ai-ctx-chip ${ctx.includeHealth ? "is-active" : ""}`}
                onClick={() => setCtx((prev) => ({ ...prev, includeHealth: !prev.includeHealth }))}
                title="附带知识库体检报告摘要（不含敏感值）"
              >
                <Icon name="activity" size={12} />
                <span>库体检</span>
              </button>

              <div className="vp-ai-picker-wrap">
                <button
                  type="button"
                  className={`vp-ai-ctx-chip ${pickerOpen ? "is-active" : ""}`}
                  onClick={() => setPickerOpen((v) => !v)}
                  title="搜索并附带库内任意笔记"
                >
                  <Icon name="plus" size={12} />
                  <span>添加笔记</span>
                </button>

                {pickerOpen && (
                  <div className="vp-ai-picker-popover">
                    <input
                      ref={pickerInputRef}
                      type="text"
                      className="vp-ai-picker-input"
                      placeholder="搜索笔记标题或路径…"
                      value={pickerQuery}
                      onChange={(e) => setPickerQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setPickerOpen(false);
                        if (e.key === "Enter" && pickerResults.length > 0) {
                          e.preventDefault();
                          attachPath(pickerResults[0].path);
                        }
                      }}
                    />
                    <div className="vp-ai-picker-list">
                      {pickerResults.length === 0 ? (
                        <div className="vp-empty-inline">无匹配笔记</div>
                      ) : (
                        pickerResults.map((hit) => (
                          <button
                            key={hit.path}
                            type="button"
                            className="vp-ai-picker-item"
                            onClick={() => attachPath(hit.path)}
                          >
                            <Icon name="file-text" size={12} />
                            <span className="vp-ai-picker-name">{hit.basename}</span>
                            <span className="vp-meta">{hit.folder}</span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {ctx.attachedProject && (
                <button
                  type="button"
                  className="vp-ai-ctx-chip is-attached"
                  onClick={() => setCtx((prev) => ({ ...prev, attachedProject: null }))}
                  title={`已附带项目目录：${ctx.attachedProject}（点击移除）`}
                >
                  <Icon name="folder-kanban" size={12} />
                  <span>项目 · {ctx.attachedProject}</span>
                  <Icon name="x" size={11} />
                </button>
              )}

              {ctx.attachedPaths.map((p) => {
                const name = p.split("/").pop()?.replace(/\.md$/i, "") ?? p;
                return (
                  <button
                    key={p}
                    type="button"
                    className="vp-ai-ctx-chip is-attached"
                    onClick={() => removeAttachedPath(p)}
                    title={`${p}（点击移除）`}
                  >
                    <Icon name="paperclip" size={11} />
                    <span>{name}</span>
                    <Icon name="x" size={11} />
                  </button>
                );
              })}

              {redactSecretsEnabled && (
                <span
                  className="vp-ai-guard-pill"
                  title={
                    excludedSensitive.length > 0
                      ? `Secret Guard 已自动拦截并保护敏感笔记：${excludedSensitive.join("、")}`
                      : "Secret Guard 已开启：自动屏蔽含密钥/凭证的敏感文件"
                  }
                >
                  <Icon name="shield-check" size={12} />
                  <span>
                    {excludedSensitive.length > 0
                      ? `已护盾拦截 ${excludedSensitive.length} 篇敏感笔记`
                      : "Secret Guard"}
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Thread */}
          <div ref={threadRef} className="vp-ai-thread">
            {messages.length === 0 && !isStreaming ? (
              <div className="vp-ai-empty">
                <div className="vp-ai-empty-icon">
                  <Icon name="sparkles" size={22} />
                </div>
                <h3 className="vp-ai-empty-title">VaultPilot AI 副驾驶</h3>
                <p className="vp-ai-empty-sub">
                  {aiConfigured
                    ? `当前由 ${aiLabel} 驱动，结合当前笔记、今日 MIT、项目目录与随手记进行多轮对话。`
                    : "尚未配置 AI 引擎。前往「Agent 接入中心」自动识别本机 Claude / Codex / OpenCode / Ollama 或云端 API。"}
                </p>

                {!aiConfigured && (
                  <button
                    type="button"
                    className="vp-btn vp-btn-primary"
                    onClick={() => {
                      setActiveTab("agents");
                      void runAgentScan(true);
                    }}
                  >
                    <Icon name="cpu" size={14} />
                    <span>打开 Agent 接入中心</span>
                  </button>
                )}

                <div className="vp-ai-prompts">
                  {QUICK_PROMPTS.map((qp) => (
                    <button
                      key={qp.id}
                      type="button"
                      className="vp-ai-prompt-chip"
                      onClick={() => handleQuickPrompt(qp)}
                    >
                      <Icon name={qp.icon} size={14} />
                      <span>{qp.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((m) => (
                  <article
                    key={m.id}
                    className={`vp-ai-msg ${m.role === "user" ? "is-user" : "is-assistant"}`}
                  >
                    <div className="vp-ai-msg-head">
                      <span className="vp-ai-msg-role">
                        <Icon name={m.role === "user" ? "user" : "sparkles"} size={12} />
                        <span>{m.role === "user" ? "我" : m.modelLabel || "AI 副驾驶"}</span>
                      </span>
                      <span className="vp-ai-msg-meta vp-num">
                        {formatTime(new Date(m.createdAt))}
                        {m.contextLabels && m.contextLabels.length > 0
                          ? ` · 上下文：${m.contextLabels.slice(0, 3).join(" / ")}`
                          : ""}
                      </span>
                    </div>

                    <div className="vp-ai-msg-bubble">
                      {m.role === "user" ? (
                        <div className="vp-ai-msg-body">
                          <p>{m.content}</p>
                        </div>
                      ) : (
                        <MarkdownMessageBody
                          content={m.content}
                          onOpenWikiLink={uiAction(handleOpenWikiLink, "操作失败，请重试并确认更改已保存")}
                        />
                      )}
                    </div>

                    {m.role === "assistant" && (
                      <div className="vp-ai-msg-actions">
                        <button
                          type="button"
                          className="vp-ai-msg-action-btn"
                          onClick={() => handleCopyMessage(m.content)}
                        >
                          <Icon name="copy" size={11} />
                          <span>复制</span>
                        </button>
                        <button
                          type="button"
                          className="vp-ai-msg-action-btn"
                          onClick={() => handleInsertToNote(m.content)}
                        >
                          <Icon name="file-input" size={11} />
                          <span>插入当前笔记</span>
                        </button>
                        <button
                          type="button"
                          className="vp-ai-msg-action-btn"
                          onClick={() => handleSaveToMemo(m.content)}
                        >
                          <Icon name="sticky-note" size={11} />
                          <span>存入随手记</span>
                        </button>
                        <button
                          type="button"
                          className="vp-ai-msg-action-btn"
                          onClick={() => handleSaveAsNewNote(m.content)}
                        >
                          <Icon name="file-plus" size={11} />
                          <span>存为新笔记</span>
                        </button>
                      </div>
                    )}
                  </article>
                ))}

                {isStreaming && (
                  <article className="vp-ai-msg is-assistant is-streaming">
                    <div className="vp-ai-msg-head">
                      <span className="vp-ai-msg-role">
                        <Icon name="sparkles" size={12} />
                        <span>{aiLabel}</span>
                      </span>
                      <span className="vp-ai-msg-meta">生成中…</span>
                    </div>
                    <div className="vp-ai-msg-bubble">
                      {streamingContent ? (
                        <MarkdownMessageBody
                          content={streamingContent}
                          onOpenWikiLink={uiAction(handleOpenWikiLink, "操作失败，请重试并确认更改已保存")}
                        />
                      ) : (
                        <div className="vp-ai-msg-body">
                          <p className="vp-meta">正在读取上下文并思考…</p>
                        </div>
                      )}
                      <span className="vp-ai-cursor" aria-hidden="true" />
                    </div>
                  </article>
                )}
              </>
            )}

            {redactedAlert && redactedAlert.count > 0 && (
              <div className="vp-ai-redacted-note" role="status">
                <Icon name="shield-check" size={13} />
                <span>
                  Secret Guard 已自动拦截并过滤 {redactedAlert.count} 处敏感密钥/密码，未发送给 AI
                  {redactedAlert.kinds.length > 0
                    ? `（${redactedAlert.kinds.slice(0, 3).join("、")}）`
                    : ""}
                </span>
              </div>
            )}

            {errorText && (
              <div className="vp-ai-error-banner" role="alert">
                <Icon name="alert-circle" size={14} />
                <span>{errorText}</span>
                <button
                  type="button"
                  className="vp-btn vp-btn-xs"
                  onClick={() => {
                    setActiveTab("agents");
                    void runAgentScan(true);
                  }}
                >
                  接入中心
                </button>
              </div>
            )}
          </div>

          {/* Composer with Inline Agent Switcher */}
          <div className="vp-ai-composer">
            <div className="vp-ai-composer-box">
              <textarea
                ref={textareaRef}
                className="vp-ai-textarea"
                rows={3}
                placeholder="向知识库 AI 副驾驶提问…（Enter 发送，Shift+Enter 换行）"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
              />
              <div className="vp-ai-composer-foot">
                <div className="vp-agent-switcher">
                  <span
                    className={`vp-agent-dot ${aiConfigured ? "is-ready" : "is-missing"}`}
                  />
                  <select
                    className="vp-agent-select"
                    value={currentBackend}
                    onChange={(e) => handleQuickSwitchBackend(e.target.value as AIBackendType)}
                    aria-label="切换当前 AI Agent 引擎"
                  >
                    {SWITCHER_BACKENDS.map((opt) => {
                      const det = agents.find((a) => a.id === opt.id);
                      const tag = det?.available ? " · 就绪" : "";
                      return (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                          {tag}
                        </option>
                      );
                    })}
                    <option value="heuristic-only">仅本地规则（离线）</option>
                  </select>
                </div>

                {isStreaming ? (
                  <button
                    type="button"
                    className="vp-ai-stop-btn"
                    onClick={handleStop}
                  >
                    <Icon name="square" size={12} />
                    <span>停止生成</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="vp-ai-send-btn"
                    onClick={uiAction(() => handleSend(), "操作失败，请重试并确认更改已保存")}
                    disabled={!input.trim()}
                  >
                    <Icon name="send" size={12} />
                    <span>发送</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export class AICopilotView extends ItemView {
  private root: Root | null = null;
  private refreshSignal = 0;
  private pendingLaunch: PendingLaunch | null = null;
  private launchSeq = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_AI_COPILOT;
  }

  getDisplayText(): string {
    return "VaultPilot AI 副驾驶";
  }

  getIcon(): string {
    return "sparkles";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.render();
  }

  applyLaunch(options: OpenAICopilotOptions, sourceFile: TFile | null): void {
    this.launchSeq += 1;
    this.pendingLaunch = {
      id: this.launchSeq,
      options,
      sourceFile,
    };
    this.render();
  }

  render(): void {
    this.refreshSignal++;
    this.root?.render(
      <AICopilotApp
        plugin={this.plugin}
        refreshSignal={this.refreshSignal}
        pendingLaunch={this.pendingLaunch}
      />
    );
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}
