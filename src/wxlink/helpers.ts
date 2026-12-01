import type { WXLinkSettings } from "../settings/types";

export const WXLINK_FOLDER_KEYS = [
  "inboxFolder",
  "singleNoteFolder",
  "articleFolder",
  "attachmentFolder",
  "outboxFolder",
] as const satisfies readonly (keyof WXLinkSettings)[];

/** Pre-rename inbox root. Keep writing there when a vault already has that tree. */
export const LEGACY_INBOX_FOLDER = "WeLink";

function remapDefaultRoot(value: string, from: string, to: string): string {
  if (value === from) return to;
  if (value.startsWith(`${from}/`)) return `${to}${value.slice(from.length)}`;
  return value;
}

/** If the vault still has WeLink/ and no WXLink/, keep the old folder tree instead of creating a parallel one. */
export function adoptLegacyFolderDefaults(
  settings: WXLinkSettings,
  defaultInboxFolder: string,
  hasLegacyInbox: boolean,
  hasDefaultInbox: boolean,
): WXLinkSettings {
  if (settings.inboxFolder !== defaultInboxFolder) return settings;
  if (!hasLegacyInbox || hasDefaultInbox) return settings;
  const from = defaultInboxFolder;
  const to = LEGACY_INBOX_FOLDER;
  return {
    ...settings,
    inboxFolder: remapDefaultRoot(settings.inboxFolder, from, to),
    singleNoteFolder: remapDefaultRoot(settings.singleNoteFolder, from, to),
    articleFolder: remapDefaultRoot(settings.articleFolder, from, to),
    attachmentFolder: remapDefaultRoot(settings.attachmentFolder, from, to),
    outboxFolder: remapDefaultRoot(settings.outboxFolder, from, to),
  };
}

/** A marker must be one visible line, so matching it at the start of a message stays predictable. */
export function isValidSingleNoteMarker(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !/[\r\n]/.test(value);
}
