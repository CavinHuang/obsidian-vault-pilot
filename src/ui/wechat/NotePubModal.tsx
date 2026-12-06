import { App, Modal, Notice, sanitizeHTMLToDom, TFile } from "obsidian";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../../main";
import {
  loadCustomCssNote,
  prepareSingleArticleForMerge,
  publishMultiArticlesToWeChatDraft,
  publishNoteToWeChatDraft,
  renderVaultNoteForWeChat,
  resolveWeChatAccountName,
  runPostPublishQuickAdd,
  WeChatArticleMeta,
} from "../../features/WeChatFormatter";
import { WeChatMpAccount } from "../../settings/types";
import { uiAction } from "../../utils/uiAction";
import { Icon } from "../components/Icon";

type NotePubStatus = "init" | "rendering" | "done" | "error";

interface NoteQueueItem {
  note: TFile;
  id: string;
  title: string;
  status: NotePubStatus;
}

const SingleOrSequentialPubApp: React.FC<{
  modal: Modal;
  plugin: VaultPilotPlugin;
  notes: TFile[];
  initialAccountId: string;
}> = ({ modal, plugin, notes, initialAccountId }) => {
  const accounts: WeChatMpAccount[] = plugin.settings.wechatOptions.accounts;
  const [accountId, setAccountId] = useState(initialAccountId);
  const activeAccount = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null;

  const [message, setMessage] = useState("发布准备中…");
  const [cssContent, setCssContent] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [running, setRunning] = useState(false);

  const canceledRef = useRef(false);
  const styleRef = useRef<HTMLStyleElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (styleRef.current) styleRef.current.textContent = cssContent;
    if (bodyRef.current) {
      if (previewHtml) bodyRef.current.replaceChildren(sanitizeHTMLToDom(previewHtml));
      else bodyRef.current.empty();
    }
  }, [cssContent, previewHtml]);

  const executePublish = useCallback(
    async (chosenAccount: WeChatMpAccount | null) => {
      if (!chosenAccount) {
        setMessage("请先在设置中配置公众号账号");
        return;
      }
      if (!notes.length) {
        setMessage("没有需要发布的笔记");
        return;
      }
      setRunning(true);
      try {
        const opts = plugin.settings.wechatOptions;
        const customCss = await loadCustomCssNote(modal.app, opts.customCssNote || "");
        for (let i = 0; i < notes.length; i++) {
          if (canceledRef.current) return;
          const note = notes[i];
          setMessage(`正在渲染与发布（${i + 1}/${notes.length}）：${note.basename}`);
          const md = await modal.app.vault.cachedRead(note);
          const rendered = await renderVaultNoteForWeChat(
            modal.app,
            note,
            md,
            plugin.settings.wechatTheme,
            opts,
            customCss
          );
          if (canceledRef.current) return;
          setCssContent(rendered.scopedCss);
          setPreviewHtml(rendered.inlinedHtml || rendered.scopedHtml);

          const res = await publishNoteToWeChatDraft(
            modal.app,
            chosenAccount,
            rendered.meta,
            rendered.inlinedHtml,
            rendered.localImages,
            undefined,
            {
              imageFrameConfig: opts.imageFrameConfig,
              watermarkImage: opts.watermarkImage,
            }
          );

          if (opts.postPublishChoice?.trim()) {
            void runPostPublishQuickAdd(
              modal.app,
              note,
              resolveWeChatAccountName(accounts, chosenAccount.appid),
              res.mediaId,
              res.thumbMediaId,
              opts.postPublishChoice
            );
          }
        }
        setMessage("发布完成！");
        window.setTimeout(() => {
          if (!canceledRef.current) modal.close();
        }, 1600);
      } catch (err) {
        setMessage(`发布失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setRunning(false);
      }
    },
    [accounts, modal, notes, plugin]
  );

  // 3-second countdown auto-start (NoteToMP Pubview)
  const accountRef = useRef(activeAccount);
  accountRef.current = activeAccount;

  useEffect(() => {
    if (!notes.length || !accountRef.current) return;
    let countdown = 3;
    setMessage(`发布准备中！${countdown}s（可切换公众号或取消）`);
    const timer = window.setInterval(() => {
      countdown -= 1;
      if (canceledRef.current) {
        window.clearInterval(timer);
        return;
      }
      if (countdown > 0) {
        setMessage(`发布准备中！${countdown}s`);
      } else {
        window.clearInterval(timer);
        void executePublish(accountRef.current);
      }
    }, 1000);
    return () => {
      canceledRef.current = true;
      window.clearInterval(timer);
    };
  }, [executePublish, notes.length]);

  return (
    <div className="nmp-pub-root">
      <div className="nmp-pub-header">
        {running && <span className="nmp-spinner" />}
        <div className="nmp-pub-msg">{message}</div>
      </div>

      <div className="nmp-pub-content">
        <style ref={styleRef} />
        <div ref={bodyRef} />
      </div>

      <div className="nmp-pub-footer">
        <select
          className="nmp-select"
          disabled={running}
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
        >
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="nmp-btn"
          onClick={() => {
            canceledRef.current = true;
            modal.close();
          }}
        >
          取消发布
        </button>
      </div>
    </div>
  );
};

const MergePubApp: React.FC<{
  modal: Modal;
  plugin: VaultPilotPlugin;
  notes: TFile[];
  initialAccountId: string;
}> = ({ modal, plugin, notes, initialAccountId }) => {
  const accounts: WeChatMpAccount[] = plugin.settings.wechatOptions.accounts;
  const [accountId, setAccountId] = useState(initialAccountId);
  const activeAccount = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null;

  const [items, setItems] = useState<NoteQueueItem[]>(() =>
    notes.slice(0, 8).map((n) => ({
      note: n,
      id: n.path,
      title: n.basename,
      status: "init",
    }))
  );
  const [message, setMessage] = useState("可上下调整合集文章顺序（最多 8 篇笔记）");
  const [cssContent, setCssContent] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [publishing, setPublishing] = useState(false);

  const styleRef = useRef<HTMLStyleElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const canceledRef = useRef(false);

  useEffect(() => {
    if (styleRef.current) styleRef.current.textContent = cssContent;
    if (bodyRef.current) {
      if (previewHtml) bodyRef.current.replaceChildren(sanitizeHTMLToDom(previewHtml));
      else bodyRef.current.empty();
    }
  }, [cssContent, previewHtml]);

  const moveItem = (idx: number, delta: -1 | 1) => {
    if (publishing) return;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [picked] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, picked);
      return copy;
    });
  };

  const handlePublish = uiAction(async () => {
    if (!activeAccount) {
      setMessage("请先在设置中配置公众号账号");
      return;
    }
    if (!items.length) {
      setMessage("没有需要发布的笔记");
      return;
    }
    setPublishing(true);
    canceledRef.current = false;
    try {
      const opts = plugin.settings.wechatOptions;
      const customCss = await loadCustomCssNote(modal.app, opts.customCssNote || "");
      const prepared: Array<{
        note: TFile;
        meta: WeChatArticleMeta;
        html: string;
        thumbMediaId: string;
      }> = [];

      for (let i = 0; i < items.length; i++) {
        if (canceledRef.current) return;
        const item = items[i];
        setItems((prev) =>
          prev.map((p, idx) => (idx === i ? { ...p, status: "rendering" } : p))
        );
        setMessage(`正在渲染与上传配图 (${i + 1}/${items.length})：${item.title}`);

        const md = await modal.app.vault.cachedRead(item.note);
        const rendered = await renderVaultNoteForWeChat(
          modal.app,
          item.note,
          md,
          plugin.settings.wechatTheme,
          opts,
          customCss
        );
        setCssContent(rendered.scopedCss);
        setPreviewHtml(rendered.inlinedHtml || rendered.scopedHtml);

        const single = await prepareSingleArticleForMerge(
          modal.app,
          activeAccount,
          rendered.meta,
          rendered.inlinedHtml,
          rendered.localImages,
          {
            imageFrameConfig: opts.imageFrameConfig,
            watermarkImage: opts.watermarkImage,
          }
        );
        prepared.push({ note: item.note, ...single });
        setItems((prev) => prev.map((p, idx) => (idx === i ? { ...p, status: "done" } : p)));
      }

      setMessage("正在合并提交多图文草稿…");
      const res = await publishMultiArticlesToWeChatDraft(activeAccount, prepared);
      if (opts.postPublishChoice?.trim()) {
        for (const p of prepared) {
          void runPostPublishQuickAdd(
            modal.app,
            p.note,
            resolveWeChatAccountName(accounts, activeAccount.appid),
            res.mediaId,
            p.thumbMediaId,
            opts.postPublishChoice
          );
        }
      }
      setMessage("合并发布成功！已推送至草稿箱。");
      new Notice(`已合并推送 ${prepared.length} 篇文章到公众号草稿箱`);
      window.setTimeout(() => modal.close(), 1600);
    } catch (err) {
      setMessage(`发布失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPublishing(false);
    }
  }, "合并发布失败");

  const statusText: Record<NotePubStatus, string> = {
    init: "待处理",
    rendering: "渲染上传中…",
    done: "已就绪",
    error: "失败",
  };

  return (
    <div className="nmp-pub-root">
      <div className="nmp-pub-header">
        <div className="nmp-pub-msg">{message}</div>
      </div>

      <div className="nmp-pub-note-list">
        {items.map((item, idx) => (
          <div key={item.id} className="nmp-pub-note-row">
            <span className="nmp-pub-note-idx">{idx + 1}.</span>
            <span className="nmp-pub-note-title">{item.title}</span>
            <span className={`nmp-pub-status is-${item.status}`}>{statusText[item.status]}</span>
            <div className="nmp-pub-move-btns">
              <button
                type="button"
                disabled={publishing || idx === 0}
                onClick={() => moveItem(idx, -1)}
                title="上移"
              >
                <Icon name="chevron-up" size={12} />
              </button>
              <button
                type="button"
                disabled={publishing || idx === items.length - 1}
                onClick={() => moveItem(idx, 1)}
                title="下移"
              >
                <Icon name="chevron-down" size={12} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="nmp-pub-content">
        <style ref={styleRef} />
        <div ref={bodyRef} />
      </div>

      <div className="nmp-pub-footer">
        <select
          className="nmp-select"
          disabled={publishing}
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
        >
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.name}
            </option>
          ))}
        </select>
        <div className="nmp-pub-footer-actions">
          <button
            type="button"
            className="nmp-btn nmp-btn-primary"
            disabled={publishing}
            onClick={handlePublish}
          >
            {publishing ? "发布中..." : "发布"}
          </button>
          <button
            type="button"
            className="nmp-btn"
            onClick={() => {
              canceledRef.current = true;
              modal.close();
            }}
          >
            取消
          </button>
        </div>
      </div>
    </div>
  );
};

/** 1:1 port of NoteToMP `NotePubModal` supporting single/sequential & multi-article merged drafts. */
export class NotePubModal extends Modal {
  private root: Root | null = null;

  constructor(
    app: App,
    private plugin: VaultPilotPlugin,
    private notes: TFile[],
    private merge = false,
    private accountHint?: string
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle(this.merge ? "合并发布到公众号" : "发布公众号文章");
    this.modalEl.addClass("nmp-modal-pub");
    const accounts = this.plugin.settings.wechatOptions.accounts;
    const hinted = this.accountHint
      ? accounts.find((a) => a.name === this.accountHint || a.appid === this.accountHint || a.id === this.accountHint)
      : undefined;
    const initialAccountId =
      hinted?.id ||
      this.plugin.settings.wechatOptions.activeAccountId ||
      accounts[0]?.id ||
      "";

    this.root = createRoot(this.contentEl);
    this.root.render(
      this.merge ? (
        <MergePubApp
          modal={this}
          plugin={this.plugin}
          notes={this.notes}
          initialAccountId={initialAccountId}
        />
      ) : (
        <SingleOrSequentialPubApp
          modal={this}
          plugin={this.plugin}
          notes={this.notes}
          initialAccountId={initialAccountId}
        />
      )
    );
  }

  onClose(): void {
    this.root?.unmount();
    this.root = null;
    this.contentEl.empty();
  }
}
