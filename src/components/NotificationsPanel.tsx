import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, Send, CheckCircle2, AlertTriangle, Info } from 'lucide-react';
import {
  buildNotificationPool,
  dispatchSystemNotification,
  getWebPushStatus,
  type DhikrNotifCategory,
  type DhikrNotifFrequencyMinutes,
  type DhikrNotificationPrefs,
} from '../lib/notificationEngine';
import type { Locale } from '../lib/i18n';
import { TiltCard3D } from './Spatial3D';

interface NotificationsPanelProps {
  locale: Locale;
  prefs: DhikrNotificationPrefs;
  onUpdate: (patch: Partial<DhikrNotificationPrefs>) => void;
  onInAppPreview: (title: string, body: string) => void;
}

const CATEGORIES: DhikrNotifCategory[] = ['morning', 'evening', 'daily', 'duas', 'reminders'];
const FREQUENCIES: DhikrNotifFrequencyMinutes[] = [30, 60, 120, 180];

export const NotificationsPanel: React.FC<NotificationsPanelProps> = ({
  locale,
  prefs,
  onUpdate,
  onInAppPreview,
}) => {
  const { t } = useTranslation();
  const [perm, setPerm] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const pushStatus = getWebPushStatus();

  const requestPermission = async () => {
    setStatusMsg(null);
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPerm('unsupported');
      setStatusMsg({ kind: 'warn', text: t('notifications.unsupported') });
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setPerm(result);
      if (result === 'granted') {
        onUpdate({ enabled: true });
        setStatusMsg({ kind: 'ok', text: t('notifications.permissionGranted') });
      } else {
        setStatusMsg({ kind: 'warn', text: t('notifications.permissionDenied') });
      }
    } catch {
      setStatusMsg({ kind: 'warn', text: t('notifications.permissionDenied') });
    }
  };

  const handleTest = async () => {
    setStatusMsg(null);
    const pool = buildNotificationPool();
    const activeCats = CATEGORIES.filter((c) => prefs.categories[c]);
    const item = pool.find((p) => activeCats.includes(p.category)) ?? pool[0];
    if (!item) return;

    const title = locale === 'ar' ? item.titleAr : item.titleEn;
    const body = locale === 'ar' ? item.bodyAr : item.bodyEn;
    onInAppPreview(title, body);

    if (perm !== 'granted') {
      setStatusMsg({ kind: 'warn', text: t('notifications.testInAppOnly') });
      return;
    }
    const res = await dispatchSystemNotification(item, locale, `redora-test-${Date.now()}`);
    if (res === 'shown_sw' || res === 'shown_window') {
      setStatusMsg({ kind: 'ok', text: t('notifications.testSent') });
    } else {
      setStatusMsg({ kind: 'warn', text: t('notifications.testInAppOnly') });
    }
  };

  const toggleCategory = (cat: DhikrNotifCategory) => {
    onUpdate({
      categories: {
        ...prefs.categories,
        [cat]: !prefs.categories[cat],
      },
    });
  };

  return (
    <TiltCard3D maxTilt={1.2} className="glass-panel rounded-[28px] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-slate-900 dark:text-white">
            <Bell className="h-5 w-5 text-emerald-700 dark:text-emerald-400" />
            {t('notifications.title')}
          </h2>
          <p className="mt-1 max-w-2xl text-xs text-slate-600 dark:text-slate-300">
            {t('notifications.subtitle')}
          </p>
        </div>

        <button
          type="button"
          aria-pressed={prefs.enabled}
          onClick={() => {
            if (!prefs.enabled && perm !== 'granted' && perm !== 'unsupported') {
              void requestPermission();
            } else {
              onUpdate({ enabled: !prefs.enabled });
            }
          }}
          className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
            prefs.enabled ? 'accent-btn' : 'bg-black/10 text-slate-600 dark:bg-white/10 dark:text-slate-300'
          }`}
        >
          {t('notifications.enableLabel')}: {prefs.enabled ? t('common.on') : t('common.off')}
        </button>
      </div>

      {/* Permission & Test Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-black/[0.035] p-4 text-xs dark:bg-white/[0.05]">
        <div className="space-y-0.5">
          <div className="font-semibold text-slate-900 dark:text-white">
            {t('notifications.permissionLabel')}:{' '}
            <span
              className={
                perm === 'granted'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : perm === 'denied'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400'
              }
            >
              {t(`notifications.perm_${perm}`, { defaultValue: perm })}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {pushStatus.swSupported ? t('notifications.swReady') : t('notifications.swUnavailable')}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {perm !== 'granted' && perm !== 'unsupported' && (
            <button
              type="button"
              onClick={requestPermission}
              className="rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-600"
            >
              {t('notifications.allowBtn')}
            </button>
          )}
          <button
            type="button"
            onClick={handleTest}
            className="flex items-center gap-1.5 rounded-xl bg-black/[0.07] px-3.5 py-2 text-xs font-medium hover:bg-black/12 dark:bg-white/[0.1] dark:hover:bg-white/[0.16]"
          >
            <Send className="h-3.5 w-3.5" />
            {t('notifications.sendTestBtn')}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          role={statusMsg.kind === 'warn' ? 'alert' : 'status'}
          aria-live="polite"
          className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs ${
            statusMsg.kind === 'ok'
              ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-200'
              : 'bg-amber-500/15 text-amber-900 dark:text-amber-200'
          }`}
        >
          {statusMsg.kind === 'ok' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Morning & Evening Times + Frequency */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="rounded-2xl bg-black/[0.035] p-4 space-y-2.5 dark:bg-white/[0.05]">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>{t('notifications.morningTime')}</span>
            <input
              type="checkbox"
              aria-label={t('notifications.morningTime')}
              checked={prefs.morningEnabled}
              onChange={(e) => onUpdate({ morningEnabled: e.target.checked })}
              className="accent-emerald-600"
            />
          </div>
          <input
            type="time"
            aria-label={t('notifications.morningTime')}
            value={prefs.morningTime}
            disabled={!prefs.morningEnabled}
            onChange={(e) => onUpdate({ morningTime: e.target.value })}
            className="w-full rounded-xl border border-black/10 bg-white/70 px-3 py-2 font-mono-nums text-sm disabled:opacity-50 dark:border-white/10 dark:bg-black/30"
          />
        </div>

        <div className="rounded-2xl bg-black/[0.035] p-4 space-y-2.5 dark:bg-white/[0.05]">
          <div className="flex items-center justify-between text-xs font-semibold">
            <span>{t('notifications.eveningTime')}</span>
            <input
              type="checkbox"
              aria-label={t('notifications.eveningTime')}
              checked={prefs.eveningEnabled}
              onChange={(e) => onUpdate({ eveningEnabled: e.target.checked })}
              className="accent-emerald-600"
            />
          </div>
          <input
            type="time"
            aria-label={t('notifications.eveningTime')}
            value={prefs.eveningTime}
            disabled={!prefs.eveningEnabled}
            onChange={(e) => onUpdate({ eveningTime: e.target.value })}
            className="w-full rounded-xl border border-black/10 bg-white/70 px-3 py-2 font-mono-nums text-sm disabled:opacity-50 dark:border-white/10 dark:bg-black/30"
          />
        </div>

        <div className="rounded-2xl bg-black/[0.035] p-4 space-y-2.5 dark:bg-white/[0.05]">
          <label className="block text-xs font-semibold">{t('notifications.frequencyLabel')}</label>
          <select
            value={prefs.intervalMinutes}
            onChange={(e) => onUpdate({ intervalMinutes: Number(e.target.value) as DhikrNotifFrequencyMinutes })}
            className="w-full rounded-xl border border-black/10 bg-white/70 px-3 py-2 text-sm dark:border-white/10 dark:bg-black/30"
          >
            {FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {t(`notifications.freq_${f}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Category Toggles */}
      <div className="space-y-2">
        <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
          {t('notifications.categoriesLabel')}
        </div>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((cat) => {
            const on = prefs.categories[cat];
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={on}
                onClick={() => toggleCategory(cat)}
                className={`rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                  on ? 'bg-emerald-700 text-white' : 'bg-black/[0.05] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300'
                }`}
              >
                {t(`notifications.cat_${cat}`)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Honest Background / Closed-Browser Disclosure */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-black/10 bg-black/[0.03] p-3.5 text-[11px] leading-relaxed text-slate-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#b48a3e] dark:text-[#d4af63]" />
        <span>
          {pushStatus.vapidConfigured
            ? t('notifications.pushConfiguredNote')
            : t('notifications.browserScopeNote')}
        </span>
      </div>
    </TiltCard3D>
  );
};
