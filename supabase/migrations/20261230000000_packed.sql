-- Games are packed by the program (wasm/src/sync/packed.rs) and take about a fifth of the room. Those that are here
-- already stay readable; the first device of their user with the new program replaces them.

alter table public.item add column body bytea;

-- The count of an account includes it. Nothing changes for the rows that are here.
alter table public.item drop column size;
drop function public.item_size(jsonb);
create function public.item_size(data jsonb, body bytea) returns bigint
language sql immutable set search_path = '' as $$
  select case when data is null then 100 else 200 + octet_length(data::text) + coalesce(octet_length(body), 0) end::bigint
$$;
alter table public.item
  add column size bigint not null generated always as (public.item_size(data, body)) stored,
  add check (data is not null or body is null);

-- `format` is what the program writes and understands. Earlier versions do not send it, find no such function and stop
-- until the page is loaded again: they would pass over packed games.
create function public.known_format(format integer) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if format is distinct from 2 then
    raise exception 'another version of the program is needed' using errcode = 'PT426';
  end if;
end $$;

drop function public.push(bigint, jsonb, boolean);
drop function public.pull(bigint);

-- Stores changes of a device that has seen everything up to `seen`. They get the versions after it, in their order.
-- Returns the last one, or nothing if another device was faster; the caller then has to pull first.
-- In a full account it stores the items before the first one that does not fit. What needs no more room than before
-- always fits. `body` is base64.
create function public.push(seen bigint, items jsonb, format integer) returns bigint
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
  perform public.known_format(format);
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
      select i.n, public.item_size(case when not i.deleted then i.data end, decode(i.body, 'base64')) - coalesce(o.size, 0) as growth
      from rows from (jsonb_to_recordset(items) as (id uuid, data jsonb, body text, deleted boolean))
        with ordinality as i (id, data, body, deleted, n)
      left join public.item o on o.user_id = me and o.id = i.id
    ),
    running as (select n, growth, sum(growth) over (order by n) as total from incoming),
    stop as (select coalesce(min(n) filter (where growth > 0 and used + total > allowed) - 1, count(*)) as n from running)
  select stop.n, coalesce((select total from running where running.n = stop.n), 0) into fitting, more from stop;

  update public.account set version = seen + fitting, bytes = used + more where user_id = me;
  insert into public.item (user_id, id, kind, data, body, deleted, changed, version)
    select me, i.id, i.kind, case when not i.deleted then i.data end, case when not i.deleted then decode(i.body, 'base64') end,
      i.deleted, i.changed, seen + i.n
    from rows from (jsonb_to_recordset(items) as (id uuid, kind text, data jsonb, body text, deleted boolean, changed bigint))
      with ordinality as i (id, kind, data, body, deleted, changed, n)
    where i.n <= fitting
  on conflict (user_id, id) do update set
    kind = excluded.kind, data = excluded.data, body = excluded.body, deleted = excluded.deleted, changed = excluded.changed,
    version = excluded.version;
  return seen + fitting;
end $$;

-- The next page after `seen`: at most 500 items or about 1.5 MB as stored. All changed folders come with every page,
-- because a game can be older than the last change of its folder. `body` is base64 without line breaks.
create function public.pull(seen bigint, format integer) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.known_format(format);
  return (
    with
      first as (
        select * from public.item where user_id = (select auth.uid()) and version > seen order by version limit 500
      ),
      weighed as (select *, coalesce(pg_column_size(data), 0) + coalesce(pg_column_size(body), 0) as weight from first),
      sized as (select *, sum(weight) over (order by version) - weight as before from weighed),
      page as (select id, kind, data, body, deleted, changed, version from sized where before < 1500000),
      folders as (
        select id, kind, data, body, deleted, changed, version from public.item
        where user_id = (select auth.uid()) and kind = 'folder' and version > (select max(version) from page)
      )
    select jsonb_build_object(
      'version', coalesce((select version from public.account where user_id = (select auth.uid())), 0),
      'next', coalesce((select max(version) from page), seen),
      'items', coalesce((
        select jsonb_agg(to_jsonb(i) || jsonb_build_object('body', translate(encode(i.body, 'base64'), E'\n', '')) order by i.version)
        from (select * from page union all select * from folders) i
      ), '[]'::jsonb)));
end $$;

revoke execute on function public.push(bigint, jsonb, integer), public.pull(bigint, integer),
  public.item_size(jsonb, bytea), public.known_format(integer) from public, anon;
grant execute on function public.push(bigint, jsonb, integer), public.pull(bigint, integer), public.known_format(integer)
  to authenticated;
