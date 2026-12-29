-- Rewrites stored addresses of public media between Supabase and R2.
--
--   Supabase: https://gwiqnoymozmvzhfjvysy.supabase.co/storage/v1/object/public/<bucket>/<path>
--   R2:       https://media.kunthai.app/<bucket>/<path>
--
-- Set `direction` below: 'to_r2' after the files are copied, 'to_supabase' to
-- undo. Set `apply` to false first: it only counts the rows it would change.
-- Covers every text, jsonb and text[] column of every table in `public`
-- (posts, notifications, shops, products, fleet photos, audit records...).
-- UrMall seller documents (".../marketplace-business-media/<user>/documents/...")
-- are never rewritten: they are not copied to R2.
--
-- Runs with triggers paused (session_replication_role = replica) so the
-- rewrite does not stamp posts as edited or send notifications. Run it in one
-- transaction; it takes a few seconds at today's size.

begin;
set local session_replication_role = replica;

do $rewrite$
declare
  direction text := 'to_r2';           -- 'to_r2' or 'to_supabase'
  apply boolean := false;              -- false: count only
  supabase_base text := 'https://gwiqnoymozmvzhfjvysy.supabase.co/storage/v1/object/public/';
  r2_base text := 'https://media.kunthai.app/';
  buckets text := '(explore-media|marketplace-business-media|transport-public-media)';
  from_pattern text;
  to_text text;
  col record;
  changed bigint;
  total bigint := 0;
  setter text;
begin
  if direction = 'to_r2' then
    from_pattern := replace(supabase_base, '.', '\.') || buckets || '/(?![^/"]+/documents/)';
    to_text := r2_base || '\1/';
  elsif direction = 'to_supabase' then
    from_pattern := replace(r2_base, '.', '\.') || buckets || '/';
    to_text := supabase_base || '\1/';
  else
    raise exception 'direction must be to_r2 or to_supabase';
  end if;

  for col in
    select c.table_name, c.column_name, c.data_type, c.udt_name
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public'
      and (c.data_type in ('text', 'character varying', 'jsonb', 'json') or (c.data_type = 'ARRAY' and c.udt_name in ('_text', '_varchar')))
    order by c.table_name, c.column_name
  loop
    setter := case
      when col.data_type in ('jsonb', 'json') then format('regexp_replace(%1$I::text, %2$L, %3$L, ''g'')::%4$s', col.column_name, from_pattern, to_text, col.data_type)
      when col.data_type = 'ARRAY' then format('array(select regexp_replace(item, %2$L, %3$L, ''g'') from unnest(%1$I) with ordinality as u(item, n) order by n)', col.column_name, from_pattern, to_text)
      else format('regexp_replace(%1$I, %2$L, %3$L, ''g'')', col.column_name, from_pattern, to_text)
    end;
    execute format('select count(*) from public.%1$I where %2$I::text ~ %3$L', col.table_name, col.column_name, from_pattern) into changed;
    if changed > 0 then
      raise notice '%.%: % rows', col.table_name, col.column_name, changed;
      total := total + changed;
      if apply then
        execute format('update public.%1$I set %2$I = %3$s where %2$I::text ~ %4$L', col.table_name, col.column_name, setter, from_pattern);
      end if;
    end if;
  end loop;
  raise notice 'total: % rows %', total, case when apply then 'rewritten' else 'would be rewritten (count only)' end;
end
$rewrite$;

commit;
