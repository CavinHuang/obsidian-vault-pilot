import { uiAction } from "../utils/uiAction";
import { ItemView, Notice, TFile, WorkspaceLeaf } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import {
  ScatteredSecretFile,
  SECRET_CATEGORY_META,
  SECRET_CATEGORY_ORDER,
  SecretCategory,
  VaultCredentialEntry,
} from "../core/SecretVaultService";
import { Icon } from "./components/Icon";

export const VIEW_TYPE_SECRET_VAULT = "vault-pilot-secret-vault";

const AUTO_REMASK_MS = 15000;

function basenameNoExt(path: string): string {
  const parts = path.split("/");
  return (parts[parts.length - 1] || path).replace(/\.md$/i, "");
}

const SecretVaultApp: React.FC<{ plugin: VaultPilotPlugin; refreshSignal: number }> = ({
  plugin,
  refreshSignal,
}) => {
  const [entries, setEntries] = useState<VaultCredentialEntry[]>([]);
  const [scatteredFiles, setScatteredFiles] = useState<ScatteredSecretFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [activeCategory, setActiveCategory] = useState<"all" | SecretCategory>("all");
  const [search, setSearch] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);

  // Add credential form state
  const [formCategory, setFormCategory] = useState<SecretCategory>("api-key");
  const [formService, setFormService] = useState("");
  const [formAccount, setFormAccount] = useState("");
  const [formSecret, setFormSecret] = useState("");
  const [formShowSecret, setFormShowSecret] = useState(false);
  const [formExtraUrl, setFormExtraUrl] = useState("");
  const [formNotes, setFormNotes] = useState("");

  // Reveal & copy transient states (auto-remasks after 15s)
  const [revealedMap, setRevealedMap] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copiedRegex, setCopiedRegex] = useState(false);

  const revealTimersRef = useRef<Map<string, number>>(new Map());
  const copyTimerRef = useRef<number | null>(null);
  const regexTimerRef = useRef<number | null>(null);

  const vaultFolder = plugin.secretVaultService.getVaultFolder();
  const ignorePattern = plugin.secretVaultService.getRemotelySaveIgnorePattern();

  const clearAllRevealTimers = useCallback(() => {
    for (const timerId of revealTimersRef.current.values()) {
      window.clearTimeout(timerId);
    }
    revealTimersRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      clearAllRevealTimers();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (regexTimerRef.current !== null) window.clearTimeout(regexTimerRef.current);
    };
  }, [clearAllRevealTimers]);

  const mountedRef = useRef(false);
  const loadRequestRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const loadAll = useCallback(async () => {
    const request = ++loadRequestRef.current;
    setLoading(true);
    try {
      const [creds, scattered] = await Promise.all([
        plugin.secretVaultService.scanVaultCredentials(),
        plugin.secretVaultService.scanScatteredFiles(),
      ]);
      // 外部刷新与写入后刷新可交错，旧扫描不得覆盖当前凭证列表。
      if (!mountedRef.current || request !== loadRequestRef.current) return;
      setEntries(creds);
      setScatteredFiles(scattered);
    } catch {
      if (mountedRef.current && request === loadRequestRef.current) new Notice("加载凭证保险箱失败，请重试");
    } finally {
      if (mountedRef.current && request === loadRequestRef.current) setLoading(false);
    }
  }, [plugin.secretVaultService]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  const categoryCounts = useMemo(() => {
    const map: Record<SecretCategory, number> = {
      "api-key": 0,
      account: 0,
      "2fa": 0,
      "server-db": 0,
      other: 0,
    };
    for (const e of entries) {
      map[e.category] = (map[e.category] ?? 0) + 1;
    }
    return map;
  }, [entries]);

  const filteredEntries = useMemo(() => {
    let list = entries;
    if (activeCategory !== "all") {
      list = list.filter((e) => e.category === activeCategory);
    }
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((e) =>
      `${e.service} ${e.account ?? ""} ${e.notes ?? ""} ${e.sourcePath} ${e.extraUrl ?? ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [entries, activeCategory, search]);

  const toggleReveal = (id: string) => {
    const existingTimer = revealTimersRef.current.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      revealTimersRef.current.delete(id);
    }

    setRevealedMap((prev) => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        next[id] = true;
        const timerId = window.setTimeout(() => {
          setRevealedMap((cur) => {
            if (!cur[id]) return cur;
            const updated = { ...cur };
            delete updated[id];
            return updated;
          });
          revealTimersRef.current.delete(id);
        }, AUTO_REMASK_MS);
        revealTimersRef.current.set(id, timerId);
      }
      return next;
    });
  };

  const copyValue = uiAction(async (key: string, value: string, noticeMsg: string) => {
    if (!value) return;
    await navigator.clipboard.writeText(value);
    if (!mountedRef.current) return;
    new Notice(noticeMsg);
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
      copyTimerRef.current = null;
    }, 1800);
  }, "操作失败，请重试并确认更改已保存");

  const copyIgnoreRegex = uiAction(async () => {
    await navigator.clipboard.writeText(ignorePattern);
    if (!mountedRef.current) return;
    new Notice(`已复制忽略正则：${ignorePattern}`);
    setCopiedRegex(true);
    if (regexTimerRef.current !== null) window.clearTimeout(regexTimerRef.current);
    regexTimerRef.current = window.setTimeout(() => {
      setCopiedRegex(false);
      regexTimerRef.current = null;
    }, 2000);
  }, "操作失败，请重试并确认更改已保存");

  const openFileAtLine = uiAction(async (path: string, line?: number) => {
    const f = plugin.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) {
      new Notice(`未找到文件：${path}`);
      return;
    }
    const leaf = plugin.app.workspace.getLeaf(false);
    await leaf.openFile(
      f,
      typeof line === "number" && line > 0
        ? { eState: { line: Math.max(0, line - 1) } }
        : undefined
    );
  }, "操作失败，请重试并确认更改已保存");

  const handleMoveScattered = uiAction(async (path: string) => {
    setBusyAction(`move:${path}`);
    try {
      const moved = await plugin.secretVaultService.moveFileToSecretVault(path);
      if (moved) {
        new Notice(`已安全移入凭证保险箱：${moved}`);
        await loadAll();
        plugin.refreshOpenViews();
      }
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  }, "操作失败，请重试并确认更改已保存");

  const handleMoveAllScattered = uiAction(async () => {
    if (scatteredFiles.length === 0) return;
    setBusyAction("move-all");
    try {
      let movedCount = 0;
      for (const f of scatteredFiles) {
        const res = await plugin.secretVaultService.moveFileToSecretVault(f.path);
        if (res) movedCount += 1;
      }
      new Notice(`已批量将 ${movedCount} 个敏感笔记移入 ${vaultFolder}/`);
      await loadAll();
      plugin.refreshOpenViews();
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  }, "操作失败，请重试并确认更改已保存");

  const handleConsolidate = uiAction(async (sourcePaths?: string[], actionId: string = "consolidate-all") => {
    setBusyAction(actionId);
    try {
      const res = await plugin.secretVaultService.consolidateToStructuredFiles(sourcePaths);
      if (res.entriesImported === 0) {
        new Notice("未发现需要整理的新散落凭证条目");
      } else {
        new Notice(
          `已按类型整理 ${res.entriesImported} 条凭证至 ${res.filesWritten.length} 个结构化清单（原件已备份 ${res.backedUpSources} 份）`
        );
      }
      await loadAll();
      plugin.refreshOpenViews();
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  }, "操作失败，请重试并确认更改已保存");

  const resetAddForm = () => {
    setFormService(""); setFormAccount(""); setFormSecret("");
    setFormShowSecret(false); setFormExtraUrl(""); setFormNotes("");
  };
  const formDraftRef = useRef({ formService, formAccount, formSecret, formExtraUrl, formNotes });
  useEffect(() => {
    formDraftRef.current = { formService, formAccount, formSecret, formExtraUrl, formNotes };
  }, [formService, formAccount, formSecret, formExtraUrl, formNotes]);

  const handleSaveNewCredential = uiAction(async (e: React.FormEvent) => {
    e.preventDefault();
    const service = formService.trim();
    const secret = formSecret.trim();
    if (!service || !secret) {
      new Notice("请填写服务名称与密钥/密码");
      return;
    }
    setBusyAction("add");
    try {
      const file = await plugin.secretVaultService.addCredentialEntry({
        category: formCategory,
        service,
        account: formAccount.trim() || undefined,
        secret,
        extraUrl: formExtraUrl.trim() || undefined,
        notes: formNotes.trim() || undefined,
      });
      new Notice(`已安全保存至 ${file.path}`);
      if (!mountedRef.current) return;
      setFormService((current) => current === formService ? "" : current);
      setFormAccount((current) => current === formAccount ? "" : current);
      setFormSecret((current) => current === formSecret ? "" : current);
      setFormExtraUrl((current) => current === formExtraUrl ? "" : current);
      setFormNotes((current) => current === formNotes ? "" : current);
      setFormShowSecret(false);
      const current = formDraftRef.current;
      if (current.formService === formService && current.formAccount === formAccount &&
          current.formSecret === formSecret && current.formExtraUrl === formExtraUrl && current.formNotes === formNotes) {
        setShowAddForm(false);
      }
      await loadAll();
      plugin.refreshOpenViews();
    } finally {
      if (mountedRef.current) setBusyAction(null);
    }
  }, "操作失败，请重试并确认更改已保存");

  const hasUnstructuredEntries = useMemo(
    () => entries.some((e) => !e.managed),
    [entries]
  );

  return (
    <div
      className={`vp-root vp-vault-view vp-width-${
        plugin.settings.workbenchWidth || "fluid"
      }`}
    >
      {/* 1. Top Security Hero Bar (V2.0 Crisp Double-Shell) */}
      <section className="vp-shell vp-vault-header">
        <div className="vp-shell-header">
          <div className="vp-shell-icon">
            <Icon name="shield-check" size={16} />
          </div>
          <div className="vp-shell-title-wrap">
            <h2 className="vp-shell-title">本地凭证保险箱</h2>
            <div className="vp-vault-header-badges">
              <span className="vp-vault-shield-pill">
                <Icon name="lock" size={11} />
                <span>100% 纯本地 · 严禁传给 AI</span>
              </span>
              <span className="vp-vault-folder-pill">
                <Icon name="folder" size={11} />
                <span>{vaultFolder}/</span>
              </span>
              <span className="vp-badge vp-num">{entries.length} 条凭证</span>
            </div>
          </div>

          <div className="vp-shell-right vp-vault-header-actions">
            <button
              type="button"
              className="vp-btn vp-btn-sm vp-btn-primary"
              onClick={() => setShowAddForm((v) => !v)}
            >
              <Icon name={showAddForm ? "x" : "plus"} size={13} />
              <span>{showAddForm ? "收起表单" : "新增凭证"}</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              disabled={busyAction !== null}
              onClick={() => handleConsolidate(undefined, "consolidate-all")}
              title="将保险箱内散乱文本按类别整理为结构化 Markdown 清单，原文件自动备份至 原始备份/"
            >
              <Icon
                name={busyAction === "consolidate-all" ? "loader-2" : "layers"}
                size={13}
                className={busyAction === "consolidate-all" ? "vp-spin" : ""}
              />
              <span>
                {hasUnstructuredEntries ? "整理非结构化凭证" : "按类型整理结构化清单"}
              </span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              disabled={loading || busyAction !== null}
              onClick={() => void loadAll()}
              title="重新扫描本地保险箱"
            >
              <Icon
                name="refresh-cw"
                size={13}
                className={loading ? "vp-spin" : ""}
              />
              <span>刷新</span>
            </button>
          </div>
        </div>

        {/* Remotely Save Anti-Cloud-Sync Strip */}
        <div className="vp-inner-card vp-vault-sync-bar">
          <div className="vp-vault-sync-left">
            <Icon name="cloud-off" size={14} className="vp-muted-icon" />
            <span className="vp-meta">
              防云同步建议：将此正则填入 Remotely Save 忽略规则，避免凭证同步至公共云盘
            </span>
            <code className="vp-vault-regex-pill">{ignorePattern}</code>
          </div>
          <button
            type="button"
            className="vp-btn vp-btn-xs"
            onClick={copyIgnoreRegex}
          >
            <Icon name={copiedRegex ? "check" : "copy"} size={12} />
            <span>{copiedRegex ? "已复制正则" : "复制忽略正则"}</span>
          </button>
        </div>
      </section>

      {/* 2. Scattered Credentials Collector Banner */}
      {scatteredFiles.length > 0 && (
        <section className="vp-shell vp-vault-scattered">
          <div className="vp-shell-header">
            <div className="vp-shell-icon is-focus">
              <Icon name="alert-triangle" size={15} />
            </div>
            <div className="vp-shell-title-wrap">
              <h3 className="vp-shell-title">
                发现 <span className="vp-num">{scatteredFiles.length}</span> 个散落在保险箱外的含凭证笔记
              </h3>
              <span className="vp-shell-desc">
                移入 {vaultFolder}/ 后将自动隔离于 AI 与健康分扣分，操作均可撤销
              </span>
            </div>
            <div className="vp-shell-right vp-vault-scattered-batch">
              <button
                type="button"
                className="vp-btn vp-btn-xs vp-btn-primary"
                disabled={busyAction !== null}
                onClick={handleMoveAllScattered}
              >
                <Icon name="arrow-right" size={12} />
                <span>一键全部移入保险箱</span>
              </button>
              <button
                type="button"
                className="vp-btn vp-btn-xs"
                disabled={busyAction !== null}
                onClick={() =>
                  handleConsolidate(
                    scatteredFiles.map((f) => f.path),
                    "consolidate-scattered"
                  )
                }
              >
                <Icon name="layers" size={12} />
                <span>全部整理进结构化清单</span>
              </button>
            </div>
          </div>

          <div className="vp-inner-card vp-vault-scattered-list">
            {scatteredFiles.map((sf) => (
              <div key={sf.path} className="vp-vault-scattered-row">
                <div className="vp-vault-scattered-info">
                  <a
                    className="vp-row-title"
                    onClick={() => void openFileAtLine(sf.path)}
                    title={sf.path}
                  >
                    {sf.path}
                  </a>
                  <span className="vp-badge vp-badge-warn vp-num">
                    {sf.findingCount} 处凭证
                  </span>
                  {sf.kinds.slice(0, 3).map((k) => (
                    <span key={k} className="vp-badge">
                      {k}
                    </span>
                  ))}
                </div>
                <div className="vp-vault-scattered-actions">
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs vp-btn-primary"
                    disabled={busyAction !== null}
                    onClick={() => void handleMoveScattered(sf.path)}
                  >
                    <Icon name="arrow-right" size={11} />
                    <span>整篇移入保险箱</span>
                  </button>
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    disabled={busyAction !== null}
                    onClick={() => void handleConsolidate([sf.path], `consolidate:${sf.path}`)}
                  >
                    <Icon name="layers" size={11} />
                    <span>整理进结构化清单</span>
                  </button>
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() => void openFileAtLine(sf.path)}
                  >
                    <Icon name="external-link" size={11} />
                    <span>打开</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. Inline Collapsible New Credential Form */}
      {showAddForm && (
        <form className="vp-shell vp-vault-form" onSubmit={handleSaveNewCredential}>
          <div className="vp-shell-header">
            <div className="vp-shell-icon">
              <Icon name="plus" size={15} />
            </div>
            <div className="vp-shell-title-wrap">
              <h3 className="vp-shell-title">新增凭证条目</h3>
              <span className="vp-shell-desc">
                将写入本地表格：{vaultFolder}/{SECRET_CATEGORY_META[formCategory].fileName}
              </span>
            </div>
            <div className="vp-shell-right">
              <button
                type="button"
                className="vp-icon-btn"
                onClick={() => setShowAddForm(false)}
                title="关闭表单"
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          </div>

          <div className="vp-inner-card vp-stack-lg">
            <div className="vp-vault-form-cats">
            {SECRET_CATEGORY_ORDER.map((cat) => {
              const meta = SECRET_CATEGORY_META[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  className={`vp-filter-pill ${formCategory === cat ? "is-active" : ""}`}
                  onClick={() => setFormCategory(cat)}
                >
                  <Icon name={meta.icon} size={12} />
                  <span>{meta.label}</span>
                </button>
              );
            })}
          </div>

          <div className="vp-vault-form-grid">
            <div className="vp-field">
              <label className="vp-field-label">服务 / 平台名称 *</label>
              <input
                type="text"
                className="vp-input"
                placeholder="例如：DeepSeek API / GitHub / 生产库"
                value={formService}
                onChange={(e) => setFormService(e.target.value)}
                required
              />
            </div>

            <div className="vp-field">
              <label className="vp-field-label">账号 / 邮箱（可选）</label>
              <input
                type="text"
                className="vp-input"
                placeholder="例如：name@example.com 或用户名"
                value={formAccount}
                onChange={(e) => setFormAccount(e.target.value)}
              />
            </div>

            <div className="vp-field">
              <label className="vp-field-label">密钥 / 密码 *</label>
              <div className="vp-vault-input-secret">
                <input
                  type={formShowSecret ? "text" : "password"}
                  className="vp-input"
                  placeholder="粘贴 API Key、密码或连接串"
                  value={formSecret}
                  onChange={(e) => setFormSecret(e.target.value)}
                  autoComplete="off"
                  required
                />
                <button
                  type="button"
                  className="vp-icon-btn"
                  onClick={() => setFormShowSecret((v) => !v)}
                  title={formShowSecret ? "隐藏明文" : "显示明文"}
                >
                  <Icon name={formShowSecret ? "eye-off" : "eye"} size={14} />
                </button>
              </div>
            </div>

            <div className="vp-field">
              <label className="vp-field-label">2FA / 登录链接（可选）</label>
              <input
                type="text"
                className="vp-input"
                placeholder="例如：https://... 或 otpauth://..."
                value={formExtraUrl}
                onChange={(e) => setFormExtraUrl(e.target.value)}
              />
            </div>

            <div className="vp-field vp-vault-field-full">
              <label className="vp-field-label">备注（可选）</label>
              <input
                type="text"
                className="vp-input"
                placeholder="用途说明、过期时间或项目归属（不会传给 AI）"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
              />
            </div>
          </div>

          <div className="vp-vault-form-actions">
            <button
              type="submit"
              className="vp-btn vp-btn-sm vp-btn-primary"
              disabled={busyAction === "add" || !formService.trim() || !formSecret.trim()}
            >
              <Icon name="shield-check" size={13} />
              <span>{busyAction === "add" ? "保存中…" : "安全保存至对应分类文件"}</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              onClick={() => {
                resetAddForm();
                setShowAddForm(false);
              }}
            >
              取消
            </button>
          </div>
          </div>
        </form>
      )}

      {/* 4. Category Filter Ribbon + Search Bar */}
      <section className="vp-vault-toolbar">
        <div className="vp-filter-row">
          <button
            type="button"
            className={`vp-filter-pill ${activeCategory === "all" ? "is-active" : ""}`}
            onClick={() => setActiveCategory("all")}
          >
            <span>全部</span>
            <span className="vp-filter-count vp-num">{entries.length}</span>
          </button>
          {SECRET_CATEGORY_ORDER.map((cat) => {
            const meta = SECRET_CATEGORY_META[cat];
            return (
              <button
                key={cat}
                type="button"
                className={`vp-filter-pill ${activeCategory === cat ? "is-active" : ""}`}
                onClick={() =>
                  setActiveCategory((prev) => (prev === cat ? "all" : cat))
                }
              >
                <Icon name={meta.icon} size={12} />
                <span>{meta.label}</span>
                <span className="vp-filter-count vp-num">{categoryCounts[cat]}</span>
              </button>
            );
          })}
        </div>

        <div className="vp-search-box vp-vault-search">
          <Icon name="search" size={13} className="vp-muted-icon" />
          <input
            type="text"
            className="vp-search-input"
            placeholder="搜索服务名、账号、备注或源文件…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button
              type="button"
              className="vp-icon-btn"
              onClick={() => setSearch("")}
              title="清除搜索"
            >
              <Icon name="x" size={12} />
            </button>
          )}
        </div>
      </section>

      {/* 5. Responsive Credential Cards Grid */}
      {loading && entries.length === 0 ? (
        <div className="vp-shell">
          <div className="vp-inner-card vp-vault-empty">
            <Icon name="loader-2" size={20} className="vp-spin vp-title-icon" />
            <span>正在本地扫描 {vaultFolder}/ 中的凭证…</span>
          </div>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="vp-shell">
          <div className="vp-inner-card vp-vault-empty">
            <Icon name="shield-check" size={26} className="vp-muted-icon" />
            <div className="vp-vault-empty-title">
              {entries.length === 0
                ? "保险箱暂无凭证条目"
                : "当前筛选条件下未找到匹配凭证"}
            </div>
            <div className="vp-meta">
              {entries.length === 0
                ? "点击上方「新增凭证」录入首条记录，或将上方检测到的散落敏感文件一键收纳进来"
                : "尝试切换分类或清空搜索关键词"}
            </div>
            <div className="vp-vault-empty-actions">
              {entries.length === 0 ? (
                <button
                  type="button"
                  className="vp-btn vp-btn-sm vp-btn-primary"
                  onClick={() => setShowAddForm(true)}
                >
                  <Icon name="plus" size={13} />
                  <span>新增凭证</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="vp-btn vp-btn-sm"
                  onClick={() => {
                    setActiveCategory("all");
                    setSearch("");
                  }}
                >
                  重置筛选
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="vp-vault-grid">
          {filteredEntries.map((entry) => {
            const meta = SECRET_CATEGORY_META[entry.category] ?? SECRET_CATEGORY_META.other;
            const isRevealed = Boolean(revealedMap[entry.id]);
            const secretCopyId = `${entry.id}:secret`;
            const accountCopyId = `${entry.id}:account`;
            const urlCopyId = `${entry.id}:url`;

            return (
              <article key={entry.id} className="vp-inner-card vp-vault-card">
                <div className="vp-vault-card-head">
                  <div className="vp-vault-card-title-wrap">
                    <span className="vp-vault-cat-badge">
                      <Icon name={meta.icon} size={11} />
                      <span>{meta.label}</span>
                    </span>
                    <div className="vp-vault-service" title={entry.service}>
                      {entry.service}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="vp-vault-source-link"
                    onClick={() => void openFileAtLine(entry.sourcePath, entry.line)}
                    title={`打开 ${entry.sourcePath} 第 ${entry.line} 行`}
                  >
                    <Icon name="file-text" size={11} />
                    <span className="vp-num">
                      {basenameNoExt(entry.sourcePath)} : L{entry.line}
                    </span>
                  </button>
                </div>

                {/* Account Row */}
                {entry.account && (
                  <div className="vp-vault-field-row">
                    <span className="vp-vault-field-lbl">账号</span>
                    <code className="vp-vault-field-val" title={entry.account}>
                      {entry.account}
                    </code>
                    <button
                      type="button"
                      className="vp-vault-micro-btn"
                      onClick={() =>
                        void copyValue(accountCopyId, entry.account!, "已复制账号")
                      }
                      title="复制账号"
                    >
                      <Icon name={copiedKey === accountCopyId ? "check" : "copy"} size={12} />
                      <span>{copiedKey === accountCopyId ? "已复制" : "复制"}</span>
                    </button>
                  </div>
                )}

                {/* Masked / Revealed Secret Well */}
                <div className={`vp-vault-secret-well ${isRevealed ? "is-revealed" : ""}`}>
                  <span className="vp-vault-field-lbl">密钥</span>
                  <code className="vp-vault-secret-code">
                    {isRevealed ? entry.secret : "••••••••••••"}
                  </code>
                  <div className="vp-vault-secret-actions">
                    <button
                      type="button"
                      className="vp-vault-micro-btn"
                      onClick={() => toggleReveal(entry.id)}
                      title={isRevealed ? "立即隐藏" : "显示明文（15 秒后自动重新遮罩）"}
                    >
                      <Icon name={isRevealed ? "eye-off" : "eye"} size={12} />
                    </button>
                    <button
                      type="button"
                      className="vp-vault-micro-btn is-primary"
                      onClick={() =>
                        void copyValue(
                          secretCopyId,
                          entry.secret,
                          "已复制密钥（请勿粘贴至公共聊天）"
                        )
                      }
                      title="复制密钥"
                    >
                      <Icon name={copiedKey === secretCopyId ? "check" : "copy"} size={12} />
                      <span>{copiedKey === secretCopyId ? "已复制" : "复制密钥"}</span>
                    </button>
                  </div>
                </div>

                {/* Optional 2FA / URL Row */}
                {entry.extraUrl && (
                  <div className="vp-vault-field-row">
                    <span className="vp-vault-field-lbl">2FA</span>
                    <code className="vp-vault-field-val" title={entry.extraUrl}>
                      {entry.extraUrl}
                    </code>
                    <div className="vp-inline-flex">
                      <button
                        type="button"
                        className="vp-vault-micro-btn"
                        onClick={() =>
                          void copyValue(urlCopyId, entry.extraUrl!, "已复制 2FA / 链接")
                        }
                        title="复制链接"
                      >
                        <Icon name={copiedKey === urlCopyId ? "check" : "copy"} size={12} />
                      </button>
                      {/^https?:\/\//i.test(entry.extraUrl) && (
                        <a
                          className="vp-vault-micro-btn"
                          href={entry.extraUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="在浏览器打开链接"
                        >
                          <Icon name="external-link" size={12} />
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {/* Optional Notes / Unmanaged Indicator */}
                {(entry.notes || !entry.managed) && (
                  <div className="vp-vault-card-foot">
                    <span className="vp-vault-card-notes">
                      {entry.notes || "来自非结构化笔记，可点击顶部「按类型整理」归入标准表格"}
                    </span>
                    {!entry.managed && <span className="vp-badge">待整理</span>}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

export class SecretVaultView extends ItemView {
  private root: Root | null = null;
  private refreshSignal = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_SECRET_VAULT;
  }

  getDisplayText(): string {
    return "VaultPilot 本地凭证保险箱";
  }

  getIcon(): string {
    return "key-round";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.render();
  }

  render(): void {
    this.refreshSignal++;
    this.root?.render(
      <SecretVaultApp plugin={this.plugin} refreshSignal={this.refreshSignal} />
    );
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}
