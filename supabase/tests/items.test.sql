-- Everybody reads and writes only their own rows. How to run it is in docs/development/cloud.md.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(48);

insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'anna@example.org'),
  ('22222222-2222-2222-2222-222222222222', 'berta@example.org');

create schema trial;
create function trial.become(who text) returns void language sql as $$
  select set_config('role', case when who is null then 'anon' else 'authenticated' end, true),
    set_config('request.jwt.claims', case when who is null then '{"role":"anon"}'
      else json_build_object('sub', who, 'role', 'authenticated')::text end, true);
$$;
create function trial.packed(id text, body text) returns jsonb language sql as $$
  select jsonb_build_object('id', id, 'kind', 'game', 'data', '{}'::jsonb, 'body', body, 'deleted', false, 'changed', 5);
$$;
create function trial.item(id text, kind text, data jsonb) returns jsonb language sql as $$
  select jsonb_build_object('id', id, 'kind', kind, 'data', data, 'deleted', data is null, 'changed', 5);
$$;
grant usage on schema trial to anon, authenticated;

-- Anna
select trial.become('11111111-1111-1111-1111-111111111111');
select is(pull(0, 2), '{"version": 0, "next": 0, "items": []}', 'a new account is empty');
select is(push(0, jsonb_build_array(
  trial.item('aaaaaaaa-0000-0000-0000-000000000001', 'folder', '{"name":"One"}'),
  trial.item('aaaaaaaa-0000-0000-0000-000000000002', 'game', '{"pgn":"*"}')), 2), 2::bigint, 'versions go up by one per item');
select is(push(0, jsonb_build_array(trial.item('aaaaaaaa-0000-0000-0000-000000000003', 'game', '{}')), 2), null, 'who does not know everything cannot write');
select is((select count(*) from item), 2::bigint, 'and nothing was stored');
select is(push(2, jsonb_build_array(trial.item('aaaaaaaa-0000-0000-0000-000000000001', 'folder', '{"name":"Two"}')), 2), 3::bigint, 'a change gets a new version');
select is(jsonb_path_query_array(pull(0, 2), '$.items[*].data.name'), '["Two"]', 'the new content');
select is(jsonb_path_query_array(pull(1, 2), '$.items[*].version'), '[2, 3]', 'only what is new, in order');
select is(pull(3, 2) -> 'items', '[]', 'nothing is new');
select is(push(3, jsonb_build_array(trial.item('aaaaaaaa-0000-0000-0000-000000000002', 'game', null)), 2), 4::bigint, 'a deletion');
select is((select data from item where id = 'aaaaaaaa-0000-0000-0000-000000000002'), null, 'leaves no data');
select throws_ok($$select push(4, '[{"id":"aaaaaaaa-0000-0000-0000-000000000009","kind":"game","deleted":false,"changed":1}]', 2)$$, '23514', null, 'content must not be missing');
select is((pull(0, 2) ->> 'version')::bigint, 4::bigint, 'a refused batch changes no version');
select throws_ok($$delete from item$$, '42501', null, 'rows are marked, never deleted');
select throws_ok($$insert into item (user_id, id, kind, data, version) values ('22222222-2222-2222-2222-222222222222', gen_random_uuid(), 'game', '{}', 9)$$, '42501', null, 'no rows for others');
select throws_ok($$update item set user_id = '22222222-2222-2222-2222-222222222222'$$, '42501', null, 'no rows given away');
select throws_ok($$insert into account (user_id, version) values ('22222222-2222-2222-2222-222222222222', 9)$$, '42501', null, 'no counter for others');

-- Packed games
select is(push(4, jsonb_build_array(trial.packed('aaaaaaaa-0000-0000-0000-000000000004', encode(decode(repeat('00ff', 100), 'hex'), 'base64'))), 2), 5::bigint, 'a packed game');
select is(jsonb_path_query_array(pull(4, 2), '$.items[*].body'), jsonb_build_array(translate(encode(decode(repeat('00ff', 100), 'hex'), 'base64'), E'\n', '')), 'comes back in one line');
select is((select size from item where version = 5), 402::bigint, 'and counts with its bytes');
select is(push(5, jsonb_build_array(trial.item('aaaaaaaa-0000-0000-0000-000000000004', 'game', null)), 2), 6::bigint, 'its deletion');
select is((select body from item where version = 6), null, 'leaves nothing of it');
select throws_ok('select pull(0, 1)', 'PT426', null, 'another version of the program reads nothing');
select throws_ok($$select push(6, '[]', 3)$$, 'PT426', null, 'and writes nothing');
select throws_ok('select pull(0)', '42883', null, 'as do those that name none');

-- Berta
select trial.become('22222222-2222-2222-2222-222222222222');
select is((select count(*) from item) + (select count(*) from account), 0::bigint, 'sees nothing of Anna');
select is(pull(0, 2) -> 'items', '[]', 'gets nothing of Anna');
select throws_ok($$update item set data = '{"stolen":true}'$$, '42501', null, 'rows change only through the function');
select throws_ok($$update account set version = 99$$, '42501', null, 'and so does the counter');
select throws_ok($$update account set max_bytes = 1e12$$, '42501', null, 'nobody sets their own limit');
select is(push(0, jsonb_build_array(trial.item('aaaaaaaa-0000-0000-0000-000000000001', 'folder', '{"name":"Berta"}')), 2), 1::bigint, 'the same id is a row of her own');
select is((select count(*) from item), 1::bigint, 'and only that');

-- Nobody
select trial.become(null);
select throws_ok('select * from item', '42501', null, 'without login no rows');
select throws_ok('select * from account', '42501', null, 'without login no counters');
select throws_ok('select pull(0, 2)', '42501', null, 'without login no pull');
select throws_ok($$select push(0, '[]', 2)$$, '42501', null, 'without login no push');
select throws_ok('select delete_account()', '42501', null, 'without login no deletion');

-- Many items and large ones
select trial.become('22222222-2222-2222-2222-222222222222');
select push(1, (select jsonb_agg(trial.item(gen_random_uuid()::text, 'game', '{}')) from generate_series(1, 700)), 2);
select push(701, jsonb_build_array(trial.item(gen_random_uuid()::text, 'folder', '{"name":"Late"}')), 2);
select is(jsonb_array_length(pull(1, 2) -> 'items'), 501, 'a page and the folders that are newer');
select is((pull(1, 2) ->> 'next')::bigint, 501::bigint, 'which do not move the page on');

-- A full account
reset role;
create function trial.true_size(who uuid) returns bigint language sql security definer as $$ select sum(size)::bigint from public.item where user_id = who $$;
select is((select bytes from account where user_id = '22222222-2222-2222-2222-222222222222'), trial.true_size('22222222-2222-2222-2222-222222222222'), 'the count is right');
select is((select bytes from account where user_id = '11111111-1111-1111-1111-111111111111'), trial.true_size('11111111-1111-1111-1111-111111111111'), 'also after changes and deletions');
update account set max_bytes = bytes + 1000 where user_id = '22222222-2222-2222-2222-222222222222';
select trial.become('22222222-2222-2222-2222-222222222222');
create temporary table batch as select jsonb_build_array(
  trial.item('bbbbbbbb-0000-0000-0000-000000000001', 'game', jsonb_build_object('pgn', repeat('a', 500))),
  trial.item('bbbbbbbb-0000-0000-0000-000000000002', 'game', jsonb_build_object('pgn', repeat('b', 500))),
  trial.item('bbbbbbbb-0000-0000-0000-000000000003', 'game', '{}')) as items;
select is(push(702, (select items from batch), 2), 703::bigint, 'only what fits is stored');
select is(jsonb_path_query_array(pull(702, 2), '$.items[*].id'), '["bbbbbbbb-0000-0000-0000-000000000001"]', 'up to the first that does not');
select is(push(703, jsonb_build_array((select items -> 1 from batch)), 2), 703::bigint, 'nothing fits');
select is(push(703, jsonb_build_array(trial.item('bbbbbbbb-0000-0000-0000-000000000001', 'game', null), (select items -> 1 from batch)), 2), 705::bigint, 'a deletion makes room');
reset role;
update account set max_bytes = 0 where user_id = '22222222-2222-2222-2222-222222222222';
select trial.become('22222222-2222-2222-2222-222222222222');
select is(push(705, jsonb_build_array(trial.item('bbbbbbbb-0000-0000-0000-000000000002', 'game', '{"pgn":"short"}')), 2), 706::bigint, 'what gets smaller is stored even far above the limit');
reset role;
select is((select bytes from account where user_id = '22222222-2222-2222-2222-222222222222'), trial.true_size('22222222-2222-2222-2222-222222222222'), 'the count is still right');
select trial.become('22222222-2222-2222-2222-222222222222');

-- Deleting an account
select delete_account();
reset role;
select is((select count(*) from item where user_id = '22222222-2222-2222-2222-222222222222')
  + (select count(*) from auth.users where id = '22222222-2222-2222-2222-222222222222'), 0::bigint, 'everything of Berta is gone');
select is((select data ->> 'name' from item where user_id = '11111111-1111-1111-1111-111111111111' and kind = 'folder'), 'Two', 'nothing of Anna');

select * from finish();
rollback;
