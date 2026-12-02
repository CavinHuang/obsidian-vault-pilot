import { uiAction } from "../../utils/uiAction";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type VaultPilotPlugin from "../../main";
import { CaptureTypeId } from "../../settings/types";
import { QuickSearchHit } from "../../core/VaultIndex";
import { formatRelativeDate } from "../../utils/dates";
import { Icon } from "./Icon";
import type { WorkbenchSubView } from "../WorkbenchView";
import type { GovernanceTabId } from "./GovernancePanel";

interface OmniBarProps {
  plugin: VaultPilotPlugin;
  onCaptured: () => void;
  onOpenFile: (path: string) => void;
  onSubViewChange: (v: WorkbenchSubView, govTab?: GovernanceTabId) => void;
}

interface SlashCommandItem {
  cmd: string;
  label: string;
  hint: string;
  icon: string;
  group: "views" | "tools";
  run: () => void | Promise<unknown>;
}

const CAPTURE_META: Record<CaptureTypeId, { label: string; icon: string; prefix: string }> = {
  todo: { label: "待办", icon: "check-square", prefix: "t:" },
  memo: { label: "随手记", icon: "sticky-note", prefix: "m:" },
  idea: { label: "选题", icon: "pen-tool", prefix: "i:" },
  work: { label: "工作", icon: "briefcase", prefix: "w:" },
  clip: { label: "剪藏", icon: "link", prefix: "l:" },
};

const QUICK_PREFIXES: { prefix: string; label: string; icon: string; isAi?: boolean }[] = [
  { prefix: "? ", label: "问 AI", icon: "sparkles", isAi: true },
  { prefix: "t: ", label: "待办", icon: "check-square" },
  { prefix: "m: ", label: "随手记", icon: "sticky-note" },
  { prefix: "i: ", label: "选题", icon: "pen-tool" },
  { prefix: "w: ", label: "工作", icon: "briefcase" },
  { prefix: "l: ", label: "剪藏", icon: "link" },
];

const AI_QUICK_PROMPTS: { label: string; hint: string; prompt: string; attachMit?: boolean }[] = [
  {
    label: "总结当前笔记核心要点",
    hint: "附带当前激活文档生成结构化提要",
    prompt: "请提炼当前笔记的核心观点、关键结论和后续行动建议。",
  },
  {
    label: "规划今日 3 条核心意图（MIT）",
    hint: "结合今日待办与近期项目给出优先级建议",
    prompt: "请结合我的今日待办与近期项目，帮我提炼今天最重要的 3 条核心意图（MIT）并说明优先级理由。",
    attachMit: true,
  },
  {
    label: "挖掘双链与潜在知识关联",
    hint: "从当前笔记延伸相关主题与概念链接",
    prompt: "请基于当前笔记内容，梳理值得建立双链的核心概念与延伸思考方向。",
  },
  {
    label: "提炼公众号写作大纲",
    hint: "整理结构化标题、导语与核心论点",
    prompt: "请基于当前笔记提炼一份适合技术公众号的文章结构大纲与 3 个备选标题。",
  },
];

function parsePrefix(raw: string): { isCapture: boolean; type: CaptureTypeId; body: string } {
  const m = raw.match(/^\s*([tmiwl])[：:]\s*(.*)$/i);
  if (m) {
    const map: Record<string, CaptureTypeId> = {
      t: "todo",
      m: "memo",
      i: "idea",
      w: "work",
      l: "clip",
    };
    return { isCapture: true, type: map[m[1].toLowerCase()] ?? "memo", body: m[2].trim() };
  }
  if (/^https?:\/\//i.test(raw.trim())) {
    return { isCapture: true, type: "clip", body: raw.trim() };
  }
  return { isCapture: false, type: "memo", body: raw.trim() };
}

function parseAiQuery(raw: string): { isAi: boolean; query: string } {
  const m = raw.match(/^\s*[?？]\s*(.*)$/);
  if (m) {
    return { isAi: true, query: m[1].trim() };
  }
  return { isAi: false, query: "" };
}

export const OmniBar: React.FC<OmniBarProps> = ({
  plugin,
  onCaptured,
  onOpenFile,
  onSubViewChange,
}) => {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const aiParsed = useMemo(() => parseAiQuery(text), [text]);
  const parsed = useMemo(() => (aiParsed.isAi ? { isCapture: false, type: "memo" as CaptureTypeId, body: "" } : parsePrefix(text)), [text, aiParsed.isAi]);
  const isSlash = !aiParsed.isAi && text.trim().startsWith("/");
  const activeMode: "search" | "capture" | "command" | "ai" = aiParsed.isAi
    ? "ai"
    : isSlash
    ? "command"
    : parsed.isCapture
    ? "capture"
    : "search";

  const slashCommands = useMemo<SlashCommandItem[]>(
    () => [
      {
        cmd: "/ai",
        label: "打开 AI 副驾驶",
        hint: "带当前笔记上下文开启多轮流式对话",
        icon: "sparkles",
        group: "views",
        run: () => {
          return plugin.openAICopilot({ attachActiveNote: true });
        },
      },
      {
        cmd: "/detect-agents",
        label: "检测本机 AI Agent",
        hint: "扫描 Claude / Codex / ZCode / OpenCode / Gemini / Ollama 并一键推荐",
        icon: "cpu",
        group: "views",
        run: () => {
          return plugin.openAICopilot({ initialTab: "agents" });
        },
      },
      {
        cmd: "/filing",
        label: "AI 建议当前文档归属",
        hint: "结合全库目录结构与语义推荐最佳归档目录、标题与标签",
        icon: "folder-input",
        group: "tools",
        run: () => {
          return plugin.openFilingAdvisorForPath();
        },
      },
      {
        cmd: "/invalid",
        label: "AI 扫描库中无效文件",
        hint: "识别空白、未命名与低价值碎片文件，支持批量安全归档或清理",
        icon: "file-x-2",
        group: "views",
        run: () => {
          return plugin.openInvalidFilesGovernance();
        },
      },
      {
        cmd: "/vault",
        label: "打开本地凭证保险箱",
        hint: "集中管理 API Key、密码与 2FA 凭证（100% 本地隔离）",
        icon: "key-round",
        group: "views",
        run: () => {
          return plugin.openSecretVault();
        },
      },
      {
        cmd: "/voice",
        label: "打开语音悬浮小窗",
        hint: "免切换页面启动可拖拽悬浮语音转写小窗",
        icon: "mic",
        group: "tools",
        run: () => {
          return plugin.toggleAsrFloatingWindow();
        },
      },
      {
        cmd: "/voice-popout",
        label: "弹出独立语音窗口",
        hint: "在桌面独立小窗中打开语音转写工作室",
        icon: "external-link",
        group: "tools",
        run: () => {
          return plugin.openAsrPopout();
        },
      },
      {
        cmd: "/daily",
        label: "今日日记",
        hint: "打开或创建今日日记（自动滚存未完任务）",
        icon: "calendar",
        group: "views",
        run: () => {
          return plugin.captureService.openOrCreateDailyNote(true);
        },
      },
      {
        cmd: "/pulse",
        label: "知识脉搏与热力图",
        hint: "查看 52 周热力图、年轮画像与当日产出明细",
        icon: "activity",
        group: "views",
        run: () => onSubViewChange("pulse"),
      },
      {
        cmd: "/pipeline",
        label: "Mason Builds 产线看板",
        hint: "切换到公众号选题与排期看板",
        icon: "pen-tool",
        group: "views",
        run: () => onSubViewChange("pipeline"),
      },
      {
        cmd: "/gov",
        label: "6 维库治理中心",
        hint: "切换到库健康体检与安全巡检",
        icon: "shield-check",
        group: "views",
        run: () => onSubViewChange("governance", "inbox"),
      },
      {
        cmd: "/memo",
        label: "Flomo 速记台",
        hint: "打开右侧边栏流式速记与 12 周热力图",
        icon: "sticky-note",
        group: "views",
        run: () => {
          return plugin.openMemoStreamView();
        },
      },
      {
        cmd: "/rss",
        label: "RSS 阅读器",
        hint: "打开 Glance 风格独立多栏 RSS 阅读器与订阅管理",
        icon: "rss",
        group: "views",
        run: () => {
          return plugin.openRssView();
        },
      },
      {
        cmd: "/base",
        label: "新建原生数据库",
        hint: "调用 Obsidian 原生 Bases 创建数据库视图",
        icon: "layout-grid",
        group: "views",
        run: async () => {
          const cmds = (plugin.app as unknown as {
            commands?: { executeCommandById?: (id: string) => boolean };
          }).commands;
          const ok = cmds?.executeCommandById?.("bases:new-base");
          if (!ok) {
            await plugin.bootstrapService.createStarterBases();
          }
        },
      },
      {
        cmd: "/asr",
        label: "语音转写（ASR）",
        hint: "打开实时语音与音频文件转写面板",
        icon: "mic",
        group: "tools",
        run: () => {
          return plugin.openAsrView();
        },
      },
      {
        cmd: "/wechat",
        label: "公众号排版器",
        hint: "Mason Builds 品牌绿一键复制至公众号后台",
        icon: "send",
        group: "tools",
        run: () => {
          return plugin.openWeChatPublisherView();
        },
      },
      {
        cmd: "/wxlink",
        label: "微信双向通道（WXLink）",
        hint: "管理微信扫码连接、发件箱队列、对话收件箱与抓取文章",
        icon: "message-circle",
        group: "views",
        run: () => {
          return plugin.openWXLinkView();
        },
      },
      {
        cmd: "/wx-inbox",
        label: "打开今日微信收件箱",
        hint: "直接打开今日微信对话记录笔记",
        icon: "inbox",
        group: "tools",
        run: () => {
          return plugin.wxlinkService.openTodayInbox();
        },
      },
      {
        cmd: "/wx-login",
        label: "微信通道扫码绑定",
        hint: "弹出微信 ilink 机器人扫码登录窗口",
        icon: "qr-code",
        group: "tools",
        run: () => {
          return plugin.wxlinkService.startLogin();
        },
      },
      {
        cmd: "/recall",
        label: "间隔重复闪卡复习",
        hint: "复习高亮与挖空卡片（SM-2 算法）",
        icon: "brain",
        group: "tools",
        run: () => plugin.openRecallModal(),
      },
      {
        cmd: "/review",
        label: "生成本周复盘",
        hint: "汇总近 7 天笔记、待办、公众号进度与健康分",
        icon: "bar-chart-2",
        group: "tools",
        run: () => {
          return plugin.digestGenerator.generateWeeklyDigest(plugin.aiProvider.isConfigured());
        },
      },
      {
        cmd: "/agents",
        label: "同步根目录 AGENTS.md",
        hint: "为 WeSight / Claude Code / Lume 更新库协同协议",
        icon: "bot",
        group: "tools",
        run: async () => {
          await plugin.bootstrapService.generateAgentsMd();
        },
      },
      {
        cmd: "/hero",
        label: "切换下一张封面",
        hint: "循环切换工作台风景封面图",
        icon: "image",
        group: "tools",
        run: () => {
          return plugin.cycleHeroBanner();
        },
      },
      {
        cmd: "/theme",
        label: "切换阅读美学增强",
        hint: "开关全局 Obsidian 排版与舒适栏宽",
        icon: "book-open",
        group: "tools",
        run: async () => {
          plugin.settings.readingTheme.enabled = !plugin.settings.readingTheme.enabled;
          await plugin.saveSettings();
          return plugin.applyReadingTheme();
        },
      },
      {
        cmd: "/capture",
        label: "完整捕捉弹窗",
        hint: "打开带多字段的极速捕捉窗口",
        icon: "zap",
        group: "tools",
        run: () => plugin.openQuickCapture(),
      },
    ],
    [plugin, onSubViewChange]
  );

  const filteredCommands = useMemo(() => {
    if (!isSlash) return [];
    const q = text.trim().toLowerCase();
    return slashCommands.filter(
      (c) => c.cmd.includes(q) || c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q)
    );
  }, [isSlash, text, slashCommands]);

  const viewCommands = useMemo(
    () => filteredCommands.filter((c) => c.group === "views"),
    [filteredCommands]
  );
  const toolCommands = useMemo(
    () => filteredCommands.filter((c) => c.group === "tools"),
    [filteredCommands]
  );

  const quickStartCommands = useMemo(
    () => slashCommands.filter((c) => ["/ai", "/daily", "/pulse", "/memo"].includes(c.cmd)),
    [slashCommands]
  );

  const searchHits = useMemo<QuickSearchHit[]>(() => {
    if (!text.trim() || isSlash || parsed.isCapture || aiParsed.isAi) return [];
    return plugin.vaultIndex.searchNotesQuick(text, 6);
  }, [text, isSlash, parsed.isCapture, aiParsed.isAi, plugin.vaultIndex]);

  useEffect(() => {
    setActiveIdx(0);
  }, [text]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const focusInput = () => {
    setFocused(true);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const switchMode = (target: "search" | "capture" | "command" | "ai") => {
    if (target === "ai") {
      setText((prev) => {
        if (parseAiQuery(prev).isAi) return prev;
        const clean = prev.replace(/^\/|^\s*[tmiwl][：:]\s*/i, "").trim();
        return clean ? `? ${clean}` : "? ";
      });
    } else if (target === "command") {
      setText((prev) => (prev.trim().startsWith("/") ? prev : "/"));
    } else if (target === "capture") {
      setText((prev) => {
        if (parsePrefix(prev).isCapture) return prev;
        const clean = prev.replace(/^\/\S*\s*|^\s*[?？]\s*/, "").trim();
        return clean ? `m: ${clean}` : "m: ";
      });
    } else {
      setText((prev) => prev.replace(/^\/|^\s*[?？]\s*|^\s*[tmiwl][：:]\s*/i, ""));
    }
    focusInput();
  };

  const executeAiAsk = uiAction(async (promptText: string, attachMit: boolean = false) => {
    const submittedText = text;
    const clean = promptText.trim();
    await plugin.openAICopilot({
      prompt: clean || undefined,
      autoSend: Boolean(clean),
      attachActiveNote: true,
      attachMit: attachMit || undefined,
    });
    setText((current) => current === submittedText ? "" : current);
    setFocused(false);
  }, "操作失败，请重试并确认更改已保存");

  const executeCapture = uiAction(async (type: CaptureTypeId, body: string) => {
    if (!body) {
      await plugin.openQuickCapture(type);
      return;
    }
    const isUrl = /^https?:\/\//i.test(body);
    await plugin.captureService.capture({
      type,
      title: isUrl ? undefined : body.slice(0, 48),
      content: body,
      url: isUrl ? body : undefined,
      openAfter: type === "idea" || type === "work",
    });
    setText((current) => current === text ? "" : current);
    setFocused(false);
    onCaptured();
  }, "操作失败，请重试并确认更改已保存");

  const executeCommand = uiAction(async (command: SlashCommandItem) => {
    await command.run();
    // 命令失败时保留输入，完成后也不清空用户在等待期间的新草稿。
    setText((current) => current === text ? "" : current);
    setFocused(false);
  }, "操作失败，请重试并确认更改已保存");

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      setFocused(false);
      inputRef.current?.blur();
      return;
    }

    if (aiParsed.isAi) {
      if (!aiParsed.query) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setActiveIdx((i) => Math.min(AI_QUICK_PROMPTS.length - 1, i + 1));
          return;
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setActiveIdx((i) => Math.max(0, i - 1));
          return;
        }
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (aiParsed.query) {
          executeAiAsk(aiParsed.query);
        } else {
          const picked = AI_QUICK_PROMPTS[activeIdx];
          if (picked) executeAiAsk(picked.prompt, picked.attachMit);
          else executeAiAsk("");
        }
      }
      return;
    }

    if (isSlash) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => Math.min(Math.max(0, filteredCommands.length - 1), i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const picked = filteredCommands[activeIdx];
        if (picked) {
          executeCommand(picked);
        }
      }
      return;
    }

    if (parsed.isCapture) {
      if (e.key === "Enter") {
        e.preventDefault();
        executeCapture(parsed.type, parsed.body);
      }
      return;
    }

    if (e.key === "ArrowDown" && searchHits.length > 0) {
      e.preventDefault();
      setActiveIdx((i) => Math.min(searchHits.length - 1, i + 1));
    } else if (e.key === "ArrowUp" && searchHits.length > 0) {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!text.trim()) {
        uiAction(() => plugin.openQuickCapture(), "打开捕捉窗口失败，请重试")();
        return;
      }
      if (e.shiftKey || searchHits.length === 0) {
        executeCapture("memo", text.trim());
      } else {
        const hit = searchHits[activeIdx] ?? searchHits[0];
        if (hit) {
          setText("");
          setFocused(false);
          onOpenFile(hit.path);
        }
      }
    }
  };

  const showDropdown = focused && !parsed.isCapture;
  const isEmptyState = !isSlash && !aiParsed.isAi && text.trim().length === 0;
  const activeAgentLabel = plugin.aiProvider.getActiveDisplayLabel();
  const aiConfigured = plugin.aiProvider.isConfigured();

  return (
    <div className="vp-omni-wrap" ref={wrapRef}>
      <div className="vp-omni-bar">
        <Icon
          name={
            aiParsed.isAi
              ? "sparkles"
              : isSlash
              ? "terminal"
              : parsed.isCapture
              ? CAPTURE_META[parsed.type].icon
              : "search"
          }
          size={15}
          className="vp-accent-icon"
        />

        <input
          ref={inputRef}
          type="text"
          className="vp-omni-input"
          placeholder="搜索笔记、输入 ? 问 AI、m:/t: 速记，或 / 执行命令…"
          value={text}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setText(e.target.value);
            setFocused(true);
          }}
          onKeyDown={handleKeyDown}
        />

        {/* 4-Mode Indicator Chips */}
        {!text.trim() && (
          <div className="vp-omni-modes" role="tablist" aria-label="输入模式">
            <button
              type="button"
              className={`vp-omni-mode-chip ${activeMode === "search" ? "is-active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                switchMode("search");
              }}
              title="全库笔记即时检索"
            >
              <Icon name="search" size={11} />
              <span>搜笔记</span>
            </button>
            <button
              type="button"
              className={`vp-omni-mode-chip ${activeMode === "capture" ? "is-active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                switchMode("capture");
              }}
              title="使用 t: / m: / i: / w: / l: 快速落库"
            >
              <Icon name="sticky-note" size={11} />
              <span>速记</span>
            </button>
            <button
              type="button"
              className={`vp-omni-mode-chip ${activeMode === "command" ? "is-active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                switchMode("command");
              }}
              title="输入 / 调用工作台与工具命令"
            >
              <Icon name="terminal" size={11} />
              <span>命令</span>
            </button>
            <button
              type="button"
              className={`vp-omni-mode-chip ${activeMode === "ai" ? "is-active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                switchMode("ai");
              }}
              title="输入 ? 直接向 AI 副驾驶提问"
            >
              <Icon name="sparkles" size={11} />
              <span>问 AI</span>
            </button>
          </div>
        )}

        {aiParsed.isAi && (
          <span
            className={`vp-badge vp-omni-agent-badge ${
              aiConfigured ? "vp-badge-accent" : "vp-badge-warn"
            }`}
            title={`当前回答引擎：${activeAgentLabel}`}
          >
            <Icon name="cpu" size={11} />
            <span>{activeAgentLabel}</span>
          </span>
        )}

        {aiParsed.isAi && aiParsed.query ? (
          <button
            type="button"
            className="vp-btn vp-btn-xs vp-btn-primary"
            onClick={() => executeAiAsk(aiParsed.query)}
          >
            <Icon name="sparkles" size={12} />
            <span>问 AI</span>
          </button>
        ) : parsed.isCapture && parsed.body ? (
          <button
            type="button"
            className="vp-btn vp-btn-xs vp-btn-primary"
            onClick={() => executeCapture(parsed.type, parsed.body)}
          >
            <Icon name={CAPTURE_META[parsed.type].icon} size={12} />
            <span>存入{CAPTURE_META[parsed.type].label}</span>
          </button>
        ) : text.trim() ? (
          <button
            type="button"
            className="vp-icon-btn"
            onClick={() => {
              setText("");
              focusInput();
            }}
            title="清空输入 (Esc)"
          >
            <Icon name="x" size={13} />
          </button>
        ) : (
          <button
            type="button"
            className="vp-omni-kbd vp-kbd"
            onClick={() => plugin.openQuickCapture()}
            title="打开完整极速捕捉弹窗"
          >
            Ctrl+Shift+Space
          </button>
        )}
      </div>

      {showDropdown && (
        <div className="vp-omni-dropdown">
          {aiParsed.isAi ? (
            aiParsed.query ? (
              <>
                <div className="vp-omni-section-label">
                  AI 副驾驶直达 · 引擎：{activeAgentLabel}
                </div>
                <button
                  type="button"
                  className="vp-omni-item is-active"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    executeAiAsk(aiParsed.query);
                  }}
                >
                  <Icon name="sparkles" size={14} className="vp-accent-icon" />
                  <span className="vp-omni-item-title">
                    向 AI 提问：「{aiParsed.query.slice(0, 48)}」
                  </span>
                  <span className="vp-omni-item-sub">自动附带当前笔记上下文</span>
                  <span className="vp-kbd">Enter</span>
                </button>
              </>
            ) : (
              <>
                <div className="vp-omni-section-label">
                  快捷 AI 提问 · 当前引擎：{activeAgentLabel}
                </div>
                {AI_QUICK_PROMPTS.map((item, idx) => (
                  <button
                    key={item.label}
                    type="button"
                    className={`vp-omni-item ${idx === activeIdx ? "is-active" : ""}`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      executeAiAsk(item.prompt, item.attachMit);
                    }}
                  >
                    <Icon name="sparkles" size={14} className="vp-accent-icon" />
                    <span className="vp-omni-item-title">{item.label}</span>
                    <span className="vp-omni-item-sub">{item.hint}</span>
                  </button>
                ))}
              </>
            )
          ) : isSlash ? (
            filteredCommands.length === 0 ? (
              <div className="vp-omni-empty">
                <Icon name="terminal" size={14} className="vp-muted-icon" />
                <span>无匹配指令，试试 /ai、/daily、/pulse、/memo、/agents</span>
              </div>
            ) : (
              <>
                {viewCommands.length > 0 && (
                  <>
                    <div className="vp-omni-section-label">工作台视图</div>
                    {viewCommands.map((c) => {
                      const flatIdx = filteredCommands.indexOf(c);
                      return (
                        <button
                          key={c.cmd}
                          type="button"
                          className={`vp-omni-item ${flatIdx === activeIdx ? "is-active" : ""}`}
                          onMouseEnter={() => setActiveIdx(flatIdx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            executeCommand(c);
                          }}
                        >
                          <Icon name={c.icon} size={14} className="vp-accent-icon" />
                          <span className="vp-omni-item-title">{c.label}</span>
                          <span className="vp-omni-item-sub">{c.hint}</span>
                          <code className="vp-code">{c.cmd}</code>
                        </button>
                      );
                    })}
                  </>
                )}
                {toolCommands.length > 0 && (
                  <>
                    <div className="vp-omni-section-label">效率工具与协议</div>
                    {toolCommands.map((c) => {
                      const flatIdx = filteredCommands.indexOf(c);
                      return (
                        <button
                          key={c.cmd}
                          type="button"
                          className={`vp-omni-item ${flatIdx === activeIdx ? "is-active" : ""}`}
                          onMouseEnter={() => setActiveIdx(flatIdx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            executeCommand(c);
                          }}
                        >
                          <Icon name={c.icon} size={14} className="vp-accent-icon" />
                          <span className="vp-omni-item-title">{c.label}</span>
                          <span className="vp-omni-item-sub">{c.hint}</span>
                          <code className="vp-code">{c.cmd}</code>
                        </button>
                      );
                    })}
                  </>
                )}
              </>
            )
          ) : isEmptyState ? (
            <>
              <div className="vp-omni-section-label">前缀速记与 AI 提问</div>
              <div className="vp-omni-hint-chips">
                {QUICK_PREFIXES.map((qp) => (
                  <button
                    key={qp.prefix}
                    type="button"
                    className="vp-omni-hint-chip"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setText(qp.prefix);
                      focusInput();
                    }}
                  >
                    <Icon name={qp.icon} size={12} className="vp-accent-icon" />
                    <code className="vp-code">{qp.prefix.trim()}</code>
                    <span>{qp.label}</span>
                  </button>
                ))}
              </div>
              <div className="vp-omni-section-label">常用快捷指令</div>
              {quickStartCommands.map((c) => (
                <button
                  key={c.cmd}
                  type="button"
                  className="vp-omni-item"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    executeCommand(c);
                  }}
                >
                  <Icon name={c.icon} size={14} className="vp-accent-icon" />
                  <span className="vp-omni-item-title">{c.label}</span>
                  <span className="vp-omni-item-sub">{c.hint}</span>
                  <code className="vp-code">{c.cmd}</code>
                </button>
              ))}
            </>
          ) : (
            <>
              {searchHits.length > 0 && (
                <>
                  <div className="vp-omni-section-label">匹配笔记（{searchHits.length}）</div>
                  {searchHits.map((hit, idx) => (
                    <button
                      key={hit.path}
                      type="button"
                      className={`vp-omni-item ${idx === activeIdx ? "is-active" : ""}`}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setText("");
                        setFocused(false);
                        onOpenFile(hit.path);
                      }}
                    >
                      <Icon name="file-text" size={14} className="vp-muted-icon" />
                      <span className="vp-omni-item-title">{hit.basename}</span>
                      <span className="vp-omni-item-sub">{hit.folder}</span>
                      <span className="vp-meta vp-num">{formatRelativeDate(hit.mtime)}</span>
                    </button>
                  ))}
                </>
              )}
              <div className="vp-omni-section-label">快速落库与提问</div>
              <button
                type="button"
                className="vp-omni-item vp-omni-fallback"
                onMouseDown={(e) => {
                  e.preventDefault();
                  executeAiAsk(text.trim());
                }}
              >
                <Icon name="sparkles" size={14} className="vp-accent-icon" />
                <span className="vp-omni-item-title">
                  向 AI 副驾驶提问：「{text.trim().slice(0, 32)}」
                </span>
                <code className="vp-code">?</code>
              </button>
              <button
                type="button"
                className="vp-omni-item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  executeCapture("memo", text.trim());
                }}
              >
                <Icon name="sticky-note" size={14} className="vp-accent-icon" />
                <span className="vp-omni-item-title">
                  存为随手记：「{text.trim().slice(0, 32)}」
                </span>
                <span className="vp-kbd">{searchHits.length > 0 ? "Shift+Enter" : "Enter"}</span>
              </button>
              <button
                type="button"
                className="vp-omni-item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  executeCapture("todo", text.trim());
                }}
              >
                <Icon name="check-square" size={14} className="vp-accent-icon" />
                <span className="vp-omni-item-title">
                  存为今日待办：「{text.trim().slice(0, 32)}」
                </span>
                <code className="vp-code">t:</code>
              </button>
            </>
          )}

          <div className="vp-omni-footer">
            <span className="vp-inline-flex">
              <span className="vp-kbd">
                <Icon name="arrow-up-down" size={10} />
              </span>
              <span>选择</span>
            </span>
            <span className="vp-inline-flex">
              <span className="vp-kbd">
                <Icon name="corner-down-left" size={10} />
                <span>Enter</span>
              </span>
              <span>执行</span>
            </span>
            <span className="vp-inline-flex">
              <span className="vp-kbd">Esc</span>
              <span>收起</span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
