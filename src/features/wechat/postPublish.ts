import { App, Notice, TFile } from "obsidian";
import { WeChatMpAccount } from "../../settings/types";

export interface PostPublishParams {
  notePath: string;
  publishedAt: string;
  status: "success";
  platform: "wechat";
  accountName: string;
  draftMediaId: string;
  coverMediaId: string;
}

interface QuickAddPluginShape {
  settings?: { choices?: Array<{ name?: string }> };
  api?: { executeChoice?: (name: string, params: PostPublishParams) => Promise<void> };
}

function getQuickAddPlugin(app: App): QuickAddPluginShape | null {
  const plugins = (app as unknown as { plugins?: { plugins?: Record<string, unknown> } })?.plugins
    ?.plugins;
  return (plugins?.quickadd as QuickAddPluginShape | undefined) ?? null;
}

/** Returns true when QuickAdd plugin is enabled and exposes executeChoice API. */
export function isQuickAddAvailable(app: App): boolean {
  const qa = getQuickAddPlugin(app);
  return Boolean(qa?.api && typeof qa.api.executeChoice === "function");
}

/** Checks whether the named QuickAdd choice exists. */
export function hasQuickAddChoice(app: App, name: string): boolean {
  const clean = name.trim();
  if (!clean) return false;
  const choices = getQuickAddPlugin(app)?.settings?.choices;
  return Array.isArray(choices) && choices.some((c) => c?.name === clean);
}

/** Resolves human-readable account name from configured accounts list. */
export function resolveWeChatAccountName(accounts: WeChatMpAccount[], appid: string): string {
  return accounts.find((a) => a.appid === appid || a.id === appid)?.name || appid;
}

/** Fires configured QuickAdd Choice after draft publish succeeds (non-throwing). */
export async function runPostPublishQuickAdd(
  app: App,
  note: TFile,
  accountName: string,
  draftMediaId: string,
  coverMediaId: string,
  choiceName: string
): Promise<void> {
  const cleanChoice = choiceName.trim();
  if (!cleanChoice) return;
  if (!isQuickAddAvailable(app)) {
    new Notice("发布后处理跳过：未检测到 QuickAdd 插件或 API 不可用");
    return;
  }
  if (!hasQuickAddChoice(app, cleanChoice)) {
    new Notice(`发布后处理跳过：未找到 QuickAdd Choice「${cleanChoice}」`);
    return;
  }
  const params: PostPublishParams = {
    notePath: note.path,
    publishedAt: new Date().toISOString(),
    status: "success",
    platform: "wechat",
    accountName,
    draftMediaId,
    coverMediaId,
  };
  try {
    await getQuickAddPlugin(app)?.api?.executeChoice?.(cleanChoice, params);
  } catch (err) {
    new Notice(`发布后处理执行失败：${err instanceof Error ? err.message : String(err)}`);
  }
}
