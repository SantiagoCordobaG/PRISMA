-- Historial compartido de PRISMA · migración no destructiva, transaccional y
-- reejecutable. Operación: editor SQL de Supabase (o `supabase db push`) una vez.
-- Acceso: solo `service_role` (servidor). anon/authenticated no leen nada.
--
-- Reversión conservando datos (no usar `drop table` si hay historial):
--   1. Desactivar el worker: `select cron.unschedule('prisma-history-sync');`
--   2. `revoke all on public.prisma_generations from service_role;`
--   3. `alter table public.prisma_generations rename to prisma_generations_archived;`
-- Los objetos del bucket privado `prisma-results` pueden vaciarse aparte.

begin;

create extension if not exists pgcrypto;

create table if not exists public.prisma_generations (
  id uuid primary key default gen_random_uuid(),
  session_id text not null,
  idempotency_key uuid not null,
  fingerprint text not null,
  mode text not null check (mode in ('video', 'image')),
  prompt text not null,
  status text not null default 'submitting'
    check (status in ('submitting', 'queued', 'in_progress', 'completed', 'failed', 'unknown')),
  provider_request_id uuid,
  storage_path text,
  error_code text,
  attempts integer not null default 0,
  locked_until timestamptz,
  next_check_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint prisma_generations_session_idem_key unique (session_id, idempotency_key)
);

-- Compatible con una tabla creada por la primera versión: solo añade columnas.
alter table public.prisma_generations
  add column if not exists next_check_at timestamptz not null default now();

create index if not exists prisma_generations_created_at_idx
  on public.prisma_generations (created_at desc);
create index if not exists prisma_generations_pending_idx
  on public.prisma_generations (next_check_at)
  where storage_path is null and provider_request_id is not null;

alter table public.prisma_generations enable row level security;

-- Sin políticas para anon/authenticated: cualquier intento con esas claves
-- devuelve cero filas. service_role omite RLS y solo puede leer/crear/actualizar.
revoke all on table public.prisma_generations from public, anon, authenticated, service_role;
grant select, insert, update on table public.prisma_generations to service_role;

-- Bucket privado. Fail closed: si ya existe público, aborta la transacción sin
-- modificarlo ni tocar otros buckets.
do $$
begin
  if exists (select 1 from storage.buckets where id = 'prisma-results' and public) then
    raise exception 'El bucket prisma-results ya existe y es público: hazlo privado antes de continuar.';
  end if;
  insert into storage.buckets (id, name, public)
  values ('prisma-results', 'prisma-results', false)
  on conflict (id) do nothing;
end $$;

-- Política RESTRICTIVA para el bucket del historial: se combina con AND con las
-- políticas preexistentes. Para este bucket niega todo a anon/authenticated;
-- para el resto (`bucket_id <> ...` → true) no cambia ninguna política ni bucket.
drop policy if exists "prisma-results restrict anon authenticated" on storage.objects;
create policy "prisma-results restrict anon authenticated"
  on storage.objects
  as restrictive
  for all
  to anon, authenticated
  using (bucket_id <> 'prisma-results')
  with check (bucket_id <> 'prisma-results');

commit;

-- Comprobación: con service_role `select count(*) from public.prisma_generations;`
-- funciona; con anon debe devolver 0 o error de permisos, nunca filas.
-- `select * from pg_policies where tablename = 'objects';` muestra la política
-- restrictiva junto a las demás, sin haberlas alterado.
