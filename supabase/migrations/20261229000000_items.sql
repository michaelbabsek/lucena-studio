-- One copy of the data of every user, which brings their devices together. The program works on its own database; how
-- the two are matched is described in docs/development/cloud.md.

-- Counts the changes of a user. Its row is locked while one of their devices writes: versions become visible in their
-- order, so that a reader never misses one, and a device can only write if it knows everything that is here already.
create table public.account (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  version bigint not null default 0
);

create table public.item (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  kind text not null check (length(kind) between 1 and 20),
  -- Missing for something that was deleted.
  data jsonb,
  deleted boolean not null default false,
  -- When the user changed it, in ms since 1970, by the clock of their device.
  changed bigint not null default 0,
  version bigint not null,
  primary key (user_id, id),
  check (deleted = (data is null))
);

create unique index item_version on public.item (user_id, version);
create index item_folder on public.item (user_id, version) where kind = 'folder';

alter table public.account enable row level security;
alter table public.item enable row level security;

revoke all on public.account, public.item from anon, authenticated;
grant select, insert, update on public.account, public.item to authenticated;

create policy own_read on public.account for select to authenticated using (user_id = (select auth.uid()));
create policy own_insert on public.account for insert to authenticated with check (user_id = (select auth.uid()));
create policy own_update on public.account for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy own_read on public.item for select to authenticated using (user_id = (select auth.uid()));
create policy own_insert on public.item for insert to authenticated with check (user_id = (select auth.uid()));
create policy own_update on public.item for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Stores changes of a device that has seen everything up to `seen`. They get the versions after it, in their order.
-- Returns the last one, or nothing if another device was faster; the caller then has to pull first.
create function public.push(seen bigint, items jsonb) returns bigint
language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := auth.uid();
  last bigint;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if jsonb_array_length(items) > 1000 then
    raise exception 'too many items' using errcode = '22023';
  end if;
  insert into public.account (user_id) values (me) on conflict do nothing;
  update public.account set version = version + jsonb_array_length(items)
    where user_id = me and version = seen returning version into last;
  if not found then
    return null;
  end if;
  insert into public.item (user_id, id, kind, data, deleted, changed, version)
    select me, i.id, i.kind, case when not i.deleted then i.data end, i.deleted, i.changed, seen + i.n
    from rows from (jsonb_to_recordset(items) as (id uuid, kind text, data jsonb, deleted boolean, changed bigint))
      with ordinality as i (id, kind, data, deleted, changed, n)
  on conflict (user_id, id) do update set
    kind = excluded.kind, data = excluded.data, deleted = excluded.deleted, changed = excluded.changed, version = excluded.version;
  return last;
end $$;

-- The next page after `seen`: at most 500 items or about 1.5 MB as stored. All changed folders come with every page,
-- because a game can be older than the last change of its folder.
create function public.pull(seen bigint) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with
    first as (
      select * from public.item where user_id = (select auth.uid()) and version > seen order by version limit 500
    ),
    sized as (
      select *, sum(coalesce(pg_column_size(data), 0)) over (order by version) - coalesce(pg_column_size(data), 0) as before
      from first
    ),
    page as (select id, kind, data, deleted, changed, version from sized where before < 1500000),
    folders as (
      select id, kind, data, deleted, changed, version from public.item
      where user_id = (select auth.uid()) and kind = 'folder' and version > (select max(version) from page)
    )
  select jsonb_build_object(
    'version', coalesce((select version from public.account where user_id = (select auth.uid())), 0),
    'next', coalesce((select max(version) from page), seen),
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.version) from (select * from page union all select * from folders) i), '[]'::jsonb))
$$;

-- Deletes the signed-in user with everything that is stored here.
create function public.delete_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke execute on function public.push(bigint, jsonb), public.pull(bigint), public.delete_account() from public, anon;
grant execute on function public.push(bigint, jsonb), public.pull(bigint), public.delete_account() to authenticated;
