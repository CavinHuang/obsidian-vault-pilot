/** Runtime state persistence: token / cursor / context_token / quota (state.json in the plugin data dir) */
import type { App } from 'obsidian';

export interface BotState {
  token: string;
  botId: string;
  baseUrl: string; // the gateway may return a dedicated baseurl on scan
  scannedUser: string; // ilink_user_id of the user who scanned
  cursor: string;
  contextTokens: Record<string, string>;
  /** Retained outbox originals: skip the same content for the same recipient after restart. */
  outboxSent: Record<string, { recipient: string; hash: string }>;
  pausedUntil: number; // pause deadline after session expiry
  dedup: string[]; // recent-message dedup ring
  /** typing_ticket per ilink_user_id, with the time it was fetched (valid ~24h) */
  typingTickets: Record<string, { ticket: string; at: number }>;
  lastError: string;
}

/**
 * How many recent message keys to remember. Large enough that a gateway
 * replaying a big backlog after a reconnect still deduplicates.
 */
const DEDUP_KEEP = 2000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isOutboxEntry(value: unknown): value is { recipient: string; hash: string } {
  return isRecord(value) && typeof value.recipient === 'string' && typeof value.hash === 'string';
}

function isTypingTicket(value: unknown): value is { ticket: string; at: number } {
  return isRecord(value) && typeof value.ticket === 'string' && isTimestamp(value.at);
}

export class StateStore {
  private state: BotState;
  /** index over state.dedup so lookups are O(1) instead of scanning the ring per message */
  private dedupSet = new Set<string>();
  private saveTimer: number | null = null;
  /** last successful serialization; saves are skipped while the content is unchanged.
   * The poll loop calls saveNow() every round, and on iCloud-synced vaults every
   * write from two devices can fork a "state 2.json" conflict copy — so idle
   * rounds must not touch the disk at all. */
  private lastSavedJson: string | null = null;
  /** last save error, so a persistent failure is logged once instead of every retry */
  private saveError: string | null = null;

  constructor(
    private app: App,
    private file: string,
    /** pre-0.1.4 location, migrated on first read if the new file is absent */
    private legacyFile?: string,
  ) {
    this.state = this.load();
  }

  private emptyState(): BotState {
    return {
      token: '',
      botId: '',
      baseUrl: '',
      scannedUser: '',
      cursor: '',
      contextTokens: {},
      outboxSent: {},
      pausedUntil: 0,
      dedup: [],
      typingTickets: {},
      lastError: '',
    };
  }

  private load(): BotState {
    return this.emptyState();
  }

  /** adapter reads are async; await once at plugin startup */
  async init(): Promise<void> {
    for (const path of [this.file, this.legacyFile]) {
      if (!path) break;
      try {
        if (await this.app.vault.adapter.exists(path)) {
          const raw = await this.app.vault.adapter.read(path);
          const parsed: unknown = JSON.parse(raw);
          let damaged = !isRecord(parsed);
          const record = isRecord(parsed) ? parsed : {};
          const readString = (key: string): string => {
            const value = record[key];
            if (value === undefined) return '';
            if (typeof value === 'string') return value;
            damaged = true;
            return '';
          };
          const readMap = <T>(key: string, valid: (entry: unknown) => entry is T): Record<string, T> => {
            const value = record[key];
            if (value === undefined) return {};
            if (!isRecord(value)) {
              damaged = true;
              return {};
            }
            return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, T] => {
              if (valid(entry[1])) return true;
              damaged = true;
              return false;
            }));
          };
          const history = record.dedup;
          const dedup = Array.isArray(history)
            ? history.filter((entry: unknown): entry is string => typeof entry === 'string').slice(-DEDUP_KEEP)
            : [];
          if (history !== undefined && (!Array.isArray(history) || dedup.length !== history.length)) {
            damaged = true;
          }
          const pausedUntil = record.pausedUntil;
          if (pausedUntil !== undefined && !isTimestamp(pausedUntil)) damaged = true;

          // 单个历史/缓存字段损坏不能污染类型，也不能抹掉仍有效的登录凭据。
          const hadLegacy = 'quotaTimes' in record || 'lastPollAt' in record;
          delete record.quotaTimes;
          delete record.lastPollAt;
          this.state = {
            ...record, // 保留新版本未知字段，避免旧版本一次业务写入丢失它们。
            token: readString('token'),
            botId: readString('botId'),
            baseUrl: readString('baseUrl'),
            scannedUser: readString('scannedUser'),
            cursor: readString('cursor'),
            contextTokens: readMap('contextTokens', (entry): entry is string => typeof entry === 'string'),
            outboxSent: readMap('outboxSent', isOutboxEntry),
            pausedUntil: isTimestamp(pausedUntil) ? pausedUntil : 0,
            dedup,
            typingTickets: readMap('typingTickets', isTypingTicket),
            lastError: readString('lastError'),
          };
          if (damaged) console.warn('wxlink: invalid saved state fields were skipped; original file was not changed');
          this.dedupSet = new Set(this.state.dedup);
          const json = JSON.stringify(this.state);
          // remember the clean serialization so an unchanged first saveNow() is a no-op
          this.lastSavedJson = json;
          if (hadLegacy && !damaged) {
            // one-time cleanup write so the dropped fields don't linger on disk forever
            try {
              await this.app.vault.adapter.write(this.file, json);
            } catch {
              /* cosmetic: the fields are gone from memory either way */
            }
          }
          return; // a legacy state.json is read as-is; the next save writes it to the new location
        }
      } catch {
        // JSON 解析异常可能携带原始凭据；只记录固定文案，且空闲保存不能覆盖损坏文件。
        this.lastSavedJson = JSON.stringify(this.state);
        console.warn('wxlink: saved state could not be read; original file was not changed');
      }
    }
  }

  get(): BotState {
    return this.state;
  }

  update(mutator: (s: BotState) => void): void {
    mutator(this.state);
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveNow();
    }, 300);
  }

  async saveNow(): Promise<void> {
    // Trim the dedup ring to keep state.json from growing unbounded
    if (this.state.dedup.length > DEDUP_KEEP) {
      this.state.dedup = this.state.dedup.slice(-DEDUP_KEEP);
      this.dedupSet = new Set(this.state.dedup); // keep the index in sync with the trimmed array
    }
    const json = JSON.stringify(this.state);
    if (json === this.lastSavedJson) return; // nothing changed: no disk write, no iCloud conflict
    try {
      await this.app.vault.adapter.write(this.file, json);
      this.lastSavedJson = json;
      this.saveError = null;
    } catch (e) {
      // Never swallow this silently again: a failed write means the binding is
      // memory-only and the user will be asked to re-scan on the next start.
      const msg = String((e as Error)?.message ?? e);
      if (msg !== this.saveError) {
        this.saveError = msg;
        console.error('wxlink: cannot persist state; login and message history changes may not survive restart');
      }
    }
  }

  /** Message dedup: returns true if this key was already seen */
  seen(key: string): boolean {
    if (this.dedupSet.has(key)) return true;
    this.dedupSet.add(key);
    this.state.dedup.push(key);
    this.scheduleSave();
    return false;
  }
}
