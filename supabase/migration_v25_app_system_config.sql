-- ============================================================================
-- Migration v25: Konfigurasi Global Mode Aplikasi & Lisensi (Super Admin)
-- ============================================================================
-- Menyimpan konfigurasi global 3 mode aplikasi ('pro' | 'trial' | 'dev'),
-- status kunci (is_locked), pesan penguncian (lock_message), batas waktu uji
-- coba (trial_expires_at), dan kunci lisensi aktif (active_license_key).
-- ============================================================================

create table if not exists public.app_system_config (
  id text primary key default 'global' check (id = 'global'),
  app_mode text not null default 'trial' check (app_mode in ('pro', 'trial', 'dev')),
  is_locked boolean not null default false,
  lock_message text,
  trial_expires_at timestamptz,
  active_license_key text,
  updated_at timestamptz not null default now()
);

insert into public.app_system_config (
  id,
  app_mode,
  is_locked,
  lock_message,
  trial_expires_at,
  active_license_key
)
values (
  'global',
  'trial',
  false,
  'Aplikasi sedang dalam pemeliharaan atau dinonaktifkan sementara oleh pengelola sistem.',
  null,
  null
)
on conflict (id) do nothing;

alter table public.app_system_config enable row level security;

-- Izinkan pembacaan publik (tanpa rahasia) agar perubahan mode Pro / Trial / Dev Mode
-- serta lock_message tersinkronisasi secara real-time ke seluruh perangkat pengguna.
-- Penulisan tetap diblokir untuk klien dan hanya dijalankan oleh server API.
drop policy if exists "Allow public read app system config" on public.app_system_config;
create policy "Allow public read app system config"
  on public.app_system_config
  for select
  to anon, authenticated
  using (true);

do $$
begin
  alter publication supabase_realtime add table public.app_system_config;
exception
  when duplicate_object then null;
  when others then null;
end $$;

create or replace function public.get_app_system_config()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.app_system_config%rowtype;
begin
  select *
    into v_row
    from public.app_system_config
   where id = 'global'
   limit 1;

  if not found then
    return jsonb_build_object(
      'app_mode', 'trial',
      'is_locked', false,
      'lock_message', null,
      'trial_expires_at', null,
      'active_license_key', null,
      'updated_at', null
    );
  end if;

  return jsonb_build_object(
    'app_mode', coalesce(v_row.app_mode, 'trial'),
    'is_locked', coalesce(v_row.is_locked, false),
    'lock_message', v_row.lock_message,
    'trial_expires_at', v_row.trial_expires_at,
    'active_license_key', v_row.active_license_key,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.get_app_system_config() from public;
grant execute on function public.get_app_system_config() to anon, authenticated;
