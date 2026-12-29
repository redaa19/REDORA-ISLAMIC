import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { format } from 'date-fns';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal, Sun, Moon, Languages, Volume2, BellRing, X } from 'lucide-react';

import type {
  DailyCheckin,
  GoalHorizon,
  PrayerName,
  PrayerStatus,
  ShelfItem,
  Task,
  UserProfile,
  WorkspacePreferences,
  WorkspaceState,
} from './types/redora';
import { parseRedoraBackupJson } from './lib/backup';
import {
  LOCAL_USER_ID,
  isIndexedDbAvailable,
  loadAllLocalData,
  loadLocalRecord,
  saveLocalBatch,
  saveLocalRecord,
} from './lib/localDb';
import {
  buildNotificationPool,
  dispatchSystemNotification,
  evaluateDhikrNotificationTick,
  loadDhikrNotifPrefs,
  loadNotificationLedger,
  saveDhikrNotifPrefs,
  saveNotificationLedger,
  type DhikrNotificationPrefs,
  type NotificationLedger,
} from './lib/notificationEngine';
import { loadWorkspace, saveWorkspace } from './lib/storage';
import {
  calculateDailyPrayerBundle,
  calculateNextDayFajr,
  formatPrayerTime,
  getDatePartsInTimezone,
  getMinutesSinceMidnightInTimezone,
  getNextPrayer,
  PRAYER_ORDER,
  resolveProfileTimezone,
  type PrayerScheduleItem,
} from './lib/prayerTimes';
import {
  AMBIENT_TRACKS,
  adhanPlayer,
  audioEngine,
  type AdhanPlaybackState,
  type AmbientTrack,
} from './lib/audio';
import {
  BUILTIN_ADHAN_VOICES,
  DEFAULT_REAL_ADHAN_ID,
  isRealAdhanVoice,
  listCustomAdhanVoices,
  type AdhanVoiceEntry,
} from './lib/adhanCatalog';
import {
  evaluateAdhanTick,
  loadFiredLedger,
  markPrayerFired,
  saveFiredLedger,
  type FiredLedger,
} from './lib/adhanScheduler';
import { TRANSLATIONS } from './lib/i18n';
import { syncI18nLanguage } from './lib/i18nConfig';
import {
  buildSurahAudioUrl,
  getDefaultSurahForReciter,
  loadActiveCatalog,
  localizeStationName,
  pickDefaultReciter,
  refreshCatalogFromUpstream,
  resetCatalogToBundled,
  type QuranCatalogSnapshot,
  type RadioStation,
  type Reciter,
} from './lib/reciters';
import { ALL_SURAHS } from './lib/quranCatalog';

import { DynamicIsland } from './components/DynamicIsland';
import { Dock, type ExtendedRoute } from './components/Dock';
import { ControlCenter } from './components/ControlCenter';
import { SpatialBackdrop } from './components/Spatial3D';
import { OnboardingModal } from './components/OnboardingModal';

import { DesktopView } from './views/DesktopView';
import { CheckinView } from './views/CheckinView';
import { TasksView } from './views/TasksView';
import { HabitsView } from './views/HabitsView';
import { GoalsView } from './views/GoalsView';
import { AnalyticsView } from './views/AnalyticsView';
import { IslamicView } from './views/IslamicView';
import { QuranCenterView } from './views/QuranCenterView';
import { RecitersView } from './views/RecitersView';
import { AdhkarView } from './views/AdhkarView';
import { DuasView } from './views/DuasView';
import { UtilitiesView } from './views/UtilitiesView';
import { SettingsView, type ExtendedSettings } from './views/SettingsView';

const WALLPAPER_DARK = '/src/assets/images/redora_wallpaper_dark_1798457229432.jpg';
const WALLPAPER_LIGHT = '/src/assets/images/redora_wallpaper_light_1798457229230.jpg';

const DEFAULT_EXT: ExtendedSettings = {
  locale: 'en',
  numerals: 'western',
  arabicFont: 'IBM Plex Sans Arabic',
  themeId: 'obsidian',
  islandPosition: 'top-center',
  customAccent: '',
  eyeRestReminders: true,
  quranReminders: true,
  launchAtStartup: false,
  minimizeToTray: true,
};

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function scopedKey(baseKey: string, scope: string): string {
  return `${baseKey}_${scope}`;
}

function loadScopedJson<T>(baseKey: string, scope: string, fallback: T): T {
  try {
    const scopedRaw = localStorage.getItem(scopedKey(baseKey, scope));
    if (scopedRaw !== null) return JSON.parse(scopedRaw) as T;
    if (scope === 'local-user') {
      const legacyRaw = localStorage.getItem(baseKey);
      if (legacyRaw !== null) return JSON.parse(legacyRaw) as T;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

const DEFAULT_FAV_RECITERS = ['mishary-alafasi', 'mahmoud-khalil-alhussary'];

export default function App() {
  const scopeKey = LOCAL_USER_ID;
  const [state, setState] = useState<WorkspaceState>(() => loadWorkspace(LOCAL_USER_ID));
  const [route, setRoute] = useState<ExtendedRoute>('desktop');

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('redora_theme');
    return saved === 'light' ? 'light' : 'dark';
  });

  const [ext, setExt] = useState<ExtendedSettings>(() => {
    const saved = loadJson<Partial<ExtendedSettings>>('redora_ext_settings_v1', {});
    const autoArabic =
      !saved.locale && typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ar');
    return {
      ...DEFAULT_EXT,
      ...saved,
      locale: saved.locale ?? (autoArabic ? 'ar' : 'en'),
    };
  });

  const [islandExpanded, setIslandExpanded] = useState(false);
  const [controlCenterOpen, setControlCenterOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 768px)').matches : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktopViewport(e.matches);
    setIsDesktopViewport(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Ambient Web Audio state
  const [isPlaying, setIsPlaying] = useState(false);
  const currentTrack = useMemo(
    () => AMBIENT_TRACKS.find((t) => t.id === state.preferences.selectedTrackId) ?? AMBIENT_TRACKS[0],
    [state.preferences.selectedTrackId]
  );

  // Quran Audio Catalog & Reciter Engine (single persistent HTML5 Audio element)
  const quranAudioRef = useRef<HTMLAudioElement | null>(null);
  const [quranCatalog, setQuranCatalog] = useState<QuranCatalogSnapshot>(() => loadActiveCatalog());
  const [isRefreshingCatalog, setIsRefreshingCatalog] = useState(false);
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
  const [playbackMode, setPlaybackMode] = useState<'surah' | 'live'>('surah');
  const [activeReciter, setActiveReciter] = useState<Reciter>(() => pickDefaultReciter(loadActiveCatalog().reciters));
  const [activeStation, setActiveStation] = useState<RadioStation | null>(null);
  const [activeSurah, setActiveSurah] = useState<number>(1);
  const [quranPlaying, setQuranPlaying] = useState(false);
  const [quranStatus, setQuranStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>('idle');
  const [quranProgress, setQuranProgress] = useState(0);
  const [quranDuration, setQuranDuration] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [repeatSurah, setRepeatSurah] = useState(false);
  const [sleepMinutes, setSleepMinutes] = useState<number | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const liveTokenRef = useRef(0);
  const activeStationRef = useRef<RadioStation | null>(null);
  const liveFallbackIdxRef = useRef(0);
  activeStationRef.current = activeStation;

  // Spiritual collections & history (persisted automatically in IndexedDB)
  const [dbHydrated, setDbHydrated] = useState(false);
  const [indexedDbReady, setIndexedDbReady] = useState(() => isIndexedDbAvailable());
  const [favReciters, setFavReciters] = useState<string[]>(() => loadScopedJson('redora_fav_reciters_v1', 'local-user', DEFAULT_FAV_RECITERS));
  const [recentlyPlayed, setRecentlyPlayed] = useState<Array<{ reciterId: string; surahNumber: number; timestamp: string }>>(() =>
    loadScopedJson('redora_recent_reciters_v1', 'local-user', [])
  );
  const [readingHistory, setReadingHistory] = useState<Array<{ surahNumber: number; page: number; timestamp: string }>>(() =>
    loadScopedJson('redora_quran_history_v1', 'local-user', [])
  );
  const [adhkarCounts, setAdhkarCounts] = useState<Record<string, number>>(() => loadScopedJson('redora_adhkar_counts_v1', 'local-user', {}));
  const [adhkarFavs, setAdhkarFavs] = useState<string[]>(() => loadScopedJson('redora_adhkar_favs_v1', 'local-user', []));
  const [customDhikr, setCustomDhikr] = useState<Array<{ id: string; arabic: string; target: number }>>(() =>
    loadScopedJson('redora_custom_dhikr_v1', 'local-user', [])
  );
  const [duaFavs, setDuaFavs] = useState<string[]>(() => loadScopedJson('redora_dua_favs_v1', 'local-user', []));

  // Focus timer state
  const [focusSecondsLeft, setFocusSecondsLeft] = useState(25 * 60);
  const [focusRunning, setFocusRunning] = useState(false);

  // Onboarding & Islamic Dhikr/Dua notifications
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(
    () => typeof window !== 'undefined' && window.localStorage.getItem('redora_guide_seen_v1') !== '1'
  );
  const [dhikrNotifPrefs, setDhikrNotifPrefs] = useState<DhikrNotificationPrefs>(() => loadDhikrNotifPrefs());
  const notifPool = useMemo(() => buildNotificationPool(), []);
  const notifLedgerRef = useRef<NotificationLedger>(loadNotificationLedger(LOCAL_USER_ID));

  // Adhan audio & scheduler state
  const [customVoices, setCustomVoices] = useState<AdhanVoiceEntry[]>([]);
  const [adhanPlayback, setAdhanPlayback] = useState<AdhanPlaybackState>(() => adhanPlayer.getState());
  const [missedAlert, setMissedAlert] = useState<{ prayer: PrayerScheduleItem; dateKey: string } | null>(null);
  const [blockedAlert, setBlockedAlert] = useState<{ prayer: PrayerScheduleItem } | null>(null);
  const firedLedgerRef = useRef<FiredLedger>(loadFiredLedger(LOCAL_USER_ID));
  const resumeAfterAdhanRef = useRef<{ quran: boolean; ambient: boolean }>({ quran: false, ambient: false });
  const adhanSwitchingRef = useRef<boolean>(false);
  const workspaceSaveTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<WorkspaceState>(state);
  latestStateRef.current = state;
  const activeDateKeyRef = useRef<string>(format(new Date(), 'yyyy-MM-dd'));
  const prevAdhanStatusRef = useRef<AdhanPlaybackState['status']>('idle');
  const currentTrackRef = useRef<AmbientTrack>(currentTrack);
  const volumeRef = useRef<number>(state.preferences.volume);
  currentTrackRef.current = currentTrack;
  volumeRef.current = state.preferences.volume;

  const { t: tI18n } = useTranslation();
  const t = TRANSLATIONS[ext.locale];

  // Sync theme, themeId, custom accent, RTL/LTR direction, i18next locale & Arabic font on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.setAttribute('data-theme', ext.themeId);
    root.setAttribute('lang', ext.locale);
    root.setAttribute('dir', ext.locale === 'ar' ? 'rtl' : 'ltr');
    syncI18nLanguage(ext.locale);
    root.style.setProperty('--font-arabic-ui', `'${ext.arabicFont}', 'Cairo', 'Tajawal', sans-serif`);
    if (ext.customAccent) {
      root.style.setProperty('--accent-primary', ext.customAccent);
    } else {
      root.style.removeProperty('--accent-primary');
    }
    if (dbHydrated) {
      void saveLocalRecord('settings', 'theme', theme);
      void saveLocalRecord('settings', 'ext', ext);
    }
    localStorage.setItem('redora_theme', theme);
    localStorage.setItem('redora_ext_settings_v1', JSON.stringify(ext));
  }, [theme, ext, dbHydrated]);

  // Persist spiritual collections automatically to IndexedDB (with localStorage mirror)
  useEffect(() => {
    if (!dbHydrated) return;
    void saveLocalRecord('spiritual', 'favReciters', favReciters);
    localStorage.setItem(scopedKey('redora_fav_reciters_v1', scopeKey), JSON.stringify(favReciters));
  }, [dbHydrated, scopeKey, favReciters]);
  useEffect(() => {
    if (!dbHydrated) return;
    void saveLocalRecord('spiritual', 'recentlyPlayed', recentlyPlayed);
    localStorage.setItem(scopedKey('redora_recent_reciters_v1', scopeKey), JSON.stringify(recentlyPlayed));
  }, [dbHydrated, scopeKey, recentlyPlayed]);
  useEffect(() => {
    if (!dbHydrated) return;
    void saveLocalRecord('spiritual', 'readingHistory', readingHistory);
    localStorage.setItem(scopedKey('redora_quran_history_v1', scopeKey), JSON.stringify(readingHistory));
  }, [dbHydrated, scopeKey, readingHistory]);
  useEffect(() => {
    if (!dbHydrated) return;
    void saveLocalRecord('spiritual', 'adhkarCounts', adhkarCounts);
    localStorage.setItem(scopedKey('redora_adhkar_counts_v1', scopeKey), JSON.stringify(adhkarCounts));
  }, [dbHydrated, scopeKey, adhkarCounts]);
  useEffect(() => {
    if (!dbHydrated) return;
    void saveLocalRecord('spiritual', 'adhkarFavs', adhkarFavs);
    localStorage.setItem(scopedKey('redora_adhkar_favs_v1', scopeKey), JSON.stringify(adhkarFavs));
  }, [dbHydrated, scopeKey, adhkarFavs]);
  useEffect(() => {
    if (!dbHydrated) return;
    void saveLocalRecord('spiritual', 'customDhikr', customDhikr);
    localStorage.setItem(scopedKey('redora_custom_dhikr_v1', scopeKey), JSON.stringify(customDhikr));
  }, [dbHydrated, scopeKey, customDhikr]);
  useEffect(() => {
    if (!dbHydrated) return;
    void saveLocalRecord('spiritual', 'duaFavs', duaFavs);
    localStorage.setItem(scopedKey('redora_dua_favs_v1', scopeKey), JSON.stringify(duaFavs));
  }, [dbHydrated, scopeKey, duaFavs]);
  useEffect(() => {
    saveDhikrNotifPrefs(dhikrNotifPrefs);
    if (dbHydrated) {
      void saveLocalRecord('settings', 'dhikrNotifPrefs', dhikrNotifPrefs);
    }
  }, [dbHydrated, dhikrNotifPrefs]);

  // Listen for Service Worker / Notification click navigation events & ?route= query param
  useEffect(() => {
    const validRoutes = new Set<ExtendedRoute>([
      'desktop', 'checkin', 'tasks', 'habits', 'goals', 'analytics',
      'islamic', 'quran', 'reciters', 'adhkar', 'duas', 'utilities', 'settings',
    ]);
    const params = new URLSearchParams(window.location.search);
    const initialRoute = params.get('route') as ExtendedRoute | null;
    if (initialRoute && validRoutes.has(initialRoute)) {
      setRoute(initialRoute);
    }

    const handleCustomNav = (e: Event) => {
      const r = (e as CustomEvent<{ route?: ExtendedRoute }>).detail?.route;
      if (r && validRoutes.has(r)) setRoute(r);
    };
    const handleSwMsg = (e: MessageEvent) => {
      if (e.data?.type === 'REDORA_NAVIGATE' && validRoutes.has(e.data.route)) {
        setRoute(e.data.route);
      }
    };
    window.addEventListener('redora-navigate', handleCustomNav);
    navigator.serviceWorker?.addEventListener('message', handleSwMsg);
    return () => {
      window.removeEventListener('redora-navigate', handleCustomNav);
      navigator.serviceWorker?.removeEventListener('message', handleSwMsg);
    };
  }, []);

  // Sleep timer for Quran recitation
  useEffect(() => {
    if (!sleepMinutes || !quranPlaying) return;
    const id = window.setTimeout(() => {
      quranAudioRef.current?.pause();
      setQuranPlaying(false);
      setQuranStatus('paused');
      setSleepMinutes(null);
    }, sleepMinutes * 60 * 1000);
    return () => window.clearTimeout(id);
  }, [sleepMinutes, quranPlaying]);

  // Keep HTML5 audio speed & volume synced
  useEffect(() => {
    if (quranAudioRef.current) {
      quranAudioRef.current.playbackRate = playbackSpeed;
      quranAudioRef.current.volume = Math.max(0, Math.min(1, state.preferences.volume));
    }
    audioEngine.setVolume(state.preferences.volume);
  }, [playbackSpeed, state.preferences.volume]);

  // Keep dedicated Adhan player volume synced
  useEffect(() => {
    adhanPlayer.setVolume(state.preferences.adhanVolume ?? 0.75);
  }, [state.preferences.adhanVolume]);

  // Load user-uploaded IndexedDB Adhan recordings & subscribe to Adhan playback state
  useEffect(() => {
    let active = true;
    void listCustomAdhanVoices().then((rows) => {
      if (active) setCustomVoices(rows);
    });
    const unsubscribe = adhanPlayer.subscribe((next) => {
      if (!active) return;
      const prev = prevAdhanStatusRef.current;
      prevAdhanStatusRef.current = next.status;
      setAdhanPlayback(next);

      const wasActive = prev === 'playing' || prev === 'loading';
      if (
        wasActive &&
        !adhanSwitchingRef.current &&
        (next.status === 'idle' || next.status === 'blocked' || next.status === 'error')
      ) {
        const toResume = resumeAfterAdhanRef.current;
        resumeAfterAdhanRef.current = { quran: false, ambient: false };
        if (toResume.quran && quranAudioRef.current) {
          void quranAudioRef.current
            .play()
            .then(() => {
              setQuranPlaying(true);
              setQuranStatus('playing');
            })
            .catch(() => {
              setQuranPlaying(false);
              setQuranStatus('paused');
            });
        } else if (toResume.ambient) {
          audioEngine.playTrack(currentTrackRef.current, volumeRef.current);
          setIsPlaying(true);
        }
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Hydrate all personal data & preferences from IndexedDB (auto-migrating legacy localStorage once)
  useEffect(() => {
    let active = true;
    void loadAllLocalData().then((data) => {
      if (!active) return;
      setIndexedDbReady(data.backend === 'indexeddb');
      if (data.workspace) {
        setState((prev) => ({
          ...prev,
          ...data.workspace,
          profile: { ...prev.profile, ...(data.workspace?.profile ?? {}), id: LOCAL_USER_ID },
          quranProgress: { ...prev.quranProgress, ...(data.workspace?.quranProgress ?? {}), user_id: LOCAL_USER_ID },
          preferences: {
            ...prev.preferences,
            ...(data.workspace?.preferences ?? {}),
            adhanPerPrayer: {
              ...prev.preferences.adhanPerPrayer,
              ...(data.workspace?.preferences?.adhanPerPrayer ?? {}),
            },
            prayerAdjustments: {
              ...prev.preferences.prayerAdjustments,
              ...(data.workspace?.preferences?.prayerAdjustments ?? {}),
            },
          },
        }));
      }
      if (data.favReciters) setFavReciters(data.favReciters);
      if (data.recentlyPlayed) setRecentlyPlayed(data.recentlyPlayed);
      if (data.readingHistory) setReadingHistory(data.readingHistory);
      if (data.adhkarCounts) setAdhkarCounts(data.adhkarCounts);
      if (data.adhkarFavs) setAdhkarFavs(data.adhkarFavs);
      if (data.customDhikr) setCustomDhikr(data.customDhikr);
      if (data.duaFavs) setDuaFavs(data.duaFavs);
      if (data.theme) setTheme(data.theme);
      if (data.ext) {
        setExt((prev) => ({ ...prev, ...(data.ext as Partial<ExtendedSettings>) }));
      }
      if (data.dhikrNotifPrefs) {
        setDhikrNotifPrefs((prev) => ({
          ...prev,
          ...data.dhikrNotifPrefs,
          categories: {
            ...prev.categories,
            ...(data.dhikrNotifPrefs?.categories ?? {}),
          },
        }));
      }
      if (data.firedLedger) firedLedgerRef.current = data.firedLedger;
      if (data.notifLedger) notifLedgerRef.current = data.notifLedger;
      setDbHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Automatically save workspace state to IndexedDB (debounced 150ms) and mirror to localStorage
  useEffect(() => {
    if (!dbHydrated) return;
    saveWorkspace(LOCAL_USER_ID, state);
    if (workspaceSaveTimerRef.current !== null) {
      window.clearTimeout(workspaceSaveTimerRef.current);
    }
    workspaceSaveTimerRef.current = window.setTimeout(() => {
      workspaceSaveTimerRef.current = null;
      void saveLocalRecord('workspace', 'state', state);
    }, 150);
  }, [dbHydrated, state]);

  useEffect(() => {
    const flushNow = () => {
      if (workspaceSaveTimerRef.current !== null) {
        window.clearTimeout(workspaceSaveTimerRef.current);
        workspaceSaveTimerRef.current = null;
        void saveLocalRecord('workspace', 'state', latestStateRef.current);
      }
    };
    window.addEventListener('pagehide', flushNow);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      flushNow();
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Focus timer tick
  useEffect(() => {
    if (!focusRunning) return;
    const id = window.setInterval(() => {
      setFocusSecondsLeft((prev) => {
        if (prev <= 1) {
          setFocusRunning(false);
          const todayStr = activeDateKeyRef.current;
          setState((curr) => {
            const existing = curr.checkins.find((c) => c.checkin_date === todayStr);
            const nextCheckin: DailyCheckin = existing
              ? { ...existing, focus_minutes: existing.focus_minutes + 25, updated_at: new Date().toISOString() }
              : {
                  id: makeUuid(),
                  user_id: curr.profile.id,
                  checkin_date: todayStr,
                  mood: 'focused',
                  daily_note: '',
                  water_ml: 0,
                  focus_minutes: 25,
                  achievements: [ext.locale === 'ar' ? 'إتمام جلسة تركيز لمدة ٢٥ دقيقة' : 'Completed a 25-minute focus block'],
                  updated_at: new Date().toISOString(),
                };
            return {
              ...curr,
              checkins: [nextCheckin, ...curr.checkins.filter((c) => c.checkin_date !== todayStr)],
            };
          });
          audioEngine.playFocusChime(state.preferences.volume);
          return 25 * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [focusRunning, state.preferences.volume, ext.locale]);

  const activeTimezone = useMemo(
    () => resolveProfileTimezone(state.profile),
    [state.profile.timezone, state.profile.country_code, state.profile.governorate_id, state.profile.city]
  );

  const activeDateKey = useMemo(
    () => getDatePartsInTimezone(now, activeTimezone).dateKey,
    [now, activeTimezone]
  );
  activeDateKeyRef.current = activeDateKey;

  const prayerBundle = useMemo(
    () =>
      calculateDailyPrayerBundle(
        now,
        state.profile.latitude,
        state.profile.longitude,
        state.profile.prayer_method,
        {
          timezone: activeTimezone,
          asrMethod: state.profile.asr_method ?? 'Shafi',
          highLatitudeRule: state.preferences.highLatitudeRule ?? 'TwilightAngle',
          adjustments: state.preferences.prayerAdjustments,
        }
      ),
    [
      activeDateKey,
      state.profile.latitude,
      state.profile.longitude,
      state.profile.prayer_method,
      state.profile.asr_method,
      activeTimezone,
      state.preferences.highLatitudeRule,
      state.preferences.prayerAdjustments,
    ]
  );

  const tomorrowFajr = useMemo(
    () =>
      calculateNextDayFajr(
        now,
        state.profile.latitude,
        state.profile.longitude,
        state.profile.prayer_method,
        {
          timezone: activeTimezone,
          asrMethod: state.profile.asr_method ?? 'Shafi',
          highLatitudeRule: state.preferences.highLatitudeRule ?? 'TwilightAngle',
          adjustments: state.preferences.prayerAdjustments,
        }
      ),
    [
      activeDateKey,
      state.profile.latitude,
      state.profile.longitude,
      state.profile.prayer_method,
      state.profile.asr_method,
      activeTimezone,
      state.preferences.highLatitudeRule,
      state.preferences.prayerAdjustments,
    ]
  );

  const today = prayerBundle.dateKey;
  const schedule = prayerBundle.prayers;
  const nextPrayer = useMemo(
    () => getNextPrayer(schedule, now, tomorrowFajr, ext.locale, ext.numerals),
    [schedule, now, tomorrowFajr, ext.locale, ext.numerals]
  );

  const prayerStatuses = useMemo(() => {
    const map: Record<PrayerName, PrayerStatus> = {
      Fajr: 'pending',
      Dhuhr: 'pending',
      Asr: 'pending',
      Maghrib: 'pending',
      Isha: 'pending',
    };
    PRAYER_ORDER.forEach((p) => {
      const found = state.prayerLogs.find((l) => l.log_date === today && l.prayer_name === p);
      if (found) map[p] = found.status;
    });
    return map;
  }, [state.prayerLogs, today]);

  const stopAdhanForUserSwitch = useCallback(() => {
    resumeAfterAdhanRef.current = { quran: false, ambient: false };
    const st = adhanPlayer.getState().status;
    if (st === 'playing' || st === 'loading') {
      adhanSwitchingRef.current = true;
      adhanPlayer.stop();
      adhanSwitchingRef.current = false;
    }
  }, []);

  const playQuranSelection = useCallback((reciter: Reciter, surahNumber: number) => {
    stopAdhanForUserSwitch();
    liveTokenRef.current += 1;
    const myToken = liveTokenRef.current;
    const safeSurah = getDefaultSurahForReciter(reciter, surahNumber);
    setPlaybackMode('surah');
    setActiveStation(null);
    activeStationRef.current = null;
    liveFallbackIdxRef.current = 0;
    setActiveReciter(reciter);
    setActiveSurah(safeSurah);
    setAudioError(null);
    setQuranStatus('loading');
    audioEngine.stop();
    setIsPlaying(false);
    setRecentlyPlayed((prev) =>
      [{ reciterId: reciter.id, surahNumber: safeSurah, timestamp: new Date().toISOString() }, ...prev.filter((p) => !(p.reciterId === reciter.id && p.surahNumber === safeSurah))].slice(0, 12)
    );

    const url = buildSurahAudioUrl(reciter, safeSurah);
    const el = quranAudioRef.current;
    if (!el) return;
    el.pause();
    el.src = url;
    el.playbackRate = playbackSpeed;
    el.volume = Math.max(0, Math.min(1, state.preferences.volume));
    void el.play().then(() => {
      if (myToken !== liveTokenRef.current) return;
      setQuranPlaying(true);
      setQuranStatus('playing');
    }).catch((err: unknown) => {
      if (myToken !== liveTokenRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      setQuranPlaying(false);
      setQuranStatus('error');
      setAudioError(tI18n('audio.surahUnavailable'));
    });
  }, [playbackSpeed, state.preferences.volume, tI18n, stopAdhanForUserSwitch]);

  const stopQuranAudio = useCallback(() => {
    liveTokenRef.current += 1;
    const el = quranAudioRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    setQuranPlaying(false);
    setQuranStatus('idle');
    setQuranProgress(0);
    setQuranDuration(0);
    setAudioError(null);
  }, []);

  const playLiveStation = useCallback((station: RadioStation, fallbackIndex = -1) => {
    if (!station.liveAvailable) {
      setQuranPlaying(false);
      setQuranStatus('error');
      setAudioError(tI18n('audio.stationOffline', { status: station.liveStatus }));
      return;
    }
    const urls = [station.streamUrl, ...(station.fallbackStreamUrls ?? [])];
    const targetIdx = fallbackIndex < 0 ? 0 : fallbackIndex;
    const targetUrl = urls[targetIdx];
    if (!targetUrl) {
      setQuranPlaying(false);
      setQuranStatus('error');
      setAudioError(tI18n('audio.liveUnavailable'));
      return;
    }

    stopAdhanForUserSwitch();
    liveTokenRef.current += 1;
    const myToken = liveTokenRef.current;
    liveFallbackIdxRef.current = targetIdx;
    setPlaybackMode('live');
    setActiveStation(station);
    activeStationRef.current = station;
    setAudioError(targetIdx > 0 ? tI18n('audio.liveFallbackNotice') : null);
    setQuranProgress(0);
    setQuranDuration(0);
    setQuranStatus('loading');
    audioEngine.stop();
    setIsPlaying(false);

    const el = quranAudioRef.current;
    if (!el) return;
    el.pause();
    el.src = targetUrl;
    el.playbackRate = 1;
    el.volume = Math.max(0, Math.min(1, state.preferences.volume));
    void el.play().then(() => {
      if (myToken !== liveTokenRef.current) return;
      setQuranPlaying(true);
      setQuranStatus('playing');
    }).catch((err: unknown) => {
      if (myToken !== liveTokenRef.current) return;
      if (err instanceof Error && err.name === 'AbortError') return;
      // Automatically try next verified HTTPS fallback stream before reporting failure
      if (targetIdx + 1 < urls.length) {
        playLiveStation(station, targetIdx + 1);
      } else {
        setQuranPlaying(false);
        setQuranStatus('error');
        setAudioError(tI18n('audio.liveUnavailable'));
      }
    });
  }, [state.preferences.volume, tI18n, stopAdhanForUserSwitch]);

  const handleRefreshCatalog = useCallback(() => {
    setIsRefreshingCatalog(true);
    setCatalogNotice(null);
    void refreshCatalogFromUpstream()
      .then((next) => {
        setQuranCatalog(next);
        setCatalogNotice(
          tI18n('audio.catalogRefreshed', {
            reciters: next.reciters.length,
            radios: next.mainRadios.length,
          })
        );
      })
      .catch((err) => {
        setCatalogNotice(
          tI18n('audio.catalogRefreshFailed', {
            reason: String(err?.message ?? 'network'),
          })
        );
      })
      .finally(() => setIsRefreshingCatalog(false));
  }, [tI18n]);

  const handleResetCatalog = useCallback(() => {
    const restored = resetCatalogToBundled();
    setQuranCatalog(restored);
    setCatalogNotice(tI18n('audio.catalogRestored'));
  }, [tI18n]);

  const toggleQuranPlay = useCallback(() => {
    const el = quranAudioRef.current;
    if (!el) return;
    if (!el.getAttribute('src')) {
      if (playbackMode === 'live' && activeStation) playLiveStation(activeStation);
      else playQuranSelection(activeReciter, activeSurah);
      return;
    }
    if (quranPlaying) {
      el.pause();
      setQuranPlaying(false);
      setQuranStatus('paused');
    } else {
      stopAdhanForUserSwitch();
      audioEngine.stop();
      setIsPlaying(false);
      setAudioError(null);
      setQuranStatus('loading');
      void el.play().then(() => {
        setQuranPlaying(true);
        setQuranStatus('playing');
      }).catch(() => {
        setQuranPlaying(false);
        setQuranStatus('error');
        setAudioError(tI18n(playbackMode === 'live' ? 'audio.liveUnavailable' : 'audio.surahUnavailable'));
      });
    }
  }, [playbackMode, activeStation, activeReciter, activeSurah, quranPlaying, playLiveStation, playQuranSelection, tI18n, stopAdhanForUserSwitch]);

  const addNotification = useCallback((title: string, body: string, category: 'task' | 'prayer' | 'achievement' | 'privacy' = 'achievement') => {
    setState((prev) => ({
      ...prev,
      notifications: [
        { id: makeUuid(), title, body, category, timestamp: new Date().toISOString(), read: false },
        ...prev.notifications,
      ].slice(0, 20),
    }));
  }, []);

  const resolveVoiceEntry = useCallback(
    (voiceId: string): AdhanVoiceEntry | undefined =>
      BUILTIN_ADHAN_VOICES.find((v) => v.id === voiceId) ??
      customVoices.find((v) => v.id === voiceId) ??
      BUILTIN_ADHAN_VOICES[0],
    [customVoices]
  );

  const playAdhanForPrayer = useCallback(
    async (prayer: PrayerScheduleItem) => {
      const selectedId =
        prayer.name === 'Fajr' && state.preferences.fajrAdhanVoiceId !== 'same'
          ? state.preferences.fajrAdhanVoiceId
          : state.preferences.adhanVoiceId;
      const voice = resolveVoiceEntry(selectedId);

      // Silent visual mode should never interrupt Quran or ambient playback
      if (!voice || voice.sourceType === 'silent') {
        setBlockedAlert(null);
        return;
      }

      // Snapshot active background audio so it resumes cleanly once Adhan finishes or stops
      const wasQuranPlaying = Boolean(quranAudioRef.current && !quranAudioRef.current.paused);
      const wasAmbientPlaying = isPlaying;
      if (wasQuranPlaying || wasAmbientPlaying) {
        resumeAfterAdhanRef.current = { quran: wasQuranPlaying, ambient: wasAmbientPlaying };
      }

      // Pause ambient & Quran playback cleanly without losing selected track/Surah
      if (wasAmbientPlaying) {
        audioEngine.stop();
        setIsPlaying(false);
      }
      if (wasQuranPlaying && quranAudioRef.current) {
        quranAudioRef.current.pause();
        setQuranPlaying(false);
        setQuranStatus('paused');
      }

      const prayerLabel = tI18n(`prayers.${prayer.name}`, { defaultValue: prayer.name });
      adhanSwitchingRef.current = true;
      let res: 'playing' | 'blocked' | 'silent' | 'error';
      try {
        res = await adhanPlayer.playVoice(voice, state.preferences.adhanVolume ?? 0.75, prayerLabel, prayer.name);
      } finally {
        adhanSwitchingRef.current = false;
      }
      if (res === 'blocked' || res === 'error') {
        const toResume = resumeAfterAdhanRef.current;
        resumeAfterAdhanRef.current = { quran: false, ambient: false };
        if (toResume.quran && quranAudioRef.current) {
          void quranAudioRef.current
            .play()
            .then(() => {
              setQuranPlaying(true);
              setQuranStatus('playing');
            })
            .catch(() => {
              setQuranPlaying(false);
              setQuranStatus('paused');
            });
        } else if (toResume.ambient) {
          audioEngine.playTrack(currentTrackRef.current, volumeRef.current);
          setIsPlaying(true);
        }
      }
      if (res === 'blocked') {
        setBlockedAlert({ prayer });
      } else {
        setBlockedAlert(null);
      }
    },
    [
      isPlaying,
      state.preferences.fajrAdhanVoiceId,
      state.preferences.adhanVoiceId,
      state.preferences.adhanVolume,
      resolveVoiceEntry,
      tI18n,
    ]
  );

  const handlePreviewAdhanVoice = useCallback(
    (voiceId: string, requireReal = false) => {
      let voice = resolveVoiceEntry(voiceId);
      if (requireReal && !isRealAdhanVoice(voice)) {
        voice = BUILTIN_ADHAN_VOICES.find((v) => v.id === DEFAULT_REAL_ADHAN_ID) ?? voice;
      }
      if (voice && voice.sourceType !== 'silent') {
        const wasQuranPlaying = Boolean(quranAudioRef.current && !quranAudioRef.current.paused);
        const wasAmbientPlaying = isPlaying;
        if (wasQuranPlaying || wasAmbientPlaying) {
          resumeAfterAdhanRef.current = { quran: wasQuranPlaying, ambient: wasAmbientPlaying };
        }
        if (wasAmbientPlaying) {
          audioEngine.stop();
          setIsPlaying(false);
        }
        if (wasQuranPlaying && quranAudioRef.current) {
          quranAudioRef.current.pause();
          setQuranPlaying(false);
          setQuranStatus('paused');
        }
      }
      const label = voice ? (ext.locale === 'ar' ? voice.nameAr : voice.nameEn) : undefined;
      adhanSwitchingRef.current = true;
      void adhanPlayer
        .playVoice(voice, state.preferences.adhanVolume ?? 0.75, label, null)
        .finally(() => {
          adhanSwitchingRef.current = false;
        })
        .then((res) => {
          if (res === 'error') {
            const toResume = resumeAfterAdhanRef.current;
            resumeAfterAdhanRef.current = { quran: false, ambient: false };
            if (toResume.quran && quranAudioRef.current) {
              void quranAudioRef.current
                .play()
                .then(() => {
                  setQuranPlaying(true);
                  setQuranStatus('playing');
                })
                .catch(() => {
                  setQuranPlaying(false);
                  setQuranStatus('paused');
                });
            } else if (toResume.ambient) {
              audioEngine.playTrack(currentTrackRef.current, volumeRef.current);
              setIsPlaying(true);
            }
            addNotification(tI18n('adhan.sectionTitle'), tI18n('adhan.playbackError'), 'prayer');
          }
        });
    },
    [isPlaying, resolveVoiceEntry, state.preferences.adhanVolume, ext.locale, addNotification, tI18n]
  );

  const handleStopAdhan = useCallback(() => {
    adhanPlayer.stop();
  }, []);

  const handleUnlockAudio = useCallback(async () => {
    return adhanPlayer.unlock();
  }, []);

  // Automatic Adhan scheduler with duplicate-prevention ledger & wake/focus/visibility recovery
  const runAdhanCheck = useCallback(
    (atDate: Date) => {
      const event = evaluateAdhanTick({
        nowMs: atDate.getTime(),
        dateKey: prayerBundle.dateKey,
        schedule: prayerBundle.prayers,
        ledger: firedLedgerRef.current,
        adhanEnabled: state.preferences.adhanEnabled,
        perPrayer: state.preferences.adhanPerPrayer,
        doNotDisturb: state.preferences.doNotDisturb,
      });
      if (!event) return;

      // Persist fired mark BEFORE async playback so reloads/concurrent ticks never double-fire
      const nextLedger = markPrayerFired(
        firedLedgerRef.current,
        event.dateKey,
        event.prayer.name,
        atDate.getTime()
      );
      firedLedgerRef.current = nextLedger;
      saveFiredLedger(scopeKey, nextLedger);
      void saveLocalRecord('settings', 'firedLedger', nextLedger);

      const prayerLabel = tI18n(`prayers.${event.prayer.name}`, { defaultValue: event.prayer.name });
      const timeLabel = formatPrayerTime(event.prayer, activeTimezone, ext.locale, ext.numerals);

      const methodLabel = tI18n(`prayers.methods.${state.profile.prayer_method}`, {
        defaultValue: state.profile.prayer_method,
      });

      if (event.kind === 'trigger') {
        setMissedAlert(null);
        addNotification(
          tI18n('adhan.arrivalTitle', { prayer: prayerLabel }),
          tI18n('adhan.arrivalBody', { time: timeLabel, method: methodLabel }),
          'prayer'
        );
        if (
          state.preferences.adhanUseBrowserNotifications &&
          typeof window !== 'undefined' &&
          'Notification' in window &&
          window.Notification.permission === 'granted'
        ) {
          try {
            new window.Notification(tI18n('adhan.arrivalTitle', { prayer: prayerLabel }), {
              body: tI18n('adhan.arrivalBody', { time: timeLabel, method: methodLabel }),
              tag: `redora-adhan-${event.dateKey}-${event.prayer.name}`,
            });
          } catch {
            // Ignore environments where Notification constructor is restricted
          }
        }
        void playAdhanForPrayer(event.prayer);
      } else if (event.kind === 'missed') {
        setMissedAlert({ prayer: event.prayer, dateKey: event.dateKey });
      }
    },
    [
      prayerBundle,
      state.preferences.adhanEnabled,
      state.preferences.adhanPerPrayer,
      state.preferences.doNotDisturb,
      state.preferences.adhanUseBrowserNotifications,
      state.profile.prayer_method,
      scopeKey,
      activeTimezone,
      ext.locale,
      ext.numerals,
      tI18n,
      addNotification,
      playAdhanForPrayer,
    ]
  );

  useEffect(() => {
    runAdhanCheck(now);
  }, [now, runAdhanCheck]);

  // Scheduled Islamic Dhikr & Dua notifications (active-tab / Service Worker with duplicate prevention)
  useEffect(() => {
    if (!dhikrNotifPrefs.enabled || state.preferences.doNotDisturb) return;
    // Seed interval baseline without blocking morning/evening window checks on first enable
    const mins = getMinutesSinceMidnightInTimezone(now, activeTimezone);
    const hadIntervalBaseline = Boolean(notifLedgerRef.current.lastIntervalMs);
    const event = evaluateDhikrNotificationTick({
      nowMs: now.getTime(),
      dateKey: activeDateKey,
      minutesSinceMidnight: mins,
      prefs: dhikrNotifPrefs,
      ledger: notifLedgerRef.current,
      doNotDisturb: state.preferences.doNotDisturb,
      pool: notifPool,
    });
    if (!event) {
      if (!hadIntervalBaseline) {
        const seeded = { ...notifLedgerRef.current, lastIntervalMs: now.getTime() };
        notifLedgerRef.current = seeded;
        saveNotificationLedger(scopeKey, seeded);
        void saveLocalRecord('settings', 'notifLedger', seeded);
      }
      return;
    }
    notifLedgerRef.current = event.nextLedger;
    saveNotificationLedger(scopeKey, event.nextLedger);
    void saveLocalRecord('settings', 'notifLedger', event.nextLedger);

    const title = ext.locale === 'ar' ? event.item.titleAr : event.item.titleEn;
    const body = ext.locale === 'ar' ? event.item.bodyAr : event.item.bodyEn;
    addNotification(title, body, 'prayer');
    void dispatchSystemNotification(event.item, ext.locale, event.tag);
  }, [now, activeDateKey, activeTimezone, dhikrNotifPrefs, state.preferences.doNotDisturb, notifPool, scopeKey, ext.locale, addNotification]);

  useEffect(() => {
    const onWake = () => {
      if (document.visibilityState === 'visible') {
        const fresh = new Date();
        setNow(fresh);
        runAdhanCheck(fresh);
      }
    };
    const onFocus = () => {
      const fresh = new Date();
      setNow(fresh);
      runAdhanCheck(fresh);
    };
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onFocus);
    };
  }, [runAdhanCheck]);

  // Core CRUD handlers
  const handleTogglePlayAmbient = () => {
    if (isPlaying) {
      audioEngine.stop();
      setIsPlaying(false);
    } else {
      stopAdhanForUserSwitch();
      if (quranAudioRef.current && !quranAudioRef.current.paused) {
        quranAudioRef.current.pause();
        setQuranPlaying(false);
        setQuranStatus('paused');
      }
      audioEngine.playTrack(currentTrack, state.preferences.volume);
      setIsPlaying(true);
    }
  };

  const handleSelectTrack = (track: AmbientTrack) => {
    stopAdhanForUserSwitch();
    if (quranAudioRef.current && !quranAudioRef.current.paused) {
      quranAudioRef.current.pause();
      setQuranPlaying(false);
      setQuranStatus('paused');
    }
    setState((prev) => ({ ...prev, preferences: { ...prev.preferences, selectedTrackId: track.id } }));
    audioEngine.playTrack(track, state.preferences.volume);
    setIsPlaying(true);
  };

  const handleMarkPrayer = (name: PrayerName, status: PrayerStatus) => {
    const log = {
      id: makeUuid(),
      user_id: LOCAL_USER_ID,
      log_date: today,
      prayer_name: name,
      status,
      prayed_at: status === 'pending' || status === 'missed' ? null : new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      prayerLogs: [log, ...prev.prayerLogs.filter((l) => !(l.log_date === today && l.prayer_name === name))],
    }));
  };

  const handleAddTask = (payload: Omit<Task, 'id' | 'user_id' | 'created_at' | 'completed' | 'completed_at'>) => {
    const newTask: Task = {
      ...payload,
      id: makeUuid(),
      user_id: LOCAL_USER_ID,
      completed: false,
      completed_at: null,
      created_at: new Date().toISOString(),
    };
    setState((prev) => ({ ...prev, tasks: [newTask, ...prev.tasks] }));
  };

  const handleToggleTask = (id: string) => {
    const existing = state.tasks.find((task) => task.id === id);
    if (!existing) return;
    const nextCompleted = !existing.completed;
    const completedAt = nextCompleted ? new Date().toISOString() : null;
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) =>
        task.id === id ? { ...task, completed: nextCompleted, completed_at: completedAt } : task
      ),
    }));
  };

  const handleUpdateTask = (id: string, patch: Partial<Task>) => {
    setState((prev) => ({ ...prev, tasks: prev.tasks.map((task) => (task.id === id ? { ...task, ...patch } : task)) }));
  };

  const handleDeleteTask = (id: string) => {
    setState((prev) => ({ ...prev, tasks: prev.tasks.filter((task) => task.id !== id) }));
  };

  const handleAddHabit = (name: string, category: string, target_per_week: number) => {
    const newHabit = { id: makeUuid(), user_id: LOCAL_USER_ID, name, category, target_per_week, color_token: 'emerald' as const, created_at: new Date().toISOString() };
    setState((prev) => ({ ...prev, habits: [...prev.habits, newHabit] }));
  };

  const handleDeleteHabit = (id: string) => {
    setState((prev) => ({ ...prev, habits: prev.habits.filter((h) => h.id !== id), habitLogs: prev.habitLogs.filter((l) => l.habit_id !== id) }));
  };

  const handleToggleHabitDate = (habitId: string, dateStr: string) => {
    const exists = state.habitLogs.some((l) => l.habit_id === habitId && l.log_date === dateStr && l.completed);
    if (exists) {
      setState((prev) => ({ ...prev, habitLogs: prev.habitLogs.filter((l) => !(l.habit_id === habitId && l.log_date === dateStr)) }));
    } else {
      const entry = { id: makeUuid(), user_id: LOCAL_USER_ID, habit_id: habitId, log_date: dateStr, completed: true, created_at: new Date().toISOString() };
      setState((prev) => ({ ...prev, habitLogs: [...prev.habitLogs, entry] }));
    }
  };

  const handleUpdateCheckin = (patch: Partial<DailyCheckin>) => {
    const existing = state.checkins.find((c) => c.checkin_date === today) ?? {
      id: makeUuid(),
      user_id: LOCAL_USER_ID,
      checkin_date: today,
      mood: 'steady' as const,
      daily_note: '',
      water_ml: 0,
      focus_minutes: 0,
      achievements: [],
      updated_at: new Date().toISOString(),
    };
    const nextCheckin: DailyCheckin = {
      ...existing,
      ...patch,
      user_id: LOCAL_USER_ID,
      updated_at: new Date().toISOString(),
    };
    setState((prev) => ({
      ...prev,
      checkins: [nextCheckin, ...prev.checkins.filter((c) => c.checkin_date !== today)],
    }));
  };

  const handleAddGoal = (title: string, description: string, horizon: GoalHorizon, target_date: string | null) => {
    const newGoal = { id: makeUuid(), user_id: LOCAL_USER_ID, title, description, horizon, target_date, progress: 0, status: 'active' as const, created_at: new Date().toISOString() };
    setState((prev) => ({ ...prev, goals: [newGoal, ...prev.goals] }));
  };

  const handleToggleBookmark = (surah_number: number, surah_name: string, ayah_number: number) => {
    const exists = state.bookmarks.some((b) => b.surah_number === surah_number && b.ayah_number === ayah_number);
    if (exists) {
      setState((prev) => ({
        ...prev,
        bookmarks: prev.bookmarks.filter((b) => !(b.surah_number === surah_number && b.ayah_number === ayah_number)),
      }));
    } else {
      const bm = { id: makeUuid(), user_id: LOCAL_USER_ID, surah_number, surah_name, ayah_number, note: '', created_at: new Date().toISOString() };
      setState((prev) => ({ ...prev, bookmarks: [bm, ...prev.bookmarks] }));
    }
  };

  const handleUpdateQuranProgress = (patch: Partial<WorkspaceState['quranProgress']>) => {
    const nextProgress = { ...state.quranProgress, ...patch, user_id: LOCAL_USER_ID, updated_at: new Date().toISOString() };
    setState((prev) => ({ ...prev, quranProgress: nextProgress }));
  };

  const handleUpdateProfile = (patch: Partial<UserProfile>) => {
    setState((prev) => ({ ...prev, profile: { ...prev.profile, ...patch } }));
  };

  const handleUpdateExt = useCallback((patch: Partial<ExtendedSettings>) => {
    setExt((curr) => ({ ...curr, ...patch }));
  }, []);

  const handleUpdatePrefs = (patch: Partial<WorkspacePreferences>) => {
    setState((prev) => ({ ...prev, preferences: { ...prev.preferences, ...patch } }));
  };

  const handleUpdateDhikrNotifPrefs = useCallback((patch: Partial<DhikrNotificationPrefs>) => {
    setDhikrNotifPrefs((curr) => ({
      ...curr,
      ...patch,
      categories: patch.categories ? { ...curr.categories, ...patch.categories } : curr.categories,
    }));
  }, []);

  const handleExportBackup = () => {
    void (async () => {
      const islamicLibFavs =
        (await loadLocalRecord<string[]>('spiritual', 'islamicLibFavs')) ??
        loadScopedJson<string[]>('redora_islamic_lib_favs_v1', LOCAL_USER_ID, []);
      const json = JSON.stringify(
        {
          version: 2,
          exportedAt: new Date().toISOString(),
          workspace: state,
          settings: ext,
          adhkarCounts,
          adhkarFavs,
          customDhikr,
          favReciters,
          recentlyPlayed,
          readingHistory,
          duaFavs,
          islamicLibFavs,
          notificationPrefs: dhikrNotifPrefs,
        },
        null,
        2
      );
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const filename = `redora-backup-${today}.json`;
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setState((prev) => ({
        ...prev,
        downloads: [{ id: makeUuid(), filename, sizeLabel: `${(blob.size / 1024).toFixed(1)} KB`, progress: 100, status: 'completed' }, ...prev.downloads],
      }));
    })();
  };

  const handleImportBackup = (rawJson: string): { ok: boolean; message: string } => {
    const parsed = parseRedoraBackupJson(rawJson);
    if (!parsed.ok) {
      return { ok: false, message: tI18n('backup.invalidFile') };
    }
    const { data } = parsed;
    const batch: Array<{ store: 'workspace' | 'spiritual' | 'settings'; key: string; value: unknown }> = [];
    if (data.workspace) {
      const nextWorkspace: WorkspaceState = {
        ...state,
        ...data.workspace,
        profile: { ...state.profile, ...(data.workspace?.profile ?? {}), id: LOCAL_USER_ID },
        preferences: { ...state.preferences, ...(data.workspace?.preferences ?? {}) },
      };
      setState(nextWorkspace);
      batch.push({ store: 'workspace', key: 'state', value: nextWorkspace });
    }
    if (data.settings) {
      const nextExt = { ...ext, ...(data.settings as Partial<ExtendedSettings>) };
      setExt(nextExt);
      batch.push({ store: 'settings', key: 'ext', value: nextExt });
    }
    if (data.adhkarCounts) {
      setAdhkarCounts(data.adhkarCounts);
      batch.push({ store: 'spiritual', key: 'adhkarCounts', value: data.adhkarCounts });
    }
    if (data.adhkarFavs) {
      setAdhkarFavs(data.adhkarFavs);
      batch.push({ store: 'spiritual', key: 'adhkarFavs', value: data.adhkarFavs });
    }
    if (data.customDhikr) {
      setCustomDhikr(data.customDhikr);
      batch.push({ store: 'spiritual', key: 'customDhikr', value: data.customDhikr });
    }
    if (data.favReciters) {
      setFavReciters(data.favReciters);
      batch.push({ store: 'spiritual', key: 'favReciters', value: data.favReciters });
    }
    if (data.recentlyPlayed) {
      setRecentlyPlayed(data.recentlyPlayed);
      batch.push({ store: 'spiritual', key: 'recentlyPlayed', value: data.recentlyPlayed });
    }
    if (data.readingHistory) {
      setReadingHistory(data.readingHistory);
      batch.push({ store: 'spiritual', key: 'readingHistory', value: data.readingHistory });
    }
    if (data.duaFavs) {
      setDuaFavs(data.duaFavs);
      batch.push({ store: 'spiritual', key: 'duaFavs', value: data.duaFavs });
    }
    if (data.islamicLibFavs) {
      batch.push({ store: 'spiritual', key: 'islamicLibFavs', value: data.islamicLibFavs });
      try {
        localStorage.setItem(scopedKey('redora_islamic_lib_favs_v1', LOCAL_USER_ID), JSON.stringify(data.islamicLibFavs));
      } catch {
        // ignore storage quota errors gracefully
      }
    }
    if (data.notificationPrefs) {
      const nextNotifPrefs = {
        ...dhikrNotifPrefs,
        ...(data.notificationPrefs as Partial<DhikrNotificationPrefs>),
        categories: {
          ...dhikrNotifPrefs.categories,
          ...(((data.notificationPrefs as Partial<DhikrNotificationPrefs>).categories) ?? {}),
        },
      };
      setDhikrNotifPrefs(nextNotifPrefs);
      batch.push({ store: 'settings', key: 'dhikrNotifPrefs', value: nextNotifPrefs });
    }
    if (batch.length > 0) {
      void saveLocalBatch(batch);
    }
    return { ok: true, message: tI18n('backup.restored') };
  };

  const activeSurahMeta = ALL_SURAHS.find((s) => s.number === activeSurah) ?? ALL_SURAHS[0];
  const islandJustify =
    ext.islandPosition === 'top-left'
      ? 'justify-start'
      : ext.islandPosition === 'top-right'
      ? 'justify-end'
      : 'justify-center';

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden text-slate-900 dark:text-slate-100">
      {/* Persistent hidden HTML5 audio element for Quran reciters */}
      <audio
        ref={quranAudioRef}
        onTimeUpdate={(e) => setQuranProgress(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => setQuranDuration(e.currentTarget.duration)}
        onLoadStart={(e) => {
          if (e.currentTarget.getAttribute('src')) setQuranStatus('loading');
        }}
        onWaiting={(e) => {
          if (e.currentTarget.getAttribute('src')) setQuranStatus('loading');
        }}
        onPlaying={() => {
          setQuranPlaying(true);
          setQuranStatus('playing');
        }}
        onPause={(e) => {
          if (!e.currentTarget.getAttribute('src')) return;
          setQuranPlaying(false);
          setQuranStatus((prev) => (prev === 'error' || prev === 'idle' ? prev : 'paused'));
        }}
        onEnded={() => {
          if (playbackMode === 'live') {
            setQuranPlaying(false);
            setQuranStatus('idle');
            return;
          }
          if (repeatSurah) {
            playQuranSelection(activeReciter, activeSurah);
          } else {
            const idx = activeReciter.availableSurahNumbers.indexOf(activeSurah);
            if (idx >= 0 && idx < activeReciter.availableSurahNumbers.length - 1) {
              playQuranSelection(activeReciter, activeReciter.availableSurahNumbers[idx + 1]);
            } else {
              setQuranPlaying(false);
              setQuranStatus('idle');
            }
          }
        }}
        onError={(e) => {
          // Ignore error raised when Stop clears the src attribute
          if (!e.currentTarget.getAttribute('src')) return;
          const st = activeStationRef.current;
          if (playbackMode === 'live' && st) {
            const urls = [st.streamUrl, ...(st.fallbackStreamUrls ?? [])];
            const nextIdx = liveFallbackIdxRef.current + 1;
            if (nextIdx < urls.length) {
              playLiveStation(st, nextIdx);
              return;
            }
            setQuranPlaying(false);
            setQuranStatus('error');
            setAudioError(tI18n('audio.liveUnavailable'));
            return;
          }
          setQuranPlaying(false);
          setQuranStatus('error');
          setAudioError(tI18n('audio.serverError'));
        }}
      />

      {/* Atmospheric Wallpaper */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[var(--canvas-bg)]">
        <img
          src={theme === 'dark' ? WALLPAPER_DARK : WALLPAPER_LIGHT}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover transition-opacity duration-500"
          style={{ opacity: state.preferences.wallpaperOpacity }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-white/25 via-transparent to-white/40 dark:from-black/35 dark:via-black/15 dark:to-black/55" />
      </div>

      {/* Lightweight GPU parallax depth & Islamic geometric lattice */}
      <SpatialBackdrop route={route} themeMode={theme} />

      {/* Persistent Desktop Top Bar + Dynamic Island */}
      <header className="sticky top-0 z-30 flex items-start justify-between gap-4 px-4 pt-3 pb-2 sm:px-6">
        <div className="flex items-center gap-3 pt-1.5 whitespace-nowrap shrink-0">
          <button
            type="button"
            onClick={() => setRoute('desktop')}
            className="font-display text-sm font-bold tracking-[0.14em] text-slate-900 dark:text-white"
          >
            REDORA
          </button>
          <span className="hidden text-xs text-slate-600 sm:inline dark:text-slate-300/80">
            {tI18n(`routes.${route}`, { defaultValue: t.routes[route] ?? route })}
          </span>
        </div>

        <div className={`hidden flex-1 md:flex ${islandJustify}`}>
          {isDesktopViewport && (
            <DynamicIsland
              locale={ext.locale}
              t={t.island}
              expanded={islandExpanded}
              onToggleExpand={setIslandExpanded}
              nextPrayer={nextPrayer}
              prayerStatuses={prayerStatuses}
              onMarkPrayer={handleMarkPrayer}
              adhanPlaying={adhanPlayback.status === 'playing' || adhanPlayback.status === 'loading'}
              activeAdhanPrayer={adhanPlayback.prayerName}
              activeAdhanLabel={adhanPlayback.label}
              onPlayAdhan={() => handlePreviewAdhanVoice(state.preferences.adhanVoiceId, true)}
              onStopAdhan={handleStopAdhan}
              prayerTimeLabel={formatPrayerTime(nextPrayer.prayer, activeTimezone, ext.locale, ext.numerals)}
              isPlaying={isPlaying}
              currentTrack={currentTrack}
              onTogglePlay={handleTogglePlayAmbient}
              onNextTrack={() => {
                const idx = AMBIENT_TRACKS.findIndex((tr) => tr.id === currentTrack.id);
                handleSelectTrack(AMBIENT_TRACKS[(idx + 1) % AMBIENT_TRACKS.length]);
              }}
              quranPlaying={quranPlaying}
              quranReciterLabel={playbackMode === 'live' && activeStation ? localizeStationName(activeStation, ext.locale) : localizeStationName(activeReciter, ext.locale)}
              quranSurahLabel={playbackMode === 'live' && activeStation ? tI18n('island.liveRadio') : (ext.locale === 'ar' ? activeSurahMeta.nameAr : activeSurahMeta.nameEn)}
              onToggleQuranPlay={toggleQuranPlay}
              focusSecondsLeft={focusSecondsLeft}
              focusRunning={focusRunning}
              onToggleFocus={() => setFocusRunning((r) => !r)}
              onResetFocus={(mins = 25) => {
                setFocusRunning(false);
                setFocusSecondsLeft(mins * 60);
              }}
              notifications={state.notifications}
              onMarkAllRead={() => setState((prev) => ({ ...prev, notifications: prev.notifications.map((n) => ({ ...n, read: true })) }))}
              downloads={state.downloads}
              smartDhikrEnabled={state.preferences.smartDhikrEnabled}
              onOpenRoute={(r) => setRoute(r)}
            />
          )}
        </div>

        <div className="flex items-center gap-1.5 pt-0.5 whitespace-nowrap shrink-0">
          <span className="hidden px-2 font-mono-nums text-xs font-medium text-slate-800 sm:inline dark:text-slate-200">
            {format(now, 'HH:mm')}
          </span>
          <button
            type="button"
            onClick={() => handleUpdateExt({ locale: ext.locale === 'ar' ? 'en' : 'ar' })}
            aria-label={tI18n('topbar.switchLanguage')}
            title={tI18n('topbar.switchLanguage')}
            className="glass-panel flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold text-slate-800 hover:scale-105 dark:text-slate-100"
          >
            <Languages className="h-3.5 w-3.5" />
            <span>{ext.locale === 'ar' ? 'إنجليزي' : 'AR'}</span>
          </button>
          <button
            type="button"
            onClick={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
            aria-label={tI18n('topbar.switchTheme')}
            className="glass-panel flex h-8 w-8 items-center justify-center rounded-full text-slate-800 hover:scale-105 dark:text-slate-100"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setControlCenterOpen((v) => !v)}
            aria-label={tI18n('topbar.controlCenter')}
            className="glass-panel flex h-8 w-8 items-center justify-center rounded-full text-slate-800 hover:scale-105 dark:text-slate-100"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Mobile compact Dynamic Island */}
      {!isDesktopViewport && (
        <div className="relative z-20 flex justify-center px-4 pb-3 md:hidden">
          <DynamicIsland
            locale={ext.locale}
            t={t.island}
            expanded={islandExpanded}
            onToggleExpand={setIslandExpanded}
            nextPrayer={nextPrayer}
            prayerStatuses={prayerStatuses}
            onMarkPrayer={handleMarkPrayer}
            adhanPlaying={adhanPlayback.status === 'playing' || adhanPlayback.status === 'loading'}
            activeAdhanPrayer={adhanPlayback.prayerName}
            activeAdhanLabel={adhanPlayback.label}
            onPlayAdhan={() => handlePreviewAdhanVoice(state.preferences.adhanVoiceId, true)}
            onStopAdhan={handleStopAdhan}
            prayerTimeLabel={formatPrayerTime(nextPrayer.prayer, activeTimezone, ext.locale, ext.numerals)}
            isPlaying={isPlaying}
            currentTrack={currentTrack}
            onTogglePlay={handleTogglePlayAmbient}
            onNextTrack={() => {
              const idx = AMBIENT_TRACKS.findIndex((tr) => tr.id === currentTrack.id);
              handleSelectTrack(AMBIENT_TRACKS[(idx + 1) % AMBIENT_TRACKS.length]);
            }}
            quranPlaying={quranPlaying}
            quranReciterLabel={playbackMode === 'live' && activeStation ? localizeStationName(activeStation, ext.locale) : localizeStationName(activeReciter, ext.locale)}
            quranSurahLabel={playbackMode === 'live' && activeStation ? tI18n('island.liveRadio') : (ext.locale === 'ar' ? activeSurahMeta.nameAr : activeSurahMeta.nameEn)}
            onToggleQuranPlay={toggleQuranPlay}
            focusSecondsLeft={focusSecondsLeft}
            focusRunning={focusRunning}
            onToggleFocus={() => setFocusRunning((r) => !r)}
            onResetFocus={(mins = 25) => {
              setFocusRunning(false);
              setFocusSecondsLeft(mins * 60);
            }}
            notifications={state.notifications}
            onMarkAllRead={() => setState((prev) => ({ ...prev, notifications: prev.notifications.map((n) => ({ ...n, read: true })) }))}
            downloads={state.downloads}
            smartDhikrEnabled={state.preferences.smartDhikrEnabled}
            onOpenRoute={(r) => setRoute(r)}
          />
        </div>
      )}

      <ControlCenter
        open={controlCenterOpen}
        onClose={() => setControlCenterOpen(false)}
        theme={theme}
        onToggleTheme={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
        preferences={state.preferences}
        onUpdatePrefs={handleUpdatePrefs}
        isPlaying={isPlaying}
        currentTrack={currentTrack}
        onTogglePlay={handleTogglePlayAmbient}
        indexedDbReady={indexedDbReady}
        onOpenSettings={() => setRoute('settings')}
      />

      <main className="spatial-stage relative z-10 px-4 pt-2 pb-28 sm:px-6">
        {(blockedAlert || (missedAlert && route !== 'islamic')) && (
          <div className="mx-auto mb-3 max-w-4xl space-y-2">
            {blockedAlert && (
              <div
                role="alert"
                className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/12 px-4 py-3 text-xs text-slate-900 dark:text-amber-100"
              >
                <div className="flex items-start gap-2.5">
                  <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                  <div>
                    <p className="font-semibold">{tI18n('adhan.autoplayBlockedTitle')}</p>
                    <p className="mt-0.5 opacity-80">
                      {tI18n('adhan.autoplayBlockedBody', {
                        prayer: tI18n(`prayers.${blockedAlert.prayer.name}`, { defaultValue: blockedAlert.prayer.name }),
                      })}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void playAdhanForPrayer(blockedAlert.prayer)}
                    className="accent-btn rounded-xl px-3 py-1.5 text-xs font-semibold"
                  >
                    {tI18n('adhan.playNow')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBlockedAlert(null)}
                    aria-label={tI18n('adhan.dismiss')}
                    className="rounded-xl bg-black/10 p-1.5 hover:bg-black/20 dark:bg-white/10 dark:hover:bg-white/20"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {missedAlert && route !== 'islamic' && (
              <div
                role="status"
                className="glass-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-slate-900 dark:text-emerald-100"
              >
                <div className="flex items-start gap-2.5">
                  <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
                  <div>
                    <p className="font-semibold">
                      {tI18n('adhan.missedBannerTitle', {
                        prayer: tI18n(`prayers.${missedAlert.prayer.name}`, { defaultValue: missedAlert.prayer.name }),
                        time: formatPrayerTime(missedAlert.prayer, activeTimezone, ext.locale, ext.numerals),
                      })}
                    </p>
                    <p className="mt-0.5 opacity-80">{tI18n('adhan.missedBannerBody')}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void playAdhanForPrayer(missedAlert.prayer);
                      setMissedAlert(null);
                    }}
                    className="accent-btn rounded-xl px-3 py-1.5 text-xs font-semibold"
                  >
                    {tI18n('adhan.playNow')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleMarkPrayer(missedAlert.prayer.name, 'prayed');
                      setMissedAlert(null);
                    }}
                    className="rounded-xl bg-black/10 px-3 py-1.5 text-xs font-semibold hover:bg-black/20 dark:bg-white/10 dark:hover:bg-white/20"
                  >
                    {tI18n('adhan.markPrayed')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMissedAlert(null)}
                    aria-label={tI18n('adhan.dismiss')}
                    className="rounded-xl bg-black/10 p-1.5 hover:bg-black/20 dark:bg-white/10 dark:hover:bg-white/20"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        <AnimatePresence mode="wait">
          <motion.div
            key={route}
            initial={{ opacity: 0, y: 18, scale: 0.975, rotateX: 3.5 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
            exit={{ opacity: 0, y: -12, scale: 0.985, rotateX: -2.5 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            style={{ transformOrigin: 'center top', transformStyle: 'preserve-3d' }}
          >
            {route === 'desktop' && (
              <DesktopView
                state={state}
                locale={ext.locale}
                numerals={ext.numerals}
                now={now}
                schedule={schedule}
                nextPrayer={nextPrayer}
                prayerStatuses={prayerStatuses}
                onMarkPrayer={handleMarkPrayer}
                onToggleTask={handleToggleTask}
                onAddWater={(amt) => {
                  const existing = state.checkins.find((c) => c.checkin_date === today);
                  handleUpdateCheckin({ water_ml: (existing?.water_ml ?? 0) + amt });
                }}
                onToggleHabitToday={(hid) => handleToggleHabitDate(hid, today)}
                onNavigate={setRoute}
                focusSecondsLeft={focusSecondsLeft}
                focusRunning={focusRunning}
                onToggleFocus={() => setFocusRunning((r) => !r)}
                onOpenSettings={() => setRoute('settings')}
              />
            )}

            {route === 'checkin' && (
              <CheckinView
                state={state}
                today={today}
                prayerStatuses={prayerStatuses}
                onMarkPrayer={handleMarkPrayer}
                onToggleTask={handleToggleTask}
                onToggleHabitToday={(hid) => handleToggleHabitDate(hid, today)}
                onUpdateCheckin={handleUpdateCheckin}
              />
            )}

            {route === 'tasks' && (
              <TasksView
                tasks={state.tasks}
                onAddTask={handleAddTask}
                onUpdateTask={handleUpdateTask}
                onToggleTask={handleToggleTask}
                onDeleteTask={handleDeleteTask}
              />
            )}

            {route === 'habits' && (
              <HabitsView
                habits={state.habits}
                habitLogs={state.habitLogs}
                onAddHabit={handleAddHabit}
                onDeleteHabit={handleDeleteHabit}
                onToggleHabitDate={handleToggleHabitDate}
              />
            )}

            {route === 'goals' && (
              <GoalsView
                goals={state.goals}
                milestones={state.milestones}
                onAddGoal={handleAddGoal}
                onDeleteGoal={(id) => {
                  setState((prev) => ({ ...prev, goals: prev.goals.filter((g) => g.id !== id), milestones: prev.milestones.filter((m) => m.goal_id !== id) }));
                }}
                onAddMilestone={(goalId, title) => {
                  const ms = { id: makeUuid(), user_id: LOCAL_USER_ID, goal_id: goalId, title, completed: false, due_date: null, created_at: new Date().toISOString() };
                  setState((prev) => ({ ...prev, milestones: [...prev.milestones, ms] }));
                }}
                onToggleMilestone={(id) => {
                  setState((prev) => ({
                    ...prev,
                    milestones: prev.milestones.map((m) => (m.id === id ? { ...m, completed: !m.completed } : m)),
                  }));
                }}
                onDeleteMilestone={(id) => {
                  setState((prev) => ({ ...prev, milestones: prev.milestones.filter((m) => m.id !== id) }));
                }}
              />
            )}

            {route === 'analytics' && <AnalyticsView state={state} theme={theme} />}

            {route === 'islamic' && (
              <IslamicView
                locale={ext.locale}
                numerals={ext.numerals}
                timezone={activeTimezone}
                city={state.profile.city}
                latitude={state.profile.latitude}
                longitude={state.profile.longitude}
                onUpdateCoords={(lat, lng) => handleUpdateProfile({ latitude: lat, longitude: lng })}
                method={state.profile.prayer_method}
                schedule={schedule}
                sunrise={prayerBundle.sunrise}
                nextPrayer={nextPrayer}
                prayerStatuses={prayerStatuses}
                onMarkPrayer={handleMarkPrayer}
                adhanPlaying={adhanPlayback.status === 'playing' || adhanPlayback.status === 'loading'}
                adhanStatus={adhanPlayback.status}
                activeAdhanPrayer={adhanPlayback.prayerName}
                scopeKey={scopeKey}
                onPlayAdhan={() => handlePreviewAdhanVoice(state.preferences.adhanVoiceId, true)}
                onStopAdhan={handleStopAdhan}
                missedAlert={missedAlert}
                onDismissMissed={() => setMissedAlert(null)}
                bookmarks={state.bookmarks}
                onToggleBookmark={handleToggleBookmark}
                quranProgress={state.quranProgress}
                onUpdateQuranProgress={handleUpdateQuranProgress}
                adhkarCounts={adhkarCounts}
                onIncrementAdhkar={(id) => {
                  setAdhkarCounts((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
                }}
                onResetAdhkarCount={(id) => {
                  setAdhkarCounts((prev) => ({ ...prev, [id]: 0 }));
                }}
              />
            )}

            {route === 'quran' && (
              <QuranCenterView
                locale={ext.locale}
                numerals={ext.numerals}
                t={t.quran}
                bookmarks={state.bookmarks}
                quranProgress={state.quranProgress}
                readingHistory={readingHistory}
                onToggleBookmark={handleToggleBookmark}
                onUpdateProgress={handleUpdateQuranProgress}
                onAddHistory={(surahNumber, page) =>
                  setReadingHistory((prev) => [{ surahNumber, page, timestamp: new Date().toISOString() }, ...prev.filter((h) => h.page !== page)].slice(0, 20))
                }
                onPlaySurahRecitation={(surahNumber) => {
                  playQuranSelection(activeReciter, surahNumber);
                  setRoute('reciters');
                }}
              />
            )}

            {route === 'reciters' && (
              <RecitersView
                locale={ext.locale}
                numerals={ext.numerals}
                t={t.reciters}
                catalog={quranCatalog}
                isRefreshingCatalog={isRefreshingCatalog}
                catalogNotice={catalogNotice}
                onRefreshCatalog={handleRefreshCatalog}
                onResetCatalog={handleResetCatalog}
                playbackMode={playbackMode}
                activeReciter={activeReciter}
                activeStation={activeStation}
                activeSurah={activeSurah}
                isPlaying={quranPlaying}
                playbackStatus={quranStatus}
                volume={state.preferences.volume}
                onChangeVolume={(v) => handleUpdatePrefs({ volume: Math.max(0, Math.min(1, v)) })}
                progress={quranProgress}
                duration={quranDuration}
                playbackSpeed={playbackSpeed}
                repeatSurah={repeatSurah}
                sleepMinutes={sleepMinutes}
                favoriteReciterIds={favReciters}
                recentlyPlayed={recentlyPlayed}
                audioError={audioError}
                onPlaySelection={playQuranSelection}
                onPlayLiveStation={playLiveStation}
                onTogglePlay={toggleQuranPlay}
                onStopAudio={stopQuranAudio}
                onSeek={(pct) => {
                  if (quranAudioRef.current && quranDuration > 0) {
                    quranAudioRef.current.currentTime = (pct / 100) * quranDuration;
                  }
                }}
                onChangeSpeed={setPlaybackSpeed}
                onToggleRepeat={() => setRepeatSurah((r) => !r)}
                onSetSleepTimer={setSleepMinutes}
                onToggleFavoriteReciter={(id) => {
                  const removing = favReciters.includes(id);
                  setFavReciters((prev) => (removing ? prev.filter((x) => x !== id) : [...prev, id]));
                }}
              />
            )}

            {route === 'adhkar' && (
              <AdhkarView
                locale={ext.locale}
                numerals={ext.numerals}
                t={t.adhkar}
                counts={adhkarCounts}
                favoriteIds={adhkarFavs}
                customDhikr={customDhikr}
                onIncrement={(id) => {
                  const nextCount = (adhkarCounts[id] ?? 0) + 1;
                  setAdhkarCounts((prev) => ({ ...prev, [id]: nextCount }));
                }}
                onResetCount={(id) => {
                  setAdhkarCounts((prev) => ({ ...prev, [id]: 0 }));
                }}
                onToggleFavorite={(id) => {
                  const removing = adhkarFavs.includes(id);
                  setAdhkarFavs((prev) => (removing ? prev.filter((x) => x !== id) : [...prev, id]));
                }}
                onAddCustom={(arabic, target) => {
                  const entry = { id: makeUuid(), arabic, target };
                  setCustomDhikr((prev) => [entry, ...prev]);
                }}
                onDeleteCustom={(id) => {
                  setCustomDhikr((prev) => prev.filter((x) => x.id !== id));
                }}
              />
            )}

            {route === 'duas' && (
              <DuasView
                locale={ext.locale}
                t={t.duas}
                favoriteIds={duaFavs}
                onToggleFavorite={(id) => {
                  const removing = duaFavs.includes(id);
                  setDuaFavs((prev) => (removing ? prev.filter((x) => x !== id) : [...prev, id]));
                }}
              />
            )}

            {route === 'utilities' && (
              <UtilitiesView
                state={state}
                isPlaying={isPlaying}
                currentTrack={currentTrack}
                onSelectTrack={handleSelectTrack}
                onTogglePlay={handleTogglePlayAmbient}
                onAddShelfItem={(title, content, kind: ShelfItem['kind']) => {
                  const item: ShelfItem = { id: makeUuid(), title, content, kind, created_at: new Date().toISOString() };
                  setState((prev) => ({ ...prev, shelfItems: [item, ...prev.shelfItems] }));
                }}
                onDeleteShelfItem={(id) => {
                  setState((prev) => ({ ...prev, shelfItems: prev.shelfItems.filter((s) => s.id !== id) }));
                }}
                onAddClipboard={(text) =>
                  setState((prev) => ({ ...prev, clipboardHistory: [{ id: makeUuid(), text, copied_at: new Date().toISOString() }, ...prev.clipboardHistory].slice(0, 20) }))
                }
                onDeleteClipboard={(id) => setState((prev) => ({ ...prev, clipboardHistory: prev.clipboardHistory.filter((c) => c.id !== id) }))}
                onTogglePlugin={(id) => setState((prev) => ({ ...prev, plugins: prev.plugins.map((p) => (p.id === id ? { ...p, enabled: !p.enabled } : p)) }))}
                onExportBackup={handleExportBackup}
                onAddDownload={(dl) => setState((prev) => ({ ...prev, downloads: [dl, ...prev.downloads] }))}
              />
            )}

            {route === 'settings' && (
              <SettingsView
                t={t.settings}
                themeMode={theme}
                onToggleThemeMode={() => setTheme((th) => (th === 'dark' ? 'light' : 'dark'))}
                ext={ext}
                onUpdateExt={handleUpdateExt}
                profile={state.profile}
                onUpdateProfile={handleUpdateProfile}
                prefs={state.preferences}
                onUpdatePrefs={handleUpdatePrefs}
                customVoices={customVoices}
                adhanPlayback={adhanPlayback}
                onCustomVoicesChange={setCustomVoices}
                onPreviewVoice={handlePreviewAdhanVoice}
                onStopAdhan={handleStopAdhan}
                onUnlockAudio={handleUnlockAudio}
                dhikrNotifPrefs={dhikrNotifPrefs}
                onUpdateDhikrNotifPrefs={handleUpdateDhikrNotifPrefs}
                onInAppNotifPreview={(title, body) => addNotification(title, body, 'prayer')}
                onOpenOnboarding={() => setOnboardingOpen(true)}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <OnboardingModal
        open={onboardingOpen}
        locale={ext.locale}
        onClose={(dontShowAgain) => {
          setOnboardingOpen(false);
          if (dontShowAgain) {
            window.localStorage.setItem('redora_guide_seen_v1', '1');
          }
        }}
        onNavigate={setRoute}
      />

      <Dock activeRoute={route} labels={t.routes} onSelect={setRoute} />
    </div>
  );
}
