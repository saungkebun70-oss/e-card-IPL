-- ============================================================================
-- Migration v24: Status Kendali Aplikasi Jarak Jauh (Developer Master Control)
-- ============================================================================
-- Menyimpan status operasional aplikasi (aktif / dinonaktifkan jarak jauh oleh
-- pembuat sistem) serta pesan penguncian (lock_message) untuk pengguna.
-- ============================================================================

create table if not exists public.app_remote_control (
  id text primary key default 'global' check (id = 'global'),
  app_enabled boolean not null default true,
  disabled_message text,
  updated_at timestamptz not null default now()
);

insert into public.app_remote_control (id, app_enabled, disabled_message)
values ('global', true, null)
on conflict (id) do nothing;

alter table public.app_remote_control enable row level security;

-- Izinkan pembacaan publik (tanpa data rahasia/PII) agar perubahan sakelar
-- aktif/nonaktif & lock_message dapat diterima secara real-time di seluruh perangkat.
-- Penulisan tetap diblokir untuk anon/authenticated dan hanya dilakukan oleh server.
drop policy if exists "Allow public read remote app status" on public.app_remote_control;
create policy "Allow public read remote app status"
  on public.app_remote_control
  for select
  to anon, authenticated
  using (true);

do $$
begin
  alter publication supabase_realtime add table public.app_remote_control;
exception
  when duplicate_object then null;
  when others then null;
end $$;

create or replace function public.get_remote_app_status()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.app_remote_control%rowtype;
begin
  select *
    into v_row
    from public.app_remote_control
   where id = 'global'
   limit 1;

  if not found then
    return jsonb_build_object(
      'appEnabled', true,
      'disabledMessage', null,
      'lockMessage', null,
      'updatedAt', null
    );
  end if;

  return jsonb_build_object(
    'appEnabled', coalesce(v_row.app_enabled, true),
    'disabledMessage', v_row.disabled_message,
    'lockMessage', v_row.disabled_message,
    'updatedAt', v_row.updated_at
  );
end;
$$;

revoke all on function public.get_remote_app_status() from public;
grant execute on function public.get_remote_app_status() to anon, authenticated;
