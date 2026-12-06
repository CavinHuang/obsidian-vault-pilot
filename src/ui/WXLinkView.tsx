import { ItemView, Notice, TFile, WorkspaceLeaf } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import type { ConnState, WXLinkOutboxItem } from "../wxlink/WXLinkService";
import type { WXLinkAgentLogItem, WXLinkAgentStatus } from "../wxlink/WXLinkAgentBridge";
import { buildSendFailure } from "../wxlink/i18n";
import { formatDate } from "../utils/dates";
import { Icon } from "./components/Icon";

export const VIEW_TYPE_WXLINK = "vault-pilot-wxlink";

type WXLinkTabId = "inbox" | "agent" | "articles" | "notes" | "config";

const CONN_META: Record<ConnState, { label: string; cls: string }> = {
  connected: { label: "微信在线", cls: "is-connected" },
  connecting: { label: "连接中", cls: "is-warn" },
  disconnected: { label: "未连接", cls: "is-muted" },
  expired: { label: "会话过期", cls: "is-warn" },
  error: { label: "连接异常", cls: "is-error" },
};

function maskId(id: string): string {
  const s = id.trim();
  if (!s) return "--";
  if (s.length <= 10) return s;
  return `${s.slice(0, 4)}···${s.slice(-4)}`;
}

const WXLinkApp: React.FC<{ plugin: VaultPilotPlugin; refreshSignal: number }> = ({
  plugin,
  refreshSignal,
}) => {
  const svc = plugin.wxlinkService;
  const s = plugin.settings.wxlink;

  const [connState, setConnState] = useState<ConnState>(() => svc.getConnState());
  const [botState, setBotState] = useState(() => svc.getState());
  const [activeTab, setActiveTab] = useState<WXLinkTabId>("inbox");
  const [draftText, setDraftText] = useState("");
  const [sending, setSending] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [inboxPreview, setInboxPreview] = useState<{ exists: boolean; path: string; content: string }>({
    exists: false,
    path: svc.getTodayInboxPath(),
    content: "",
  });
  const [outboxItems, setOutboxItems] = useState<WXLinkOutboxItem[]>([]);
  const [agentStatus, setAgentStatus] = useState<WXLinkAgentStatus>(() =>
    svc.agentBridge.getStatus(),
  );
  const [agentLogs, setAgentLogs] = useState<WXLinkAgentLogItem[]>(() =>
    svc.agentBridge.getRecentLogs(),
  );
  const [agentInput, setAgentInput] = useState("/todo");
  const [agentTesting, setAgentTesting] = useState(false);
  const [localTick, setLocalTick] = useState(0);

  const loadRequestRef = useRef(0);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const reloadData = useCallback(async () => {
    const request = ++loadRequestRef.current;
    try {
      setConnState(svc.getConnState());
      setBotState({ ...svc.getState() });
      setAgentStatus(svc.agentBridge.getStatus());
      setAgentLogs(svc.agentBridge.getRecentLogs());
      const [preview, outbox] = await Promise.all([
        svc.readTodayInboxPreview(),
        svc.listOutboxItems(),
      ]);
      // 状态通知与手动刷新可能交错，旧预览不得覆盖新结果。
      if (!mountedRef.current || request !== loadRequestRef.current) return;
      setInboxPreview(preview);
      setOutboxItems(outbox);
    } catch {
      if (mountedRef.current && request === loadRequestRef.current) new Notice("加载微信桥接数据失败，请重试");
    }
  }, [svc]);

  useEffect(() => {
    void reloadData();
  }, [reloadData, refreshSignal, localTick]);

  useEffect(() => {
    return svc.onStateChange(() => {
      void reloadData();
    });
  }, [svc, reloadData]);

  const recentDailyNotes = useMemo(
    () => {
      // 文件与服务状态可原地变化，保留外部刷新和预览变化的失效语义。
      void refreshSignal; void localTick; void inboxPreview.content;
      return svc.listRecentNotes(s.inboxFolder, 14, false);
    },
    [svc, s.inboxFolder, refreshSignal, localTick, inboxPreview.content],
  );
  const recentArticles = useMemo(
    () => {
      // 文件与服务状态可原地变化，保留外部刷新和预览变化的失效语义。
      void refreshSignal; void localTick; void inboxPreview.content;
      return svc.listRecentNotes(s.articleFolder, 30, true);
    },
    [svc, s.articleFolder, refreshSignal, localTick, inboxPreview.content],
  );
  const recentSingleNotes = useMemo(
    () => {
      // 文件与服务状态可原地变化，保留外部刷新和预览变化的失效语义。
      void refreshSignal; void localTick; void inboxPreview.content;
      return svc.listRecentNotes(s.singleNoteFolder, 30, true);
    },
    [svc, s.singleNoteFolder, refreshSignal, localTick, inboxPreview.content],
  );

  const activeNote = plugin.getLastActiveMarkdownFile();
  const hasToken = Boolean(botState.token?.trim());
  const hasSendCred = svc.hasSendCredential();
  const connBadge = !hasToken
    ? { label: "未绑定微信", cls: "is-muted" }
    : CONN_META[connState];

  const openFile = async (path: string) => {
    const file = plugin.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await plugin.app.workspace.getLeaf(false).openFile(file);
    } else {
      new Notice(`找不到文件：${path}`);
    }
  };

  const handleDirectSend = async () => {
    const text = draftText.trim();
    if (!text) {
      new Notice("请输入要发送给微信的内容");
      return;
    }
    setSending(true);
    try {
      const res = await svc.sendDirectText(text);
      if (res.ok) {
        setDraftText("");
        new Notice("已发送到微信");
        setLocalTick((n) => n + 1);
      } else {
        new Notice(
          `发送失败：${buildSendFailure(res.errmsg, res.ret, res.contextToken)}`,
          10000,
        );
      }
    } catch (e) {
      new Notice(`发送失败：${String((e as Error)?.message ?? e)}`, 10000);
    } finally {
      setSending(false);
    }
  };

  const handleQueueOutbox = async () => {
    const text = draftText.trim();
    if (!text) {
      new Notice("请输入要投入发件箱的内容");
      return;
    }
    setSending(true);
    try {
      const path = await svc.queueOutboxText(text);
      setDraftText("");
      new Notice(`已写入发件箱：${path}`);
      setLocalTick((n) => n + 1);
    } catch (e) {
      new Notice(`写入发件箱失败：${String((e as Error)?.message ?? e)}`);
    } finally {
      setSending(false);
    }
  };

  const handleSendActiveNote = async () => {
    if (!activeNote) {
      new Notice("请先打开一篇 Markdown 笔记");
      return;
    }
    setSending(true);
    try {
      const res = await svc.sendVaultFile(activeNote);
      if (res.ok) {
        new Notice(`已将《${activeNote.basename}》发送到微信`);
        setLocalTick((n) => n + 1);
      } else {
        new Notice(
          `发送失败：${buildSendFailure(res.errmsg, res.ret, res.contextToken)}`,
          10000,
        );
      }
    } finally {
      setSending(false);
    }
  };

  const handleFlushOutbox = async () => {
    setFlushing(true);
    try {
      const count = await svc.flushOutboxNow();
      new Notice(count > 0 ? `已投递 ${count} 项发件箱内容` : "当前没有待投递的发件箱文件");
      setLocalTick((n) => n + 1);
    } finally {
      setFlushing(false);
    }
  };

  const toggleBoolSetting = async (
    key:
      | "autoImport"
      | "dailyNotes"
      | "fetchArticles"
      | "groupArticlesByAccount"
      | "autoTranslateImages"
      | "autoReply"
      | "notifyOnMessage"
      | "deleteOutboxAfterSend",
  ) => {
    plugin.settings.wxlink[key] = !plugin.settings.wxlink[key];
    await plugin.saveSettings();
    if (key === "dailyNotes" || key === "deleteOutboxAfterSend") {
      svc.refreshAgentGuide();
    }
    setLocalTick((n) => n + 1);
  };

  const copyText = async (val: string, label: string) => {
    await navigator.clipboard.writeText(val);
    new Notice(`已复制${label}：${val}`);
  };

  const openPluginSettings = () => {
    const settingApi = (
      plugin.app as unknown as {
        setting?: { open: () => void; openTabById: (id: string) => void };
      }
    ).setting;
    settingApi?.open();
    settingApi?.openTabById(plugin.manifest.id);
  };

  const runAgentPreview = async (alsoSendToWeChat: boolean) => {
    const q = agentInput.trim();
    if (!q) {
      new Notice("请输入要测试的指令或问题（例如 /todo 或 ? 今天有哪些待办）");
      return;
    }
    setAgentTesting(true);
    try {
      const res = await svc.agentBridge.runLocalPreview(q);
      setLocalTick((n) => n + 1);
      if (!res.matched) {
        new Notice(res.reply, 6000);
        return;
      }
      if (alsoSendToWeChat) {
        if (!hasToken) {
          new Notice("已完成本地试跑，但尚未扫码绑定微信，未发送");
          return;
        }
        const sendRes = await svc.sendDirectText(res.reply);
        if (sendRes.ok) {
          new Notice("Agent 整理结果已发送到微信");
        } else {
          new Notice(
            `发送到微信失败：${buildSendFailure(sendRes.errmsg, sendRes.ret, sendRes.contextToken)}`,
            10000,
          );
        }
      } else {
        new Notice(`Agent 试跑完成（${(res.durationMs / 1000).toFixed(1)}s）`);
      }
    } finally {
      setAgentTesting(false);
    }
  };

  return (
    <div className="vp-root vp-wxlink-root">
      {/* Top Status & Controls Card */}
      <section className="vp-card vp-wxlink-hero">
        <div className="vp-wxlink-hero-top">
          <div className="vp-wxlink-title-block">
            <div className="vp-wxlink-title-row">
              <span className={`vp-wxlink-dot ${connBadge.cls}`} />
              <h2 className="vp-wxlink-title">WXLink 微信双向通道</h2>
              <span className={`vp-wxlink-status-pill ${connBadge.cls}`}>{connBadge.label}</span>
              {hasToken && (
                <span
                  className={`vp-wxlink-cred-pill ${hasSendCred ? "is-ready" : "is-pending"}`}
                  title={
                    hasSendCred
                      ? "已获取微信下发的 context_token，支持主动发送与回复"
                      : "需先从微信给机器人发任意一条消息，网关才会下发发送凭据"
                  }
                >
                  {hasSendCred ? "发送凭据就绪" : "待微信首条消息解锁发送"}
                </span>
              )}
              <span
                className={`vp-wxlink-agent-pill ${
                  !s.agent.enabled ? "is-off" : agentStatus.busy ? "is-busy" : "is-ready"
                }`}
                title={`微信 Agent 引擎：${agentStatus.backendLabel}`}
              >
                <Icon name="sparkles" size={11} />
                <span>
                  {!s.agent.enabled
                    ? "Agent 已关闭"
                    : agentStatus.busy
                      ? `Agent 处理中 (${agentStatus.queueLength})`
                      : `Agent: ${agentStatus.backendLabel}`}
                </span>
              </span>
            </div>
            <p className="vp-wxlink-sub">
              {hasToken
                ? `已绑定机器人 ${maskId(botState.botId)} · 账号 ${maskId(botState.scannedUser)} · 目录 ${s.inboxFolder}/`
                : "直连腾讯官方 ilink 网关：扫码即可把微信文字、图片、语音（SILK→WAV）、文件与公众号文章收进 Vault，并通过发件箱双向触达。"}
            </p>
          </div>

          <div className="vp-wxlink-actions">
            {!hasToken ? (
              <button
                type="button"
                className="vp-btn vp-btn-primary"
                onClick={() => svc.startLogin(() => setLocalTick((n) => n + 1))}
              >
                <Icon name="qr-code" size={14} />
                <span>扫码连接微信</span>
              </button>
            ) : (
              <>
                {connState === "connected" || connState === "connecting" ? (
                  <button
                    type="button"
                    className="vp-btn"
                    onClick={() => svc.disconnect()}
                  >
                    <Icon name="pause" size={14} />
                    <span>断开</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="vp-btn vp-btn-primary"
                    onClick={() => void svc.connect()}
                  >
                    <Icon name="play" size={14} />
                    <span>连接</span>
                  </button>
                )}
                <button
                  type="button"
                  className="vp-btn"
                  onClick={() => svc.startLogin(() => setLocalTick((n) => n + 1))}
                >
                  <Icon name="refresh-cw" size={14} />
                  <span>重新扫码</span>
                </button>
                <button
                  type="button"
                  className="vp-btn vp-btn-danger"
                  onClick={() => void svc.logout()}
                >
                  <Icon name="log-out" size={14} />
                  <span>退出登录</span>
                </button>
              </>
            )}
            <button
              type="button"
              className="vp-btn vp-btn-primary"
              onClick={() => plugin.openArticleExtractorModal()}
              title="无需绑定微信，直接提取公众号 / X / 网页文章"
            >
              <Icon name="file-down" size={14} />
              <span>提取文章</span>
            </button>
            <button type="button" className="vp-btn" onClick={() => void svc.openTodayInbox()}>
              <Icon name="inbox" size={14} />
              <span>今日收件箱</span>
            </button>
            <button type="button" className="vp-btn" onClick={() => void svc.openAgentGuide()}>
              <Icon name="bot" size={14} />
              <span>Agent.md</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-icon-only"
              onClick={openPluginSettings}
              title="打开插件设置"
            >
              <Icon name="settings" size={14} />
            </button>
          </div>
        </div>

        {hasToken && !hasSendCred && (
          <div className="vp-wxlink-banner is-warn">
            <Icon name="info" size={14} />
            <span>
              提示：请先用绑定账号在微信里给该机器人发送任意一条消息（如“你好”），网关下发发送凭据后即可从 Obsidian 主动发送消息。
            </span>
          </div>
        )}

        {botState.lastError && (
          <div className="vp-wxlink-banner is-error">
            <Icon name="alert-triangle" size={14} />
            <span>最近网关异常：{botState.lastError}</span>
          </div>
        )}
      </section>

      {/* Main Two-Column Grid */}
      <div className="vp-wxlink-grid">
        {/* Left: Send & Outbox Console */}
        <section className="vp-card vp-wxlink-panel">
          <div className="vp-wxlink-panel-head">
            <div className="vp-wxlink-panel-title">
              <Icon name="send" size={15} className="vp-accent-icon" />
              <span>向微信发送 & 发件箱队列</span>
            </div>
            <button
              type="button"
              className="vp-btn vp-btn-xs"
              disabled={flushing}
              onClick={() => void handleFlushOutbox()}
              title="立即扫描并投递 outbox 中的待发文件"
            >
              <Icon name="zap" size={12} />
              <span>{flushing ? "投递中…" : "立即投递发件箱"}</span>
            </button>
          </div>

          <textarea
            className="vp-wxlink-textarea"
            rows={5}
            placeholder="输入要发给自己微信的 Markdown 文本（支持标题、列表、加粗、代码块，建议控制在手机一屏内）…"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
          />

          <div className="vp-wxlink-send-actions">
            <button
              type="button"
              className="vp-btn vp-btn-primary"
              disabled={sending || !hasToken}
              onClick={() => void handleDirectSend()}
            >
              <Icon name="send" size={13} />
              <span>{sending ? "发送中…" : "立即发送"}</span>
            </button>
            <button
              type="button"
              className="vp-btn"
              disabled={sending}
              onClick={() => void handleQueueOutbox()}
              title={`写入 ${s.outboxFolder}/，由轮询或立即投递发送`}
            >
              <Icon name="folder-plus" size={13} />
              <span>写入发件箱</span>
            </button>
            {activeNote && (
              <button
                type="button"
                className="vp-btn"
                disabled={sending || !hasToken}
                onClick={() => void handleSendActiveNote()}
                title={`发送当前笔记正文：${activeNote.path}`}
              >
                <Icon name="file-text" size={13} />
                <span>发送《{activeNote.basename.slice(0, 14)}》</span>
              </button>
            )}
          </div>

          <div className="vp-wxlink-outbox-wrap">
            <div className="vp-wxlink-subhead">
              <span>发件箱目录：{s.outboxFolder}/</span>
              <span className="vp-meta">{outboxItems.length} 项</span>
            </div>
            {outboxItems.length === 0 ? (
              <div className="vp-wxlink-empty-inline">
                发件箱为空。AI Agent 往 <code>{s.outboxFolder}/</code> 写入 <code>.md</code> 或媒体文件后，会在下一轮轮询自动发送。
              </div>
            ) : (
              <div className="vp-wxlink-outbox-list">
                {outboxItems.map((item) => (
                  <div key={item.path} className="vp-wxlink-outbox-item">
                    <div className="vp-wxlink-outbox-info">
                      <Icon
                        name={item.isFailedSidecar || item.failedReason ? "alert-circle" : "file"}
                        size={13}
                        className={item.failedReason ? "vp-danger-icon" : "vp-accent-icon"}
                      />
                      <button
                        type="button"
                        className="vp-link-btn"
                        onClick={() => void openFile(item.path)}
                      >
                        {item.name}
                      </button>
                      {item.alreadySent && !item.failedReason && (
                        <span className="vp-badge">已发送（保留）</span>
                      )}
                      {item.failedReason && <span className="vp-badge vp-badge-warn">待重试</span>}
                    </div>
                    {item.failedReason && (
                      <div className="vp-wxlink-outbox-err">{item.failedReason}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right: Inbox / Articles / Standalone Notes / Config */}
        <section className="vp-card vp-wxlink-panel">
          <div className="vp-wxlink-tabs">
            {(
              [
                ["inbox", "message-square", `今日对话 (${recentDailyNotes.length})`],
                ["agent", "sparkles", `Agent 问答 (${agentLogs.length})`],
                ["articles", "newspaper", `抓取文章 (${recentArticles.length})`],
                ["notes", "sticky-note", `独立笔记 (${recentSingleNotes.length})`],
                ["config", "sliders", "通道设置与协议"],
              ] as [WXLinkTabId, string, string][]
            ).map(([id, iconName, label]) => (
              <button
                key={id}
                type="button"
                className={`vp-wxlink-tab ${activeTab === id ? "is-active" : ""}`}
                onClick={() => setActiveTab(id)}
              >
                <Icon name={iconName} size={13} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {activeTab === "agent" && (
            <div className="vp-wxlink-tab-body">
              <div className="vp-wxlink-agent-summary">
                <div>
                  <strong>引擎：</strong>
                  <span>{agentStatus.backendLabel}</span>
                  {!agentStatus.configured && (
                    <span className="vp-badge vp-badge-warn" style={{ marginLeft: 6 }}>
                      未配置凭据
                    </span>
                  )}
                </div>
                <div>
                  <strong>触发：</strong>
                  <span>
                    {!s.agent.enabled
                      ? "已禁用"
                      : s.agent.triggerMode === "prefix"
                        ? `前缀 (${s.agent.triggerPrefixes.join(" ")})`
                        : "自由对话"}
                  </span>
                  {" · "}
                  <span>记忆 {agentStatus.memoryTurns}/{s.agent.contextWindowTurns} 轮</span>
                </div>
                <button
                  type="button"
                  className="vp-btn vp-btn-xs"
                  onClick={() => {
                    svc.agentBridge.clearHistory();
                    new Notice("已清空微信 Agent 多轮记忆");
                    setLocalTick((n) => n + 1);
                  }}
                >
                  清空记忆
                </button>
              </div>

              <div className="vp-wxlink-agent-chips">
                {[
                  ["/todo", "整理今日待办"],
                  ["/digest", "今日脉搏摘要"],
                  ["? 今天有哪些todo", "自由提问"],
                  ["/search Mason Builds", "检索笔记"],
                  ["t: 补充项目文档", "速记待办"],
                  ["/clear", "清空记忆"],
                ].map(([cmd, tip]) => (
                  <button
                    key={cmd}
                    type="button"
                    className="vp-wxlink-chip"
                    onClick={() => setAgentInput(cmd)}
                    title={tip}
                  >
                    <code>{cmd}</code>
                    <span>{tip}</span>
                  </button>
                ))}
              </div>

              <div className="vp-wxlink-agent-tester">
                <input
                  type="text"
                  className="vp-wxlink-agent-input"
                  placeholder="输入微信指令测试，例如：/todo 或 ? 帮我整理今天的待办"
                  value={agentInput}
                  onChange={(e) => setAgentInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void runAgentPreview(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="vp-btn vp-btn-xs"
                  disabled={agentTesting}
                  onClick={() => void runAgentPreview(false)}
                >
                  <Icon name="play" size={12} />
                  <span>{agentTesting ? "思考中…" : "本地试跑"}</span>
                </button>
                <button
                  type="button"
                  className="vp-btn vp-btn-xs vp-btn-primary"
                  disabled={agentTesting || !hasToken}
                  onClick={() => void runAgentPreview(true)}
                  title="调用 Agent 整理后直接发送到微信"
                >
                  <Icon name="send" size={12} />
                  <span>整理并发送微信</span>
                </button>
              </div>

              {agentLogs.length === 0 ? (
                <div className="vp-wxlink-empty-inline">
                  暂无 Agent 问答记录。在微信发 <code>/todo</code> 或 <code>? 今天有哪些待办</code>，或点击上方「本地试跑」即可查看整理结果。
                </div>
              ) : (
                <div className="vp-wxlink-agent-logs">
                  {agentLogs.map((log) => (
                    <div key={log.id} className="vp-wxlink-agent-log">
                      <div className="vp-wxlink-agent-log-head">
                        <span className="vp-wxlink-agent-q">问：{log.question}</span>
                        <span className="vp-meta">
                          {log.backendLabel} · {(log.durationMs / 1000).toFixed(1)}s
                        </span>
                      </div>
                      <pre className="vp-wxlink-agent-a">{log.reply}</pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "inbox" && (
            <div className="vp-wxlink-tab-body">
              <div className="vp-wxlink-subhead">
                <span>今日记录：{inboxPreview.path}</span>
                {inboxPreview.exists && (
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() => void openFile(inboxPreview.path)}
                  >
                    打开笔记
                  </button>
                )}
              </div>
              {inboxPreview.exists ? (
                <pre className="vp-wxlink-preview">{inboxPreview.content.slice(-3000)}</pre>
              ) : (
                <div className="vp-wxlink-empty-inline">
                  今日暂未产生微信对话记录（收到或发送消息后自动生成）。
                </div>
              )}

              {recentDailyNotes.length > 0 && (
                <>
                  <div className="vp-wxlink-subhead">最近对话笔记</div>
                  <div className="vp-wxlink-file-list">
                    {recentDailyNotes.map((f) => (
                      <button
                        key={f.path}
                        type="button"
                        className="vp-wxlink-file-row"
                        onClick={() => void openFile(f.path)}
                      >
                        <Icon name="calendar" size={13} className="vp-accent-icon" />
                        <span className="vp-wxlink-file-name">{f.basename}</span>
                        <span className="vp-meta">{formatDate(new Date(f.stat.mtime))}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {activeTab === "articles" && (
            <div className="vp-wxlink-tab-body">
              <div className="vp-wxlink-subhead">
                <span>公众号 / 网页抓取文章：{s.articleFolder}/</span>
                <div className="vp-wxlink-subhead-actions">
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs vp-btn-primary"
                    onClick={() => plugin.openArticleExtractorModal()}
                  >
                    <Icon name="file-down" size={12} />
                    <span>提取文章链接</span>
                  </button>
                  <span className="vp-meta">{recentArticles.length} 篇</span>
                </div>
              </div>
              {recentArticles.length === 0 ? (
                <div className="vp-wxlink-empty-inline">
                  暂无抓取文章。点击上方“提取文章链接”直接抓取公众号 / X / 网页，或从微信向机器人发送文章链接自动转存为图文 Markdown。
                </div>
              ) : (
                <div className="vp-wxlink-file-list">
                  {recentArticles.map((f) => {
                    const rel = f.path.slice(s.articleFolder.length + 1);
                    const account = rel.includes("/") ? rel.split("/")[0] : "";
                    return (
                      <button
                        key={f.path}
                        type="button"
                        className="vp-wxlink-file-row"
                        onClick={() => void openFile(f.path)}
                      >
                        <Icon name="file-text" size={13} className="vp-accent-icon" />
                        <span className="vp-wxlink-file-name">{f.basename}</span>
                        {account && <span className="vp-badge">{account}</span>}
                        <span className="vp-meta">{formatDate(new Date(f.stat.mtime))}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "notes" && (
            <div className="vp-wxlink-tab-body">
              <div className="vp-wxlink-subhead">
                <span>
                  独立笔记（首行 <code>{s.singleNoteMarker}</code>）：{s.singleNoteFolder}/
                </span>
                <span className="vp-meta">{recentSingleNotes.length} 篇</span>
              </div>
              {recentSingleNotes.length === 0 ? (
                <div className="vp-wxlink-empty-inline">
                  暂无独立笔记。在微信发送纯文字消息时第一行写 <code>{s.singleNoteMarker}</code>，下一行起写正文即可单独成篇。
                </div>
              ) : (
                <div className="vp-wxlink-file-list">
                  {recentSingleNotes.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      className="vp-wxlink-file-row"
                      onClick={() => void openFile(f.path)}
                    >
                      <Icon name="sticky-note" size={13} className="vp-accent-icon" />
                      <span className="vp-wxlink-file-name">{f.basename}</span>
                      <span className="vp-meta">{formatDate(new Date(f.stat.mtime))}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "config" && (
            <div className="vp-wxlink-tab-body">
              <div className="vp-wxlink-toggles">
                {(
                  [
                    ["autoImport", "自动保存微信消息、附件与文章"],
                    ["dailyNotes", "写入每日对话记录（YYYY-MM-DD.md）"],
                    ["fetchArticles", "自动抓取消息中的链接为 Markdown 文章"],
                    ["groupArticlesByAccount", "公众号文章按账号分目录存放"],
                    ["autoTranslateImages", "英文文章入库后自动 AI 翻译并回传精读图到微信"],
                    ["autoReply", "入库后自动在微信回复确认回执"],
                    ["notifyOnMessage", "收到新消息时弹出系统通知"],
                    ["deleteOutboxAfterSend", "发件箱发送成功后自动删除原文件"],
                  ] as [
                    | "autoImport"
                    | "dailyNotes"
                    | "fetchArticles"
                    | "groupArticlesByAccount"
                    | "autoTranslateImages"
                    | "autoReply"
                    | "notifyOnMessage"
                    | "deleteOutboxAfterSend",
                    string,
                  ][]
                ).map(([key, label]) => (
                  <label key={key} className="vp-wxlink-toggle-row">
                    <input
                      type="checkbox"
                      checked={Boolean(s[key])}
                      onChange={() => void toggleBoolSetting(key)}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              <div className="vp-wxlink-paths-card">
                <div className="vp-wxlink-subhead">目录与 Agent 协同路径</div>
                <div className="vp-wxlink-path-row">
                  <span>收件箱 / 对话：</span>
                  <code>{s.inboxFolder}/</code>
                </div>
                <div className="vp-wxlink-path-row">
                  <span>独立笔记（{s.singleNoteMarker}）：</span>
                  <code>{s.singleNoteFolder}/</code>
                </div>
                <div className="vp-wxlink-path-row">
                  <span>文章笔记：</span>
                  <code>{s.articleFolder}/</code>
                </div>
                <div className="vp-wxlink-path-row">
                  <span>媒体附件（图片/语音WAV/视频）：</span>
                  <code>{s.attachmentFolder}/</code>
                </div>
                <div className="vp-wxlink-path-row">
                  <span>发件箱（Outbox）：</span>
                  <code>{s.outboxFolder}/</code>
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() => void copyText(`${s.outboxFolder}/`, "发件箱路径")}
                  >
                    复制
                  </button>
                </div>
                <div className="vp-wxlink-path-row">
                  <span>Agent 协议文件：</span>
                  <code>{s.inboxFolder}/Agent.md</code>
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() => void copyText(`${s.inboxFolder}/Agent.md`, "Agent 指引路径")}
                  >
                    复制
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export class WXLinkView extends ItemView {
  private root: Root | null = null;
  private refreshSignal = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_WXLINK;
  }

  getDisplayText(): string {
    return "WXLink 微信通道";
  }

  getIcon(): string {
    return "message-circle";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.render();
  }

  render(): void {
    this.refreshSignal++;
    this.root?.render(<WXLinkApp plugin={this.plugin} refreshSignal={this.refreshSignal} />);
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}
