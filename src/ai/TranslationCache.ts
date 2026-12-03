import type { DataAdapter } from "obsidian";
import type { AlignedBlock, TranslationStyle } from "./TranslationService";

interface CacheEntry {
  filePath: string;
  style: TranslationStyle;
  contentHash: string;
  updatedAt: number;
  translatedTitle: string;
  blocks: Array<{ id: number; translation: string }>;
}

const MAX_CACHE_ENTRIES = 40;

export class TranslationCache {
  private pendingWrite = Promise.resolve();

  constructor(private adapter: DataAdapter, private path: string) {}

  async get(filePath: string, style: TranslationStyle): Promise<CacheEntry | undefined> {
    await this.pendingWrite;
    const entries = await this.readEntries();
    const entry = entries[`${filePath}::${style}`];
    return Array.isArray(entry?.blocks) ? entry : undefined;
  }

  save(
    filePath: string,
    style: TranslationStyle,
    contentHash: string,
    translatedTitle: string,
    blocks: AlignedBlock[],
  ): Promise<void> {
    const translated = blocks
      .filter((block) => block.translatable && block.translation.trim())
      .map(({ id, translation }) => ({ id, translation }));
    if (translated.length === 0) return Promise.resolve();

    const entry = { filePath, style, contentHash, updatedAt: Date.now(), translatedTitle, blocks: translated };
    this.pendingWrite = this.pendingWrite.then(async () => {
      const entries = await this.readEntries();
      entries[`${filePath}::${style}`] = entry;
      const ordered = Object.entries(entries)
        .sort(([, a], [, b]) => (b?.updatedAt ?? 0) - (a?.updatedAt ?? 0));
      const retained = Object.fromEntries(ordered.slice(0, MAX_CACHE_ENTRIES));
      await this.adapter.write(this.path, JSON.stringify({ version: 1, entries: retained }));
    }).catch(() => {
      console.warn("[VaultPilot] Could not write translation cache");
    });
    return this.pendingWrite;
  }

  private async readEntries(): Promise<Record<string, CacheEntry>> {
    try {
      if (await this.adapter.exists(this.path)) {
        const parsed = JSON.parse(await this.adapter.read(this.path)) as {
          entries?: Record<string, CacheEntry>;
        } | null;
        if (parsed?.entries && typeof parsed.entries === "object" && !Array.isArray(parsed.entries)) {
          return parsed.entries;
        }
      }
    } catch {
      // Corrupt or unavailable cache entries can be regenerated.
    }
    return {};
  }
}
