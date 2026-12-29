import assert from 'node:assert/strict';
import {
  KAABA_COORDS,
  calculateDistanceToKaabaKm,
  calculateQiblaBearing,
  getCardinalDirection,
  getRelativeQiblaOffset,
  normalizeDegrees,
} from '../src/lib/qibla';
import {
  DEFAULT_DHIKR_NOTIF_PREFS,
  buildNotificationPool,
  evaluateDhikrNotificationTick,
} from '../src/lib/notificationEngine';
import { isValidUuid, parseRedoraBackupJson } from '../src/lib/backup';
import { formatStorageBytes, isIndexedDbAvailable, loadAllLocalData } from '../src/lib/localDb';
import { createSeedWorkspace } from '../src/lib/storage';
import { classifyClipboardText } from '../src/lib/smartClipboard';
import { getMinutesSinceMidnightInTimezone } from '../src/lib/prayerTimes';
import { ADHKAR_LIST } from '../src/lib/islamicData';
import { ADHKAR_CATALOG } from '../src/lib/adhkarDuasCatalog';
import { loadActiveCatalog, localizeStationName, localizeStationGroup } from '../src/lib/reciters';

function approx(actual: number, expected: number, tolerance: number, label: string) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: expected ~${expected} (±${tolerance}), got ${actual}`
  );
}

// 1. Qibla direction & distance calculations
{
  assert.equal(normalizeDegrees(-10), 350);
  assert.equal(normalizeDegrees(370), 10);

  // Cairo (30.0444, 31.2357) -> ~136° SE, ~1287 km
  const cairoBearing = calculateQiblaBearing(30.0444, 31.2357);
  const cairoDist = calculateDistanceToKaabaKm(30.0444, 31.2357);
  approx(cairoBearing, 136.1, 1.5, 'Cairo bearing');
  approx(cairoDist, 1287, 25, 'Cairo distance km');
  assert.equal(getCardinalDirection(cairoBearing, 'en'), 'SE');
  assert.equal(getCardinalDirection(cairoBearing, 'ar'), 'جنوب شرق');

  // London (51.5074, -0.1278) -> ~119° SE, ~4794 km
  const londonBearing = calculateQiblaBearing(51.5074, -0.1278);
  const londonDist = calculateDistanceToKaabaKm(51.5074, -0.1278);
  approx(londonBearing, 119.0, 1.5, 'London bearing');
  approx(londonDist, 4794, 40, 'London distance km');

  // New York (40.7128, -74.0060) -> ~58.5° NE, ~10305 km
  const nyBearing = calculateQiblaBearing(40.7128, -74.006);
  const nyDist = calculateDistanceToKaabaKm(40.7128, -74.006);
  approx(nyBearing, 58.5, 1.5, 'New York bearing');
  approx(nyDist, 10305, 50, 'New York distance km');
  assert.equal(getCardinalDirection(nyBearing, 'en'), 'NE');

  // Mecca exact coordinates -> 0 km
  assert.equal(calculateDistanceToKaabaKm(KAABA_COORDS.latitude, KAABA_COORDS.longitude), 0);

  // Relative turn offset wraps shortest angle cleanly
  assert.equal(getRelativeQiblaOffset(10, 350), 20);
  assert.equal(getRelativeQiblaOffset(350, 10), -20);
  assert.equal(getRelativeQiblaOffset(136, 136), 0);

  console.log('PASS [1/4]: Qibla bearing, distance, cardinal, and offset calculations');
}

// 2. Bilingual Dhikr & Dua notification pool + scheduler + duplicate prevention
{
  const pool = buildNotificationPool();
  assert.ok(pool.length >= 50, `Expected rich notification pool, got ${pool.length}`);
  const cats = new Set(pool.map((i) => i.category));
  for (const required of ['morning', 'evening', 'daily', 'duas', 'reminders'] as const) {
    assert.ok(cats.has(required), `Missing notification category: ${required}`);
  }
  for (const item of pool) {
    assert.ok(item.titleAr.length > 0 && item.titleEn.length > 0, `Missing titles on ${item.id}`);
    assert.ok(item.bodyAr.length > 0 && item.bodyEn.length > 0, `Missing bodies on ${item.id}`);
    assert.ok(!item.id.startsWith('lib-lib-'), `Double-prefixed notification ID detected: ${item.id}`);
  }
  const uniqueIds = new Set(pool.map((i) => i.id));
  assert.equal(uniqueIds.size, pool.length, 'Duplicate IDs detected in notification pool');

  const basePrefs = {
    ...DEFAULT_DHIKR_NOTIF_PREFS,
    enabled: true,
    morningEnabled: true,
    morningTime: '06:30',
    eveningEnabled: true,
    eveningTime: '17:30',
    intervalMinutes: 60 as const,
  };

  // Disabled or DND suppresses everything
  assert.equal(
    evaluateDhikrNotificationTick({
      nowMs: 1_000_000,
      dateKey: '2026-12-29',
      minutesSinceMidnight: 6 * 60 + 30,
      prefs: { ...basePrefs, enabled: false },
      ledger: {},
      doNotDisturb: false,
      pool,
    }),
    null
  );
  assert.equal(
    evaluateDhikrNotificationTick({
      nowMs: 1_000_000,
      dateKey: '2026-12-29',
      minutesSinceMidnight: 6 * 60 + 30,
      prefs: basePrefs,
      ledger: {},
      doNotDisturb: true,
      pool,
    }),
    null
  );

  // Morning Adhkar triggers once, then duplicate is blocked
  const morningEv = evaluateDhikrNotificationTick({
    nowMs: 1_000_000,
    dateKey: '2026-12-29',
    minutesSinceMidnight: 6 * 60 + 35,
    prefs: basePrefs,
    ledger: {},
    doNotDisturb: false,
    pool,
  });
  assert.ok(morningEv && morningEv.kind === 'morning');
  assert.equal(morningEv.item.category, 'morning');
  assert.equal(
    evaluateDhikrNotificationTick({
      nowMs: 1_060_000,
      dateKey: '2026-12-29',
      minutesSinceMidnight: 6 * 60 + 36,
      prefs: basePrefs,
      ledger: morningEv.nextLedger,
      doNotDisturb: false,
      pool,
    }),
    null
  );

  // Evening Adhkar triggers once in evening window
  const eveningEv = evaluateDhikrNotificationTick({
    nowMs: 40_000_000,
    dateKey: '2026-12-29',
    minutesSinceMidnight: 17 * 60 + 30,
    prefs: basePrefs,
    ledger: morningEv.nextLedger,
    doNotDisturb: false,
    pool,
  });
  assert.ok(eveningEv && eveningEv.kind === 'evening');
  assert.equal(eveningEv.item.category, 'evening');

  // Interval reminder waits full configured period, then fires and blocks immediate repeat
  const tooEarly = evaluateDhikrNotificationTick({
    nowMs: 40_000_000 + 30 * 60_000,
    dateKey: '2026-12-29',
    minutesSinceMidnight: 18 * 60,
    prefs: basePrefs,
    ledger: eveningEv.nextLedger,
    doNotDisturb: false,
    pool,
  });
  assert.equal(tooEarly, null);

  const intervalEv = evaluateDhikrNotificationTick({
    nowMs: 40_000_000 + 61 * 60_000,
    dateKey: '2026-12-29',
    minutesSinceMidnight: 18 * 60 + 31,
    prefs: basePrefs,
    ledger: eveningEv.nextLedger,
    doNotDisturb: false,
    pool,
  });
  assert.ok(intervalEv && intervalEv.kind === 'interval');
  assert.ok(['daily', 'duas', 'reminders'].includes(intervalEv.item.category));
  assert.equal(
    evaluateDhikrNotificationTick({
      nowMs: 40_000_000 + 62 * 60_000,
      dateKey: '2026-12-29',
      minutesSinceMidnight: 18 * 60 + 32,
      prefs: basePrefs,
      ledger: intervalEv.nextLedger,
      doNotDisturb: false,
      pool,
    }),
    null
  );

  // First-enable with empty ledger outside morning/evening waits cleanly without spam
  assert.equal(
    evaluateDhikrNotificationTick({
      nowMs: 5_000_000,
      dateKey: '2026-12-29',
      minutesSinceMidnight: 12 * 60,
      prefs: basePrefs,
      ledger: {},
      doNotDisturb: false,
      pool,
    }),
    null
  );

  // Next day Morning Adhkar advances independently from Evening/Interval cursors
  const morningDay2 = evaluateDhikrNotificationTick({
    nowMs: 120_000_000,
    dateKey: '2026-12-30',
    minutesSinceMidnight: 6 * 60 + 35,
    prefs: basePrefs,
    ledger: intervalEv.nextLedger,
    doNotDisturb: false,
    pool,
  });
  assert.ok(morningDay2 && morningDay2.kind === 'morning');
  assert.notEqual(
    morningDay2.item.id,
    morningEv.item.id,
    'Morning Adhkar should advance independently instead of repeating the first item'
  );
  assert.equal(morningDay2.nextLedger.lastEveningItemId, eveningEv.item.id);
  assert.equal(morningDay2.nextLedger.lastIntervalItemId, intervalEv.item.id);

  console.log(`PASS [2/6]: Dhikr & Dua notification engine (${pool.length} bilingual items, unique IDs, separated cursors)`);
}

// 3. Backup JSON parser validation (including v2 spiritual/history fields)
{
  const valid = parseRedoraBackupJson(JSON.stringify({ workspace: { tasks: [] }, settings: { locale: 'ar' } }));
  assert.equal(valid.ok, true);

  const validDhikrOnly = parseRedoraBackupJson(JSON.stringify({ customDhikr: [{ id: '1', arabic: 'سبحان الله', target: 33 }] }));
  assert.equal(validDhikrOnly.ok, true);

  const validV2 = parseRedoraBackupJson(
    JSON.stringify({
      version: 2,
      exportedAt: '2026-12-29T00:00:00.000Z',
      islamicLibFavs: ['hadith-1'],
      recentlyPlayed: [{ reciterId: 'mishary-alafasi', surahNumber: 1, timestamp: '2026-12-29T00:00:00.000Z' }],
      readingHistory: [{ surahNumber: 18, page: 293, timestamp: '2026-12-29T00:00:00.000Z' }],
    })
  );
  assert.equal(validV2.ok, true);

  const badJson = parseRedoraBackupJson('{not-json');
  assert.equal(badJson.ok, false);

  const emptyObj = parseRedoraBackupJson('{}');
  assert.equal(emptyObj.ok, false);

  const wrongType = parseRedoraBackupJson('"hello"');
  assert.equal(wrongType.ok, false);

  const arrayPayload = parseRedoraBackupJson('[{"workspace":{}}]');
  assert.equal(arrayPayload.ok, false);

  console.log('PASS [3/7]: JSON backup parser validation (v2 fields & array rejection)');
}

// 4. UUID helper
{
  assert.equal(isValidUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidUuid('seed-task-1'), false);
  assert.equal(isValidUuid(''), false);
  console.log('PASS [4/5]: UUID validation helper');
}

// 5. Local storage byte formatting & IndexedDB environment guard
{
  assert.equal(isIndexedDbAvailable(), false);
  assert.equal(formatStorageBytes(null), '—');
  assert.equal(formatStorageBytes(-5), '—');
  assert.equal(formatStorageBytes(512), '512 B');
  assert.equal(formatStorageBytes(2048), '2.0 KB');
  assert.equal(formatStorageBytes(2 * 1024 * 1024), '2.00 MB');
  console.log('PASS [5/7]: Local storage byte formatting & IndexedDB availability check');
}

// 6. Legacy localStorage migration fallback into HydratedLocalData
async function testLocalMigrationFallback() {
  const seedWs = createSeedWorkspace('local-user', '');
  const mockStore = new Map<string, string>([
    ['redora_workspace_v1_local-user', JSON.stringify(seedWs)],
    ['redora_fav_reciters_v1', JSON.stringify(['mishary-alafasi'])],
    ['redora_custom_dhikr_v1', JSON.stringify([{ id: 'd1', arabic: 'سبحان الله', target: 33 }])],
    ['redora_islamic_lib_favs_v1', JSON.stringify(['dua-1'])],
    ['redora_theme', 'light'],
  ]);
  const prevLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Partial<Storage> }).localStorage = {
    getItem: (key: string) => mockStore.get(key) ?? null,
  };
  try {
    const hydrated = await loadAllLocalData();
    assert.equal(hydrated.backend, 'localstorage-fallback');
    assert.ok(hydrated.migratedCount >= 5, `Expected >= 5 migrated records, got ${hydrated.migratedCount}`);
    assert.ok(hydrated.workspace && hydrated.workspace.tasks.length === seedWs.tasks.length);
    assert.deepEqual(hydrated.favReciters, ['mishary-alafasi']);
    assert.deepEqual(hydrated.customDhikr, [{ id: 'd1', arabic: 'سبحان الله', target: 33 }]);
    assert.deepEqual(hydrated.islamicLibFavs, ['dua-1']);
    assert.equal(hydrated.theme, 'light');
    console.log('PASS [6/7]: Legacy localStorage migration fallback hydrates workspace & spiritual records');
  } finally {
    if (prevLocalStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = prevLocalStorage;
    }
  }
}

// 7. P2: Smart Clipboard rejects dates and phone numbers as arithmetic
{
  for (const sample of ['2026-12-29', '29/12/2026', '12-29-2026', '+20-100-123-4567', '010-1234-5678', '(02) 2345-6789']) {
    const parsed = classifyClipboardText(sample);
    assert.equal(parsed.kind, 'text', `Expected ${sample} to be 'text', got '${parsed.kind}' (${parsed.summary})`);
  }
  assert.deepEqual(classifyClipboardText('12 + 34 * 2'), { kind: 'calc', summary: '= 80' });
  assert.deepEqual(classifyClipboardText('https://example.com'), { kind: 'link', summary: 'Link' });
  assert.deepEqual(classifyClipboardText('#0f766e'), { kind: 'color', summary: '#0F766E', colorHex: '#0f766e' });
  console.log('PASS [7/7]: Smart Clipboard rejects dates/phones from math evaluation');
}

// 8. QA Regression: timezone-aware minutesSinceMidnight for Dhikr scheduler
{
  const utcNoon = new Date('2026-01-15T12:00:00Z');
  assert.equal(getMinutesSinceMidnightInTimezone(utcNoon, 'UTC'), 12 * 60);
  // In January, Cairo is UTC+2 -> 14:00 (840 mins); New York is UTC-5 -> 07:00 (420 mins)
  assert.equal(getMinutesSinceMidnightInTimezone(utcNoon, 'Africa/Cairo'), 14 * 60);
  assert.equal(getMinutesSinceMidnightInTimezone(utcNoon, 'America/New_York'), 7 * 60);
  // Midnight boundary check
  const utcMidnight = new Date('2026-01-15T00:05:00Z');
  assert.equal(getMinutesSinceMidnightInTimezone(utcMidnight, 'UTC'), 5);
  console.log('PASS [8/9]: Timezone-aware minutesSinceMidnight handles UTC/Cairo/NY/midnight');
}

// 9. QA Regression: IslamicView namespaced Adhkar keys never collide with ADHKAR_CATALOG + English radio search metadata
{
  const catalogIds = new Set(ADHKAR_CATALOG.map((a) => a.id));
  for (const item of ADHKAR_LIST) {
    const namespaced = `islamic:${item.id}`;
    assert.equal(catalogIds.has(namespaced), false, `Namespace collision for ${namespaced}`);
  }
  const cat = loadActiveCatalog();
  const allStations = [...cat.mainRadios, ...cat.thematicStations];
  const tafsir = allStations.find((s) => s.id === 'tafseer');
  const bukhari = allStations.find((s) => s.id === 'saheh-bokharee');
  assert.ok(tafsir, 'Missing tafseer station');
  assert.ok(bukhari, 'Missing saheh-bokharee station');
  assert.ok(localizeStationName(tafsir, 'en').toLowerCase().includes('tafsir'));
  assert.ok(localizeStationGroup(tafsir, 'en').toLowerCase().includes('tafsir'));
  assert.ok(localizeStationName(bukhari, 'en').toLowerCase().includes('bukhari'));
  console.log('PASS [9/9]: Namespaced Adhkar keys non-colliding & English thematic station localization present');
}

void testLocalMigrationFallback().then(() => {
  console.log('ALL 9 UPGRADE TEST GROUPS PASSED');
});
