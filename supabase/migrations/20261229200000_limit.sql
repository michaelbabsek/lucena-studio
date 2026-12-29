-- A limit for what one account can store. The functions count and refuse, so nobody can write past them any more.

-- What a row counts: its content as text, and something for the row itself. A deleted one counts less than any other.
create function public.item_size(data jsonb) returns bigint
language sql immutable set search_path = '' as $$
  select case when data is null then 100 else 200 + octet_length(data::text) end::bigint
$$;

alter table public.item add column size bigint not null generated always as (public.item_size(data)) stored;
alter table public.account
  add column bytes bigint not null default 0,
  -- Another value for a single user is possible, see docs/development/cloud.md.
  add column max_bytes bigint not null default 25000000;
update public.account a set bytes = coalesce((select sum(size) from public.item i where i.user_id = a.user_id), 0);

drop policy own_insert on public.account;
drop policy own_update on public.account;
drop policy own_insert on public.item;
drop policy own_update on public.item;
revoke insert, update on public.account, public.item from authenticated;

-- Stores changes of a device that has seen everything up to `seen`. They get the versions after it, in their order.
-- Returns the last one, or nothing if another device was faster; the caller then has to pull first.
-- If the account is full, `partial` stores the items before the first one that does not fit. What needs no more room
-- than before always fits. Without `partial`, which earlier versions of the program do not know, all are refused.
drop function public.push(bigint, jsonb);
create function public.push(seen bigint, items jsonb, partial boolean default false) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  used bigint;
  allowed bigint;
  fitting bigint;
  more bigint;
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  if jsonb_array_length(items) > 1000 then
    raise exception 'too many items' using errcode = '22023';
  end if;
  insert into public.account (user_id) values (me) on conflict do nothing;
  select a.bytes, a.max_bytes into used, allowed from public.account a where a.user_id = me and a.version = seen for update;
  if not found then
    return null;
  end if;

  with
    incoming as (
      select i.n, public.item_size(case when not i.deleted then i.data end) - coalesce(o.size, 0) as growth
      from rows from (jsonb_to_recordset(items) as (id uuid, data jsonb, deleted boolean)) with ordinality as i (id, data, deleted, n)
      left join public.item o on o.user_id = me and o.id = i.id
    ),
    running as (select n, growth, sum(growth) over (order by n) as total from incoming),
    stop as (select coalesce(min(n) filter (where growth > 0 and used + total > allowed) - 1, count(*)) as n from running)
  select stop.n, coalesce((select total from running where running.n = stop.n), 0) into fitting, more from stop;
  if fitting < jsonb_array_length(items) and not partial then
    raise exception 'the account is full' using errcode = 'PT413';
  end if;

  update public.account set version = seen + fitting, bytes = used + more where user_id = me;
  insert into public.item (user_id, id, kind, data, deleted, changed, version)
    select me, i.id, i.kind, case when not i.deleted then i.data end, i.deleted, i.changed, seen + i.n
    from rows from (jsonb_to_recordset(items) as (id uuid, kind text, data jsonb, deleted boolean, changed bigint))
      with ordinality as i (id, kind, data, deleted, changed, n)
    where i.n <= fitting
  on conflict (user_id, id) do update set
    kind = excluded.kind, data = excluded.data, deleted = excluded.deleted, changed = excluded.changed, version = excluded.version;
  return seen + fitting;
end $$;

revoke execute on function public.push(bigint, jsonb, boolean), public.item_size(jsonb) from public, anon;
grant execute on function public.push(bigint, jsonb, boolean) to authenticated;
