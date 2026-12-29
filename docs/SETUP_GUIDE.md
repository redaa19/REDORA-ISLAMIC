# REDORA Setup & Local Data Guide

REDORA now runs in **local-first mode** with no login, account registration, or remote authentication required. The app opens directly to the main dashboard and automatically saves all personal data on the user's device using **IndexedDB** (`redora_local_db_v1`).

## 1. Local Storage & Backups (IndexedDB)

All personal records are persisted automatically inside three IndexedDB object stores:

- `workspace` — tasks, goals, milestones, habits, prayer logs, hydration, daily check-ins, notes, shelf, notifications, and profile preferences.
- `spiritual` — favorite reciters, recently played audio, Quran reading history, Adhkar counts, Adhkar favorites, custom Dhikr, Dua favorites, and Islamic library favorites.
- `settings` — UI theme, language/region, Egypt location, Adhan settings, notification preferences, and duplicate-prevention ledgers.

Any existing legacy `localStorage` entries on the same browser are automatically migrated into IndexedDB on first load without deleting the legacy keys.

To back up or move data between devices:

1. Open **Settings** → **Backup & Recovery**.
2. Click **Export Backup (JSON)** to download a complete snapshot (`version: 2`).
3. Click **Restore from JSON** on any device to import the snapshot into IndexedDB.

## 2. Preserving Existing Supabase Cloud Data

> **No cloud data or migrations were deleted.** All SQL files under `supabase/migrations/` (`001`–`005`) and your Supabase production database tables/records remain completely untouched.

If you or other users previously saved data in Supabase (`https://supabase.com/dashboard`):

1. Open your Supabase project Dashboard.
2. Go to **Table Editor**.
3. For each personal table (such as `tasks`, `habits`, `habit_logs`, `goals`, `prayer_logs`, `daily_checkins`, `hydration_logs`, `notes`, `custom_dhikr`, `spiritual_favorites`, `favorite_reciters`, `dhikr_progress`, `profiles`), click **Export** → **Export to CSV** (or **Export to JSON**).
4. Alternatively, use **SQL Editor** to run a `SELECT * FROM <table> WHERE user_id = '<USER_UUID>';` query and download the results as CSV/JSON.

Keep those exported files archived safely outside the browser.

## 3. Local Build & Development (Windows / macOS / Linux)

```bash
npm install
npm run dev      # runs on port 3000
npm run lint     # strict TypeScript check (tsc --noEmit)
npm run build    # production build to dist/
npm run clean    # cross-platform cleanup of dist/ and server.js
```

## 4. Verification Scripts

```bash
npx tsx scripts/test-upgrade.ts
npx tsx scripts/test-prayer-adhan.ts
npx tsx scripts/test-islamic-library.ts
node scripts/audit-redora.mjs
```
