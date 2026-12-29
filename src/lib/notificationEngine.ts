// Bilingual Islamic Dhikr & Dua notification engine.
// Reuses verified existing ADHKAR_CATALOG & getIslamicLibrary() items — zero invented texts.
// Supports Service Worker notification dispatch, click-to-navigate routes,
// morning/evening dedicated windows, configurable interval frequency, and duplicate prevention.

import { ADHKAR_CATALOG } from './adhkarDuasCatalog';
import { getIslamicLibraryItems } from './islamicLibrary';
import type { Locale } from './i18n';

export type DhikrNotifCategory = 'morning' | 'evening' | 'daily' | 'duas' | 'reminders';
export type DhikrNotifFrequencyMinutes = 30 | 60 | 120 | 180;

export interface DhikrNotificationPrefs {
  enabled: boolean;
  morningEnabled: boolean;
  morningTime: string; // HH:mm
  eveningEnabled: boolean;
  eveningTime: string; // HH:mm
  intervalMinutes: DhikrNotifFrequencyMinutes;
  categories: Record<DhikrNotifCategory, boolean>;
}

export const DEFAULT_DHIKR_NOTIF_PREFS: DhikrNotificationPrefs = {
  enabled: false,
  morningEnabled: true,
  morningTime: '06:30',
  eveningEnabled: true,
  eveningTime: '17:30',
  intervalMinutes: 120,
  categories: {
    morning: true,
    evening: true,
    daily: true,
    duas: true,
    reminders: true,
  },
};

export interface NotificationContentItem {
  id: string;
  category: DhikrNotifCategory;
  titleAr: string;
  titleEn: string;
  bodyAr: string;
  bodyEn: string;
  route: 'adhkar' | 'duas' | 'islamic';
}

export interface NotificationLedger {
  morningDate?: string;
  eveningDate?: string;
  lastIntervalMs?: number;
  lastMorningItemId?: string;
  lastEveningItemId?: string;
  lastIntervalItemId?: string;
  /** @deprecated Legacy single-cursor field kept for backward compatibility. */
  lastItemId?: string;
}

const NOTIF_PREFS_KEY = 'redora_dhikr_notif_prefs_v1';
const NOTIF_LEDGER_KEY_PREFIX = 'redora_dhikr_notif_ledger_v1_';

export function loadDhikrNotifPrefs(): DhikrNotificationPrefs {
  if (typeof window === 'undefined') return DEFAULT_DHIKR_NOTIF_PREFS;
  try {
    const raw = window.localStorage.getItem(NOTIF_PREFS_KEY);
    if (!raw) return DEFAULT_DHIKR_NOTIF_PREFS;
    const parsed = JSON.parse(raw) as Partial<DhikrNotificationPrefs>;
    return {
      ...DEFAULT_DHIKR_NOTIF_PREFS,
      ...parsed,
      categories: {
        ...DEFAULT_DHIKR_NOTIF_PREFS.categories,
        ...(parsed.categories ?? {}),
      },
    };
  } catch {
    return DEFAULT_DHIKR_NOTIF_PREFS;
  }
}

export function saveDhikrNotifPrefs(prefs: DhikrNotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

export function loadNotificationLedger(scopeKey: string): NotificationLedger {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${NOTIF_LEDGER_KEY_PREFIX}${scopeKey}`);
    return raw ? (JSON.parse(raw) as NotificationLedger) : {};
  } catch {
    return {};
  }
}

export function saveNotificationLedger(scopeKey: string, ledger: NotificationLedger): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${NOTIF_LEDGER_KEY_PREFIX}${scopeKey}`, JSON.stringify(ledger));
  } catch {
    // ignore quota errors
  }
}

export function buildNotificationPool(): NotificationContentItem[] {
  const items: NotificationContentItem[] = [];

  for (const a of ADHKAR_CATALOG) {
    if (a.category === 'morning') {
      items.push({
        id: `adh-${a.id}`,
        category: 'morning',
        titleAr: 'أذكار الصباح',
        titleEn: 'Morning Adhkar',
        bodyAr: `${a.arabic} (${a.sourceAr})`,
        bodyEn: `${a.meaningEn} — ${a.sourceEn}`,
        route: 'adhkar',
      });
    } else if (a.category === 'evening') {
      items.push({
        id: `adh-${a.id}`,
        category: 'evening',
        titleAr: 'أذكار المساء',
        titleEn: 'Evening Adhkar',
        bodyAr: `${a.arabic} (${a.sourceAr})`,
        bodyEn: `${a.meaningEn} — ${a.sourceEn}`,
        route: 'adhkar',
      });
    } else {
      items.push({
        id: `adh-${a.id}`,
        category: 'daily',
        titleAr: 'ذكر اليوم',
        titleEn: 'Daily Dhikr',
        bodyAr: `${a.arabic} (${a.sourceAr})`,
        bodyEn: `${a.meaningEn} — ${a.sourceEn}`,
        route: 'adhkar',
      });
    }
  }

  for (const lib of getIslamicLibraryItems()) {
    const cleanId = lib.id.startsWith('lib-') ? lib.id : `lib-${lib.id}`;
    if (lib.category === 'quranic_dua' || lib.category === 'prophetic_dua') {
      items.push({
        id: cleanId,
        category: 'duas',
        titleAr: 'دعاء مأثور',
        titleEn: 'Authentic Dua',
        bodyAr: `${lib.arabic} (${lib.referenceAr})`,
        bodyEn: `${lib.meaningEn} — ${lib.referenceEn}`,
        route: 'duas',
      });
    } else if (lib.category === 'verse' || lib.category === 'hadith') {
      items.push({
        id: cleanId,
        category: 'reminders',
        titleAr: lib.category === 'verse' ? 'آية للتأمل' : 'تذكير إيماني',
        titleEn: lib.category === 'verse' ? 'Quranic Reflection' : 'Islamic Reminder',
        bodyAr: `${lib.arabic} (${lib.referenceAr})`,
        bodyEn: `${lib.meaningEn} — ${lib.referenceEn}`,
        route: 'islamic',
      });
    }
  }

  return items;
}

function parseTimeToMinutes(hhmm: string, fallbackMin: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return fallbackMin;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return fallbackMin;
  }
  return h * 60 + min;
}

export function pickNotificationItem(
  pool: NotificationContentItem[],
  allowedCategories: DhikrNotifCategory[],
  lastItemId?: string
): NotificationContentItem | null {
  const filtered = pool.filter((item) => allowedCategories.includes(item.category));
  if (filtered.length === 0) return null;
  if (filtered.length === 1) return filtered[0];
  const idx = lastItemId ? filtered.findIndex((i) => i.id === lastItemId) : -1;
  return filtered[(idx + 1) % filtered.length];
}

export interface EvaluateDhikrNotificationInput {
  nowMs: number;
  dateKey: string;
  minutesSinceMidnight: number;
  prefs: DhikrNotificationPrefs;
  ledger: NotificationLedger;
  doNotDisturb: boolean;
  pool: NotificationContentItem[];
}

export interface DhikrNotificationEvent {
  kind: 'morning' | 'evening' | 'interval';
  item: NotificationContentItem;
  tag: string;
  nextLedger: NotificationLedger;
}

/**
 * Pure notification scheduler evaluation (unit-testable, zero side effects).
 * Prevents duplicate Morning, Evening, or interval notifications.
 */
export function evaluateDhikrNotificationTick(
  input: EvaluateDhikrNotificationInput
): DhikrNotificationEvent | null {
  const { nowMs, dateKey, minutesSinceMidnight, prefs, ledger, doNotDisturb, pool } = input;
  if (!prefs.enabled || doNotDisturb || pool.length === 0) return null;

  // 1. Dedicated Morning Adhkar window (within 30m of target time, once per day)
  if (prefs.morningEnabled && prefs.categories.morning && ledger.morningDate !== dateKey) {
    const target = parseTimeToMinutes(prefs.morningTime, 6 * 60 + 30);
    const diff = minutesSinceMidnight - target;
    if (diff >= 0 && diff <= 30) {
      const prevMorningId = ledger.lastMorningItemId ?? ledger.lastItemId;
      const item = pickNotificationItem(pool, ['morning'], prevMorningId);
      if (item) {
        return {
          kind: 'morning',
          item,
          tag: `redora-morning-${dateKey}`,
          nextLedger: {
            ...ledger,
            morningDate: dateKey,
            lastIntervalMs: nowMs,
            lastMorningItemId: item.id,
            lastItemId: item.id,
          },
        };
      }
    }
  }

  // 2. Dedicated Evening Adhkar window (within 30m of target time, once per day)
  if (prefs.eveningEnabled && prefs.categories.evening && ledger.eveningDate !== dateKey) {
    const target = parseTimeToMinutes(prefs.eveningTime, 17 * 60 + 30);
    const diff = minutesSinceMidnight - target;
    if (diff >= 0 && diff <= 30) {
      const prevEveningId = ledger.lastEveningItemId ?? ledger.lastItemId;
      const item = pickNotificationItem(pool, ['evening'], prevEveningId);
      if (item) {
        return {
          kind: 'evening',
          item,
          tag: `redora-evening-${dateKey}`,
          nextLedger: {
            ...ledger,
            eveningDate: dateKey,
            lastIntervalMs: nowMs,
            lastEveningItemId: item.id,
            lastItemId: item.id,
          },
        };
      }
    }
  }

  // 3. Periodic Dhikr / Dua / Reminder notifications
  const intervalCats: DhikrNotifCategory[] = (['daily', 'duas', 'reminders'] as DhikrNotifCategory[]).filter(
    (c) => prefs.categories[c]
  );
  if (intervalCats.length === 0) return null;

  const intervalMs = Math.max(30, prefs.intervalMinutes) * 60 * 1000;
  const lastMs = ledger.lastIntervalMs ?? 0;
  // First enable records timestamp so it waits cleanly one interval instead of spamming immediately
  if (lastMs === 0) return null;
  if (nowMs - lastMs >= intervalMs) {
    const prevIntervalId = ledger.lastIntervalItemId ?? ledger.lastItemId;
    const item = pickNotificationItem(pool, intervalCats, prevIntervalId);
    if (item) {
      const slot = Math.floor(nowMs / intervalMs);
      return {
        kind: 'interval',
        item,
        tag: `redora-dhikr-slot-${slot}`,
        nextLedger: {
          ...ledger,
          lastIntervalMs: nowMs,
          lastIntervalItemId: item.id,
          lastItemId: item.id,
        },
      };
    }
  }

  return null;
}

export async function dispatchSystemNotification(
  item: NotificationContentItem,
  locale: Locale,
  tag: string
): Promise<'shown_sw' | 'shown_window' | 'denied' | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (window.Notification.permission !== 'granted') {
    return 'denied';
  }
  const title = locale === 'ar' ? item.titleAr : item.titleEn;
  const body = locale === 'ar' ? item.bodyAr : item.bodyEn;
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  // Prefer Service Worker notification so clicks reliably focus/route the REDORA window
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.active) {
        reg.active.postMessage({
          type: 'REDORA_SHOW_NOTIFICATION',
          payload: { title, body, tag, dir, lang: locale, route: item.route },
        });
        return 'shown_sw';
      }
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag,
          dir,
          lang: locale,
          data: { route: item.route },
        });
        return 'shown_sw';
      }
    }
  } catch {
    // Fall back to window Notification constructor
  }

  try {
    const n = new window.Notification(title, {
      body,
      icon: '/icon.svg',
      tag,
      dir,
      lang: locale,
    });
    n.onclick = () => {
      window.focus();
      window.dispatchEvent(new CustomEvent('redora-navigate', { detail: { route: item.route } }));
      n.close();
    };
    return 'shown_window';
  } catch {
    return 'unsupported';
  }
}

export async function registerRedoraServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export function getWebPushStatus(): {
  swSupported: boolean;
  pushSupported: boolean;
  vapidConfigured: boolean;
} {
  const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const pushSupported = typeof window !== 'undefined' && 'PushManager' in window;
  const vapidKey = (import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY as string | undefined)?.trim() ?? '';
  return {
    swSupported,
    pushSupported,
    vapidConfigured: vapidKey.length > 20,
  };
}
