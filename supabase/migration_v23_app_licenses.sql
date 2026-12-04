-- ============================================================================
-- Migration v23: Tabel & RPC Lisensi Aplikasi (LicenseKeyGuard)
-- ============================================================================
-- Menyimpan hash SHA-256 license key aktif di database Supabase agar
-- LicenseKeyGuard dapat memverifikasi lisensi lintas perangkat tanpa
-- mengekspos kunci mentah di klien atau database publik.
-- ============================================================================

create extension if not exists "pgcrypto";

create table if not exists public.app_licenses (
  id uuid primary key default gen_random_uuid(),
  license_key_hash text not null unique,
  license_key_masked text not null,
  holder_name text not null default 'Perumahan Saung Kebun',
  status text not null default 'active' check (status in ('active', 'revoked', 'expired')),
  device_label text,
  activated_at timestamptz default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_app_licenses_status_expires
  on public.app_licenses (status, expires_at);

alter table public.app_licenses enable row level security;

-- Tidak ada akses SELECT/INSERT/UPDATE/DELETE langsung ke tabel app_licenses
-- untuk anon/authenticated agar hash lisensi tidak dapat di-enumerate secara bebas.
-- Seluruh pengecekan & aktivasi berjalan melalui fungsi RPC SECURITY DEFINER
-- atau server-side API dengan SUPABASE_SERVICE_ROLE_KEY.

create or replace function public.check_active_license_status(p_key_hash text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total_count integer := 0;
  v_row public.app_licenses%rowtype;
  v_clean_hash text := lower(trim(coalesce(p_key_hash, '')));
begin
  select count(*) into v_total_count from public.app_licenses;

  if v_clean_hash <> '' then
    select *
      into v_row
      from public.app_licenses
     where lower(license_key_hash) = v_clean_hash
     limit 1;

    if found then
      if v_row.status = 'revoked' then
        return jsonb_build_object(
          'hasActiveDatabaseLicense', false,
          'matchedStatus', 'revoked',
          'totalLicenses', v_total_count,
          'license', null
        );
      end if;

      if v_row.status = 'expired' or (v_row.expires_at is not null and v_row.expires_at <= now()) then
        return jsonb_build_object(
          'hasActiveDatabaseLicense', false,
          'matchedStatus', 'expired',
          'totalLicenses', v_total_count,
          'license', null
        );
      end if;

      return jsonb_build_object(
        'hasActiveDatabaseLicense', true,
        'matchedStatus', 'active',
        'totalLicenses', v_total_count,
        'license', jsonb_build_object(
          'licenseKeyMasked', v_row.license_key_masked,
          'keyHash', v_row.license_key_hash,
          'holderName', v_row.holder_name,
          'status', 'active',
          'activatedAt', v_row.activated_at,
          'expiresAt', v_row.expires_at
        )
      );
    end if;
  end if;

  select *
    into v_row
    from public.app_licenses
   where status = 'active'
     and (expires_at is null or expires_at > now())
   order by coalesce(activated_at, created_at) desc
   limit 1;

  if found then
    return jsonb_build_object(
      'hasActiveDatabaseLicense', true,
      'matchedStatus', case when v_clean_hash <> '' then 'not_found' else 'active' end,
      'totalLicenses', v_total_count,
      'license', jsonb_build_object(
        'licenseKeyMasked', v_row.license_key_masked,
        'keyHash', v_row.license_key_hash,
        'holderName', v_row.holder_name,
        'status', 'active',
        'activatedAt', v_row.activated_at,
        'expiresAt', v_row.expires_at
      )
    );
  end if;

  return jsonb_build_object(
    'hasActiveDatabaseLicense', false,
    'matchedStatus', case when v_clean_hash <> '' then 'not_found' else 'none' end,
    'totalLicenses', v_total_count,
    'license', null
  );
end;
$$;

create or replace function public.verify_and_activate_license(
  p_key_hash text,
  p_device_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_hash text := lower(trim(coalesce(p_key_hash, '')));
  v_row public.app_licenses%rowtype;
begin
  if v_clean_hash = '' then
    return jsonb_build_object('ok', false, 'error', 'License key tidak boleh kosong.');
  end if;

  select *
    into v_row
    from public.app_licenses
   where lower(license_key_hash) = v_clean_hash
   limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'License key tidak valid atau tidak terdaftar.');
  end if;

  if v_row.status = 'revoked' then
    return jsonb_build_object('ok', false, 'error', 'License key telah dinonaktifkan.');
  end if;

  if v_row.status = 'expired' or (v_row.expires_at is not null and v_row.expires_at <= now()) then
    return jsonb_build_object('ok', false, 'error', 'License key sudah kedaluwarsa.');
  end if;

  update public.app_licenses
     set activated_at = coalesce(activated_at, now()),
         device_label = coalesce(nullif(trim(coalesce(p_device_label, '')), ''), device_label),
         updated_at = now()
   where id = v_row.id
   returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'license', jsonb_build_object(
      'licenseKeyMasked', v_row.license_key_masked,
      'keyHash', v_row.license_key_hash,
      'holderName', v_row.holder_name,
      'status', 'active',
      'activatedAt', v_row.activated_at,
      'expiresAt', v_row.expires_at
    )
  );
end;
$$;

revoke all on function public.check_active_license_status(text) from public;
grant execute on function public.check_active_license_status(text) to anon, authenticated;

revoke all on function public.verify_and_activate_license(text, text) from public;
grant execute on function public.verify_and_activate_license(text, text) to anon, authenticated;
