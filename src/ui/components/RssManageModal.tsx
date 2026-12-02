import { uiAction } from "../../utils/uiAction";
import { Modal, Notice } from "obsidian";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../../main";
import {
  CURATED_DIRECT_CHINESE_FEEDS,
  CURATED_WECHAT_AND_PODCAST_PRESETS,
  CuratedFeedEntry,
} from "../../core/RssCatalog";
import { exportOpml, parseOpml } from "../../core/RssParser";
import {
  CuratedCatalogSource,
  DiscoveredFeedCandidate,
  getCanonicalFeedIdentity,
  isWechatFeedUrl,
  WechatCatalogAccount,
} from "../../core/RssService";
import { RssColumnSlot, RssFeedConfig, RssGroupConfig, RssGroupStyle } from "../../settings/types";
import { Icon } from "./Icon";

interface ManageModalBodyProps {
  plugin: VaultPilotPlugin;
  onClose: () => void;
}

type ModalTab = "feeds" | "discover" | "config-file" | "opml";
type DiscoverFilter = "zh-direct" | "wechat" | "wechat-catalog" | "podcast-zh" | "cloud-all";

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function isValidFeedUrl(url: string): boolean {
  return /^(?:https?:\/\/|qiaomu:\/\/source\/)/i.test(url.trim());
}

const ManageModalBody: React.FC<ManageModalBodyProps> = ({ plugin, onClose }) => {
  const initialSnap = plugin.rssService.getSnapshot();
  const [groups, setGroups] = useState<RssGroupConfig[]>(() =>
    initialSnap.groups.map((g) => ({
      ...g,
      feeds: g.feeds.map((f) => ({ ...f })),
    }))
  );
  const [selectedGroupId, setSelectedGroupId] = useState<string>(
    () => initialSnap.groups[0]?.id || ""
  );
  const [tab, setTab] = useState<ModalTab>("feeds");
  const [saving, setSaving] = useState(false);

  // Add feed / smart sniffer state
  const [newFeedUrl, setNewFeedUrl] = useState("");
  const [newFeedTitle, setNewFeedTitle] = useState("");
  const [testingUrl, setTestingUrl] = useState<string | null>(null);
  const [discoveredCandidates, setDiscoveredCandidates] = useState<DiscoveredFeedCandidate[]>([]);
  const [testResult, setTestResult] = useState<{
    url: string;
    ok: boolean;
    message: string;
  } | null>(null);

  // Discover catalog state
  const [discoverFilter, setDiscoverFilter] = useState<DiscoverFilter>("zh-direct");
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discoverLimit, setDiscoverLimit] = useState(60);
  const [cloudSources, setCloudSources] = useState<CuratedCatalogSource[]>([]);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [wechatCatalog, setWechatCatalog] = useState<WechatCatalogAccount[]>([]);
  const [loadingWechatCatalog, setLoadingWechatCatalog] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const opmlInputRef = useRef<HTMLInputElement | null>(null);

  const selectedGroup = groups.find((g) => g.id === selectedGroupId) || groups[0] || null;

  const updateGroup = (groupId: string, updater: (g: RssGroupConfig) => RssGroupConfig) => {
    setGroups((prev) => prev.map((g) => (g.id === groupId ? updater(g) : g)));
  };

  const handleAddGroup = () => {
    const newId = uid("grp");
    const newGrp: RssGroupConfig = {
      id: newId,
      name: `新分组 ${groups.length + 1}`,
      column: "center",
      style: "list",
      collapseAfter: plugin.settings.rss.defaultCollapseAfter,
      limit: plugin.settings.rss.defaultLimit,
      cacheMinutes: plugin.settings.rss.defaultCacheMinutes,
      feeds: [],
    };
    setGroups((prev) => [...prev, newGrp]);
    setSelectedGroupId(newId);
  };

  const handleDeleteGroup = (groupId: string) => {
    if (groups.length <= 1) {
      new Notice("至少保留一个分组");
      return;
    }
    const next = groups.filter((g) => g.id !== groupId);
    setGroups(next);
    if (selectedGroupId === groupId) {
      setSelectedGroupId(next[0]?.id || "");
    }
  };

  const addFeedToSelectedGroup = (url: string, title?: string): boolean => {
    if (!selectedGroup) return false;
    const clean = url.trim();
    if (!clean || !isValidFeedUrl(clean)) {
      new Notice("URL 需以 http://、https:// 或 qiaomu://source/ 开头");
      return false;
    }
    const canon = getCanonicalFeedIdentity(clean);
    if (selectedGroup.feeds.some((f) => getCanonicalFeedIdentity(f.url) === canon)) {
      new Notice("目标分组已存在该订阅源");
      return false;
    }
    const normTitle = (title || "").trim().toLowerCase();
    if (
      isWechatFeedUrl(clean) &&
      normTitle &&
      selectedGroup.feeds.some(
        (f) => isWechatFeedUrl(f.url) && (f.title || "").trim().toLowerCase() === normTitle
      )
    ) {
      new Notice(`目标分组已包含同名公众号「${title?.trim()}」`);
      return false;
    }
    const newFeed: RssFeedConfig = {
      id: uid("feed"),
      url: clean,
      title: title?.trim() || undefined,
      enabled: true,
    };
    updateGroup(selectedGroup.id, (g) => ({
      ...g,
      feeds: [...g.feeds, newFeed],
    }));
    return true;
  };

  const mountedRef = useRef(false);
  const testRequestRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const handleAddFeed = () => {
    if (!selectedGroup) return;
    const url = newFeedUrl.trim();
    if (!url) {
      new Notice("请输入网站域名或订阅源 URL");
      return;
    }
    if (addFeedToSelectedGroup(url, newFeedTitle)) {
      setNewFeedUrl("");
      setNewFeedTitle("");
      setDiscoveredCandidates([]);
    }
  };

  const handleSniffOrTestFeed = uiAction(async (rawInput: string) => {
    const request = ++testRequestRef.current;
    const clean = rawInput.trim();
    if (!clean) return;
    setTestingUrl(clean);
    setTestResult(null);
    setDiscoveredCandidates([]);

    try {
      const candidates = await plugin.rssService.discoverFeedsFromUrl(clean);
      if (!mountedRef.current || request !== testRequestRef.current) return;
      setTestingUrl(null);
      if (candidates.length === 1) {
        const hit = candidates[0];
        setNewFeedUrl((current) => current.trim() === clean ? hit.url : current);
        if (!newFeedTitle.trim() && hit.title) {
          setNewFeedTitle((current) => current.trim() ? current : hit.title || "");
        }
        setTestResult({
          url: hit.url,
          ok: true,
          message: `嗅探成功：${hit.title || hit.url}（解析到 ${hit.itemCount ?? 0} 条）`,
        });
      } else {
        setDiscoveredCandidates(candidates);
        setTestResult({
          url: clean,
          ok: true,
          message: `发现 ${candidates.length} 个可用订阅源，请点击下方候选源填入`,
        });
      }
    } catch (err) {
      if (!mountedRef.current || request !== testRequestRef.current) return;
      setTestingUrl(null);
      setTestResult({
        url: clean,
        ok: false,
        message: `嗅探/测试失败：${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }, "操作失败，请重试并确认更改已保存");

  const handleTestExistingFeed = uiAction(async (url: string) => {
    const request = ++testRequestRef.current;
    const clean = url.trim();
    if (!clean) return;
    setTestingUrl(clean);
    setTestResult(null);
    let res;
    try {
      res = await plugin.rssService.testFeedUrl(clean);
    } catch (err) {
      if (!mountedRef.current || request !== testRequestRef.current) return;
      setTestingUrl(null);
      throw err;
    }
    if (!mountedRef.current || request !== testRequestRef.current) return;
    setTestingUrl(null);
    if (res.ok) {
      setTestResult({
        url: clean,
        ok: true,
        message: `连接成功：${res.title || clean}（解析到 ${res.itemCount ?? 0} 条）`,
      });
    } else {
      setTestResult({
        url: clean,
        ok: false,
        message: `连接失败：${res.error || "未知错误"}`,
      });
    }
  }, "操作失败，请重试并确认更改已保存");

  const handleLoadCloudCatalog = uiAction(async (force: boolean = false) => {
    if (loadingCloud) return;
    setLoadingCloud(true);
    setCloudError(null);
    try {
      const items = await plugin.rssService.fetchCuratedSourcesCatalog(force);
      if (mountedRef.current) setCloudSources(items);
    } catch (err) {
      if (mountedRef.current) setCloudError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setLoadingCloud(false);
    }
  }, "操作失败，请重试并确认更改已保存");

  const handleLoadWechatCatalog = uiAction(async (force: boolean = false) => {
    if (loadingWechatCatalog) return;
    setLoadingWechatCatalog(true);
    setCloudError(null);
    try {
      const items = await plugin.rssService.fetchWechatCatalog(force);
      if (mountedRef.current) setWechatCatalog(items);
    } catch (err) {
      if (mountedRef.current) setCloudError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setLoadingWechatCatalog(false);
    }
  }, "操作失败，请重试并确认更改已保存");

  const handleSelectDiscoverFilter = (next: DiscoverFilter) => {
    setDiscoverFilter(next);
    setDiscoverLimit(60);
    if (next === "cloud-all" && cloudSources.length === 0 && !loadingCloud) {
      void handleLoadCloudCatalog(false);
    } else if (next === "wechat-catalog" && wechatCatalog.length === 0 && !loadingWechatCatalog) {
      void handleLoadWechatCatalog(false);
    }
  };

  const visibleDiscoverResult = useMemo(() => {
    const q = discoverQuery.trim().toLowerCase();
    let list: Array<CuratedFeedEntry & { badge: string }> = [];

    if (discoverFilter === "zh-direct") {
      list = CURATED_DIRECT_CHINESE_FEEDS.map((s) => ({
        ...s,
        badge: s.category === "zh-media" ? "中文媒体" : "直连博客",
      }));
    } else if (discoverFilter === "wechat") {
      list = CURATED_WECHAT_AND_PODCAST_PRESETS.filter((s) => s.category === "wechat").map((s) => ({
        ...s,
        badge: "精选精读",
      }));
    } else if (discoverFilter === "wechat-catalog") {
      list = wechatCatalog.map((a) => ({
        id: `wc_${a.id}`,
        title: a.name,
        url: a.feedUrl,
        category: "wechat",
        desc: "Wechat2RSS 直连订阅 · 原文标准 XML",
        badge: "公众号",
      }));
    } else if (discoverFilter === "podcast-zh") {
      list = CURATED_WECHAT_AND_PODCAST_PRESETS.filter((s) => s.category === "podcast-zh").map(
        (s) => ({
          ...s,
          badge: "中文播客精读",
        })
      );
    } else {
      list = cloudSources.map((s) => ({
        id: s.id,
        title: s.name,
        url: `qiaomu://source/${s.id}`,
        category: s.isPodcast ? "podcast-zh" : s.isWechat ? "wechat" : "global-ai",
        desc: `${s.category}${s.siteUrl ? ` · ${s.siteUrl}` : ""}`,
        badge: s.isWechat ? "公众号" : s.isPodcast ? "播客" : s.isChinese ? "中文" : "海外",
      }));
    }

    const filtered = !q
      ? list
      : list.filter((it) =>
          `${it.title} ${it.desc} ${it.url} ${it.badge}`.toLowerCase().includes(q)
        );
    return {
      items: filtered.slice(0, discoverLimit),
      total: filtered.length,
    };
  }, [discoverFilter, discoverQuery, discoverLimit, cloudSources, wechatCatalog]);

  const targetGroupCanonSet = useMemo(() => {
    const set = new Set<string>();
    for (const f of selectedGroup?.feeds || []) {
      set.add(getCanonicalFeedIdentity(f.url));
    }
    return set;
  }, [selectedGroup]);

  const targetGroupWechatNameSet = useMemo(() => {
    const set = new Set<string>();
    for (const f of selectedGroup?.feeds || []) {
      if (isWechatFeedUrl(f.url) && f.title?.trim()) {
        set.add(f.title.trim().toLowerCase());
      }
    }
    return set;
  }, [selectedGroup]);

  const handleSaveAndRefresh = uiAction(async () => {
    setSaving(true);
    try {
      await plugin.rssService.saveGroups(groups, true);
      new Notice("已保存 RSS 订阅配置");
      onClose();
      void plugin.rssService.refreshOutdated(false).catch(() => new Notice("订阅已保存，但刷新失败，请稍后重试"));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  }, "操作失败，请重试并确认更改已保存");

  const handleImportOpml = uiAction(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (!mountedRef.current) return;
      const imported = parseOpml(text);
      if (imported.length === 0) {
        new Notice("OPML 中未发现有效订阅源");
        return;
      }

      setGroups((prev) => {
        const merged = prev.map((g) => ({ ...g, feeds: [...g.feeds] }));
        for (const imp of imported) {
          const existing = merged.find(
            (g) => g.name.toLowerCase() === imp.name.toLowerCase()
          );
          if (existing) {
            const seenUrls = new Set(existing.feeds.map((f) => f.url));
            for (const f of imp.feeds) {
              if (!seenUrls.has(f.url)) existing.feeds.push(f);
            }
          } else {
            merged.push(imp);
          }
        }
        return merged;
      });
      setTab("feeds");
      new Notice(`已导入 ${imported.length} 个分组，点击「保存并应用」生效`);
    } catch (err) {
      new Notice(err instanceof Error ? `OPML 解析失败：${err.message}` : "OPML 解析失败");
    } finally {
      e.target.value = "";
    }
  }, "操作失败，请重试并确认更改已保存");

  const handleExportOpml = () => {
    const xml = exportOpml(groups);
    const blob = new Blob([xml], { type: "text/xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vault-pilot-feeds.opml";
    a.click();
    URL.revokeObjectURL(url);
    new Notice("已导出 OPML 文件");
  };

  return (
    <div className="vp-rss-manage-root">
      <div className="vp-rss-manage-header">
        <div>
          <h2 className="vp-rss-manage-title">RSS 订阅源与排版管理</h2>
          <p className="vp-rss-manage-sub">
            支持 Glance 多栏排版、网站 URL 自动嗅探及中文精选/公众号/播客一键订阅。
          </p>
        </div>
        <div className="vp-rss-manage-tabs">
          <button
            type="button"
            className={`vp-rss-tab-btn ${tab === "feeds" ? "is-active" : ""}`}
            onClick={() => setTab("feeds")}
          >
            分组与订阅源
          </button>
          <button
            type="button"
            className={`vp-rss-tab-btn ${tab === "discover" ? "is-active" : ""}`}
            onClick={() => setTab("discover")}
          >
            中文精选发现
          </button>
          <button
            type="button"
            className={`vp-rss-tab-btn ${tab === "config-file" ? "is-active" : ""}`}
            onClick={() => setTab("config-file")}
          >
            Vault 配置文件
          </button>
          <button
            type="button"
            className={`vp-rss-tab-btn ${tab === "opml" ? "is-active" : ""}`}
            onClick={() => setTab("opml")}
          >
            OPML 导入导出
          </button>
        </div>
      </div>

      {tab === "feeds" && (
        <div className="vp-rss-manage-grid">
          <div className="vp-rss-manage-sidebar">
            <div className="vp-rss-manage-side-head">
              <span>分组列表 ({groups.length})</span>
              <button type="button" className="vp-rss-micro-text-btn" onClick={handleAddGroup}>
                + 新建分组
              </button>
            </div>
            <div className="vp-rss-group-list">
              {groups.map((g) => (
                <div
                  key={g.id}
                  className={`vp-rss-group-nav-item ${
                    selectedGroup?.id === g.id ? "is-active" : ""
                  }`}
                  onClick={() => setSelectedGroupId(g.id)}
                >
                  <div className="vp-rss-group-nav-name">{g.name}</div>
                  <div className="vp-rss-group-nav-meta">
                    <span>{g.feeds.length} 源</span>
                    <span>·</span>
                    <span>{g.column || "center"}</span>
                    <span>·</span>
                    <span>{g.style}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="vp-rss-manage-detail">
            {selectedGroup ? (
              <>
                <div className="vp-rss-form-row">
                  <label className="vp-rss-field">
                    <span>分组名称</span>
                    <input
                      type="text"
                      value={selectedGroup.name}
                      onChange={(e) =>
                        updateGroup(selectedGroup.id, (g) => ({ ...g, name: e.target.value }))
                      }
                    />
                  </label>

                  <label className="vp-rss-field">
                    <span>所在栏位</span>
                    <select
                      value={selectedGroup.column || "center"}
                      onChange={(e) =>
                        updateGroup(selectedGroup.id, (g) => ({
                          ...g,
                          column: e.target.value as RssColumnSlot,
                        }))
                      }
                    >
                      <option value="left">左窄栏 (left)</option>
                      <option value="center">中主栏 (center)</option>
                      <option value="right">右窄栏 (right)</option>
                    </select>
                  </label>

                  <label className="vp-rss-field">
                    <span>展示样式</span>
                    <select
                      value={selectedGroup.style}
                      onChange={(e) =>
                        updateGroup(selectedGroup.id, (g) => ({
                          ...g,
                          style: e.target.value as RssGroupStyle,
                        }))
                      }
                    >
                      <option value="list">紧凑列表 (list)</option>
                      <option value="detailed-list">图文详单 (detailed-list)</option>
                      <option value="cards">横滑卡片 (cards)</option>
                    </select>
                  </label>

                  <label className="vp-rss-field vp-rss-field-sm">
                    <span>折叠阈值</span>
                    <input
                      type="number"
                      min={-1}
                      max={50}
                      value={selectedGroup.collapseAfter}
                      title="-1 表示不折叠"
                      onChange={(e) =>
                        updateGroup(selectedGroup.id, (g) => ({
                          ...g,
                          collapseAfter: Math.max(-1, parseInt(e.target.value, 10) || 5),
                        }))
                      }
                    />
                  </label>

                  <label className="vp-rss-field vp-rss-field-sm">
                    <span>条数上限</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={selectedGroup.limit}
                      onChange={(e) =>
                        updateGroup(selectedGroup.id, (g) => ({
                          ...g,
                          limit: Math.max(1, parseInt(e.target.value, 10) || 15),
                        }))
                      }
                    />
                  </label>

                  <label className="vp-rss-field vp-rss-field-sm">
                    <span>缓存(分)</span>
                    <input
                      type="number"
                      min={5}
                      max={1440}
                      value={selectedGroup.cacheMinutes}
                      onChange={(e) =>
                        updateGroup(selectedGroup.id, (g) => ({
                          ...g,
                          cacheMinutes: Math.max(5, parseInt(e.target.value, 10) || 120),
                        }))
                      }
                    />
                  </label>

                  <button
                    type="button"
                    className="vp-rss-danger-btn"
                    title="删除分组"
                    onClick={() => handleDeleteGroup(selectedGroup.id)}
                  >
                    <Icon name="trash-2" size={14} />
                  </button>
                </div>

                <div className="vp-rss-add-feed-box">
                  <input
                    type="text"
                    className="vp-rss-add-url"
                    placeholder="输入网站域名或 RSS 链接（自动嗅探，如 sspai.com）"
                    value={newFeedUrl}
                    onChange={(e) => setNewFeedUrl(e.target.value)}
                  />
                  <input
                    type="text"
                    className="vp-rss-add-title"
                    placeholder="显示名称（可选）"
                    value={newFeedTitle}
                    onChange={(e) => setNewFeedTitle(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={testingUrl !== null || !newFeedUrl.trim()}
                    onClick={() => void handleSniffOrTestFeed(newFeedUrl)}
                  >
                    {testingUrl === newFeedUrl.trim() ? "嗅探中…" : "嗅探 / 测试"}
                  </button>
                  <button type="button" className="mod-cta" onClick={() => void handleAddFeed()}>
                    添加订阅
                  </button>
                </div>

                {testResult && (
                  <div className={`vp-rss-test-banner ${testResult.ok ? "is-ok" : "is-err"}`}>
                    {testResult.message}
                  </div>
                )}

                {discoveredCandidates.length > 1 && (
                  <div className="vp-rss-discovered-list">
                    {discoveredCandidates.map((c) => (
                      <button
                        key={c.url}
                        type="button"
                        className="vp-rss-discovered-chip"
                        onClick={() => {
                          setNewFeedUrl(c.url);
                          setNewFeedTitle(c.title);
                        }}
                      >
                        <strong>{c.title}</strong>
                        <span>{c.url}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="vp-rss-feed-table">
                  {selectedGroup.feeds.length === 0 ? (
                    <div className="vp-rss-group-empty">该分组暂无订阅源，请在上方添加或前往「中文精选发现」</div>
                  ) : (
                    selectedGroup.feeds.map((feed) => (
                      <div key={feed.id} className="vp-rss-feed-row">
                        <input
                          type="checkbox"
                          checked={feed.enabled !== false}
                          title="启用/停用"
                          onChange={(e) =>
                            updateGroup(selectedGroup.id, (g) => ({
                              ...g,
                              feeds: g.feeds.map((f) =>
                                f.id === feed.id ? { ...f, enabled: e.target.checked } : f
                              ),
                            }))
                          }
                        />
                        <div className="vp-rss-feed-row-info">
                          <input
                            type="text"
                            className="vp-rss-feed-title-input"
                            placeholder="自动使用源标题"
                            value={feed.title || ""}
                            onChange={(e) =>
                              updateGroup(selectedGroup.id, (g) => ({
                                ...g,
                                feeds: g.feeds.map((f) =>
                                  f.id === feed.id ? { ...f, title: e.target.value } : f
                                ),
                              }))
                            }
                          />
                          <div className="vp-rss-feed-url-text">{feed.url}</div>
                        </div>
                        <input
                          type="number"
                          className="vp-rss-feed-limit-input"
                          min={0}
                          max={50}
                          placeholder="限条"
                          title="单源条数上限（留空或 0 不限制）"
                          value={feed.limit || ""}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10);
                            updateGroup(selectedGroup.id, (g) => ({
                              ...g,
                              feeds: g.feeds.map((f) =>
                                f.id === feed.id
                                  ? { ...f, limit: Number.isFinite(val) && val > 0 ? val : undefined }
                                  : f
                              ),
                            }));
                          }}
                        />
                        <button
                          type="button"
                          className="vp-rss-icon-btn"
                          title="测试源连通性"
                          disabled={testingUrl !== null}
                          onClick={() => void handleTestExistingFeed(feed.url)}
                        >
                          <Icon name="activity" size={13} />
                        </button>
                        <button
                          type="button"
                          className="vp-rss-icon-btn"
                          title="移除订阅"
                          onClick={() =>
                            updateGroup(selectedGroup.id, (g) => ({
                              ...g,
                              feeds: g.feeds.filter((f) => f.id !== feed.id),
                            }))
                          }
                        >
                          <Icon name="x" size={13} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            ) : (
              <div className="vp-rss-group-empty">请先新建一个分组</div>
            )}
          </div>
        </div>
      )}

      {tab === "discover" && (
        <div className="vp-rss-discover-pane">
          <div className="vp-rss-discover-toolbar">
            <label className="vp-rss-discover-target">
              <span>添加到分组</span>
              <select
                value={selectedGroup?.id || ""}
                onChange={(e) => setSelectedGroupId(e.target.value)}
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}（{g.feeds.length} 源）
                  </option>
                ))}
              </select>
            </label>

            <input
              type="text"
              className="vp-rss-discover-search"
              placeholder="筛选中文博客 / 公众号 / 播客 / 域名…"
              value={discoverQuery}
              onChange={(e) => {
                setDiscoverQuery(e.target.value);
                setDiscoverLimit(60);
              }}
            />

            <button
              type="button"
              disabled={loadingCloud}
              onClick={() => {
                setDiscoverFilter("cloud-all");
                void handleLoadCloudCatalog(true);
              }}
            >
              {loadingCloud
                ? "加载目录中…"
                : cloudSources.length > 0
                ? `刷新云端目录 (${cloudSources.length})`
                : "加载云端全量 195 源"}
            </button>
          </div>

          <div className="vp-rss-discover-pills">
            <button
              type="button"
              className={`vp-rss-tab-btn ${discoverFilter === "zh-direct" ? "is-active" : ""}`}
              onClick={() => handleSelectDiscoverFilter("zh-direct")}
            >
              中文直连 RSS ({CURATED_DIRECT_CHINESE_FEEDS.length})
            </button>
            <button
              type="button"
              className={`vp-rss-tab-btn ${discoverFilter === "wechat" ? "is-active" : ""}`}
              onClick={() => handleSelectDiscoverFilter("wechat")}
            >
              精选公众号 (精读)
            </button>
            <button
              type="button"
              className={`vp-rss-tab-btn ${discoverFilter === "wechat-catalog" ? "is-active" : ""}`}
              onClick={() => handleSelectDiscoverFilter("wechat-catalog")}
            >
              公众号全库{wechatCatalog.length > 0 ? ` (${wechatCatalog.length})` : " (377)"}
            </button>
            <button
              type="button"
              className={`vp-rss-tab-btn ${discoverFilter === "podcast-zh" ? "is-active" : ""}`}
              onClick={() => handleSelectDiscoverFilter("podcast-zh")}
            >
              中文播客精读
            </button>
            <button
              type="button"
              className={`vp-rss-tab-btn ${discoverFilter === "cloud-all" ? "is-active" : ""}`}
              onClick={() => handleSelectDiscoverFilter("cloud-all")}
            >
              云端全量目录{cloudSources.length > 0 ? ` (${cloudSources.length})` : ""}
            </button>
          </div>

          {cloudError && <div className="vp-rss-test-banner is-err">{cloudError}</div>}

          <div className="vp-rss-discover-grid">
            {visibleDiscoverResult.items.length === 0 ? (
              <div className="vp-rss-group-empty">
                {discoverFilter === "cloud-all" && loadingCloud
                  ? "正在拉取云端 195 个精选源…"
                  : discoverFilter === "wechat-catalog" && loadingWechatCatalog
                  ? "正在拉取 377 个公众号目录…"
                  : "未找到匹配的订阅源"}
              </div>
            ) : (
              visibleDiscoverResult.items.map((entry) => {
                const alreadyAdded =
                  targetGroupCanonSet.has(getCanonicalFeedIdentity(entry.url)) ||
                  (isWechatFeedUrl(entry.url) &&
                    targetGroupWechatNameSet.has(entry.title.trim().toLowerCase()));
                return (
                  <div key={`${entry.id}-${entry.url}`} className="vp-rss-discover-card">
                    <div className="vp-rss-discover-card-body">
                      <div className="vp-rss-discover-card-head">
                        <strong>{entry.title}</strong>
                        <span className="vp-rss-discover-badge">{entry.badge}</span>
                      </div>
                      <div className="vp-rss-discover-card-desc">{entry.desc}</div>
                      <div className="vp-rss-discover-card-url">{entry.url}</div>
                    </div>
                    <button
                      type="button"
                      className={alreadyAdded ? "" : "mod-cta"}
                      disabled={alreadyAdded}
                      onClick={() => {
                        if (addFeedToSelectedGroup(entry.url, entry.title)) {
                          new Notice(`已加入「${selectedGroup?.name}」，点击「保存并应用」生效`);
                        }
                      }}
                    >
                      {alreadyAdded ? "✓ 已在分组中" : "+ 添加"}
                    </button>
                  </div>
                );
              })
            )}
          </div>
          {visibleDiscoverResult.total > visibleDiscoverResult.items.length && (
            <div className="vp-rss-pane-actions" style={{ justifyContent: "center", marginTop: "6px" }}>
              <button
                type="button"
                onClick={() => setDiscoverLimit((n) => n + 80)}
              >
                显示更多（已展示 {visibleDiscoverResult.items.length} / {visibleDiscoverResult.total} 条）
              </button>
            </div>
          )}
        </div>
      )}

      {tab === "config-file" && (
        <div className="vp-rss-manage-pane">
          <p className="vp-rss-pane-desc">
            支持像 Glance 一样通过库内 Markdown / YAML 文件声明订阅源，便于 Git 同步与批量编辑。
            当前配置文件路径：<code>{plugin.settings.rss.configFilePath}</code>
            （当前配置源：
            <strong>
              {initialSnap.configSource === "vault-file" ? "Vault 配置文件" : "插件内置设置"}
            </strong>
            ）
          </p>
          {initialSnap.configError && (
            <div className="vp-rss-test-banner is-err">{initialSnap.configError}</div>
          )}
          <div className="vp-rss-pane-actions">
            <button
              type="button"
              className="mod-cta"
              onClick={uiAction(async () => {
                await plugin.rssService.createOrOpenConfigFile(false);
                onClose();
              }, "操作失败，请重试并确认更改已保存")}
            >
              创建 / 打开配置文件
            </button>
            <button
              type="button"
              onClick={uiAction(async () => {
                await plugin.rssService.createOrOpenConfigFile(true);
                onClose();
              }, "操作失败，请重试并确认更改已保存")}
            >
              将当前订阅写入配置文件
            </button>
            <button
              type="button"
              onClick={uiAction(async () => {
                const ok = await plugin.rssService.reloadGroupsFromVaultFile(true);
                if (ok) {
                  const snap = plugin.rssService.getSnapshot();
                  setGroups(snap.groups);
                  new Notice("已从 Vault 配置文件重新加载");
                }
              }, "操作失败，请重试并确认更改已保存")}
            >
              从配置文件重新加载
            </button>
          </div>
          <pre className="vp-rss-yaml-sample">{`\`\`\`yaml
groups:
  - name: 中文深度 · 公众号
    column: left         # left | center | right
    style: list          # list | detailed-list | cards
    collapse-after: 6
    limit: 20
    cache: 90m
    feeds:
      - url: qiaomu://source/wechat-latepost
        title: 晚点LatePost
      - url: https://www.ruanyifeng.com/blog/atom.xml
        title: 阮一峰的网络日志
\`\`\``}</pre>
        </div>
      )}

      {tab === "opml" && (
        <div className="vp-rss-manage-pane">
          <p className="vp-rss-pane-desc">
            可从 Follow / Inoreader / Feedly / NetNewsWire 导出的 <code>.opml</code> 或{" "}
            <code>.xml</code> 文件一键合并分组与订阅源，也可将当前订阅导出备份。
          </p>
          <input
            ref={opmlInputRef}
            type="file"
            accept=".opml,.xml"
            style={{ display: "none" }}
            onChange={(e) => void handleImportOpml(e)}
          />
          <div className="vp-rss-pane-actions">
            <button
              type="button"
              className="mod-cta"
              onClick={() => opmlInputRef.current?.click()}
            >
              选择 OPML 文件导入
            </button>
            <button type="button" onClick={handleExportOpml}>
              导出当前订阅为 OPML
            </button>
          </div>
        </div>
      )}

      <footer className="vp-rss-manage-footer">
        <button type="button" onClick={onClose}>
          取消
        </button>
        <button
          type="button"
          className="mod-cta"
          disabled={saving}
          onClick={() => void handleSaveAndRefresh()}
        >
          {saving ? "保存中…" : "保存并应用"}
        </button>
      </footer>
    </div>
  );
};

export class RssManageModal extends Modal {
  private root: Root | null = null;

  constructor(private plugin: VaultPilotPlugin) {
    super(plugin.app);
  }

  onOpen(): void {
    this.modalEl.addClass("vp-rss-manage-modal");
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.root.render(<ManageModalBody plugin={this.plugin} onClose={() => this.close()} />);
  }

  onClose(): void {
    this.root?.unmount();
    this.root = null;
    this.contentEl.empty();
  }
}
