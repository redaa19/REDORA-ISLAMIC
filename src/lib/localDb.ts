// Local-first IndexedDB persistence layer for REDORA.
// Stores all personal workspace records, spiritual collections, and preferences
// directly on the user's device without requiring authentication or a remote server.
// Automatically migrates any existing legacy localStorage records on first load.

import type { WorkspaceState } from '../types/redora';
import type { DhikrNotificationPrefs, NotificationLedger } from './notificationEngine';
import type { FiredLedger } from './adhanScheduler';

export const LOCAL_USER_ID = 'local-user';
export const REDORA_DB_NAME = 'redora_local_db_v1';
export const REDORA_DB_VERSION = 1;

export type LocalDbStore = 'workspace' | 'spiritual' | 'settings';

export type SpiritualReciterEntry = { reciterId: string; surahNumber: number; timestamp: string };
export type ReadingHistoryEntry = { surahNumber: number; page: number; timestamp: string };
export type CustomDhikrEntry = { id: string; arabic: string; target: number };

export interface HydratedLocalData {
  workspace: WorkspaceState | null;
  favReciters: string[] | null;
  recentlyPlayed: SpiritualReciterEntry[] | null;
  readingHistory: ReadingHistoryEntry[] | null;
  adhkarCounts: Record<string, number> | null;
  adhkarFavs: string[] | null;
  customDhikr: CustomDhikrEntry[] | null;
  duaFavs: string[] | null;
  islamicLibFavs: string[] | null;
  ext: Record<string, unknown> | null;
  theme: 'dark' | 'light' | null;
  dhikrNotifPrefs: Partial<DhikrNotificationPrefs> | null;
  firedLedger: FiredLedger | null;
  notifLedger: NotificationLedger | null;
  migratedCount: number;
  backend: 'indexeddb' | 'localstorage-fallback';
}

const STORES: LocalDbStore[] = ['workspace', 'spiritual', 'settings'];

export function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openRedoraDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(REDORA_DB_NAME, REDORA_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store);
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open REDORA IndexedDB'));
  });
}

function readLegacyJson<T>(keys: string[]): T | null {
  if (typeof localStorage === 'undefined') return null;
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) return JSON.parse(raw) as T;
    } catch {
      // ignore corrupted legacy entry and try next candidate
    }
  }
  return null;
}

function readLegacyRaw(key: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readAllFromStore(tx: IDBTransaction, storeName: LocalDbStore): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const store = tx.objectStore(storeName);
    const out: Record<string, unknown> = {};
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        out[String(cursor.key)] = cursor.value;
        cursor.continue();
      } else {
        resolve(out);
      }
    };
    cursorReq.onerror = () => reject(cursorReq.error ?? new Error(`Failed reading store ${storeName}`));
  });
}

export async function saveLocalRecord(store: LocalDbStore, key: string, value: unknown): Promise<boolean> {
  if (!isIndexedDbAvailable()) return false;
  let db: IDBDatabase | null = null;
  try {
    db = await openRedoraDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(store, 'readwrite');
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error(`Failed writing ${store}:${key}`));
    });
    return true;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function saveLocalBatch(
  entries: Array<{ store: LocalDbStore; key: string; value: unknown }>
): Promise<boolean> {
  if (entries.length === 0) return true;
  if (!isIndexedDbAvailable()) return false;
  let db: IDBDatabase | null = null;
  try {
    db = await openRedoraDb();
    const touchedStores = Array.from(new Set(entries.map((e) => e.store)));
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(touchedStores, 'readwrite');
      for (const entry of entries) {
        tx.objectStore(entry.store).put(entry.value, entry.key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed writing IndexedDB batch'));
    });
    return true;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function loadLocalRecord<T>(store: LocalDbStore, key: string): Promise<T | null> {
  if (!isIndexedDbAvailable()) return null;
  let db: IDBDatabase | null = null;
  try {
    db = await openRedoraDb();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db!.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result === undefined ? null : (req.result as T));
      req.onerror = () => reject(req.error ?? new Error(`Failed reading ${store}:${key}`));
    });
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

export async function loadAllLocalData(): Promise<HydratedLocalData> {
  let wsMap: Record<string, unknown> = {};
  let spMap: Record<string, unknown> = {};
  let stMap: Record<string, unknown> = {};
  let backend: 'indexeddb' | 'localstorage-fallback' = 'indexeddb';

  if (isIndexedDbAvailable()) {
    let db: IDBDatabase | null = null;
    try {
      db = await openRedoraDb();
      const tx = db.transaction(STORES, 'readonly');
      [wsMap, spMap, stMap] = await Promise.all([
        readAllFromStore(tx, 'workspace'),
        readAllFromStore(tx, 'spiritual'),
        readAllFromStore(tx, 'settings'),
      ]);
    } catch {
      backend = 'localstorage-fallback';
    } finally {
      db?.close();
    }
  } else {
    backend = 'localstorage-fallback';
  }

  const migrations: Array<{ store: LocalDbStore; key: string; value: unknown }> = [];

  const pickOrMigrate = <T>(
    store: LocalDbStore,
    map: Record<string, unknown>,
    key: string,
    legacyKeys: string[]
  ): T | null => {
    if (Object.prototype.hasOwnProperty.call(map, key) && map[key] !== undefined) {
      return map[key] as T;
    }
    const legacy = readLegacyJson<T>(legacyKeys);
    if (legacy !== null) {
      migrations.push({ store, key, value: legacy });
      return legacy;
    }
    return null;
  };

  const workspace = pickOrMigrate<WorkspaceState>('workspace', wsMap, 'state', [
    'redora_workspace_v1_local-user',
  ]);
  const favReciters = pickOrMigrate<string[]>('spiritual', spMap, 'favReciters', [
    'redora_fav_reciters_v1_local-user',
    'redora_fav_reciters_v1',
  ]);
  const recentlyPlayed = pickOrMigrate<SpiritualReciterEntry[]>('spiritual', spMap, 'recentlyPlayed', [
    'redora_recent_reciters_v1_local-user',
    'redora_recent_reciters_v1',
  ]);
  const readingHistory = pickOrMigrate<ReadingHistoryEntry[]>('spiritual', spMap, 'readingHistory', [
    'redora_quran_history_v1_local-user',
    'redora_quran_history_v1',
  ]);
  const adhkarCounts = pickOrMigrate<Record<string, number>>('spiritual', spMap, 'adhkarCounts', [
    'redora_adhkar_counts_v1_local-user',
    'redora_adhkar_counts_v1',
  ]);
  const adhkarFavs = pickOrMigrate<string[]>('spiritual', spMap, 'adhkarFavs', [
    'redora_adhkar_favs_v1_local-user',
    'redora_adhkar_favs_v1',
  ]);
  const customDhikr = pickOrMigrate<CustomDhikrEntry[]>('spiritual', spMap, 'customDhikr', [
    'redora_custom_dhikr_v1_local-user',
    'redora_custom_dhikr_v1',
  ]);
  const duaFavs = pickOrMigrate<string[]>('spiritual', spMap, 'duaFavs', [
    'redora_dua_favs_v1_local-user',
    'redora_dua_favs_v1',
  ]);
  const islamicLibFavs = pickOrMigrate<string[]>('spiritual', spMap, 'islamicLibFavs', [
    'redora_islamic_lib_favs_v1_local-user',
    'redora_islamic_lib_favs_v1',
  ]);
  const ext = pickOrMigrate<Record<string, unknown>>('settings', stMap, 'ext', ['redora_ext_settings_v1']);
  const dhikrNotifPrefs = pickOrMigrate<Partial<DhikrNotificationPrefs>>('settings', stMap, 'dhikrNotifPrefs', [
    'redora_dhikr_notif_prefs_v1',
  ]);
  const firedLedger = pickOrMigrate<FiredLedger>('settings', stMap, 'firedLedger', [
    'redora_adhan_fired_v1_local-user',
    'redora_adhan_fired_v1',
  ]);
  const notifLedger = pickOrMigrate<NotificationLedger>('settings', stMap, 'notifLedger', [
    'redora_dhikr_notif_ledger_v1_local-user',
    'redora_dhikr_notif_ledger_v1',
  ]);

  let theme: 'dark' | 'light' | null =
    stMap.theme === 'light' || stMap.theme === 'dark' ? stMap.theme : null;
  if (!theme) {
    const legacyTheme = readLegacyRaw('redora_theme');
    if (legacyTheme === 'light' || legacyTheme === 'dark') {
      theme = legacyTheme;
      migrations.push({ store: 'settings', key: 'theme', value: legacyTheme });
    }
  }

  if (backend === 'indexeddb' && migrations.length > 0) {
    await saveLocalBatch(migrations);
  }

  return {
    workspace,
    favReciters,
    recentlyPlayed,
    readingHistory,
    adhkarCounts,
    adhkarFavs,
    customDhikr,
    duaFavs,
    islamicLibFavs,
    ext,
    theme,
    dhikrNotifPrefs,
    firedLedger,
    notifLedger,
    migratedCount: migrations.length,
    backend,
  };
}

export interface LocalStorageSummary {
  usageBytes: number | null;
  quotaBytes: number | null;
  indexedDbReady: boolean;
}

export async function getLocalStorageSummary(): Promise<LocalStorageSummary> {
  const indexedDbReady = isIndexedDbAvailable();
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: typeof est.usage === 'number' ? est.usage : null,
        quotaBytes: typeof est.quota === 'number' ? est.quota : null,
        indexedDbReady,
      };
    } catch {
      // ignore storage estimate errors
    }
  }
  return { usageBytes: null, quotaBytes: null, indexedDbReady };
}

export function formatStorageBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
