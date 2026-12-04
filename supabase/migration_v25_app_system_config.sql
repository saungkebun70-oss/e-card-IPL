-- ============================================================================
-- Migration v25: Konfigurasi Global Mode Aplikasi & Lisensi (Super Admin)
-- ============================================================================
-- Menyimpan konfigurasi global 3 mode aplikasi ('pro' | 'trial' | 'dev'),
-- status kunci (is_locked), pesan penguncian (lock_message), batas waktu uji
-- coba (trial_expires_at), dan kunci lisensi aktif (active_license_key),
-- serta menyinkronkan RPC get_remote_app_status() dan get_app_system_config().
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

drop policy if exists "Allow service role manage app system config" on public.app_system_config;
create policy "Allow service role manage app system config"
  on public.app_system_config
  for all
  to service_role
  using (true)
  with check (true);

grant select on table public.app_system_config to anon, authenticated;
grant select, insert, update on table public.app_system_config to service_role;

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

-- Sinkronkan get_remote_app_status() agar membaca langsung dari public.app_system_config (id = 'global')
create or replace function public.get_remote_app_status()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.app_system_config%rowtype;
  v_mode text;
  v_locked boolean;
  v_trial_expired boolean;
  v_app_enabled boolean;
  v_effective_message text;
begin
  select *
    into v_row
    from public.app_system_config
   where id = 'global'
   limit 1;

  if not found then
    return jsonb_build_object(
      'appEnabled', true,
      'disabledMessage', null,
      'lockMessage', null,
      'updatedAt', null,
      'app_mode', 'trial',
      'is_locked', false,
      'lock_message', null,
      'trial_expires_at', null,
      'active_license_key', null,
      'updated_at', null
    );
  end if;

  v_mode := coalesce(v_row.app_mode, 'trial');
  v_locked := coalesce(v_row.is_locked, false);
  v_trial_expired := (
    v_mode = 'trial'
    and v_row.trial_expires_at is not null
    and v_row.trial_expires_at <= now()
  );
  v_app_enabled := not (v_mode = 'dev' or v_locked or v_trial_expired);

  v_effective_message := case
    when v_trial_expired then
      'Masa uji coba (Versi Trial) telah berakhir. Hubungi pembuat aplikasi untuk mengaktifkan Versi Pro.'
    else
      v_row.lock_message
  end;

  return jsonb_build_object(
    'appEnabled', v_app_enabled,
    'disabledMessage', v_effective_message,
    'lockMessage', v_row.lock_message,
    'updatedAt', v_row.updated_at,
    'app_mode', v_mode,
    'is_locked', v_locked,
    'lock_message', v_row.lock_message,
    'trial_expires_at', v_row.trial_expires_at,
    'active_license_key', v_row.active_license_key,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.get_app_system_config() from public;
grant execute on function public.get_app_system_config() to anon, authenticated;

revoke all on function public.get_remote_app_status() from public;
grant execute on function public.get_remote_app_status() to anon, authenticated;

-- Tabel rahasia privat khusus server (ZERO policy untuk anon/authenticated)
-- Opsional: simpan SHA-256 hex dari DEVELOPER_MASTER_KEY agar API server tetap bisa
-- memperbarui public.app_system_config secara aman melalui RPC terautentikasi.
create table if not exists public.app_superadmin_secrets (
  id text primary key default 'global' check (id = 'global'),
  master_key_hash text not null,
  updated_at timestamptz not null default now()
);

alter table public.app_superadmin_secrets enable row level security;
revoke all on table public.app_superadmin_secrets from anon, authenticated, public;
grant select, insert, update on table public.app_superadmin_secrets to service_role;

create or replace function public.set_app_system_config_with_master_hash(
  p_master_key_hash text,
  p_app_mode text,
  p_is_locked boolean,
  p_lock_message text default null,
  p_trial_expires_at timestamptz default null,
  p_active_license_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expected_hash text;
  v_clean_mode text;
  v_clean_locked boolean;
  v_now timestamptz := now();
  v_app_enabled boolean;
begin
  select lower(trim(master_key_hash))
    into v_expected_hash
    from public.app_superadmin_secrets
   where id = 'global'
   limit 1;

  if v_expected_hash is null or length(v_expected_hash) <> 64 then
    return jsonb_build_object('ok', false, 'error', 'master_hash_not_configured');
  end if;

  if p_master_key_hash is null or lower(trim(p_master_key_hash)) <> v_expected_hash then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;

  v_clean_mode := lower(trim(coalesce(p_app_mode, 'trial')));
  if v_clean_mode not in ('pro', 'trial', 'dev') then
    return jsonb_build_object('ok', false, 'error', 'invalid_app_mode');
  end if;

  v_clean_locked := case
    when v_clean_mode = 'dev' then true
    else coalesce(p_is_locked, false)
  end;

  insert into public.app_system_config (
    id,
    app_mode,
    is_locked,
    lock_message,
    trial_expires_at,
    active_license_key,
    updated_at
  )
  values (
    'global',
    v_clean_mode,
    v_clean_locked,
    p_lock_message,
    p_trial_expires_at,
    p_active_license_key,
    v_now
  )
  on conflict (id) do update
    set app_mode = excluded.app_mode,
        is_locked = excluded.is_locked,
        lock_message = excluded.lock_message,
        trial_expires_at = excluded.trial_expires_at,
        active_license_key = excluded.active_license_key,
        updated_at = excluded.updated_at;

  v_app_enabled := not (
    v_clean_mode = 'dev'
    or v_clean_locked
    or (v_clean_mode = 'trial' and p_trial_expires_at is not null and p_trial_expires_at <= v_now)
  );

  begin
    insert into public.app_remote_control (id, app_enabled, disabled_message, updated_at)
    values ('global', v_app_enabled, p_lock_message, v_now)
    on conflict (id) do update
      set app_enabled = excluded.app_enabled,
          disabled_message = excluded.disabled_message,
          updated_at = excluded.updated_at;
  exception
    when undefined_table then null;
  end;

  return jsonb_build_object(
    'ok', true,
    'systemConfig', public.get_app_system_config()
  );
end;
$$;

revoke all on function public.set_app_system_config_with_master_hash(text, text, boolean, text, timestamptz, text) from public;
grant execute on function public.set_app_system_config_with_master_hash(text, text, boolean, text, timestamptz, text) to anon, authenticated, service_role;
