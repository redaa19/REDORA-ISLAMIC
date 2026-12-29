-- REDORA Migration 005: Complete Sync, Notification Preferences, Push Subscriptions & Updated-At Triggers
-- Safe, idempotent, additive migration. Preserves all existing tables and user records.
-- Run manually inside Supabase Dashboard -> SQL Editor -> New Query AFTER 001..004.

-- 1. Notification preferences column on profiles (for Islamic Dhikr/Dua & general reminders)
alter table public.profiles
  add column if not exists notification_preferences jsonb;

-- 2. Optional profile delete policy so users can manage/delete only their own account row
drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete
  using (auth.uid() = id);

-- 3. Ensure shelf_items has user_id index and updated_at column
alter table public.shelf_items
  add column if not exists updated_at timestamptz not null default now();
create index if not exists idx_shelf_items_user_created on public.shelf_items (user_id, created_at desc);

-- 4. Ensure tasks, habits, goals, daily_checkins, quran_bookmarks have helpful updated_at / indexes
alter table public.tasks
  add column if not exists updated_at timestamptz not null default now();
alter table public.habits
  add column if not exists updated_at timestamptz not null default now();
alter table public.goals
  add column if not exists updated_at timestamptz not null default now();
alter table public.custom_dhikr
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_tasks_user_created on public.tasks (user_id, created_at desc);
create index if not exists idx_daily_checkins_user_date on public.daily_checkins (user_id, checkin_date desc);
create index if not exists idx_quran_bookmarks_user_created on public.quran_bookmarks (user_id, created_at desc);
create index if not exists idx_dhikr_progress_user_date on public.dhikr_progress (user_id, log_date desc);

-- 5. Web Push Subscriptions table (for optional VAPID closed-browser Push Notification backend)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  locale text not null default 'en' check (locale in ('ar', 'en')),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, endpoint)
);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_subscriptions_all_own" on public.push_subscriptions;
create policy "push_subscriptions_all_own"
  on public.push_subscriptions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 6. Automatic updated_at trigger helper
create or replace function public.redora_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'profiles',
    'tasks',
    'habits',
    'goals',
    'daily_checkins',
    'quran_progress',
    'shelf_items',
    'dhikr_progress',
    'custom_dhikr',
    'push_subscriptions'
  ] loop
    if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = tbl) then
      execute format('drop trigger if exists trg_%I_updated_at on public.%I', tbl, tbl);
      execute format(
        'create trigger trg_%I_updated_at before update on public.%I for each row execute function public.redora_set_updated_at()',
        tbl,
        tbl
      );
    end if;
  end loop;
end $$;
