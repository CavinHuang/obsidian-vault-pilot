import { uiAction } from "../../utils/uiAction";
import { Notice, TFile } from "obsidian";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type VaultPilotPlugin from "../../main";
import { AuditReport } from "../../governance/AuditEngine";
import { FilingSuggestion } from "../../ai/FilingAdvisor";
import { InvalidFileItem } from "../../ai/InvalidFileScanner";
import { FolderRole } from "../../settings/types";
import { formatRelativeDate } from "../../utils/dates";
import { Icon } from "./Icon";

export type GovernanceTabId =
  | "inbox"
  | "duplicates"
  | "invalid"
  | "security"
  | "metadata"
  | "structure"
  | "graph";

type InboxFilterId = "all" | "root" | "unnamed" | "empty";
type DupFilterId = "all" | "exact-content" | "same-name";
type InvalidFilterId = "all" | "delete" | "archive" | "empty" | "fragment";
type StructureFilterId = "all" | "stale" | "active";
type GraphSubTabId = "broken" | "orphans" | "attachments";

interface GovernancePanelProps {
  plugin: VaultPilotPlugin;
  initialTab: GovernanceTabId;
  tabSignal?: number;
  refreshSignal: number;
}

const ROLE_OPTIONS: { value: FolderRole; label: string }[] = [
  { value: "inbox", label: "收件箱 (inbox)" },
  { value: "daily", label: "日常任务 (daily)" },
  { value: "content", label: "内容产线 (content)" },
  { value: "work", label: "工作项目 (work)" },
  { value: "knowledge", label: "知识沉淀 (knowledge)" },
  { value: "assets", label: "附件资产 (assets)" },
  { value: "archive", label: "归档区 (archive)" },
];

const SCHEMA_FIELDS = ["title", "area", "status", "created", "updated", "tags"];

const GAUGE_RADIUS = 34;
const GAUGE_CIRCUMFERENCE = 2 * Math.PI * GAUGE_RADIUS;

function formatBytesCompact(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

function pruneSelectionMap(
  prev: Record<string, boolean>,
  validPaths: Set<string>
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(prev)) {
    if (v && validPaths.has(k)) next[k] = true;
  }
  return next;
}

function formatConfidencePct(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return raw <= 1 ? Math.round(raw * 100) : Math.round(raw);
}

export const GovernancePanel: React.FC<GovernancePanelProps> = ({
  plugin,
  initialTab,
  tabSignal = 0,
  refreshSignal,
}) => {
  const [tab, setTab] = useState<GovernanceTabId>(initialTab);
  const [report, setReport] = useState<AuditReport | null>(() => plugin.lastAuditReport);
  const [scanning, setScanning] = useState(!plugin.lastAuditReport);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [customTargets, setCustomTargets] = useState<Record<string, string>>({});
  const scanningRef = useRef(false);
  const mountedRef = useRef(false);

  // Tab 1: Inbox filters, multi-select & AI Filing Advisor inline map
  const [inboxFilter, setInboxFilter] = useState<InboxFilterId>("all");
  const [inboxQuery, setInboxQuery] = useState("");
  const [selectedInbox, setSelectedInbox] = useState<Record<string, boolean>>({});
  const [filingAdviceMap, setFilingAdviceMap] = useState<Record<string, FilingSuggestion>>({});
  const [filingProgress, setFilingProgress] = useState<{ done: number; total: number } | null>(null);

  // Tab 2: Duplicates filters & per-group kept file selection
  const [dupFilter, setDupFilter] = useState<DupFilterId>("all");
  const [dupQuery, setDupQuery] = useState("");
  const [keptByGroup, setKeptByGroup] = useState<Record<string, string>>({});

  // Tab 3: AI Invalid Files scanner state & multi-select
  const [invalidItems, setInvalidItems] = useState<InvalidFileItem[]>([]);
  const [invalidScanned, setInvalidScanned] = useState(false);
  const [invalidScanning, setInvalidScanning] = useState(false);
  const [invalidProgress, setInvalidProgress] = useState<{
    stage: string;
    done: number;
    total: number;
  } | null>(null);
  const [invalidFilter, setInvalidFilter] = useState<InvalidFilterId>("all");
  const [invalidQuery, setInvalidQuery] = useState("");
  const [selectedInvalid, setSelectedInvalid] = useState<Record<string, boolean>>({});

  // Tab 4: Metadata filters & multi-select
  const [metaFolder, setMetaFolder] = useState("all");
  const [metaQuery, setMetaQuery] = useState("");
  const [selectedMeta, setSelectedMeta] = useState<Record<string, boolean>>({});
  const [metaProgress, setMetaProgress] = useState<{ done: number; total: number } | null>(null);

  // Tab 5: Structure filters
  const [structFilter, setStructFilter] = useState<StructureFilterId>("all");
  const [structQuery, setStructQuery] = useState("");

  // Tab 6: Graph sub-tabs, filters & attachment multi-select
  const [graphSubTab, setGraphSubTab] = useState<GraphSubTabId>("broken");
  const [brokenQuery, setBrokenQuery] = useState("");
  const [orphanFolder, setOrphanFolder] = useState("all");
  const [orphanQuery, setOrphanQuery] = useState("");
  const [selectedAttachments, setSelectedAttachments] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, tabSignal]);

  const disposedRef = useRef(false);
  useEffect(() => {
    disposedRef.current = false;
    return () => { disposedRef.current = true; };
  }, []);

  const runScan = useCallback(async (clearSelections = false) => {
    if (scanningRef.current) return;
    scanningRef.current = true;
    setScanning(true);
    try {
      const res = await plugin.runVaultAuditAndUpdateStatus();
      if (disposedRef.current) return;
      setReport(res);
      if (clearSelections) {
        setSelectedInbox({});
        setSelectedMeta({});
        setSelectedAttachments({});
      } else {
        const validInbox = new Set(res.inboxIssues.map((i) => i.path));
        const validMeta = new Set(res.missingFrontmatterFiles.map((f) => f.path));
        const validAtt = new Set(res.unusedAttachments.map((a) => a.path));
        setSelectedInbox((prev) => pruneSelectionMap(prev, validInbox));
        setSelectedMeta((prev) => pruneSelectionMap(prev, validMeta));
        setSelectedAttachments((prev) => pruneSelectionMap(prev, validAtt));
      }
    } catch {
      if (!disposedRef.current) new Notice("扫描知识库失败，请重试");
    } finally {
      scanningRef.current = false;
      if (!disposedRef.current) setScanning(false);
    }
  }, [plugin]);

  // Run ONE fresh scan on mount; never re-trigger scan on refreshSignal (prevents
  // runVaultAuditAndUpdateStatus -> refreshWorkbenchOnly -> refreshSignal infinite loop
  // that was constantly resetting multi-select checkbox state!).
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      void runScan(false);
    } else if (plugin.lastAuditReport && !scanningRef.current) {
      setReport(plugin.lastAuditReport);
    }
  }, [refreshSignal, plugin.lastAuditReport, runScan]);

  const openFile = async (path: string, line?: number) => {
    const file = plugin.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      await plugin.app.workspace
        .getLeaf(false)
        .openFile(file, line !== undefined ? { eState: { line: Math.max(0, line - 1) } } : undefined);
    }
  };

  // Vault folder suggestions for <datalist>
  const vaultFolderSuggestions = useMemo(() => {
    const set = new Set<string>([
      plugin.settings.memoFolder,
      plugin.settings.dailyNoteFolder,
      plugin.settings.workFolder,
      plugin.settings.clipFolder,
      plugin.settings.readingFolder,
      plugin.settings.contentRootFolder,
      plugin.settings.archiveFolder,
      plugin.settings.workbenchFolder,
    ]);
    if (report) {
      for (const dir of report.folderStats) set.add(dir.name);
      for (const item of report.inboxIssues) {
        if (item.suggestedFolder) set.add(item.suggestedFolder);
      }
    }
    return Array.from(set).filter(Boolean).sort();
  }, [report, plugin.settings]);

  // Filtered Inbox
  const filteredInbox = useMemo(() => {
    if (!report) return [];
    const q = inboxQuery.trim().toLowerCase();
    return report.inboxIssues.filter((item) => {
      if (inboxFilter !== "all" && !item.flags.includes(inboxFilter)) return false;
      if (q && !`${item.path} ${item.suggestedFolder}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [report, inboxFilter, inboxQuery]);

  const selectedInboxList = useMemo(
    () => filteredInbox.filter((i) => selectedInbox[i.path]),
    [filteredInbox, selectedInbox]
  );

  const emptyInboxItems = useMemo(
    () => (report ? report.inboxIssues.filter((i) => i.flags.includes("empty")) : []),
    [report]
  );

  // Filtered Duplicates
  const filteredDuplicates = useMemo(() => {
    if (!report) return [];
    const q = dupQuery.trim().toLowerCase();
    return report.duplicates.filter((group) => {
      if (dupFilter !== "all" && group.reason !== dupFilter) return false;
      if (q) {
        const hay = `${group.label} ${group.files.map((f) => f.path).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report, dupFilter, dupQuery]);

  const exactDupGroups = useMemo(
    () => (report ? report.duplicates.filter((g) => g.reason === "exact-content") : []),
    [report]
  );

  const exactDupExtraCount = useMemo(
    () => exactDupGroups.reduce((sum, g) => sum + Math.max(0, g.files.length - 1), 0),
    [exactDupGroups]
  );

  // Filtered AI Invalid Files
  const filteredInvalid = useMemo(() => {
    const q = invalidQuery.trim().toLowerCase();
    return invalidItems.filter((item) => {
      if (invalidFilter === "delete" && item.verdict !== "delete") return false;
      if (invalidFilter === "archive" && item.verdict !== "archive") return false;
      if (
        invalidFilter === "empty" &&
        item.category !== "空白占位" &&
        item.category !== "未命名草稿"
      ) {
        return false;
      }
      if (
        invalidFilter === "fragment" &&
        item.category !== "失败剪藏/碎片" &&
        item.category !== "过期临时文件" &&
        item.category !== "测试残留"
      ) {
        return false;
      }
      if (
        q &&
        !`${item.path} ${item.name} ${item.category} ${item.reason} ${item.excerpt}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [invalidItems, invalidFilter, invalidQuery]);

  const selectedInvalidList = useMemo(
    () => filteredInvalid.filter((i) => Boolean(selectedInvalid[i.path])),
    [filteredInvalid, selectedInvalid]
  );

  // Filtered Metadata missing files
  const metaFolders = useMemo(() => {
    if (!report) return [];
    return Array.from(new Set(report.missingFrontmatterFiles.map((f) => f.folder))).sort();
  }, [report]);

  const filteredMetaFiles = useMemo(() => {
    if (!report) return [];
    const q = metaQuery.trim().toLowerCase();
    return report.missingFrontmatterFiles.filter((f) => {
      if (metaFolder !== "all" && f.folder !== metaFolder) return false;
      if (q && !`${f.path} ${f.folder}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [report, metaFolder, metaQuery]);

  const visibleMetaSlice = useMemo(() => filteredMetaFiles.slice(0, 50), [filteredMetaFiles]);

  const selectedMetaList = useMemo(
    () => visibleMetaSlice.filter((f) => selectedMeta[f.path]),
    [visibleMetaSlice, selectedMeta]
  );

  // Filtered Structure folders
  const filteredFolders = useMemo(() => {
    if (!report) return [];
    const q = structQuery.trim().toLowerCase();
    return report.folderStats.filter((dir) => {
      if (structFilter === "stale" && !(dir.isStale && dir.role !== "archive")) return false;
      if (structFilter === "active" && dir.isStale) return false;
      if (q && !`${dir.name} ${dir.role}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [report, structFilter, structQuery]);

  // Filtered Graph sub-views
  const filteredBrokenLinks = useMemo(() => {
    if (!report) return [];
    const q = brokenQuery.trim().toLowerCase();
    if (!q) return report.brokenLinks;
    return report.brokenLinks.filter((b) =>
      `${b.sourcePath} ${b.target} ${b.suggestedMatch ?? ""}`.toLowerCase().includes(q)
    );
  }, [report, brokenQuery]);

  const orphanFolders = useMemo(() => {
    if (!report) return [];
    return Array.from(new Set((report.orphanFiles ?? []).map((f) => f.folder))).sort();
  }, [report]);

  const filteredOrphans = useMemo(() => {
    if (!report) return [];
    const q = orphanQuery.trim().toLowerCase();
    return (report.orphanFiles ?? []).filter((f) => {
      if (orphanFolder !== "all" && f.folder !== orphanFolder) return false;
      if (q && !`${f.path} ${f.folder}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [report, orphanFolder, orphanQuery]);

  const selectedAttachmentPaths = useMemo(
    () =>
      (report?.unusedAttachments ?? [])
        .filter((a) => selectedAttachments[a.path])
        .map((a) => a.path),
    [report, selectedAttachments]
  );

  // Handlers
  const formatErr = (err: unknown): string =>
    err instanceof Error ? err.message : String(err);

  const handleQuickSafeFix = uiAction(async () => {
    if (!report || busyAction !== null) return;
    setBusyAction("quick-fix");
    try {
      const res = await plugin.auditEngine.runQuickSafeFix(report);
      const parts: string[] = [];
      if (res.trashedEmpty > 0) parts.push(`清理空文件 ${res.trashedEmpty} 个`);
      if (res.archivedDups > 0) parts.push(`归档完全相同副本 ${res.archivedDups} 份`);
      if (res.generatedAgents) parts.push("已生成 AGENTS.md");
      new Notice(
        parts.length > 0 ? `安全快修完成：${parts.join(" · ")}` : "当前无可自动快修的安全项"
      );
      await runScan();
    } catch (err) {
      new Notice(`安全快修失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleExportReport = uiAction(async () => {
    if (!report || busyAction !== null) return;
    setBusyAction("export");
    try {
      const file = await plugin.auditEngine.exportAuditReportMarkdown(report);
      await openFile(file.path);
    } catch (err) {
      new Notice(`导出体检报告失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleScanInvalid = uiAction(async (useAI: boolean) => {
    if (invalidScanning) return;
    setInvalidScanning(true);
    setInvalidProgress({
      stage: useAI ? "正在筛查候选并调用 AI 语义研判…" : "正在本地规则快扫候选无效文件…",
      done: 0,
      total: 0,
    });
    try {
      const raw = useAI
        ? await plugin.invalidFileScanner.scanWithAI((stage, done, total) => {
            setInvalidProgress({ stage, done, total });
          })
        : await plugin.invalidFileScanner.scanCandidates();
      const flagged = raw.filter((item) => item.verdict !== "keep");
      setInvalidItems(flagged);
      setInvalidScanned(true);
      setSelectedInvalid({});
      new Notice(
        flagged.length > 0
          ? `${useAI ? "AI 深度扫描" : "本地快扫"}完成：发现 ${flagged.length} 项待处理无效/碎片文件`
          : `${useAI ? "AI 深度扫描" : "本地快扫"}完成：未发现需要清理的无效文件`
      );
    } catch (err) {
      new Notice(`扫描无效文件失败：${formatErr(err)}`);
    } finally {
      setInvalidScanning(false);
      setInvalidProgress(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const removeInvalidPaths = (paths: string[]) => {
    const removed = new Set(paths);
    setInvalidItems((prev) => prev.filter((item) => !removed.has(item.path)));
    setSelectedInvalid((prev) => {
      const next = { ...prev };
      for (const p of paths) delete next[p];
      return next;
    });
  };

  const handleBatchArchiveInvalid = uiAction(async () => {
    if (selectedInvalidList.length === 0 || busyAction !== null) return;
    const targetFolder = `${plugin.settings.archiveFolder}/无效文件归档`;
    const paths = selectedInvalidList.map((i) => i.path);
    setBusyAction("batch-archive-invalid");
    try {
      await plugin.auditEngine.batchMoveFilesSafely(
        paths.map((path) => ({ path, targetFolder }))
      );
      removeInvalidPaths(paths);
      await runScan(false);
    } catch (err) {
      new Notice(`批量归档无效文件失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleBatchTrashInvalid = uiAction(async () => {
    if (selectedInvalidList.length === 0 || busyAction !== null) return;
    const paths = selectedInvalidList.map((i) => i.path);
    setBusyAction("batch-trash-invalid");
    try {
      await plugin.auditEngine.batchTrashFilesSafely(paths);
      removeInvalidPaths(paths);
      await runScan(false);
    } catch (err) {
      new Notice(`批量删除失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleBatchFilingAdvice = uiAction(async () => {
    if (busyAction !== null) return;
    const pool = selectedInboxList.length > 0 ? selectedInboxList : filteredInbox;
    const mdFiles: TFile[] = [];
    for (const item of pool) {
      if (item.extension !== "md") continue;
      const abs = plugin.app.vault.getAbstractFileByPath(item.path);
      if (abs instanceof TFile) mdFiles.push(abs);
    }
    if (mdFiles.length === 0) {
      new Notice("当前列表没有可供 AI 分析的 Markdown 文件");
      return;
    }
    setBusyAction("batch-filing");
    setFilingProgress({ done: 0, total: mdFiles.length });
    try {
      const suggestions = await plugin.filingAdvisor.suggestBatch(
        mdFiles,
        true,
        (done, total) => setFilingProgress({ done, total })
      );
      setFilingAdviceMap((prev) => {
        const next = { ...prev };
        for (const s of suggestions) next[s.path] = s;
        return next;
      });
      setCustomTargets((prev) => {
        const next = { ...prev };
        for (const s of suggestions) {
          if (!s.blockedBySecretGuard && s.recommendedFolder) {
            next[s.path] = s.recommendedFolder;
          }
        }
        return next;
      });
      const blocked = suggestions.filter((s) => s.blockedBySecretGuard).length;
      new Notice(
        blocked > 0
          ? `已完成 ${suggestions.length} 篇归属建议（其中 ${blocked} 篇由 Secret Guard 保护未发送 AI）`
          : `已完成 ${suggestions.length} 篇文档的 AI 归属建议，可直接核对并批量归位`
      );
    } catch (err) {
      new Notice(`AI 归属建议生成失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
      setFilingProgress(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleBatchMoveInbox = uiAction(async () => {
    const items = selectedInboxList.map((i) => ({
      path: i.path,
      targetFolder: customTargets[i.path] ?? i.suggestedFolder,
    }));
    if (items.length === 0 || busyAction !== null) return;
    setBusyAction("batch-move");
    try {
      await plugin.auditEngine.batchMoveFilesSafely(items);
      await runScan(true);
    } catch (err) {
      new Notice(`批量归位失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleTrashEmptyInbox = uiAction(async () => {
    if (emptyInboxItems.length === 0 || busyAction !== null) return;
    setBusyAction("trash-empty");
    try {
      await plugin.auditEngine.batchTrashFilesSafely(emptyInboxItems.map((i) => i.path));
      await runScan(true);
    } catch (err) {
      new Notice(`清理空文件失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const runSafeAction = async (
    actionKey: string,
    fn: () => Promise<void>,
    errorPrefix: string
  ) => {
    if (busyAction !== null) return;
    setBusyAction(actionKey);
    try {
      await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`${errorPrefix}：${msg}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleBatchFrontmatter = uiAction(async (paths: string[]) => {
    if (paths.length === 0) {
      new Notice("请先在下方勾选需要补全元数据的笔记");
      return;
    }
    if (busyAction !== null) return;
    setBusyAction("batch-fm");
    setMetaProgress({ done: 0, total: paths.length });
    try {
      const res = await plugin.auditEngine.batchInjectFrontmatter(paths, (done, total) => {
        setMetaProgress({ done, total });
      });

      const failedSet = new Set(res.failed);
      setSelectedMeta((prev) => {
        const next = { ...prev };
        for (const p of paths) {
          if (!failedSet.has(p)) delete next[p];
        }
        return next;
      });

      if (res.ok > 0 && res.skipped === 0 && res.failed.length === 0) {
        new Notice(`已批量为 ${res.ok} 篇笔记补全标准 Frontmatter（全部支持撤销）`);
      } else if (res.ok > 0) {
        const tail: string[] = [];
        if (res.skipped > 0) tail.push(`跳过 ${res.skipped} 篇`);
        if (res.failed.length > 0) tail.push(`${res.failed.length} 篇 YAML 异常已保护未改`);
        new Notice(`已为 ${res.ok} 篇笔记补全 Frontmatter（${tail.join(" · ")}）`);
      } else {
        const reason =
          res.failed.length > 0
            ? `${res.failed.length} 篇含损坏 YAML 头部已保护跳过`
            : `已跳过 ${res.skipped} 篇（受保护或已含 Frontmatter）`;
        new Notice(`未修改任何笔记：${reason}`);
      }

      await new Promise((r) => window.setTimeout(r, 120));
      await runScan(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`批量补全元数据失败：${msg}`);
    } finally {
      setBusyAction(null);
      setMetaProgress(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleSingleFrontmatter = uiAction(async (filePath: string) => {
    await runSafeAction(
      `fm:${filePath}`,
      async () => {
        const ok = await plugin.auditEngine.injectStandardFrontmatter(filePath);
        if (ok) {
          new Notice("已补全标准 Frontmatter（支持撤销）");
          setSelectedMeta((prev) => {
            const next = { ...prev };
            delete next[filePath];
            return next;
          });
        } else {
          new Notice("该笔记已含 Frontmatter、受保护或 YAML 头部异常，已安全跳过");
        }
        await new Promise((r) => window.setTimeout(r, 120));
        await runScan(false);
      },
      "补全元数据失败"
    );
  }, "治理操作失败，请重试并确认更改已保存");

  const handleCleanNoisyTag = uiAction(async (tag: string) => {
    await runSafeAction(
      `noisy:${tag}`,
      async () => {
        const cleaned = await plugin.auditEngine.cleanNoisyTagSafely(tag);
        if (cleaned > 0) {
          new Notice(`已从 ${cleaned} 篇笔记中安全清理 #${tag}（支持撤销）`);
        } else {
          new Notice(`未发现可安全清理的 #${tag}（受保护文件已跳过）`);
        }
        await new Promise((r) => window.setTimeout(r, 120));
        await runScan(false);
      },
      `清理 #${tag} 失败`
    );
  }, "治理操作失败，请重试并确认更改已保存");

  const handleRoleChange = uiAction(async (folderName: string, role: FolderRole) => {
    plugin.settings.folderRoles[folderName] = role;
    await plugin.saveSettings();
    new Notice(`已将目录「${folderName}」角色更新为 ${role}`);
    await runScan();
  }, "治理操作失败，请重试并确认更改已保存");

  const handleRefreshCoreMocs = uiAction(async () => {
    if (!report || busyAction !== null) return;
    const targets = report.folderStats.filter(
      (d) =>
        d.mdFiles > 0 &&
        d.role !== "archive" &&
        d.role !== "assets" &&
        d.name !== plugin.settings.archiveFolder
    );
    if (targets.length === 0) return;
    setBusyAction("batch-moc");
    try {
      for (const dir of targets) {
        await plugin.auditEngine.generateFolderMoc(dir.name);
      }
      new Notice(`已刷新 ${targets.length} 个核心目录 MOC 索引`);
    } catch (err) {
      new Notice(`刷新目录 MOC 失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleMoveAllSecretsToVault = uiAction(async () => {
    if (!report || report.secrets.length === 0 || busyAction !== null) return;
    const uniquePaths = Array.from(new Set(report.secrets.map((s) => s.filePath)));
    setBusyAction("move-all-secrets-vault");
    try {
      let moved = 0;
      for (const filePath of uniquePaths) {
        const res = await plugin.secretVaultService.moveFileToSecretVault(filePath);
        if (res) moved++;
      }
      if (moved > 0) {
        new Notice(
          `已将 ${moved} 个含凭证文件安全移入「${plugin.secretVaultService.getVaultFolder()}/」（支持撤销）`
        );
      }
      await runScan(false);
    } catch (err) {
      new Notice(`批量移入凭证保险箱失败：${formatErr(err)}`);
    } finally {
      setBusyAction(null);
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleIgnoreSecretFile = uiAction(async (filePath: string) => {
    if (!plugin.settings.secretIgnorePaths.includes(filePath)) {
      plugin.settings.secretIgnorePaths.push(filePath);
      await plugin.saveSettings();
      new Notice(`已将 ${filePath} 加入敏感巡检白名单`);
      await runScan();
    }
  }, "治理操作失败，请重试并确认更改已保存");

  const handleRestoreSecretFile = uiAction(async (filePath: string) => {
    plugin.settings.secretIgnorePaths = plugin.settings.secretIgnorePaths.filter(
      (p) => p !== filePath
    );
    await plugin.saveSettings();
    new Notice(`已将 ${filePath} 恢复敏感巡检`);
    await runScan();
  }, "治理操作失败，请重试并确认更改已保存");

  const handleDismissNoisyTag = uiAction(async (tag: string) => {
    const lower = tag.toLowerCase();
    plugin.settings.noisyTags = plugin.settings.noisyTags.filter(
      (t) => t.toLowerCase() !== lower
    );
    await plugin.saveSettings();
    new Notice(`已将 #${tag} 移出噪点标签规则`);
    await runScan();
  }, "治理操作失败，请重试并确认更改已保存");

  const undoEntries = plugin.undoJournal.getEntries();
  const agentsAbstract = plugin.app.vault.getAbstractFileByPath("AGENTS.md");
  const agentsFile = agentsAbstract instanceof TFile ? agentsAbstract : null;

  const quickFixCount =
    emptyInboxItems.length + exactDupExtraCount + (agentsFile ? 0 : 1);

  const scoreVal = report ? Math.max(0, Math.min(100, report.healthScore)) : 0;
  const gaugeOffset = GAUGE_CIRCUMFERENCE * (1 - scoreVal / 100);
  const scoreTone = !report
    ? ""
    : report.healthScore >= 85
    ? "is-good"
    : report.healthScore >= 65
    ? "is-warn"
    : "is-danger";

  const secretFileCount = report
    ? new Set(report.secrets.map((s) => s.filePath)).size
    : 0;

  const allInboxSelected =
    filteredInbox.length > 0 && filteredInbox.every((i) => Boolean(selectedInbox[i.path]));
  const allInvalidSelected =
    filteredInvalid.length > 0 && filteredInvalid.every((i) => Boolean(selectedInvalid[i.path]));
  const allMetaSelected =
    visibleMetaSlice.length > 0 && visibleMetaSlice.every((f) => Boolean(selectedMeta[f.path]));
  const allAttachmentsSelected =
    (report?.unusedAttachments.length ?? 0) > 0 &&
    (report?.unusedAttachments ?? []).every((a) => Boolean(selectedAttachments[a.path]));

  const invalidScore = invalidScanned
    ? Math.max(0, 100 - invalidItems.length * 4)
    : null;

  return (
    <div className="vp-stack-lg">
      {/* Shared Vault Folder Datalist for Inbox Custom Move Inputs */}
      <datalist id="vaultpilot-gov-folders">
        {vaultFolderSuggestions.map((folder) => (
          <option key={folder} value={folder} />
        ))}
      </datalist>

      {/* 1. Balanced Top Governance Hero Card (V2 Double-Shell + Academic Indigo) */}
      <section className="vp-shell vp-gov-header">
        <div className="vp-gov-hero-row">
          <div className="vp-gov-score-wrap">
            <div className="vp-score-gauge" aria-label="库健康分">
              <svg className="vp-score-gauge-svg" viewBox="0 0 84 84">
                <circle
                  className="vp-score-gauge-track"
                  cx="42"
                  cy="42"
                  r={GAUGE_RADIUS}
                />
                <circle
                  className={`vp-score-gauge-arc ${scoreTone}`}
                  cx="42"
                  cy="42"
                  r={GAUGE_RADIUS}
                  strokeDasharray={GAUGE_CIRCUMFERENCE}
                  strokeDashoffset={report ? gaugeOffset : GAUGE_CIRCUMFERENCE}
                />
              </svg>
              <div className="vp-score-gauge-center">
                <div className="vp-score-big vp-num">{report ? report.healthScore : "--"}</div>
                <div className="vp-score-label">健康分</div>
              </div>
            </div>

            <div className="vp-gov-head-text">
              <h2 className="vp-gov-title">
                <Icon name="shield-check" size={18} className="vp-title-icon" />
                <span>库治理中心</span>
                {report && (
                  <span
                    className={`vp-badge ${
                      scoreTone === "is-good"
                        ? "vp-badge-accent"
                        : scoreTone === "is-warn"
                        ? "vp-badge-warn"
                        : "vp-badge-danger"
                    }`}
                  >
                    {scoreTone === "is-good"
                      ? "状态良好"
                      : scoreTone === "is-warn"
                      ? "建议整理"
                      : "需立即处理"}
                  </span>
                )}
                {plugin.settings.healthHistory.length > 1 && (
                  <span className="vp-badge vp-num" title="近期健康分趋势">
                    <Icon name="trending-up" size={11} className="vp-accent-icon" />
                    <span>
                      {plugin.settings.healthHistory
                        .slice(-4)
                        .map((h) => h.score)
                        .join(" → ")}
                    </span>
                  </span>
                )}
              </h2>
              <p className="vp-card-hint">
                全链路保链 API + 可撤销回滚日志；敏感凭证 100% 纯本地检测，绝不输出明文。
              </p>
            </div>
          </div>

          <div className="vp-gov-toolbar">
            <button
              type="button"
              className="vp-btn vp-btn-sm vp-btn-primary"
              onClick={uiAction(() => runScan(false), "操作失败，请重试并确认更改已保存")}
              disabled={scanning}
            >
              <Icon name="refresh-cw" size={13} className={scanning ? "vp-spin" : ""} />
              <span>{scanning ? "体检中…" : "重新体检"}</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              onClick={handleQuickSafeFix}
              disabled={!report || quickFixCount === 0 || busyAction !== null}
              title="清理空文件、归档字节完全相同副本并确保根目录 AGENTS.md 存在（全部支持撤销）"
            >
              <Icon name="wand-2" size={13} className="vp-accent-icon" />
              <span>一键安全快修</span>
              {quickFixCount > 0 && (
                <span className="vp-badge vp-badge-accent vp-num">{quickFixCount}</span>
              )}
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              onClick={uiAction(() =>
                plugin.openAICopilot({
                  prompt: "请基于当前库体检报告给出最高优先级的 3 步治理行动方案。",
                  autoSend: true,
                  attachHealth: true,
                }), "操作失败，请重试并确认更改已保存")
              }
              title="结合 6 维体检报告生成优先治理方案"
            >
              <Icon name="sparkles" size={13} className="vp-accent-icon" />
              <span>AI 治理建议</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              onClick={handleExportReport}
              disabled={!report || busyAction !== null}
              title="导出完整 6 维体检报告至 _workbench/"
            >
              <Icon name="file-output" size={13} />
              <span>导出报告</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-sm"
              onClick={() =>
                void runSafeAction(
                  "undo-latest",
                  async () => {
                    if (await plugin.undoJournal.undoLatest()) await runScan();
                  },
                  "撤销上次操作失败"
                )
              }
              disabled={undoEntries.length === 0 || busyAction !== null}
            >
              <Icon name="undo-2" size={13} />
              <span className="vp-num">撤销上次 ({undoEntries.length})</span>
            </button>
          </div>
        </div>

        {/* 4 Recessed Breakdown Metrics */}
        {report && (
          <div className="vp-bento-kpi">
            <button
              type="button"
              className="vp-bento-kpi-tile"
              onClick={() => setTab("metadata")}
            >
              <div className="vp-kpi-head">
                <span className="vp-kpi-label">全库笔记</span>
                <Icon name="file-text" size={13} className="vp-muted-icon" />
              </div>
              <div className="vp-kpi-val vp-num">{report.totalMdFiles}</div>
              <div className="vp-kpi-sub vp-num">
                Frontmatter {Math.round(report.frontmatterRatio * 100)}% 覆盖
              </div>
              <div className="vp-kpi-bar">
                <div
                  className="vp-kpi-bar-fill"
                  style={{ width: `${Math.round(report.frontmatterRatio * 100)}%` }}
                />
              </div>
            </button>

            <button
              type="button"
              className="vp-bento-kpi-tile"
              onClick={() => setTab("inbox")}
            >
              <div className="vp-kpi-head">
                <span className="vp-kpi-label">收件箱与重复</span>
                <Icon name="inbox" size={13} className="vp-muted-icon" />
              </div>
              <div className="vp-kpi-val vp-num">
                {report.inboxIssues.length + report.duplicates.length}
              </div>
              <div className="vp-kpi-sub vp-num">
                根目录 {report.inboxIssues.length} · 重复 {report.duplicates.length} 组
              </div>
              <div className="vp-kpi-bar">
                <div
                  className="vp-kpi-bar-fill"
                  style={{ width: `${report.dimensionScores.inbox}%` }}
                />
              </div>
            </button>

            <button
              type="button"
              className={`vp-bento-kpi-tile ${report.secrets.length > 0 ? "is-danger" : ""}`}
              onClick={() => setTab("security")}
            >
              <div className="vp-kpi-head">
                <span className="vp-kpi-label">敏感凭证巡检</span>
                <Icon
                  name={report.secrets.length > 0 ? "shield-alert" : "lock"}
                  size={13}
                  className={report.secrets.length > 0 ? "vp-accent-icon" : "vp-muted-icon"}
                />
              </div>
              <div className="vp-kpi-val vp-num">{report.secrets.length}</div>
              <div className="vp-kpi-sub">
                {report.secrets.length > 0
                  ? `涉及 ${secretFileCount} 个文件 · 纯本地检测`
                  : "未检出明文密钥 · 100% 本地"}
              </div>
              <div className="vp-kpi-bar">
                <div
                  className={`vp-kpi-bar-fill ${report.secrets.length > 0 ? "is-danger" : ""}`}
                  style={{ width: `${report.dimensionScores.security}%` }}
                />
              </div>
            </button>

            <button
              type="button"
              className="vp-bento-kpi-tile"
              onClick={() => setTab("graph")}
            >
              <div className="vp-kpi-head">
                <span className="vp-kpi-label">知识图谱双链</span>
                <Icon name="git-branch" size={13} className="vp-muted-icon" />
              </div>
              <div className="vp-kpi-val vp-num">
                {Math.round(report.wikiLinkRatio * 100)}
                <span className="vp-unit">%</span>
              </div>
              <div className="vp-kpi-sub vp-num">
                断链 {report.brokenLinks.length} · 孤立 {report.orphanFiles.length} 篇
              </div>
              <div className="vp-kpi-bar">
                <div
                  className="vp-kpi-bar-fill"
                  style={{ width: `${Math.round(report.wikiLinkRatio * 100)}%` }}
                />
              </div>
            </button>
          </div>
        )}
      </section>

      {/* Dedicated Secret Guard Alert Banner (local-only, never prints secret values) */}
      {report && report.secrets.length > 0 && (
        <section className="vp-secret-alert-card">
          <div className="vp-inline-flex">
            <Icon name="shield-alert" size={18} />
            <div>
              <div className="vp-micro-title">
                Secret Guard 发现 {report.secrets.length} 处疑似敏感凭证（分布于 {secretFileCount} 个文件）
              </div>
              <div className="vp-micro-detail">
                100% 纯本地正则扫描，界面仅展示脱敏打码片段，支持一键安全脱敏并可随时撤销。
              </div>
            </div>
          </div>
          <button
            type="button"
            className="vp-btn vp-btn-sm vp-btn-alert"
            onClick={() => setTab("security")}
          >
            <Icon name="lock" size={13} />
            <span>立即定位处理</span>
          </button>
        </section>
      )}

      {/* 2. Compact 6-Dimension Selector Ribbon */}
      {report && (
        <>
          <div className="vp-dim-grid">
            {(
              [
                ["inbox", "inbox", "根目录净化", `${report.inboxIssues.length} 项`, report.dimensionScores.inbox],
                ["duplicates", "copy", "重复雷达", `${report.duplicates.length} 组`, report.dimensionScores.duplicates],
                [
                  "invalid",
                  "file-x-2",
                  "无效文件",
                  invalidScanned ? `${invalidItems.length} 项` : "点击 AI 扫描",
                  invalidScore,
                ],
                ["security", "lock", "安全巡检", `${report.secrets.length} 处`, report.dimensionScores.security],
                [
                  "metadata",
                  "tag",
                  "元数据标签",
                  `${Math.round(report.frontmatterRatio * 100)}% 覆盖`,
                  report.dimensionScores.metadata,
                ],
                ["structure", "folder-tree", "目录架构", `${report.folderStats.length} 目录`, report.dimensionScores.structure],
                ["graph", "git-branch", "图谱链接", `${report.brokenLinks.length} 断链`, report.dimensionScores.graph],
              ] as [GovernanceTabId, string, string, string, number | null][]
            ).map(([id, iconName, title, stat, score]) => (
              <button
                key={id}
                type="button"
                className={`vp-dim-card ${tab === id ? "is-active" : ""} ${
                  id === "security" && report.secrets.length > 0 ? "is-alert" : ""
                }`}
                onClick={() => setTab(id)}
              >
                <div className="vp-dim-top">
                  <span className="vp-inline-flex">
                    <Icon name={iconName} size={14} />
                    <span>{title}</span>
                  </span>
                  <span className="vp-dim-score vp-num">{score !== null ? score : "--"}</span>
                </div>
                <div className="vp-dim-stat vp-num">{stat}</div>
                <div className="vp-kpi-bar">
                  <div
                    className={`vp-kpi-bar-fill ${
                      id === "security" && report.secrets.length > 0 ? "is-danger" : ""
                    }`}
                    style={{ width: `${score !== null ? Math.max(0, Math.min(100, score)) : 0}%` }}
                  />
                </div>
              </button>
            ))}
          </div>

          {/* 3. Widescreen 2-Column Master-Detail Workspace (~70% Main / ~30% Sticky Aside) */}
          <div className="vp-gov-workspace">
            {/* LEFT MAIN DIMENSION WORKBENCH */}
            <div className="vp-gov-main">
              <section className="vp-card vp-gov-panel">
                {/* ===== TAB 1: INBOX ===== */}
                {tab === "inbox" && (
                  <div className="vp-stack-lg">
                    <div className="vp-card-header">
                      <div>
                        <h3 className="vp-card-title">
                          <Icon name="inbox" size={15} className="vp-title-icon" />
                          <span>根目录、未命名与空文件</span>
                          <span className="vp-badge vp-num">{filteredInbox.length}</span>
                        </h3>
                        <span className="vp-card-hint">
                          已自动跳过 AGENTS.md / README.md / 自动生成文件；支持批量安全归位（自动保链）
                        </span>
                      </div>
                      <div className="vp-card-actions">
                        <button
                          type="button"
                          className="vp-btn vp-btn-sm"
                          onClick={handleBatchFilingAdvice}
                          disabled={filteredInbox.length === 0 || busyAction !== null}
                          title="调用 AI 归属顾问批量分析当前或已选 Markdown 文件的最佳归属目录"
                        >
                          <Icon
                            name={busyAction === "batch-filing" ? "refresh-cw" : "sparkles"}
                            size={13}
                            className={busyAction === "batch-filing" ? "vp-spin" : "vp-accent-icon"}
                          />
                          <span>
                            {busyAction === "batch-filing" && filingProgress
                              ? `分析中 (${filingProgress.done}/${filingProgress.total})`
                              : "AI 批量建议归属"}
                          </span>
                        </button>
                        {emptyInboxItems.length > 0 && (
                          <button
                            type="button"
                            className="vp-btn vp-btn-sm vp-btn-danger"
                            onClick={handleTrashEmptyInbox}
                            disabled={busyAction !== null}
                          >
                            <Icon name="trash-2" size={13} />
                            <span className="vp-num">清理全部空文件 ({emptyInboxItems.length})</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Filter Pills + Search */}
                    <div className="vp-gov-filterbar">
                      <div className="vp-filter-row">
                        {(
                          [
                            ["all", "全部", report.inboxIssues.length],
                            ["root", "根目录", report.inboxIssues.filter((i) => i.flags.includes("root")).length],
                            ["unnamed", "未命名", report.inboxIssues.filter((i) => i.flags.includes("unnamed")).length],
                            ["empty", "空文件", emptyInboxItems.length],
                          ] as [InboxFilterId, string, number][]
                        ).map(([id, label, count]) => (
                          <button
                            key={id}
                            type="button"
                            className={`vp-filter-pill ${inboxFilter === id ? "is-active" : ""}`}
                            onClick={() => setInboxFilter(id)}
                          >
                            <span>{label}</span>
                            <span className="vp-filter-count vp-num">{count}</span>
                          </button>
                        ))}
                      </div>
                      <div className="vp-gov-search-wrap">
                        <Icon name="search" size={13} className="vp-muted-icon" />
                        <input
                          type="text"
                          className="vp-input vp-task-search"
                          placeholder="搜索文件名或建议目录…"
                          value={inboxQuery}
                          onChange={(e) => setInboxQuery(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Batch Bar */}
                    {filteredInbox.length > 0 && (
                      <div className="vp-gov-batchbar">
                        <label className="vp-checkbox-label">
                          <input
                            type="checkbox"
                            className="vp-mit-check"
                            checked={allInboxSelected}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelectedInbox((prev) => {
                                const next = { ...prev };
                                for (const item of filteredInbox) {
                                  if (checked) next[item.path] = true;
                                  else delete next[item.path];
                                }
                                return next;
                              });
                            }}
                          />
                          <span className="vp-num">
                            全选当前（已选 {selectedInboxList.length} / {filteredInbox.length}）
                          </span>
                        </label>
                        <div className="vp-card-actions">
                          <button
                            type="button"
                            className="vp-btn vp-btn-xs vp-btn-primary"
                            onClick={handleBatchMoveInbox}
                            disabled={selectedInboxList.length === 0 || busyAction !== null}
                          >
                            <Icon name="folder-input" size={12} />
                            <span className="vp-num">
                              批量按建议归位 ({selectedInboxList.length})
                            </span>
                          </button>
                          <button
                            type="button"
                            className="vp-btn vp-btn-xs vp-btn-danger"
                            onClick={() => {
                              if (selectedInboxList.length === 0) return;
                              void runSafeAction(
                                "batch-trash-inbox",
                                async () => {
                                  await plugin.auditEngine.batchTrashFilesSafely(
                                    selectedInboxList.map((i) => i.path)
                                  );
                                  await runScan(true);
                                },
                                "批量删除失败"
                              );
                            }}
                            disabled={selectedInboxList.length === 0 || busyAction !== null}
                          >
                            <Icon name="trash-2" size={12} />
                            <span className="vp-num">
                              批量删除 ({selectedInboxList.length})
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                    {filteredInbox.length === 0 ? (
                      <div className="vp-empty-inline">当前筛选下根目录与收件箱状态整洁</div>
                    ) : (
                      <div className="vp-gov-list">
                        {filteredInbox.map((item) => {
                          const dest = customTargets[item.path] ?? item.suggestedFolder;
                          const checked = Boolean(selectedInbox[item.path]);
                          return (
                            <div
                              key={item.path}
                              className={`vp-gov-row vp-gov-check-row ${
                                checked ? "is-selected" : ""
                              }`}
                            >
                              <label className="vp-gov-check-hit" title={`选择 ${item.path}`}>
                                <input
                                  type="checkbox"
                                  className="vp-mit-check"
                                  checked={checked}
                                  onChange={(e) => {
                                    const nextVal = e.target.checked;
                                    setSelectedInbox((prev) => {
                                      const next = { ...prev };
                                      if (nextVal) next[item.path] = true;
                                      else delete next[item.path];
                                      return next;
                                    });
                                  }}
                                />
                              </label>
                              <div className="vp-gov-row-main">
                                <a className="vp-row-title" onClick={uiAction(() => openFile(item.path), "操作失败，请重试并确认更改已保存")}>
                                  {item.path}
                                </a>
                                <div className="vp-flag-row">
                                  {item.flags.map((f) => (
                                    <span
                                      key={f}
                                      className={`vp-badge ${
                                        f === "empty" ? "vp-badge-danger" : ""
                                      }`}
                                    >
                                      {f === "root" ? "根目录" : f === "unnamed" ? "未命名" : "空文件"}
                                    </span>
                                  ))}
                                  <span className="vp-meta vp-num">
                                    {formatBytesCompact(item.size)} · {formatRelativeDate(item.mtime)}
                                  </span>
                                </div>
                                {filingAdviceMap[item.path] && (
                                  <div className="vp-filing-inline-badge">
                                    {filingAdviceMap[item.path].blockedBySecretGuard ? (
                                      <>
                                        <Icon name="shield-alert" size={12} />
                                        <span>Secret Guard 已保护敏感笔记，请手动核对归属</span>
                                      </>
                                    ) : (
                                      <>
                                        <Icon name="sparkles" size={12} className="vp-accent-icon" />
                                        <span className="vp-num">
                                          AI 建议 ·{" "}
                                          {formatConfidencePct(
                                            filingAdviceMap[item.path].confidence
                                          )}
                                          % · {filingAdviceMap[item.path].reason}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="vp-gov-row-actions">
                                <input
                                  type="text"
                                  list="vaultpilot-gov-folders"
                                  className="vp-input vp-input-sm"
                                  value={dest}
                                  placeholder="目标目录"
                                  onChange={(e) =>
                                    setCustomTargets({
                                      ...customTargets,
                                      [item.path]: e.target.value,
                                    })
                                  }
                                />
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs vp-btn-primary"
                                  onClick={() =>
                                    void runSafeAction(
                                      `move:${item.path}`,
                                      async () => {
                                        await plugin.auditEngine.moveFileSafely(item.path, dest);
                                        await runScan(false);
                                      },
                                      "移动文件失败"
                                    )
                                  }
                                  disabled={busyAction !== null}
                                >
                                  <Icon name="folder-input" size={12} />
                                  <span>移动</span>
                                </button>
                                {item.extension === "md" && (
                                  <button
                                    type="button"
                                    className="vp-btn vp-btn-xs"
                                    onClick={() =>
                                      plugin.openFilingAdvisorForPath(item.path, uiAction(() =>
                                        runScan(false), "刷新体检报告失败，请重试"
                                      ))
                                    }
                                    title="打开 AI 文档归属顾问（推荐目录、标题与标签）"
                                  >
                                    <Icon name="sparkles" size={12} className="vp-accent-icon" />
                                    <span>AI 归属</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs vp-btn-danger"
                                  onClick={() =>
                                    void runSafeAction(
                                      `trash:${item.path}`,
                                      async () => {
                                        await plugin.auditEngine.trashFileSafely(item.path);
                                        await runScan();
                                      },
                                      "按 Obsidian 删除设置处理失败"
                                    )
                                  }
                                  disabled={busyAction !== null}
                                >
                                  <Icon name="trash-2" size={12} />
                                  <span>删除</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* ===== TAB 2: DUPLICATES ===== */}
                {tab === "duplicates" && (
                  <div className="vp-stack-lg">
                    <div className="vp-card-header">
                      <div>
                        <h3 className="vp-card-title">
                          <Icon name="copy" size={15} className="vp-title-icon" />
                          <span>重复与镜像文档雷达</span>
                          <span className="vp-badge vp-num">{filteredDuplicates.length} 组</span>
                        </h3>
                        <span className="vp-card-hint">
                          可自由指定每组的保留首选，其余副本一键归档至 {plugin.settings.archiveFolder}/重复归档
                        </span>
                      </div>
                      {exactDupGroups.length > 0 && (
                        <button
                          type="button"
                          className="vp-btn vp-btn-sm vp-btn-primary"
                          onClick={() =>
                            void runSafeAction(
                              "batch-dup",
                              async () => {
                                await plugin.auditEngine.batchArchiveExactDuplicates(
                                  exactDupGroups
                                );
                                await runScan();
                              },
                              "批量归档完全相同副本失败"
                            )
                          }
                          disabled={busyAction !== null}
                        >
                          <Icon name="archive" size={13} />
                          <span className="vp-num">
                            一键归档全部完全相同副本 ({exactDupExtraCount})
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="vp-gov-filterbar">
                      <div className="vp-filter-row">
                        {(
                          [
                            ["all", "全部", report.duplicates.length],
                            ["exact-content", "内容完全相同", exactDupGroups.length],
                            [
                              "same-name",
                              "同名镜像",
                              report.duplicates.filter((g) => g.reason !== "exact-content").length,
                            ],
                          ] as [DupFilterId, string, number][]
                        ).map(([id, label, count]) => (
                          <button
                            key={id}
                            type="button"
                            className={`vp-filter-pill ${dupFilter === id ? "is-active" : ""}`}
                            onClick={() => setDupFilter(id)}
                          >
                            <span>{label}</span>
                            <span className="vp-filter-count vp-num">{count}</span>
                          </button>
                        ))}
                      </div>
                      <div className="vp-gov-search-wrap">
                        <Icon name="search" size={13} className="vp-muted-icon" />
                        <input
                          type="text"
                          className="vp-input vp-task-search"
                          placeholder="搜索重复文档名或路径…"
                          value={dupQuery}
                          onChange={(e) => setDupQuery(e.target.value)}
                        />
                      </div>
                    </div>

                    {filteredDuplicates.length === 0 ? (
                      <div className="vp-empty-inline">当前筛选下未发现重复文档</div>
                    ) : (
                      <div className="vp-gov-list">
                        {filteredDuplicates.map((group) => {
                          const keepPath = keptByGroup[group.id] ?? group.files[0]?.path ?? "";
                          const othersCount = Math.max(0, group.files.length - 1);
                          return (
                            <div key={group.id} className="vp-dup-card">
                              <div className="vp-card-header">
                                <div className="vp-dup-head">
                                  <span
                                    className={`vp-badge ${
                                      group.reason === "exact-content" ? "vp-badge-accent" : ""
                                    }`}
                                  >
                                    {group.reason === "exact-content" ? "内容完全相同" : "同名/镜像"}
                                  </span>
                                  <strong>{group.label}</strong>
                                </div>
                                {othersCount > 0 && (
                                  <button
                                    type="button"
                                    className="vp-btn vp-btn-xs vp-btn-primary"
                                    onClick={() =>
                                      void runSafeAction(
                                        `dup-group:${group.id}`,
                                        async () => {
                                          await plugin.auditEngine.archiveDuplicateGroupOthers(
                                            group,
                                            keepPath
                                          );
                                          await runScan();
                                        },
                                        "归档重复副本失败"
                                      )
                                    }
                                    disabled={busyAction !== null}
                                  >
                                    <Icon name="archive" size={12} />
                                    <span className="vp-num">
                                      保留首选 · 归档其余 {othersCount} 份
                                    </span>
                                  </button>
                                )}
                              </div>

                              {group.files.map((f) => {
                                const isKept = f.path === keepPath;
                                return (
                                  <div key={f.path} className="vp-row-item">
                                    <button
                                      type="button"
                                      className={`vp-dup-keep-btn ${isKept ? "is-kept" : ""}`}
                                      onClick={() =>
                                        setKeptByGroup({ ...keptByGroup, [group.id]: f.path })
                                      }
                                      title="将此文件设为保留首选"
                                    >
                                      <Icon name={isKept ? "check-circle-2" : "circle"} size={12} />
                                      <span>{isKept ? "保留首选" : "设为首选"}</span>
                                    </button>
                                    <a className="vp-row-title" onClick={uiAction(() => openFile(f.path), "操作失败，请重试并确认更改已保存")}>
                                      {f.path}
                                    </a>
                                    <span className="vp-meta vp-num">
                                      {formatBytesCompact(f.size)} · 引用 {f.inLinks} ·{" "}
                                      {formatRelativeDate(f.mtime)}
                                    </span>
                                    <button
                                      type="button"
                                      className="vp-btn vp-btn-xs vp-btn-ghost"
                                      onClick={uiAction(() => openFile(f.path), "操作失败，请重试并确认更改已保存")}
                                    >
                                      打开
                                    </button>
                                    {!isKept && (
                                      <button
                                        type="button"
                                        className="vp-btn vp-btn-xs"
                                        onClick={() =>
                                          void runSafeAction(
                                            `dup-single:${f.path}`,
                                            async () => {
                                              await plugin.auditEngine.moveFileSafely(
                                                f.path,
                                                `${plugin.settings.archiveFolder}/重复归档`
                                              );
                                              await runScan();
                                            },
                                            "归档文件失败"
                                          )
                                        }
                                        disabled={busyAction !== null}
                                      >
                                        <Icon name="archive" size={12} />
                                        <span>归档</span>
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* ===== TAB 3: AI INVALID FILES ===== */}
                {tab === "invalid" && (
                  <div className="vp-stack-lg">
                    <div className="vp-card-header">
                      <div>
                        <h3 className="vp-card-title">
                          <Icon name="file-x-2" size={15} className="vp-title-icon" />
                          <span>AI 无效文件清理</span>
                          {invalidScanned && (
                            <span className="vp-badge vp-num">{filteredInvalid.length}</span>
                          )}
                        </h3>
                        <span className="vp-card-hint">
                          AI 结合字数、双链与语义识别空白 / 未命名 / 低价值碎片文件，支持批量安全归档（可撤销）或按 Obsidian 删除设置处理；已自动保护归档区、自动生成文件与敏感笔记。
                        </span>
                      </div>
                      <div className="vp-card-actions">
                        <button
                          type="button"
                          className="vp-btn vp-btn-sm vp-btn-primary"
                          onClick={() => handleScanInvalid(true)}
                          disabled={invalidScanning || busyAction !== null}
                        >
                          <Icon
                            name={invalidScanning ? "refresh-cw" : "sparkles"}
                            size={13}
                            className={invalidScanning ? "vp-spin" : ""}
                          />
                          <span>{invalidScanning ? "AI 扫描中…" : "AI 深度扫描无效文件"}</span>
                        </button>
                        <button
                          type="button"
                          className="vp-btn vp-btn-sm"
                          onClick={() => handleScanInvalid(false)}
                          disabled={invalidScanning || busyAction !== null}
                        >
                          <Icon name="zap" size={13} />
                          <span>本地规则快扫</span>
                        </button>
                      </div>
                    </div>

                    {/* Live Progress Banner */}
                    {invalidScanning && invalidProgress && (
                      <div className="vp-invalid-progress">
                        <div className="vp-inline-flex">
                          <Icon name="refresh-cw" size={13} className="vp-spin vp-accent-icon" />
                          <span>{invalidProgress.stage}</span>
                          {invalidProgress.total > 0 && (
                            <span className="vp-meta vp-num">
                              {invalidProgress.done} / {invalidProgress.total}
                            </span>
                          )}
                        </div>
                        <div className="vp-kpi-bar">
                          <div
                            className="vp-kpi-bar-fill"
                            style={{
                              width: `${
                                invalidProgress.total > 0
                                  ? Math.min(
                                      100,
                                      Math.round(
                                        (invalidProgress.done / invalidProgress.total) * 100
                                      )
                                    )
                                  : 35
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    {/* Guardrail Info Strip */}
                    <div className="vp-gov-guard-row">
                      <span className="vp-inline-flex">
                        <Icon name="shield-check" size={14} className="vp-accent-icon" />
                        <span>
                          已自动跳过 {plugin.settings.archiveFolder}/、自动生成文件、AGENTS.md、README.md、活跃文章及敏感凭证笔记，所有发往 AI 的摘要均经 Secret Guard 脱敏
                        </span>
                      </span>
                    </div>

                    {/* Filter Pills + Search */}
                    <div className="vp-gov-filterbar">
                      <div className="vp-filter-row">
                        {(
                          [
                            ["all", "全部", invalidItems.length],
                            [
                              "delete",
                              "建议删除",
                              invalidItems.filter((i) => i.verdict === "delete").length,
                            ],
                            [
                              "archive",
                              "建议归档",
                              invalidItems.filter((i) => i.verdict === "archive").length,
                            ],
                            [
                              "empty",
                              "空白/未命名",
                              invalidItems.filter(
                                (i) => i.category === "空白占位" || i.category === "未命名草稿"
                              ).length,
                            ],
                            [
                              "fragment",
                              "低价值碎片",
                              invalidItems.filter(
                                (i) =>
                                  i.category === "失败剪藏/碎片" ||
                                  i.category === "过期临时文件" ||
                                  i.category === "测试残留"
                              ).length,
                            ],
                          ] as [InvalidFilterId, string, number][]
                        ).map(([id, label, count]) => (
                          <button
                            key={id}
                            type="button"
                            className={`vp-filter-pill ${invalidFilter === id ? "is-active" : ""}`}
                            onClick={() => setInvalidFilter(id)}
                          >
                            <span>{label}</span>
                            <span className="vp-filter-count vp-num">{count}</span>
                          </button>
                        ))}
                      </div>
                      <div className="vp-gov-search-wrap">
                        <Icon name="search" size={13} className="vp-muted-icon" />
                        <input
                          type="text"
                          className="vp-input vp-task-search"
                          placeholder="搜索路径、分类或 AI 理由…"
                          value={invalidQuery}
                          onChange={(e) => setInvalidQuery(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Multi-Select Batch Bar */}
                    {filteredInvalid.length > 0 && (
                      <div className="vp-gov-batchbar">
                        <label className="vp-checkbox-label">
                          <input
                            type="checkbox"
                            className="vp-mit-check"
                            checked={allInvalidSelected}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelectedInvalid((prev) => {
                                const next = { ...prev };
                                for (const item of filteredInvalid) {
                                  if (checked) next[item.path] = true;
                                  else delete next[item.path];
                                }
                                return next;
                              });
                            }}
                          />
                          <span className="vp-num">
                            全选当前（已选 {selectedInvalidList.length} / {filteredInvalid.length}）
                          </span>
                        </label>
                        <div className="vp-card-actions">
                          <button
                            type="button"
                            className="vp-btn vp-btn-xs vp-btn-primary"
                            onClick={handleBatchArchiveInvalid}
                            disabled={selectedInvalidList.length === 0 || busyAction !== null}
                          >
                            <Icon name="archive" size={12} />
                            <span className="vp-num">
                              批量归档所选 ({selectedInvalidList.length})
                            </span>
                          </button>
                          <button
                            type="button"
                            className="vp-btn vp-btn-xs vp-btn-danger"
                            onClick={handleBatchTrashInvalid}
                            disabled={selectedInvalidList.length === 0 || busyAction !== null}
                          >
                            <Icon name="trash-2" size={12} />
                            <span className="vp-num">
                              批量删除 ({selectedInvalidList.length})
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                    {!invalidScanned ? (
                      <div className="vp-empty-inline">
                        点击右上角「AI 深度扫描无效文件」或「本地规则快扫」开始识别空白、未命名与低价值碎片文件
                      </div>
                    ) : filteredInvalid.length === 0 ? (
                      <div className="vp-empty-inline">当前筛选下没有待清理的无效文件</div>
                    ) : (
                      <div className="vp-gov-list">
                        {filteredInvalid.map((item) => {
                          const checked = Boolean(selectedInvalid[item.path]);
                          const confPct = formatConfidencePct(item.confidence);
                          return (
                            <div
                              key={item.path}
                              className={`vp-gov-row vp-gov-check-row vp-invalid-row ${
                                checked ? "is-selected" : ""
                              }`}
                            >
                              <label className="vp-gov-check-hit" title={`选择 ${item.path}`}>
                                <input
                                  type="checkbox"
                                  className="vp-mit-check"
                                  checked={checked}
                                  onChange={(e) => {
                                    const nextVal = e.target.checked;
                                    setSelectedInvalid((prev) => {
                                      const next = { ...prev };
                                      if (nextVal) next[item.path] = true;
                                      else delete next[item.path];
                                      return next;
                                    });
                                  }}
                                />
                              </label>
                              <div className="vp-gov-row-main">
                                <a className="vp-row-title" onClick={uiAction(() => openFile(item.path), "操作失败，请重试并确认更改已保存")}>
                                  {item.path}
                                </a>
                                <div className="vp-flag-row">
                                  <span
                                    className={`vp-badge vp-invalid-verdict ${
                                      item.verdict === "delete" ? "is-delete" : "is-archive"
                                    }`}
                                  >
                                    {item.verdict === "delete" ? "建议删除" : "建议归档"}
                                  </span>
                                  <span className="vp-badge">{item.category}</span>
                                  <span className="vp-badge vp-num">置信度 {confPct}%</span>
                                  <span className="vp-badge">
                                    {item.source === "ai" ? "AI 研判" : "本地规则"}
                                  </span>
                                  <span className="vp-meta vp-num">
                                    {formatBytesCompact(item.size)} · 引用 {item.inLinks} ·{" "}
                                    {formatRelativeDate(item.mtime)}
                                  </span>
                                </div>
                                {item.reason && (
                                  <div className="vp-invalid-reason">{item.reason}</div>
                                )}
                                {item.excerpt && (
                                  <div className="vp-invalid-excerpt">{item.excerpt}</div>
                                )}
                              </div>
                              <div className="vp-gov-row-actions">
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs vp-btn-primary"
                                  onClick={() =>
                                    void runSafeAction(
                                      `invalid-archive:${item.path}`,
                                      async () => {
                                        await plugin.auditEngine.moveFileSafely(
                                          item.path,
                                          `${plugin.settings.archiveFolder}/无效文件归档`
                                        );
                                        removeInvalidPaths([item.path]);
                                        await runScan(false);
                                      },
                                      "归档无效文件失败"
                                    )
                                  }
                                  disabled={busyAction !== null}
                                >
                                  <Icon name="archive" size={12} />
                                  <span>归档</span>
                                </button>
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs vp-btn-danger"
                                  onClick={() =>
                                    void runSafeAction(
                                      `invalid-trash:${item.path}`,
                                      async () => {
                                        await plugin.auditEngine.trashFileSafely(item.path);
                                        removeInvalidPaths([item.path]);
                                        await runScan(false);
                                      },
                                      "删除无效文件失败"
                                    )
                                  }
                                  disabled={busyAction !== null}
                                >
                                  <Icon name="trash-2" size={12} />
                                  <span>删除</span>
                                </button>
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs"
                                  onClick={() => removeInvalidPaths([item.path])}
                                  title="保留此文件，从本次清理列表中移除"
                                >
                                  <Icon name="check" size={12} />
                                  <span>保留</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* ===== TAB 4: SECURITY (SECRET GUARD) ===== */}
                {tab === "security" && (
                  <div className="vp-stack-lg">
                    <div className="vp-card-header">
                      <div>
                        <h3 className="vp-card-title">
                          <Icon name="lock" size={15} className="vp-title-icon" />
                          <span>Secret Guard 敏感凭证巡检</span>
                          <span
                            className={`vp-badge vp-num ${
                              report.secrets.length > 0 ? "vp-badge-danger" : "vp-badge-accent"
                            }`}
                          >
                            {report.secrets.length} 处
                          </span>
                        </h3>
                        <span className="vp-card-hint">
                          100% 纯本地正则扫描，仅显示脱敏打码片段；可一键移入本地凭证保险箱或安全脱敏（均支持回滚）
                        </span>
                      </div>
                      <div className="vp-card-actions">
                        <button
                          type="button"
                          className="vp-btn vp-btn-sm"
                          onClick={uiAction(() => plugin.openSecretVault(), "操作失败，请重试并确认更改已保存")}
                          title="打开本地凭证保险箱"
                        >
                          <Icon name="key-round" size={13} className="vp-accent-icon" />
                          <span>打开凭证保险箱</span>
                        </button>
                        {report.secrets.length > 0 && (
                          <button
                            type="button"
                            className="vp-btn vp-btn-sm vp-btn-primary"
                            onClick={handleMoveAllSecretsToVault}
                            disabled={busyAction !== null}
                            title={`将涉及的 ${secretFileCount} 个文件全部移入 ${plugin.settings.secretVaultFolder || "00-凭证保险箱"}/`}
                          >
                            <Icon name="folder-input" size={13} />
                            <span className="vp-num">
                              一键全部移入保险箱 ({secretFileCount})
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* AI Secret Guard Live Status Strip */}
                    <div className="vp-gov-guard-row">
                      <span className="vp-inline-flex">
                        <Icon
                          name={plugin.settings.ai.redactSecrets ? "shield-check" : "shield-alert"}
                          size={14}
                          className="vp-accent-icon"
                        />
                        <span>
                          {plugin.settings.ai.redactSecrets
                            ? "AI 上下文脱敏护栏已启用：向外部模型提问时自动拦截并脱敏敏感文件"
                            : "AI 上下文脱敏护栏未开启：建议在设置中开启以保护隐私"}
                        </span>
                      </span>
                      <span
                        className={`vp-badge ${
                          plugin.settings.ai.redactSecrets ? "vp-badge-accent" : "vp-badge-warn"
                        }`}
                      >
                        {plugin.settings.ai.redactSecrets ? "AI 防泄露保护中" : "未启用"}
                      </span>
                    </div>

                    {report.secrets.length === 0 ? (
                      <div className="vp-secret-alert-card is-safe">
                        <div className="vp-inline-flex">
                          <Icon name="shield-check" size={18} className="vp-accent-icon" />
                          <div>
                            <div className="vp-micro-title">全库安全巡检通过</div>
                            <div className="vp-micro-detail">
                              未检出疑似明文 API Key、OAuth Secret 或私钥片段（100% 纯本地扫描）
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="vp-gov-list">
                        {report.secrets.map((sec) => (
                          <div key={sec.id} className="vp-gov-row">
                            <div className="vp-gov-row-main">
                              <a
                                className="vp-row-title"
                                onClick={uiAction(() => openFile(sec.filePath, sec.line), "操作失败，请重试并确认更改已保存")}
                              >
                                {sec.filePath} : 第 {sec.line} 行
                              </a>
                              <div className="vp-flag-row">
                                <span className="vp-badge vp-badge-danger">{sec.kind}</span>
                                <code className="vp-code">{sec.maskedPreview}</code>
                              </div>
                            </div>
                            <div className="vp-gov-row-actions">
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs vp-btn-primary"
                                onClick={() =>
                                  void runSafeAction(
                                    `sec-vault:${sec.id}`,
                                    async () => {
                                      await plugin.secretVaultService.moveFileToSecretVault(
                                        sec.filePath
                                      );
                                      await runScan(false);
                                    },
                                    "移入凭证保险箱失败"
                                  )
                                }
                                disabled={busyAction !== null}
                                title={`将此文件安全移入 ${plugin.settings.secretVaultFolder || "00-凭证保险箱"}/（100% 本地隔离，支持撤销）`}
                              >
                                <Icon name="key-round" size={12} />
                                <span>移入保险箱</span>
                              </button>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={() =>
                                  void runSafeAction(
                                    `sec-redact:${sec.id}`,
                                    async () => {
                                      await plugin.auditEngine.redactSecretSafely(sec);
                                      await runScan(false);
                                    },
                                    "安全脱敏失败"
                                  )
                                }
                                disabled={busyAction !== null}
                                title="将该行敏感凭证安全替换为 [REDACTED_BY_VAULTPILOT]（支持撤销）"
                              >
                                <Icon name="shield-off" size={12} />
                                <span>一键安全脱敏</span>
                              </button>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={uiAction(() => openFile(sec.filePath, sec.line), "操作失败，请重试并确认更改已保存")}
                              >
                                <Icon name="external-link" size={12} />
                                <span>定位处理</span>
                              </button>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={() => handleIgnoreSecretFile(sec.filePath)}
                              >
                                忽略此文件
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Ignored Secret Whitelist */}
                    {plugin.settings.secretIgnorePaths.length > 0 && (
                      <div className="vp-subblock">
                        <div className="vp-subblock-title vp-inline-flex">
                          <Icon name="eye-off" size={12} />
                          <span>
                            已忽略白名单（{plugin.settings.secretIgnorePaths.length}）
                          </span>
                        </div>
                        <div className="vp-gov-whitelist">
                          {plugin.settings.secretIgnorePaths.map((p) => (
                            <div key={p} className="vp-row-item">
                              <a className="vp-row-title" onClick={uiAction(() => openFile(p), "操作失败，请重试并确认更改已保存")}>
                                {p}
                              </a>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={() => handleRestoreSecretFile(p)}
                              >
                                <Icon name="rotate-ccw" size={11} />
                                <span>恢复巡检</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ===== TAB 4: METADATA & TAGS ===== */}
                {tab === "metadata" && (
                  <div className="vp-stack-lg">
                    <div className="vp-card-header">
                      <div>
                        <h3 className="vp-card-title">
                          <Icon name="tag" size={15} className="vp-title-icon" />
                          <span>元数据规范与标签质量</span>
                          <span className="vp-badge vp-badge-accent vp-num">
                            {Math.round(report.frontmatterRatio * 100)}% 覆盖
                          </span>
                        </h3>
                        <span className="vp-card-hint vp-num">
                          全库 {report.frontmatterCount} / {report.totalMdFiles} 篇含标准 Frontmatter
                        </span>
                      </div>
                      <button
                        type="button"
                        className="vp-btn vp-btn-sm vp-btn-primary"
                        onClick={() =>
                          void handleBatchFrontmatter(
                            filteredMetaFiles.slice(0, 20).map((f) => f.path)
                          )
                        }
                        disabled={filteredMetaFiles.length === 0 || busyAction !== null}
                        title={
                          filteredMetaFiles.length === 0
                            ? "当前筛选下没有缺少 Frontmatter 的笔记"
                            : "为当前筛选的前 20 篇笔记批量补全标准 Frontmatter"
                        }
                      >
                        <Icon
                          name={busyAction === "batch-fm" ? "refresh-cw" : "wand-2"}
                          size={13}
                          className={busyAction === "batch-fm" ? "vp-spin" : ""}
                        />
                        <span className="vp-num">
                          {busyAction === "batch-fm" && metaProgress
                            ? `补全中 ${metaProgress.done}/${metaProgress.total}…`
                            : "补全前 20 篇"}
                        </span>
                      </button>
                    </div>

                    {/* Standard Schema Preview Strip */}
                    <div className="vp-gov-schema-bar">
                      <span className="vp-meta">标准补全 Schema：</span>
                      {SCHEMA_FIELDS.map((field) => (
                        <code key={field} className="vp-code">
                          {field}
                        </code>
                      ))}
                    </div>

                    {/* Interactive Noisy Tags Cleanup */}
                    {report.noisyTagCounts.length > 0 && (
                      <div className="vp-subblock">
                        <div className="vp-subblock-title vp-inline-flex">
                          <Icon name="hash" size={12} />
                          <span>检测到的代码 / 绘图残留伪标签（支持一键清理或移出规则）</span>
                        </div>
                        <div className="vp-tag-wrap">
                          {report.noisyTagCounts.map((t) => (
                            <div key={t.tag} className="vp-noisy-tag-chip">
                              <span className="vp-num">
                                #{t.tag} ({t.count})
                              </span>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs vp-btn-primary"
                                onClick={() => void handleCleanNoisyTag(t.tag)}
                                disabled={busyAction !== null}
                                title={`从受影响笔记中安全移除 #${t.tag}（支持撤销）`}
                              >
                                {busyAction === `noisy:${t.tag}` ? "清理中…" : "一键清理"}
                              </button>
                              <button
                                type="button"
                                className="vp-icon-btn"
                                onClick={() => handleDismissNoisyTag(t.tag)}
                                title="移出噪点标签检测规则"
                              >
                                <Icon name="x" size={11} />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Folder Filter + Search */}
                    <div className="vp-gov-filterbar">
                      <select
                        className="vp-select vp-input-sm"
                        value={metaFolder}
                        onChange={(e) => setMetaFolder(e.target.value)}
                      >
                        <option value="all">
                          全部目录 ({report.missingFrontmatterFiles.length})
                        </option>
                        {metaFolders.map((folder) => (
                          <option key={folder} value={folder}>
                            {folder}
                          </option>
                        ))}
                      </select>
                      <div className="vp-gov-search-wrap">
                        <Icon name="search" size={13} className="vp-muted-icon" />
                        <input
                          type="text"
                          className="vp-input vp-task-search"
                          placeholder="搜索缺少 Frontmatter 的笔记…"
                          value={metaQuery}
                          onChange={(e) => setMetaQuery(e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Batch Bar */}
                    {visibleMetaSlice.length > 0 && (
                      <div className="vp-gov-batchbar">
                        <label className="vp-checkbox-label">
                          <input
                            type="checkbox"
                            className="vp-mit-check"
                            checked={allMetaSelected}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setSelectedMeta((prev) => {
                                const next = { ...prev };
                                for (const f of visibleMetaSlice) {
                                  if (checked) next[f.path] = true;
                                  else delete next[f.path];
                                }
                                return next;
                              });
                            }}
                          />
                          <span className="vp-num">
                            全选当前页（已选 {selectedMetaList.length} / {visibleMetaSlice.length}）
                          </span>
                        </label>
                        <button
                          type="button"
                          className="vp-btn vp-btn-xs vp-btn-primary"
                          onClick={() =>
                            void handleBatchFrontmatter(selectedMetaList.map((f) => f.path))
                          }
                          disabled={selectedMetaList.length === 0 || busyAction !== null}
                          title={
                            selectedMetaList.length === 0
                              ? "请先在下方勾选需要补全的笔记"
                              : `批量为已选 ${selectedMetaList.length} 篇笔记补全标准 Frontmatter`
                          }
                        >
                          <Icon
                            name={busyAction === "batch-fm" ? "refresh-cw" : "wand-2"}
                            size={12}
                            className={busyAction === "batch-fm" ? "vp-spin" : ""}
                          />
                          <span className="vp-num">
                            {busyAction === "batch-fm"
                              ? "补全中…"
                              : `批量补全所选 (${selectedMetaList.length})`}
                          </span>
                        </button>
                      </div>
                    )}

                    {visibleMetaSlice.length === 0 ? (
                      <div className="vp-empty-inline">当前筛选下笔记均已包含 Frontmatter</div>
                    ) : (
                      <div className="vp-gov-list">
                        {visibleMetaSlice.map((f) => {
                          const checked = Boolean(selectedMeta[f.path]);
                          return (
                            <div
                              key={f.path}
                              className={`vp-row-item vp-gov-check-row ${
                                checked ? "is-selected" : ""
                              }`}
                            >
                              <label className="vp-gov-check-hit" title={`选择 ${f.path}`}>
                                <input
                                  type="checkbox"
                                  className="vp-mit-check"
                                  checked={checked}
                                  onChange={(e) => {
                                    const nextVal = e.target.checked;
                                    setSelectedMeta((prev) => {
                                      const next = { ...prev };
                                      if (nextVal) next[f.path] = true;
                                      else delete next[f.path];
                                      return next;
                                    });
                                  }}
                                />
                              </label>
                              <span className="vp-badge">{f.folder}</span>
                              <a className="vp-row-title" onClick={uiAction(() => openFile(f.path), "操作失败，请重试并确认更改已保存")}>
                                {f.path}
                              </a>
                              <span className="vp-meta vp-num">{formatRelativeDate(f.mtime)}</span>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={() => void handleSingleFrontmatter(f.path)}
                                disabled={busyAction !== null}
                              >
                                {busyAction === `fm:${f.path}` ? "补全中…" : "补全元数据"}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* ===== TAB 5: STRUCTURE ===== */}
                {tab === "structure" && (
                  <div className="vp-stack-lg">
                    <div className="vp-card-header">
                      <div>
                        <h3 className="vp-card-title">
                          <Icon name="folder-tree" size={15} className="vp-title-icon" />
                          <span>顶层目录活跃度与角色治理</span>
                          <span className="vp-badge vp-num">{filteredFolders.length}</span>
                        </h3>
                        <span className="vp-card-hint">
                          动态调整目录角色，工作台与捕捉规则即时联动；支持一键刷新 MOC 或 AI 深度分析
                        </span>
                      </div>
                      <button
                        type="button"
                        className="vp-btn vp-btn-sm"
                        onClick={handleRefreshCoreMocs}
                        disabled={busyAction !== null}
                      >
                        <Icon name="list-tree" size={13} />
                        <span>一键刷新核心目录 MOC</span>
                      </button>
                    </div>

                    <div className="vp-gov-filterbar">
                      <div className="vp-filter-row">
                        {(
                          [
                            ["all", "全部目录", report.folderStats.length],
                            [
                              "stale",
                              "沉睡冷目录",
                              report.folderStats.filter((d) => d.isStale && d.role !== "archive")
                                .length,
                            ],
                            [
                              "active",
                              "活跃目录",
                              report.folderStats.filter((d) => !d.isStale).length,
                            ],
                          ] as [StructureFilterId, string, number][]
                        ).map(([id, label, count]) => (
                          <button
                            key={id}
                            type="button"
                            className={`vp-filter-pill ${structFilter === id ? "is-active" : ""}`}
                            onClick={() => setStructFilter(id)}
                          >
                            <span>{label}</span>
                            <span className="vp-filter-count vp-num">{count}</span>
                          </button>
                        ))}
                      </div>
                      <div className="vp-gov-search-wrap">
                        <Icon name="search" size={13} className="vp-muted-icon" />
                        <input
                          type="text"
                          className="vp-input vp-task-search"
                          placeholder="搜索目录名或角色…"
                          value={structQuery}
                          onChange={(e) => setStructQuery(e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="vp-gov-list">
                      {filteredFolders.map((dir) => {
                        const freshnessPct = Math.max(
                          6,
                          Math.min(
                            100,
                            Math.round(
                              (1 - dir.staleDays / Math.max(30, plugin.settings.folderStaleDays)) *
                                100
                            )
                          )
                        );
                        return (
                          <div key={dir.name} className="vp-gov-row">
                            <div className="vp-gov-row-main">
                              <strong className="vp-inline-flex">
                                <Icon name="folder" size={14} className="vp-muted-icon" />
                                <span>{dir.name}/</span>
                              </strong>
                              <div className="vp-flag-row">
                                <span className="vp-meta vp-num">
                                  {dir.mdFiles} MD / {dir.totalFiles} 总文件 · 更新于{" "}
                                  {formatRelativeDate(dir.latestMtime)}
                                </span>
                                {dir.isStale && dir.role !== "archive" && (
                                  <span className="vp-badge vp-badge-warn">
                                    超过 {plugin.settings.folderStaleDays} 天未更新
                                  </span>
                                )}
                              </div>
                              <div className="vp-kpi-bar">
                                <div
                                  className="vp-kpi-bar-fill"
                                  style={{ width: `${dir.isStale ? 14 : freshnessPct}%` }}
                                />
                              </div>
                            </div>
                            <div className="vp-gov-row-actions">
                              <select
                                className="vp-select vp-input-sm"
                                value={dir.role}
                                onChange={(e) =>
                                  handleRoleChange(dir.name, e.target.value as FolderRole)
                                }
                              >
                                {ROLE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={() =>
                                  void runSafeAction(
                                    `moc:${dir.name}`,
                                    async () => {
                                      await plugin.auditEngine.generateFolderMoc(dir.name);
                                    },
                                    `更新目录「${dir.name}」MOC 失败`
                                  )
                                }
                                disabled={busyAction !== null}
                              >
                                更新 MOC
                              </button>
                              <button
                                type="button"
                                className="vp-btn vp-btn-xs"
                                onClick={uiAction(() =>
                                  plugin.openAICopilot({
                                    attachProject: dir.name,
                                    prompt: `请分析目录「${dir.name}/」的内容结构与知识密度，给出整理、合并或沉淀建议。`,
                                    autoSend: true,
                                  }), "操作失败，请重试并确认更改已保存")
                                }
                                title={`附带 ${dir.name}/ 笔记上下文打开 AI 副驾驶分析`}
                              >
                                <Icon name="sparkles" size={11} className="vp-accent-icon" />
                                <span>AI 分析</span>
                              </button>
                              {dir.isStale && dir.name !== plugin.settings.archiveFolder && (
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs"
                                  onClick={() =>
                                    void runSafeAction(
                                      `archive-dir:${dir.name}`,
                                      async () => {
                                        await plugin.auditEngine.archiveFolderSafely(dir.name);
                                        await runScan();
                                      },
                                      `归档目录「${dir.name}」失败`
                                    )
                                  }
                                  disabled={busyAction !== null}
                                >
                                  <Icon name="archive" size={12} />
                                  <span>归档</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* ===== TAB 6: GRAPH & LINKS (3-SUBTAB SWITCHER) ===== */}
                {tab === "graph" && (
                  <div className="vp-stack-lg">
                    <div className="vp-card-header">
                      <div>
                        <h3 className="vp-card-title">
                          <Icon name="git-branch" size={15} className="vp-title-icon" />
                          <span>知识图谱与链接体检</span>
                          <span className="vp-badge vp-badge-accent vp-num">
                            双链率 {Math.round(report.wikiLinkRatio * 100)}%
                          </span>
                        </h3>
                        <span className="vp-card-hint vp-num">
                          断链 {report.brokenLinks.length} · 可治理孤立 {report.orphanFiles.length} 篇
                          {report.orphanCount > report.orphanFiles.length
                            ? `（含归档共 ${report.orphanCount}）`
                            : ""}{" "}
                          · 未引用附件 {report.unusedAttachments.length} 个（
                          {formatBytesCompact(report.unusedAttachmentsTotalBytes ?? 0)}）
                        </span>
                      </div>
                    </div>

                    {/* 3-Subtab Segmented Switcher */}
                    <div className="vp-segmented vp-gov-subtabs" role="tablist">
                      <button
                        type="button"
                        className={`vp-segmented-btn ${graphSubTab === "broken" ? "is-active" : ""}`}
                        onClick={() => setGraphSubTab("broken")}
                      >
                        <Icon name="unlink" size={12} />
                        <span className="vp-num">失效断链 ({report.brokenLinks.length})</span>
                      </button>
                      <button
                        type="button"
                        className={`vp-segmented-btn ${graphSubTab === "orphans" ? "is-active" : ""}`}
                        onClick={() => setGraphSubTab("orphans")}
                      >
                        <Icon name="file-question" size={12} />
                        <span className="vp-num">孤立笔记 ({report.orphanFiles?.length ?? report.orphanCount})</span>
                      </button>
                      <button
                        type="button"
                        className={`vp-segmented-btn ${
                          graphSubTab === "attachments" ? "is-active" : ""
                        }`}
                        onClick={() => setGraphSubTab("attachments")}
                      >
                        <Icon name="paperclip" size={12} />
                        <span className="vp-num">
                          未引用附件 ({report.unusedAttachments.length} ·{" "}
                          {formatBytesCompact(report.unusedAttachmentsTotalBytes ?? 0)})
                        </span>
                      </button>
                    </div>

                    {/* Subtab 6A: Broken Links */}
                    {graphSubTab === "broken" && (
                      <div className="vp-stack-lg">
                        <div className="vp-gov-filterbar">
                          <span className="vp-meta">
                            支持 1 键模糊修复、新建缺失目标笔记，或安全解除失效双链括号
                          </span>
                          <div className="vp-gov-search-wrap">
                            <Icon name="search" size={13} className="vp-muted-icon" />
                            <input
                              type="text"
                              className="vp-input vp-task-search"
                              placeholder="搜索来源文件或断链目标…"
                              value={brokenQuery}
                              onChange={(e) => setBrokenQuery(e.target.value)}
                            />
                          </div>
                        </div>
                        {filteredBrokenLinks.length === 0 ? (
                          <div className="vp-empty-inline">无失效断链，图谱链接健康</div>
                        ) : (
                          <div className="vp-gov-list">
                            {filteredBrokenLinks.slice(0, 40).map((b, i) => (
                              <div
                                key={`${b.sourcePath}-${b.target}-${i}`}
                                className="vp-gov-row"
                              >
                                <div className="vp-gov-row-main">
                                  <a
                                    className="vp-row-title"
                                    onClick={uiAction(() => openFile(b.sourcePath), "操作失败，请重试并确认更改已保存")}
                                  >
                                    {b.sourcePath}
                                  </a>
                                  <div className="vp-flag-row">
                                    <span className="vp-badge vp-badge-danger">
                                      [[{b.target}]]
                                    </span>
                                    {b.suggestedMatch && (
                                      <span className="vp-badge vp-badge-accent">
                                        建议匹配：[[{b.suggestedMatch}]]
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="vp-gov-row-actions">
                                  {b.suggestedMatch && (
                                    <button
                                      type="button"
                                      className="vp-btn vp-btn-xs vp-btn-primary"
                                      onClick={() =>
                                        void runSafeAction(
                                          `fix-link:${b.sourcePath}:${b.target}`,
                                          async () => {
                                            await plugin.auditEngine.fixBrokenLinkSafely(
                                              b.sourcePath,
                                              b.target,
                                              b.suggestedMatch!
                                            );
                                            await runScan();
                                          },
                                          "修复断链失败"
                                        )
                                      }
                                      disabled={busyAction !== null}
                                    >
                                      <Icon name="wand-2" size={12} />
                                      <span>修复为 [[{b.suggestedMatch.slice(0, 14)}]]</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="vp-btn vp-btn-xs"
                                    onClick={() =>
                                      void runSafeAction(
                                        `create-link:${b.sourcePath}:${b.target}`,
                                        async () => {
                                          const created =
                                            await plugin.auditEngine.createNoteForBrokenLink(
                                              b.target,
                                              b.sourcePath
                                            );
                                          if (created) await runScan();
                                        },
                                        "创建目标笔记失败"
                                      )
                                    }
                                    disabled={busyAction !== null}
                                  >
                                    <Icon name="file-plus" size={12} />
                                    <span>创建目标笔记</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="vp-btn vp-btn-xs"
                                    onClick={() =>
                                      void runSafeAction(
                                        `unlink:${b.sourcePath}:${b.target}`,
                                        async () => {
                                          await plugin.auditEngine.unlinkBrokenLinkSafely(
                                            b.sourcePath,
                                            b.target
                                          );
                                          await runScan();
                                        },
                                        "移除双链符号失败"
                                      )
                                    }
                                    disabled={busyAction !== null}
                                  >
                                    <Icon name="unlink" size={12} />
                                    <span>移除双链符号</span>
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Subtab 6B: Orphan Notes */}
                    {graphSubTab === "orphans" && (
                      <div className="vp-stack-lg">
                        <div className="vp-gov-filterbar">
                          <select
                            className="vp-select vp-input-sm"
                            value={orphanFolder}
                            onChange={(e) => setOrphanFolder(e.target.value)}
                          >
                            <option value="all">
                              全部目录 ({report.orphanFiles?.length ?? 0})
                            </option>
                            {orphanFolders.map((folder) => (
                              <option key={folder} value={folder}>
                                {folder}
                              </option>
                            ))}
                          </select>
                          <div className="vp-gov-search-wrap">
                            <Icon name="search" size={13} className="vp-muted-icon" />
                            <input
                              type="text"
                              className="vp-input vp-task-search"
                              placeholder="搜索孤立笔记…"
                              value={orphanQuery}
                              onChange={(e) => setOrphanQuery(e.target.value)}
                            />
                          </div>
                        </div>

                        {filteredOrphans.length === 0 ? (
                          <div className="vp-empty-inline">当前筛选下无孤立笔记</div>
                        ) : (
                          <div className="vp-gov-list">
                            {filteredOrphans.map((f) => (
                              <div key={f.path} className="vp-row-item">
                                <span className="vp-badge">{f.folder}</span>
                                <a className="vp-row-title" onClick={uiAction(() => openFile(f.path), "操作失败，请重试并确认更改已保存")}>
                                  {f.path}
                                </a>
                                <span className="vp-meta vp-num">
                                  {formatBytesCompact(f.size)} · {formatRelativeDate(f.mtime)}
                                </span>
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs vp-btn-primary"
                                  onClick={() => plugin.openLinkSuggestionsForPath(f.path)}
                                >
                                  <Icon name="sparkles" size={11} />
                                  <span>推荐双链</span>
                                </button>
                                <button
                                  type="button"
                                  className="vp-btn vp-btn-xs vp-btn-ghost"
                                  onClick={uiAction(() => openFile(f.path), "操作失败，请重试并确认更改已保存")}
                                >
                                  打开
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Subtab 6C: Unused Attachments */}
                    {graphSubTab === "attachments" && (
                      <div className="vp-stack-lg">
                        <div className="vp-gov-guard-row">
                          <span className="vp-inline-flex">
                            <Icon name="shield-check" size={14} className="vp-accent-icon" />
                            <span>
                              已自动保护 {plugin.settings.protectedAssets.length} 项品牌 Logo 与 Hero 封面资产，永不误删
                            </span>
                          </span>
                        </div>

                        {report.unusedAttachments.length > 0 && (
                          <div className="vp-gov-batchbar">
                            <label className="vp-checkbox-label">
                              <input
                                type="checkbox"
                                className="vp-mit-check"
                                checked={allAttachmentsSelected}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setSelectedAttachments(() => {
                                    const next: Record<string, boolean> = {};
                                    if (checked) {
                                      for (const a of report.unusedAttachments) {
                                        next[a.path] = true;
                                      }
                                    }
                                    return next;
                                  });
                                }}
                              />
                              <span className="vp-num">
                                全选（已选 {selectedAttachmentPaths.length} /{" "}
                                {report.unusedAttachments.length}）
                              </span>
                            </label>
                            <button
                              type="button"
                              className="vp-btn vp-btn-xs vp-btn-danger"
                              onClick={() => {
                                if (selectedAttachmentPaths.length === 0) return;
                                void runSafeAction(
                                  "batch-trash-att",
                                  async () => {
                                    await plugin.auditEngine.batchTrashFilesSafely(
                                      selectedAttachmentPaths
                                    );
                                    await runScan(true);
                                  },
                                  "批量清理附件失败"
                                );
                              }}
                              disabled={selectedAttachmentPaths.length === 0 || busyAction !== null}
                            >
                              <Icon name="trash-2" size={12} />
                              <span className="vp-num">
                                批量删除 ({selectedAttachmentPaths.length})
                              </span>
                            </button>
                          </div>
                        )}

                        {report.unusedAttachments.length === 0 ? (
                          <div className="vp-empty-inline">所有非保护附件均已被笔记引用</div>
                        ) : (
                          <div className="vp-gov-list">
                            {report.unusedAttachments.map((a) => {
                              const checked = Boolean(selectedAttachments[a.path]);
                              return (
                                <div
                                  key={a.path}
                                  className={`vp-row-item vp-gov-check-row ${
                                    checked ? "is-selected" : ""
                                  }`}
                                >
                                  <label className="vp-gov-check-hit" title={`选择 ${a.path}`}>
                                    <input
                                      type="checkbox"
                                      className="vp-mit-check"
                                      checked={checked}
                                      onChange={(e) => {
                                        const nextVal = e.target.checked;
                                        setSelectedAttachments((prev) => {
                                          const next = { ...prev };
                                          if (nextVal) next[a.path] = true;
                                          else delete next[a.path];
                                          return next;
                                        });
                                      }}
                                    />
                                  </label>
                                  <a className="vp-row-title" onClick={uiAction(() => openFile(a.path), "操作失败，请重试并确认更改已保存")}>
                                    {a.path}
                                  </a>
                                  <span className="vp-meta vp-num">
                                    {formatBytesCompact(a.size)}
                                  </span>
                                  <button
                                    type="button"
                                    className="vp-btn vp-btn-xs vp-btn-danger"
                                    onClick={() =>
                                      void runSafeAction(
                                        `trash-att:${a.path}`,
                                        async () => {
                                          await plugin.auditEngine.trashFileSafely(a.path);
                                          await runScan();
                                        },
                                        "清理附件失败"
                                      )
                                    }
                                    disabled={busyAction !== null}
                                  >
                                    <Icon name="trash-2" size={12} />
                                    <span>删除</span>
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>

            {/* RIGHT STICKY SIDEBAR (~30%): AGENTS.md Protocol + Always-Visible Undo Journal */}
            <aside className="vp-gov-aside">
              {/* Card 1: AGENTS.md & Protocol Sync */}
              <section className="vp-card vp-agents-card">
                <div className="vp-agents-head">
                  <div>
                    <h3 className="vp-card-title">
                      <Icon name="bot" size={15} className="vp-title-icon" />
                      <span>AGENTS.md 与库协议</span>
                    </h3>
                    <span className="vp-card-hint">
                      为 WeSight / Claude Code / Codex / Lume 同步目录角色、Frontmatter 与只读红线
                    </span>
                  </div>
                  <span className={`vp-badge ${agentsFile ? "vp-badge-accent" : "vp-badge-warn"}`}>
                    {agentsFile
                      ? `已同步 · ${formatRelativeDate(agentsFile.stat.mtime)}`
                      : "未生成"}
                  </span>
                </div>

                <div className="vp-gov-aside-actions">
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs vp-btn-primary"
                    onClick={() =>
                      void runSafeAction(
                        "sync-agents",
                        async () => {
                          await plugin.bootstrapService.generateAgentsMd();
                          await runScan();
                        },
                        "同步 AGENTS.md 失败"
                      )
                    }
                    disabled={busyAction !== null}
                  >
                    <Icon name="bot" size={12} />
                    <span>{agentsFile ? "同步 AGENTS.md" : "生成 AGENTS.md"}</span>
                  </button>
                  {agentsFile && (
                    <button
                      type="button"
                      className="vp-btn vp-btn-xs"
                      onClick={uiAction(() => openFile(agentsFile.path), "操作失败，请重试并确认更改已保存")}
                    >
                      <Icon name="external-link" size={12} />
                      <span>打开查看</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() =>
                      void runSafeAction(
                        "export-rules",
                        async () => {
                          await plugin.bootstrapService.exportGovernanceRulesDoc();
                        },
                        "导出管理规范失败"
                      )
                    }
                    disabled={busyAction !== null}
                  >
                    <Icon name="file-text" size={12} />
                    <span>导出管理规范.md</span>
                  </button>
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() =>
                      void runSafeAction(
                        "create-bases",
                        async () => {
                          await plugin.bootstrapService.createStarterBases();
                        },
                        "生成 .base 视图失败"
                      )
                    }
                    disabled={busyAction !== null}
                  >
                    <Icon name="database" size={12} />
                    <span>生成 .base 视图</span>
                  </button>
                  <button
                    type="button"
                    className="vp-btn vp-btn-xs"
                    onClick={() =>
                      void runSafeAction(
                        "sync-core-config",
                        async () => {
                          await plugin.bootstrapService.applyRecommendedCoreConfig();
                        },
                        "同步核心配置失败"
                      )
                    }
                    disabled={busyAction !== null}
                  >
                    <Icon name="sliders" size={12} />
                    <span>同步核心配置</span>
                  </button>
                </div>
              </section>

              {/* Card 2: Always-Visible Live Undo Journal Timeline */}
              <section className="vp-card">
                <div className="vp-card-header">
                  <div>
                    <h3 className="vp-card-title">
                      <Icon name="history" size={15} className="vp-title-icon" />
                      <span>治理回滚时间线</span>
                      <span className="vp-badge vp-num">{undoEntries.length}</span>
                    </h3>
                    <span className="vp-card-hint">
                      移动、脱敏、补全与修链均自动留痕，随时可撤
                    </span>
                  </div>
                </div>

                {undoEntries.length === 0 ? (
                  <div className="vp-empty-inline">
                    暂无近期治理记录 — 执行任意治理动作后将实时出现在此时间线中
                  </div>
                ) : (
                  <div className="vp-undo-timeline">
                    {(() => {
                      const grouped: { entry: typeof undoEntries[number]; count: number }[] = [];
                      for (const u of undoEntries) {
                        const prev = grouped[grouped.length - 1];
                        if (
                          prev &&
                          prev.entry.action === u.action &&
                          prev.entry.description === u.description
                        ) {
                          prev.count += 1;
                        } else {
                          grouped.push({ entry: u, count: 1 });
                        }
                      }
                      return grouped.slice(0, 12).map(({ entry: u, count }) => (
                        <div key={u.id} className="vp-timeline-item">
                          <span className="vp-timeline-dot" />
                          <div className="vp-timeline-body">
                            <div className="vp-inline-flex">
                              <span className="vp-badge">{u.action}</span>
                              {count > 1 && (
                                <span className="vp-badge vp-badge-accent vp-num">×{count}</span>
                              )}
                            </div>
                            <span className="vp-row-title" title={u.description}>
                              {u.description}
                            </span>
                            <span className="vp-meta vp-num">
                              {u.timestamp.slice(5, 16).replace("T", " ")}
                            </span>
                            <button
                              type="button"
                              className="vp-btn vp-btn-xs"
                              onClick={() =>
                                void runSafeAction(
                                  `undo:${u.id}`,
                                  async () => {
                                    if (await plugin.undoJournal.undoById(u.id)) await runScan();
                                  },
                                  "撤销治理记录失败"
                                )
                              }
                              disabled={busyAction !== null}
                            >
                              <Icon name="undo-2" size={11} />
                              <span>撤销</span>
                            </button>
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                )}
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
};
