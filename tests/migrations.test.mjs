import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const directory = new URL("../supabase/migrations/", import.meta.url);
const files = readdirSync(directory).filter(file => file.endsWith(".sql")).sort();

test("each migration can be recorded by its version exactly once", () => {
  const used = new Map();
  for (const file of files) {
    const version = file.split("_")[0];
    assert.match(version, /^\d{14}$/, file);
    assert.ok(!used.has(version), `${file} conflicts with ${used.get(version)}`);
    used.set(version, file);
  }
});

test("hotel and menu migrations support fresh installs and existing daily menus", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table marketplace_property_listings (property_type text not null check (property_type in ('house','apartment','land','commercial')));
      create table marketplace_restaurant_menu_items (business_id uuid, day_of_week smallint, available boolean, sort_order integer, created_at timestamptz);
      insert into marketplace_restaurant_menu_items(day_of_week,created_at) values (4, '2026-07-31');
    `);
    const migrations = files.filter(file => /_(restaurant_menu_availability_days|property_listing_hotel_type)\.sql$/.test(file));
    assert.equal(migrations.length, 2);
    for (const file of migrations) await db.exec(readFileSync(new URL(file, directory), "utf8"));
    await db.exec(`insert into marketplace_property_listings(property_type,rooms,star_rating) values ('hotel',10,4);
      insert into marketplace_restaurant_menu_items(day_of_week,created_at) values (2, '2026-08-14');`);
    for (const file of migrations.filter(f => f > "20270104093700_zz")) {
      await db.exec(readFileSync(new URL(file, directory), "utf8"));
    }
    assert.deepEqual((await db.query("select available_everyday, available_days from marketplace_restaurant_menu_items order by created_at")).rows, [
      {available_everyday:false, available_days:[4]}, {available_everyday:true, available_days:[]}
    ]);
    await assert.rejects(db.exec("insert into marketplace_property_listings(property_type) values ('invalid')"), /check constraint/);
  } finally {
    await db.close();
  }
});

test("only the server can approve a video post; the app's writes stay pending", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
      create function public.is_kunthai_admin(user_uuid uuid default null) returns boolean language sql as $$ select false $$;
      create table explore_posts (
        id serial primary key, user_id uuid, body text, video_url text, moderation_status text,
        post_type text, category text, feed_scope text, media_meta jsonb,
        video_trim_start numeric, video_trim_end numeric
      );
      grant all on explore_posts to anon, authenticated, service_role;
      grant usage, select on sequence explore_posts_id_seq to anon, authenticated, service_role;
    `);
    await db.exec(readFileSync(new URL("20270106093700_explore_server_side_video_approval.sql", directory), "utf8"));
    await db.exec(`create trigger explore_posts_normalize_swip_video before insert or update on explore_posts
      for each row execute function public.normalize_explore_swip_video_post();`);
    const status = async (id) => (await db.query(`select moderation_status from explore_posts where id = ${id}`)).rows[0].moderation_status;

    await db.exec(`set role authenticated; insert into explore_posts(video_url, moderation_status) values ('v1', 'approved'); reset role;`);
    assert.equal(await status(1), "pending");
    await db.exec(`set role authenticated; update explore_posts set moderation_status = 'approved' where id = 1; reset role;`);
    assert.equal(await status(1), "pending");

    await db.exec(`set role service_role; update explore_posts set moderation_status = 'approved' where id = 1; reset role;`);
    assert.equal(await status(1), "approved");
    // A caption edit keeps the approval; a new file goes back to review.
    await db.exec(`set role authenticated; update explore_posts set body = 'new caption', moderation_status = 'pending' where id = 1; reset role;`);
    assert.equal(await status(1), "approved");
    await db.exec(`set role authenticated; update explore_posts set video_url = 'v2', moderation_status = 'approved' where id = 1; reset role;`);
    assert.equal(await status(1), "pending");

    await db.exec(`set role service_role; update explore_posts set moderation_status = 'blocked' where id = 1; reset role;`);
    await db.exec(`set role authenticated; update explore_posts set body = 'x', moderation_status = 'approved' where id = 1; reset role;`);
    assert.equal(await status(1), "blocked");

    await db.exec(`set role authenticated; insert into explore_posts(body, moderation_status) values ('text only', 'approved'); reset role;`);
    assert.equal(await status(2), "not_required");

    // Moderation off again (20270108093700): the app's "approved" is kept.
    await db.exec(readFileSync(new URL("20270108093700_explore_videos_publish_directly_again.sql", directory), "utf8"));
    await db.exec(`set role authenticated; insert into explore_posts(video_url, moderation_status) values ('v3', 'approved'); reset role;`);
    assert.equal(await status(3), "approved");
  } finally {
    await db.close();
  }
});

test("removed posts stay removed: admins can block any post, the app cannot unblock", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
      create function public.is_kunthai_admin(user_uuid uuid default null) returns boolean language sql as $$ select false $$;
      create table explore_posts (
        id serial primary key, user_id uuid, body text, video_url text, moderation_status text,
        post_type text, category text, feed_scope text, media_meta jsonb,
        video_trim_start numeric, video_trim_end numeric
      );
      grant all on explore_posts to anon, authenticated, service_role;
      grant usage, select on sequence explore_posts_id_seq to anon, authenticated, service_role;
    `);
    const sql = readFileSync(new URL("20270115093700_prelaunch_security_hardening.sql", directory), "utf8");
    // Only the trigger part runs here; the rest needs Supabase's own tables.
    await db.exec(sql.slice(0, sql.indexOf("-- 2. Removed posts")));
    await db.exec(`create trigger explore_posts_normalize_swip_video before insert or update on explore_posts
      for each row execute function public.normalize_explore_swip_video_post();`);
    const status = async (id) => (await db.query(`select moderation_status from explore_posts where id = ${id}`)).rows[0].moderation_status;

    // Videos still publish at once (moderation off).
    await db.exec(`set role authenticated; insert into explore_posts(video_url, moderation_status) values ('v1', 'approved'); reset role;`);
    assert.equal(await status(1), "approved");
    // An admin removal (privileged writer) sticks, and the app can't undo it.
    await db.exec(`update explore_posts set moderation_status = 'blocked' where id = 1`);
    assert.equal(await status(1), "blocked");
    await db.exec(`set role authenticated; update explore_posts set moderation_status = 'approved' where id = 1; reset role;`);
    assert.equal(await status(1), "blocked");
    await db.exec(`set role authenticated; update explore_posts set video_url = 'v2', moderation_status = 'approved' where id = 1; reset role;`);
    assert.equal(await status(1), "blocked");
    // The app still can't block its own new video.
    await assert.rejects(db.exec(`set role authenticated; insert into explore_posts(video_url, moderation_status) values ('v3', 'blocked')`), /safety rules/);
    await db.exec(`reset role`);

    // Text posts: an admin removal used to be overwritten with not_required.
    await db.exec(`set role authenticated; insert into explore_posts(body, moderation_status) values ('text only', 'approved'); reset role;`);
    const textId = (await db.query(`select max(id) as id from explore_posts`)).rows[0].id;
    assert.equal(await status(textId), "not_required");
    await db.exec(`update explore_posts set moderation_status = 'blocked' where id = ${textId}`);
    assert.equal(await status(textId), "blocked");
    await db.exec(`set role authenticated; update explore_posts set body = 'edited', moderation_status = 'not_required' where id = ${textId}; reset role;`);
    assert.equal(await status(textId), "blocked");
    // An admin can restore it.
    await db.exec(`update explore_posts set moderation_status = 'approved' where id = ${textId}`);
    assert.equal(await status(textId), "not_required");
  } finally {
    await db.close();
  }
});

test("KAI answer reports apply and open an admin case through the intake trigger", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create table auth.users (id uuid primary key);
      create table admin_cases (resource_type text, resource_id uuid, queue text);
      create function public.admin_capture_source_case() returns trigger language plpgsql as $$
      begin
        insert into admin_cases values (tg_argv[0], new.id, tg_argv[2]);
        return new;
      end $$;
      insert into auth.users values ('00000000-0000-0000-0000-000000000001');
    `);
    await db.exec(readFileSync(new URL("20270107093700_kai_answer_reports.sql", directory), "utf8"));
    await db.exec(`insert into ai_response_reports(user_id, reason, answer_excerpt) values ('00000000-0000-0000-0000-000000000001', 'offensive', 'bad answer')`);
    assert.deepEqual((await db.query("select resource_type, queue from admin_cases")).rows, [{ resource_type: "ai_response_report", queue: "reports" }]);
    await assert.rejects(db.exec(`insert into ai_response_reports(user_id, reason) values ('00000000-0000-0000-0000-000000000001', 'spam')`), /check constraint/);
  } finally {
    await db.close();
  }
});

test("store purchases record their amount source and keep test credits apart", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      do $$ begin
        create role anon; create role authenticated; create role service_role;
      exception when duplicate_object then null; end $$;
      create table visibility_credit_wallets (user_id uuid primary key, balance integer not null default 0, lifetime_earned integer not null default 0, updated_at timestamptz);
      create table visibility_credit_purchases (
        id uuid primary key default gen_random_uuid(), user_id uuid not null, credits integer not null,
        amount_minor bigint not null, currency text not null, provider text not null, provider_reference text not null,
        provider_transaction_id text, status text not null default 'pending', metadata jsonb not null default '{}',
        paid_at timestamptz, space_id uuid, unique (provider, provider_reference));
      create table visibility_credit_transactions (id serial, user_id uuid, amount integer, reference_type text, reference_id uuid, metadata jsonb);
      create table explore_space_credit_transactions (id serial, reference_type text, reference_id uuid, metadata jsonb);
      create schema if not exists auth;
      create table auth.users (id uuid primary key);
      insert into auth.users values ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
      create table kunthai_account_regions (user_id uuid primary key, country_iso text);
      insert into kunthai_account_regions values ('00000000-0000-4000-8000-000000000001', 'sl');
      create table churn_spend_daily (user_id uuid, product text, day date, currency text, amount numeric, country_iso text);
      -- Stand-in for the shared grant: marks the purchase paid and adds its credits once.
      create function grant_purchased_visibility_credits(p_purchase_id uuid, p_ref text, p_txn text, p_amount bigint, p_currency text)
      returns visibility_credit_wallets language plpgsql as $f$
      declare v_p visibility_credit_purchases; v_w visibility_credit_wallets;
      begin
        select * into v_p from visibility_credit_purchases where id = p_purchase_id;
        if v_p.status <> 'paid' then
          update visibility_credit_purchases set status = 'paid', paid_at = now(), provider_transaction_id = p_txn where id = p_purchase_id;
          insert into visibility_credit_wallets (user_id, balance, lifetime_earned) values (v_p.user_id, v_p.credits, v_p.credits)
            on conflict (user_id) do update set balance = visibility_credit_wallets.balance + excluded.balance;
          insert into visibility_credit_transactions (user_id, amount, reference_type, reference_id, metadata)
            values (v_p.user_id, v_p.credits, 'visibility_credit_purchase', v_p.id, '{"provider":"x"}');
        end if;
        select * into v_w from visibility_credit_wallets where user_id = v_p.user_id;
        return v_w;
      end $f$;
      create function churn_refresh_activity(p_from date default null, p_to date default null) returns jsonb
      language plpgsql as $f$
      declare v_start timestamptz := p_from::timestamp; v_end timestamptz := (p_to + 1)::timestamp;
      begin
        delete from churn_spend_daily;
        insert into churn_spend_daily (user_id, amount) select vp.user_id, vp.amount_minor from visibility_credit_purchases vp
          where vp.status = 'paid' and vp.paid_at >= v_start and vp.paid_at < v_end;
        return '{}';
      end $f$;
      -- Rows as production has them today.
      insert into visibility_credit_purchases (user_id, credits, amount_minor, currency, provider, provider_reference, status, metadata, paid_at) values
        ('00000000-0000-4000-8000-000000000001', 75, 599, 'USD', 'apple', 'sandbox-1', 'paid', '{"environment":"Sandbox"}', now()),
        ('00000000-0000-4000-8000-000000000001', 75, 599, 'USD', 'apple', 'real-1', 'paid', '{"environment":"Production"}', now()),
        ('00000000-0000-4000-8000-000000000001', 75, 599, 'USD', 'google_play', 'tester-1', 'paid', '{"environment":"Test"}', now());
      insert into visibility_credit_transactions (user_id, amount, reference_type, reference_id, metadata)
        select user_id, credits, 'visibility_credit_purchase', id, '{}' from visibility_credit_purchases;
      -- Spend analytics as summed before: all three purchases, test ones included.
      insert into churn_spend_daily values
        ('00000000-0000-4000-8000-000000000001', 'credits', (now() at time zone 'utc')::date, 'USD', 17.97, 'SL'),
        ('00000000-0000-4000-8000-000000000001', 'urmall_buyer', (now() at time zone 'utc')::date, 'SLE', 50, 'SL');
    `);
    const migration = readFileSync(new URL("20270106141900_store_purchase_amounts_and_test_credits.sql", directory), "utf8");
    await db.exec(migration);
    await db.exec(migration); // re-runnable

    const rows = async (sql) => (await db.query(sql)).rows;
    assert.deepEqual(await rows("select provider_reference as ref, is_test from visibility_credit_purchases order by ref"), [
      { ref: "real-1", is_test: false }, { ref: "sandbox-1", is_test: true }, { ref: "tester-1", is_test: true },
    ]);
    assert.deepEqual(await rows("select metadata->>'amountSource' as s from visibility_credit_purchases where provider = 'google_play'"), [{ s: "list_price" }]);
    assert.equal((await rows("select count(*)::int as n from visibility_credit_transactions where metadata->>'test' = 'true'"))[0].n, 2);
    // Spend analytics now count only the real purchase; other products are untouched.
    assert.deepEqual(await rows("select product, currency, amount::text, country_iso from churn_spend_daily order by product"), [
      { product: "credits", currency: "USD", amount: "5.99", country_iso: "SL" },
      { product: "urmall_buyer", currency: "SLE", amount: "50", country_iso: "SL" },
    ]);
    // Later refreshes leave test purchases out too.
    await db.exec("select churn_refresh_activity(current_date - 1, current_date)");
    assert.deepEqual(await rows("select amount::int from churn_spend_daily"), [{ amount: 599 }]);

    const user = "00000000-0000-4000-8000-000000000002";
    await db.query(`select apple_grant_visibility_credits($1, 'apple-jp', 'apple-jp', 'app.kunthai.mobile.credits.75', 75, 500, 'jpy', 'Production', 'JPN', 'store_price')`, [user]);
    await db.query(`select apple_grant_visibility_credits($1, 'apple-sb', 'apple-sb', 'app.kunthai.mobile.credits.75', 75, 599, 'USD', 'Sandbox')`, [user]);
    await db.query(`select google_play_grant_visibility_credits($1, 'gp-in', 'GPA.1', 'app.kunthai.mobile.credits.150', 150, 99900, 'INR', 'Production', 'IN', 'store_price')`, [user]);
    await db.query(`select google_play_grant_visibility_credits($1, 'gp-test', '', 'app.kunthai.mobile.credits.150', 150, 1199, 'USD', 'Test', 'SL', 'list_price')`, [user]);
    // A repeat grants nothing more.
    await db.query(`select google_play_grant_visibility_credits($1, 'gp-in', 'GPA.1', 'app.kunthai.mobile.credits.150', 150, 99900, 'INR', 'Production', 'IN', 'store_price')`, [user]);

    assert.deepEqual(await rows(`select provider_reference as ref, amount_minor::int as amount, currency, is_test, metadata->>'amountSource' as source
      from visibility_credit_purchases where user_id = '${user}' order by ref`), [
      { ref: "apple-jp", amount: 500, currency: "JPY", is_test: false, source: "store_price" },
      { ref: "apple-sb", amount: 599, currency: "USD", is_test: true, source: "store_price" },
      { ref: "gp-in", amount: 99900, currency: "INR", is_test: false, source: "store_price" },
      { ref: "gp-test", amount: 1199, currency: "USD", is_test: true, source: "list_price" },
    ]);
    assert.deepEqual(await rows(`select balance from visibility_credit_wallets where user_id = '${user}'`), [{ balance: 450 }]);
    assert.deepEqual(await rows(`select p.provider_reference as ref from visibility_credit_transactions t
      join visibility_credit_purchases p on p.id = t.reference_id where p.user_id = '${user}' and t.metadata->>'test' = 'true' order by ref`),
      [{ ref: "apple-sb" }, { ref: "gp-test" }]);
    await assert.rejects(
      db.query(`select google_play_grant_visibility_credits('00000000-0000-4000-8000-000000000003', 'gp-in', 'GPA.1', 'x', 150, 99900, 'INR', 'Production')`),
      /belongs to another account/,
    );
    assert.deepEqual(await rows("select churn_currency_exponent('ISK') as isk, churn_currency_exponent('JPY') as jpy, churn_currency_exponent('KWD') as kwd, churn_currency_exponent('SLE') as sle"),
      [{ isk: 0, jpy: 0, kwd: 3, sle: 2 }]);
  } finally {
    await db.close();
  }
});

test("proof sent with a name change stays private and is deleted after the answer", async () => {
  const db = new PGlite();
  const ME = "00000000-0000-4000-8000-00000000000a";
  const OTHER = "00000000-0000-4000-8000-00000000000b";
  const as = async (user, sql, { identity = false } = {}) => {
    await db.exec(`select set_config('test.uid', '${user}', false), set_config('test.identity', '${identity}', false); set role authenticated;`);
    try { return (await db.query(sql)).rows; } finally { await db.exec("reset role"); }
  };
  const put = (user, name, type = "image/jpeg") => as(user, `insert into storage.objects (bucket_id, name, metadata)
    values ('explore-verification-evidence', '${name}', '{"mimetype":"${type}","size":"1234"}')`);
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage; create schema net; create schema vault; create schema extensions;
      create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
      insert into auth.users(id) values ('${ME}'), ('${OTHER}');
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text unique, metadata jsonb, created_at timestamptz default now());
      alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/')) - 1] $$;
      grant usage on schema auth, storage to authenticated;
      grant all on storage.objects to authenticated;
      create policy "own folder" on storage.objects for select to authenticated using ((storage.foldername(name))[1] = auth.uid()::text);
      create table vault.decrypted_secrets (name text, decrypted_secret text);
      insert into vault.decrypted_secrets values ('kunthai_explore_purge_secret', 's');
      create table net.calls (url text);
      create function net.http_post(url text, body jsonb, headers jsonb) returns bigint language sql as $$ insert into net.calls values (url); select 1::bigint $$;
      create table explore_profiles (user_id uuid primary key, display_name text, username text, avatar_url text);
      create table explore_verification_credentials (user_id uuid, status text, expires_at timestamptz);
      insert into explore_verification_credentials values ('${ME}', 'active', null);
      create table explore_verification_applications (user_id uuid, status text, legal_name text, decided_at timestamptz);
      create table explore_verification_evidence (id uuid primary key default gen_random_uuid(), storage_bucket text, storage_path text, status text, purge_after timestamptz, purged_at timestamptz);
      create table explore_posts (user_id uuid, actor_type text, author_name text, author_avatar_url text);
      create table explore_post_comments (user_id uuid, actor_type text, author_name text, author_avatar_url text);
      create function explore_verification_notify(uuid, text, text, text, text, jsonb default null, text default null) returns void language sql as $$ select $$;
      create function explore_verification_log(uuid, text, text, uuid, uuid, uuid, uuid, text, boolean default false, jsonb default null) returns void language sql as $$ select $$;
      create function explore_verification_require(text) returns uuid language sql as $$ select auth.uid() $$;
      create function explore_verification_staff_name(uuid) returns text language sql as $$ select 'Officer'::text $$;
      create function admin_has_permission(p text, area text) returns boolean language sql stable as $$ select case when p like '%review_identity' then current_setting('test.identity', true) = 'true' else true end $$;
      create function admin_log_action(text, text, text, uuid, text, text, jsonb, jsonb, jsonb) returns void language sql as $$ select $$;
      create function kunthai_public_user_id_from_uuid(uuid) returns text language sql as $$ select 'KTU'::text $$;
      insert into explore_profiles values ('${ME}', 'Hawa Conteh', 'hawa', ''), ('${OTHER}', 'Musa Kargbo', 'musa', '');
      grant select, update on explore_profiles to authenticated;
    `);
    const files = ["20261223170000_explore_verified_name_changes.sql", "20270110093700_explore_name_change_proof.sql"];
    for (const file of [...files, files[1]]) await db.exec(readFileSync(new URL(file, directory), "utf8"));

    // Only a verified person, only into their own name-change folder.
    await assert.rejects(put(OTHER, `${OTHER}/name-change/a.jpg`), /row-level security/);
    await assert.rejects(put(ME, `${OTHER}/name-change/a.jpg`), /row-level security/);
    await assert.rejects(put(ME, `${ME}/elsewhere/a.jpg`), /row-level security/);
    for (const name of ["a.jpg", "b.pdf", "c.jpg", "unsent.jpg"]) await put(ME, `${ME}/name-change/${name}`, name.endsWith("pdf") ? "application/pdf" : "image/jpeg");
    await put(ME, `${ME}/name-change/x.html`, "text/html");

    // Nothing to attach to before the name is asked for.
    const send = (...names) => as(ME, `select explore_name_change_proof(array[${names.map((n) => `'${n.includes("/") ? n : `${ME}/name-change/${n}`}'`).join(",")}]) as n`);
    await assert.rejects(send("a.jpg"), /No name change is waiting/);
    await as(ME, `update explore_profiles set display_name = 'Mariama Bangura' where user_id = '${ME}'`);
    await assert.rejects(send("missing.jpg"), /did not arrive/);
    await assert.rejects(send("x.html"), /photo or a PDF/);
    await assert.rejects(send(`${OTHER}/name-change/a.jpg`), /not yours/);
    await assert.rejects(send("a.jpg", "b.pdf", "c.jpg"), /up to 2/);
    assert.deepEqual(await send("a.jpg", "b.pdf"), [{ n: 2 }]);
    assert.deepEqual(await send("a.jpg"), [{ n: 2 }]);
    assert.equal((await as(ME, "select explore_my_name_change() as c"))[0].c.proofCount, 2);
    await assert.rejects(as(ME, "select * from explore_name_change_proof"), /permission denied/);

    // Sent files stay; one that was not sent can be taken off again.
    const gone = await as(ME, `delete from storage.objects where name in ('${ME}/name-change/a.jpg', '${ME}/name-change/x.html') returning name`);
    assert.deepEqual(gone, [{ name: `${ME}/name-change/x.html` }]);

    // Officers: the files only with the identity permission.
    const list = async (identity) => (await as(OTHER, "select admin_explore_verification_name_changes('pending') as l", { identity }))[0].l.rows[0];
    const seen = await list(true);
    assert.equal(seen.proofCount, 2);
    assert.deepEqual(seen.proof.map((f) => [f.mimeType, f.sizeBytes, f.status]).sort(), [["application/pdf", 1234, "active"], ["image/jpeg", 1234, "active"]]);
    assert.deepEqual([(await list(false)).proofCount, (await list(false)).proof], [2, []]);
    const visible = (identity) => as(OTHER, `select name from storage.objects where name like '${ME}/%'`, { identity });
    assert.equal((await visible(true)).length, 2);
    assert.equal((await visible(false)).length, 0);

    // Kept 30 days after the answer, then deleted; never-sent files after 2 days.
    const due = async () => (await db.query("select storage_path as p from explore_verification_evidence_due_for_purge()")).rows.map((r) => r.p.split("/").pop()).sort();
    await as(OTHER, `select admin_explore_verification_decide_name('${seen.id}', 'approve', '')`, { identity: true });
    assert.deepEqual(await due(), []);
    await db.exec("select explore_verification_request_purge()");
    assert.equal((await db.query("select * from net.calls")).rows.length, 0);
    await db.exec("update storage.objects set created_at = now() - interval '3 days'; update explore_name_change_proof set purge_after = purge_after - interval '31 days'");
    assert.deepEqual(await due(), ["a.jpg", "b.pdf", "c.jpg", "unsent.jpg"]);
    await db.exec("select explore_verification_request_purge()");
    assert.equal((await db.query("select * from net.calls")).rows.length, 1);
    const ids = (await db.query("select id from explore_verification_evidence_due_for_purge()")).rows.map((r) => r.id);
    await db.exec("delete from storage.objects");
    assert.deepEqual((await db.query(`select explore_verification_mark_evidence_purged(array[${ids.map((id) => `'${id}'`).join(",")}]::uuid[]) as n`)).rows, [{ n: 2 }]);
    assert.deepEqual(await due(), []);
    const after = (await as(OTHER, "select admin_explore_verification_name_changes('decided') as l", { identity: true }))[0].l.rows[0];
    assert.deepEqual(after.proof.map((f) => [f.status, f.storagePath]), [["purged", ""], ["purged", ""]]);

    // A cancelled request gives its files up the next night.
    await put(ME, `${ME}/name-change/d.jpg`);
    await as(ME, `update explore_profiles set display_name = 'Zainab Turay' where user_id = '${ME}'`);
    await send("d.jpg");
    await as(ME, "select explore_cancel_name_change()");
    assert.deepEqual(await due(), ["d.jpg"]);
  } finally {
    await db.close();
  }
});

test("a reaction is a like with an emoji: own row only, same rules, counted once", async () => {
  const db = new PGlite();
  const ME = "00000000-0000-4000-8000-00000000000a";
  const OTHER = "00000000-0000-4000-8000-00000000000b";
  const OPEN = "00000000-0000-4000-8000-0000000000c1";
  const CLOSED = "00000000-0000-4000-8000-0000000000c2";
  const as = async (user, sql) => {
    await db.exec(`select set_config('test.uid', '${user}', false); set role authenticated;`);
    try { return (await db.query(sql)).rows; } finally { await db.exec("reset role"); }
  };
  try {
    // The table, its policies and its guard as they are on the live database.
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      create table explore_posts (id uuid primary key, user_id uuid, likes_disabled boolean default false, like_count_hidden boolean default false, likes_count integer default 0);
      create table explore_post_likes (id uuid primary key default gen_random_uuid(), post_id uuid references explore_posts(id), user_id uuid, created_at timestamptz default now(), unique (post_id, user_id));
      alter table explore_post_likes enable row level security;
      create policy "Post likes are readable" on explore_post_likes for select using (true);
      create policy "Users manage own likes" on explore_post_likes using (auth.uid() = user_id) with check (auth.uid() = user_id);
      create function explore_guard_post_interaction() returns trigger language plpgsql security definer as $$ begin
        if (select likes_disabled from explore_posts where id = new.post_id) then raise exception 'KT_LIKES_DISABLED' using errcode = '42501'; end if;
        return new; end $$;
      create trigger explore_likes_guard_controls before insert on explore_post_likes for each row execute function explore_guard_post_interaction();
      create function count_likes() returns trigger language plpgsql security definer as $$ begin
        update explore_posts set likes_count = (select count(*) from explore_post_likes where post_id = coalesce(new.post_id, old.post_id)) where id = coalesce(new.post_id, old.post_id);
        return null; end $$;
      create trigger explore_likes_sync_counts after insert or delete on explore_post_likes for each row execute function count_likes();
      grant select on explore_posts to authenticated;
      grant select, insert, delete, update on explore_post_likes to authenticated;
      insert into explore_posts(id, user_id) values ('${OPEN}', '${OTHER}'), ('${CLOSED}', '${OTHER}');
      insert into explore_post_likes(post_id, user_id) values ('${OPEN}', '${OTHER}'), ('${CLOSED}', '${ME}');
      update explore_posts set likes_disabled = true where id = '${CLOSED}';
    `);
    const file = readFileSync(new URL("20270111093700_explore_reactions.sql", directory), "utf8");
    for (let round = 0; round < 2; round += 1) await db.exec(`begin; ${file} commit;`);
    const of = async (user) => (await db.query(`select reaction from explore_post_likes where post_id = '${OPEN}' and user_id = '${user}'`)).rows[0]?.reaction;
    const count = async () => (await db.query(`select likes_count from explore_posts where id = '${OPEN}'`)).rows[0].likes_count;

    // Likes from before, and from older versions of the app, are plain likes.
    assert.equal(await of(OTHER), "like");
    await as(ME, `insert into explore_post_likes(post_id, user_id) values ('${OPEN}', '${ME}') on conflict (post_id, user_id) do nothing`);
    assert.equal(await of(ME), "like");
    assert.equal(await count(), 2);

    // Another emoji changes the row, not the count; other people's stay.
    assert.equal((await as(ME, `update explore_post_likes set reaction = 'love' where post_id = '${OPEN}' and user_id = '${ME}' and reaction <> 'love' returning post_id`)).length, 1);
    assert.equal((await as(ME, `update explore_post_likes set reaction = 'fire' where post_id = '${OPEN}' and user_id = '${OTHER}' returning post_id`)).length, 0);
    assert.deepEqual([await of(ME), await of(OTHER), await count()], ["love", "like", 2]);
    await assert.rejects(as(ME, `update explore_post_likes set reaction = 'angry' where user_id = '${ME}' and post_id = '${OPEN}'`), /explore_post_likes_reaction_check/);

    // Likes off: no new emoji either.
    await assert.rejects(as(ME, `update explore_post_likes set reaction = 'love' where post_id = '${CLOSED}' and user_id = '${ME}'`), /KT_LIKES_DISABLED/);
    await as(ME, `delete from explore_post_likes where post_id = '${OPEN}' and user_id = '${ME}'`);
    assert.equal(await count(), 1);
  } finally {
    await db.close();
  }
});

test("a post's numbers come with the reader's own, and hidden counts stay hidden", async () => {
  const db = new PGlite();
  const [ME, OTHER, THIRD] = [1, 2, 3].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
  const [OPEN, HIDDEN, QUIET] = [4, 5, 6].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
  const read = async (user, ids) => {
    await db.exec(`set test.uid = '${user}'; set role ${user ? "authenticated" : "anon"}`);
    try {
      return new Map((await db.query("select * from explore_post_counts($1)", [ids])).rows.map(({ post_id: id, ...row }) => [id, row]));
    } finally {
      await db.exec("reset role");
    }
  };
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
      create table explore_posts (id uuid primary key, user_id uuid, like_count_hidden boolean not null default false);
      create table explore_post_likes (id uuid primary key default gen_random_uuid(), post_id uuid, user_id uuid, reaction text not null default 'like', created_at timestamptz default now(), unique (post_id, user_id));
      create table explore_post_saves (post_id uuid, user_id uuid);
      create table explore_post_comments (post_id uuid, user_id uuid);
      alter table explore_post_likes enable row level security;
      create policy "readable" on explore_post_likes for select using (true);
      create policy "visible" on explore_post_likes as restrictive for select using (exists (select 1 from explore_posts post where post.id = post_id
        and (not post.like_count_hidden or post.user_id = (select auth.uid()) or explore_post_likes.user_id = (select auth.uid()))));
      grant select on explore_posts, explore_post_likes, explore_post_saves, explore_post_comments to anon, authenticated;
      insert into explore_posts values ('${OPEN}', '${OTHER}', false), ('${HIDDEN}', '${OTHER}', true), ('${QUIET}', '${OTHER}', false);
      insert into explore_post_likes(post_id, user_id, reaction) values
        ('${OPEN}', '${ME}', 'fire'), ('${OPEN}', '${OTHER}', 'fire'), ('${OPEN}', '${THIRD}', 'like'),
        ('${HIDDEN}', '${ME}', 'love'), ('${HIDDEN}', '${THIRD}', 'like');
      insert into explore_post_saves values ('${OPEN}', '${ME}'), ('${OPEN}', '${THIRD}');
      insert into explore_post_comments values ('${OPEN}', '${ME}'), ('${OPEN}', '${ME}');
    `);
    const file = readFileSync(new URL("20270112093700_explore_post_counts.sql", directory), "utf8");
    for (let round = 0; round < 2; round += 1) await db.exec(`begin; ${file} commit;`);

    const mine = await read(ME, [OPEN, HIDDEN, QUIET, OPEN]);
    assert.equal(mine.size, 3);
    assert.deepEqual(mine.get(OPEN), { likes_count: 3, comments_count: 2, saves_count: 2, reactions: { fire: 2, like: 1 }, my_reaction: "fire", my_save: true });
    assert.deepEqual(mine.get(QUIET), { likes_count: 0, comments_count: 0, saves_count: 0, reactions: {}, my_reaction: "", my_save: false });
    // Hidden: only their own like is theirs to see; the author sees all.
    assert.deepEqual([mine.get(HIDDEN).likes_count, mine.get(HIDDEN).my_reaction], [1, "love"]);
    assert.deepEqual((await read(OTHER, [HIDDEN])).get(HIDDEN).reactions, { like: 1, love: 1 });
    const guest = (await read("", [OPEN])).get(OPEN);
    assert.deepEqual([guest.likes_count, guest.my_reaction, guest.my_save], [3, "", false]);
  } finally {
    await db.close();
  }
});

test("news of a Space reaches its owner, its admins and those approved, and nobody else", async () => {
  const db = new PGlite();
  const [OWNER, ADMIN, EDITOR, APPROVED, REFUSED, HELPER, CUSTOMER] = [1, 2, 3, 4, 5, 6, 7].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
  const [SPACE, CHAT, PLAIN] = [1, 2, 3].map((n) => `1000000${n}-0000-4000-8000-000000000000`);
  const names = { [OWNER]: "owner", [ADMIN]: "admin", [EDITOR]: "editor", [APPROVED]: "approved", [REFUSED]: "refused", [HELPER]: "helper", [CUSTOMER]: "customer" };
  const as = async (user, sql) => {
    await db.exec(`set test.uid = '${user}'; set role authenticated`);
    try {
      return (await db.query(sql)).rows;
    } finally {
      await db.exec("reset role");
    }
  };
  const pushed = async () => {
    const { rows } = await db.query("select * from push_outbox");
    await db.exec("delete from push_outbox");
    return Object.fromEntries(rows.map((row) => [names[row.user_id], `${row.title} | ${row.body}`]).sort());
  };
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
      create table explore_spaces (id uuid primary key, owner_user_id uuid, name text, status text default 'active');
      create table explore_space_members (space_id uuid, user_id uuid, role text, status text default 'active', responsibilities jsonb not null default '{}');
      create table explore_profiles (user_id uuid primary key, display_name text);
      create table explore_conversations (id uuid primary key, participant_ids uuid[], request boolean default false, space_id uuid, topic_kind text, topic jsonb);
      create table explore_conversation_members (conversation_id uuid, user_id uuid);
      create table explore_messages (id uuid primary key default gen_random_uuid(), conversation_id uuid, sender_id uuid, body text, media_type text default 'text', metadata jsonb default '{}', read boolean default false, created_at timestamptz default now());
      create table explore_notifications (id uuid primary key default gen_random_uuid(), user_id uuid, actor_user_id uuid, actor_space_id uuid, actor_name text, type text, message text, recipient_space_id uuid, read boolean not null default false, withdrawn_at timestamptz, created_at timestamptz default now());
      create table push_outbox (user_id uuid, title text, body text, route text, kind text, dedupe_key text unique);
      create function explore_try_uuid(value text) returns uuid language sql immutable as $$ select case when value ~ '^[0-9a-f-]{36}$' then value::uuid end $$;
      create function push_short_text(value text, size integer) returns text language sql immutable as $$ select left(btrim(value), size) $$;
      create function push_recipient_allows(uuid, text, text, uuid default null, uuid default null) returns boolean language sql as $$ select $1 is distinct from $4 $$;
      create function explore_space_can_reply_messages(space_uuid uuid, user_uuid uuid) returns boolean language sql stable security definer set search_path = public as $$
        select exists (select 1 from explore_spaces where id = space_uuid and owner_user_id = user_uuid)
          or exists (select 1 from explore_space_members where space_id = space_uuid and user_id = user_uuid and status = 'active'
            and case when responsibilities ? 'canReplyMessages' then responsibilities ->> 'canReplyMessages' = 'true' else role in ('administrator', 'customer_support') end) $$;
      insert into explore_spaces values ('${SPACE}', '${OWNER}', 'Kuntai Farm');
      insert into explore_space_members (space_id, user_id, role, status, responsibilities) values
        ('${SPACE}', '${OWNER}', 'owner', 'active', '{}'), ('${SPACE}', '${ADMIN}', 'administrator', 'active', '{}'),
        ('${SPACE}', '${EDITOR}', 'editor', 'active', '{}'), ('${SPACE}', '${APPROVED}', 'editor', 'active', '{"canGetNotices": true}'),
        ('${SPACE}', '${REFUSED}', 'administrator', 'active', '{"canGetNotices": false, "canReplyMessages": false}'),
        ('${SPACE}', '${HELPER}', 'customer_support', 'active', '{}');
      insert into explore_profiles values ('${CUSTOMER}', 'Ama'), ('${ADMIN}', 'Musa Private'), ('${OWNER}', 'Alusine');
      insert into explore_conversations (id, participant_ids, space_id) values ('${CHAT}', '{${CUSTOMER}}', '${SPACE}');
      insert into explore_conversations (id, participant_ids) values ('${PLAIN}', '{${CUSTOMER},${OWNER}}');
    `);
    const file = readFileSync(new URL("20270113093700_explore_space_notices_for_team.sql", directory), "utf8");
    for (let round = 0; round < 2; round += 1) await db.exec(file);
    await db.exec(`
      create trigger m after insert on explore_messages for each row execute function push_queue_explore_message();
      create trigger n after insert on explore_notifications for each row execute function push_queue_explore_notification();
    `);

    // A customer writes to the Space: everyone who may answer hears of it.
    await db.exec(`insert into explore_messages (conversation_id, sender_id, body) values ('${CHAT}', '${CUSTOMER}', 'Any tomatoes?')`);
    const news = "New message for Kuntai Farm | Ama: Any tomatoes?";
    assert.deepEqual(await pushed(), { admin: news, helper: news, owner: news });
    // The answer reaches the customer only, from the Space and not from who typed it.
    await db.exec(`insert into explore_messages (conversation_id, sender_id, body, metadata) values ('${CHAT}', '${ADMIN}', 'Yes', '{"actor": {"spaceId": "${SPACE}"}}')`);
    assert.deepEqual(await pushed(), { customer: "Kuntai Farm | Yes" });
    // Two people writing to each other: as before.
    await db.exec(`insert into explore_messages (conversation_id, sender_id, body) values ('${PLAIN}', '${CUSTOMER}', 'Hello')`);
    assert.deepEqual(await pushed(), { owner: "Ama | Hello" });

    // A comment on the Space's post, which the editor wrote; a like only counts.
    await db.exec(`insert into explore_notifications (user_id, actor_user_id, actor_name, type, message, recipient_space_id) values ('${EDITOR}', '${CUSTOMER}', 'Ama', 'comment', 'Ama commented', '${SPACE}')`);
    const comment = "Kuntai Farm: Ama | Ama commented";
    assert.deepEqual(await pushed(), { admin: comment, approved: comment, editor: comment, owner: comment });
    await db.exec(`insert into explore_notifications (user_id, actor_user_id, actor_name, type, message, recipient_space_id) values ('${EDITOR}', '${CUSTOMER}', 'Ama', 'reaction', 'Ama liked', '${SPACE}')`);
    assert.deepEqual(Object.keys(await pushed()), ["editor"]);
    await db.exec(`insert into explore_notifications (user_id, actor_user_id, actor_name, type, message) values ('${EDITOR}', '${CUSTOMER}', 'Ama', 'comment', 'Own post')`);
    assert.deepEqual(await pushed(), { editor: "Ama | Own post" });

    // The counts for the Space's card, and what its Activity shows.
    const counts = {};
    for (const user of [OWNER, ADMIN, EDITOR, APPROVED, REFUSED, HELPER, CUSTOMER]) {
      const [row] = await as(user, "select * from get_my_explore_space_activity()");
      const list = await as(user, `select * from list_explore_space_notices('${SPACE}')`);
      counts[names[user]] = row ? [row.comments, row.reactions, row.unread_messages, list.length] : [list.length];
    }
    assert.deepEqual(counts, {
      owner: [1, 1, 1, 2], admin: [1, 1, 1, 2], approved: [1, 1, 0, 2], editor: [1, 1, 0, 0],
      refused: [0, 0, 0, 0], helper: [0, 0, 1, 0], customer: [0],
    });
    // Opened a moment ago: nothing new.
    const [seen] = await as(ADMIN, `select * from get_my_explore_space_activity(jsonb_build_object('${SPACE}', (now() + interval '1 minute')::text))`);
    assert.deepEqual([seen.comments, seen.reactions], [0, 0]);
    await assert.rejects(as(CUSTOMER, `select explore_space_gets_notices('${SPACE}', '${OWNER}')`), /permission denied/);
  } finally {
    await db.close();
  }
});

test("the Contributor badge: only support staff give it, only for Your Voice, told once, apart from verified", async () => {
  const db = new PGlite();
  const [STAFF, HELPER, VERIFIED, QUIET] = [1, 2, 3, 4].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
  const REPORT = "10000001-0000-4000-8000-000000000000";
  const as = async (user, sql) => {
    await db.exec(`set test.uid = '${user}'; set role authenticated`);
    try {
      return (await db.query(sql)).rows;
    } finally {
      await db.exec("reset role");
    }
  };
  const badges = async (reader = QUIET) => Object.fromEntries((await as(reader, `select * from explore_public_identities('{${HELPER},${VERIFIED},${QUIET},${HELPER}}')`))
    .map((row) => [row.user_id, [row.badge_category, row.contributor]]));
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
      create table auth.users (id uuid primary key);
      create table user_care_feedback (id uuid primary key, user_id uuid);
      create table explore_profiles (user_id uuid primary key, display_name text);
      create table platform_notifications (user_id uuid, sector text, notification_type text, title text, body text, priority text, status text, category text, workspace text, action_target text, action_data jsonb, channels text[], presentation text, dedupe_key text);
      create unique index on platform_notifications (user_id, dedupe_key) where dedupe_key is not null;
      create table logs (action text);
      create function admin_has_permission(p text, area text default null, u uuid default auth.uid()) returns boolean language sql stable as $$ select u = '${STAFF}'::uuid and p in ('support.view', 'support.manage') and area = 'explore' $$;
      create function admin_log_action(text, text, text, uuid, uuid, text, jsonb, jsonb, jsonb default '{}') returns uuid language sql as $$ insert into public.logs values ($1); select null::uuid $$;
      create function kunthai_public_user_id_from_uuid(uuid) returns text language sql as $$ select 'KTU'::text $$;
      create table explore_public_verification (user_id uuid primary key, standard_active boolean, professional_active boolean, professional_expires_at timestamptz, show_professional boolean, sector text, display_position text, display_institution text, professional_assurance text, standard_assurance text, country_iso text, emblem_path text);
      insert into auth.users values ('${STAFF}'), ('${HELPER}'), ('${VERIFIED}'), ('${QUIET}');
      insert into explore_public_verification (user_id, standard_active, professional_active, show_professional) values ('${VERIFIED}', true, false, false);
      insert into explore_profiles values ('${HELPER}', 'Ama Serwaa');
      insert into user_care_feedback values ('${REPORT}', '${HELPER}');
    `);
    const file = readFileSync(new URL("20270114093700_explore_contributor_badge.sql", directory), "utf8");
    for (let round = 0; round < 2; round += 1) await db.exec(file);
    const give = (user, to, on = true) => as(user, `select admin_set_contributor('${to}', ${on}) as on`);

    assert.deepEqual(await badges(), { [VERIFIED]: ["standard", false] });
    await assert.rejects(give(HELPER, HELPER), /do not have permission/);
    await assert.rejects(give(STAFF, QUIET), /has not sent anything/);
    await assert.rejects(as(HELPER, "select * from explore_contributors"), /permission denied/);

    assert.equal((await give(STAFF, HELPER))[0].on, true);
    assert.deepEqual(await badges(), { [HELPER]: [null, true], [VERIFIED]: ["standard", false] });
    await give(STAFF, HELPER);

    // Hidden by the person: nobody else is told, but they still see it, and so
    // does the team.
    const show = async (user, on) => (await as(user, `select set_contributor_visible(${on}) as on`))[0]?.on ?? null;
    const own = async () => (await as(HELPER, `select contributor, contributor_hidden from explore_public_identities('{${HELPER}}')`))[0];
    const listed = async (user) => (await as(user, `select * from admin_list_contributors('{${HELPER},${VERIFIED}}')`)).map((row) => row.admin_list_contributors);
    assert.deepEqual(await own(), { contributor: true, contributor_hidden: false });
    assert.equal(await show(QUIET, false), null);
    assert.equal(await show(HELPER, false), false);
    assert.deepEqual(await badges(), { [VERIFIED]: ["standard", false] });
    assert.deepEqual(await own(), { contributor: false, contributor_hidden: true });
    assert.deepEqual(await listed(STAFF), [HELPER]);
    assert.deepEqual(await listed(QUIET), []);
    await give(STAFF, HELPER);
    assert.deepEqual(await badges(), { [VERIFIED]: ["standard", false] }, "giving it again keeps their choice");
    assert.equal(await show(HELPER, true), true);
    assert.deepEqual(await badges(), { [HELPER]: [null, true], [VERIFIED]: ["standard", false] });

    assert.equal((await give(STAFF, HELPER, false))[0].on, false);
    assert.deepEqual(await badges(), { [VERIFIED]: ["standard", false] });
    await give(STAFF, HELPER);
    const { rows: notices } = await db.query("select user_id, body from platform_notifications");
    assert.equal(notices.length, 1);
    assert.match(notices[0].body, /^Thank you, Ama! /);
    assert.deepEqual((await db.query("select action from logs")).rows.map((row) => row.action), ["contributor.granted", "contributor.removed", "contributor.granted"]);
    // Deleting the account takes the badge with it.
    await db.exec(`delete from auth.users where id = '${HELPER}'`);
    assert.deepEqual(await badges(), { [VERIFIED]: ["standard", false] });
  } finally {
    await db.close();
  }
});

test("answers from a notification run as the person, on their own phone, and never twice", async () => {
  const db = new PGlite();
  const [DRIVER, OTHER, AMA, KOFI, SELLER] = [1, 2, 3, 4, 5].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
  const [RIDE, OPEN, TAKEN, PARCEL, FLEET, OPERATOR] = [1, 2, 3, 4, 5, 6].map((n) => `1000000${n}-0000-4000-8000-000000000000`);
  const [CHAT, HELLO, STORE, ASK, ANSWER] = [1, 2, 3, 4, 5].map((n) => `2000000${n}-0000-4000-8000-000000000000`);
  const [PUSH_CHAT, PUSH_ASK, PUSH_ANSWER] = [1, 2, 3].map((n) => `3000000${n}-0000-4000-8000-000000000000`);
  const reply = (n) => `4000000${n}-0000-4000-8000-000000000000`;
  const device = (token) => createHash("sha256").update(token).digest("hex").slice(0, 32);
  // The way push-action calls: as the service role, one transaction a call.
  const call = async (sql) => {
    await db.exec("begin; set local role service_role");
    try {
      const { rows } = await db.query(`select ${sql} as answer, current_user::text as role`);
      assert.equal(rows[0].role, "service_role", "the role is handed back");
      return rows[0].answer;
    } finally {
      await db.exec("commit");
    }
  };
  const accept = (trip, user = DRIVER, token = `phone-${user}`) => call(`push_trip_accept('${trip}', '${user}', '${device(token)}')`);
  const answer = (action, push, user, text = null, id = null, token = `phone-${user}`) => call(
    `push_message_answer('${action}', '${push}', '${user}', '${device(token)}', ${text === null ? "null" : `'${text}'`}, ${id ? `'${id}'` : "null"})`,
  );
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated, service_role;
      create table push_device_tokens (user_id uuid, token text primary key, features text[] not null default '{}');
      create table push_outbox (id uuid primary key, user_id uuid, kind text, dedupe_key text, route text);
      create table transport_operators (id uuid primary key, user_id uuid);
      create table transport_fleets (id uuid primary key, operator_id uuid);
      create table transport_trips (id uuid primary key, fleet_id uuid, status text, trip_type text, trip_mode text, open_booking_id uuid,
        passenger_name text, pickup_label text, scheduled_at timestamptz, broadcast_expires_at timestamptz, updated_at timestamptz, accepted_by uuid);
      create table explore_conversations (id uuid primary key, participant_ids uuid[], space_id uuid, updated_at timestamptz);
      create table explore_messages (id uuid primary key, conversation_id uuid, sender_id uuid, body text, media_type text, metadata jsonb, read boolean, created_at timestamptz);
      create table explore_blocks (blocker uuid, blocked uuid);
      create table marketplace_customer_messages (id uuid primary key, buyer_id uuid, business_id uuid, product_id uuid, product_name text, buyer_name text, topic text,
        preview text, message_type text, conversation_key text, sender_role text, unread boolean, media_url text, media_type text, sent_by uuid default auth.uid());
      grant select, insert, update on all tables in schema public to authenticated, service_role;
      revoke all on push_device_tokens, push_outbox from authenticated;
      alter table transport_trips enable row level security;
      alter table explore_conversations enable row level security;
      alter table explore_messages enable row level security;
      alter table marketplace_customer_messages enable row level security;
      create policy operator on transport_trips to authenticated using (exists (select 1 from transport_fleets f join transport_operators o on o.id = f.operator_id where f.id = fleet_id and o.user_id = auth.uid()));
      create policy member on explore_conversations to authenticated using (auth.uid() = any (participant_ids));
      create policy read on explore_messages for select to authenticated using (exists (select 1 from explore_conversations c where c.id = conversation_id));
      create policy write on explore_messages for insert to authenticated with check (sender_id = auth.uid() and exists (select 1 from explore_conversations c where c.id = conversation_id)
        and not exists (select 1 from explore_blocks b where b.blocked = auth.uid()));
      create policy mark on explore_messages for update to authenticated using (sender_id <> auth.uid());
      create policy chat on marketplace_customer_messages to authenticated using (auth.uid() in (buyer_id, '${SELLER}'::uuid));
      create function push_short_text(p_text text, p_limit integer default 140) returns text language sql immutable as $$ select left(p_text, p_limit) $$;
      grant execute on function push_short_text(text, integer) to service_role;
      create function accept_transport_broadcast_request(p_trip_id uuid, p_fare_amount numeric default null, p_fare_currency text default null) returns jsonb
        language plpgsql security definer as $$ begin
          if p_trip_id = '${TAKEN}' then return jsonb_build_object('ok', false, 'reason', 'taken'); end if;
          update transport_trips set status = 'accepted', accepted_by = auth.uid() where id = p_trip_id;
          return jsonb_build_object('ok', true); end $$;
      create function busy() returns trigger language plpgsql as $$ begin
        if new.status = 'accepted' and new.passenger_name = 'Busy' then raise exception 'Complete your ongoing trip before accepting work for another company or solo fleet.'; end if;
        if new.accepted_by is null then new.accepted_by := auth.uid(); end if;
        return new; end $$;
      create trigger busy before update on transport_trips for each row execute function busy();
      insert into push_device_tokens (user_id, token) values ${[DRIVER, OTHER, AMA, KOFI, SELLER].map((user) => `('${user}', 'phone-${user}')`).join(", ")};
      insert into transport_operators values ('${OPERATOR}', '${DRIVER}');
      insert into transport_fleets values ('${FLEET}', '${OPERATOR}');
      insert into transport_trips (id, fleet_id, status, trip_type, open_booking_id, passenger_name, pickup_label) values
        ('${RIDE}', '${FLEET}', 'requested', 'ride', null, 'Aminata', 'Lumley'), ('${OPEN}', '${FLEET}', 'requested', 'ride', '${OPEN}', 'Sia', 'Aberdeen'),
        ('${TAKEN}', '${FLEET}', 'requested', 'ride', '${TAKEN}', 'Joe', 'Wilberforce'), ('${PARCEL}', '${FLEET}', 'requested', 'delivery', null, 'Busy', 'Congo Cross');
      insert into explore_conversations (id, participant_ids) values ('${CHAT}', '{${AMA},${KOFI}}');
      insert into explore_messages values ('${HELLO}', '${CHAT}', '${AMA}', 'Hello', 'text', '{}', false, now());
      insert into marketplace_customer_messages (id, buyer_id, business_id, product_name, buyer_name, topic, preview, message_type, conversation_key, sender_role, unread, sent_by) values
        ('${ASK}', '${AMA}', '${STORE}', 'Shoes', 'Ama', 'Product', 'Is it there?', 'message', 'k', 'buyer', true, '${AMA}'),
        ('${ANSWER}', '${AMA}', '${STORE}', 'Shoes', 'Ama', 'Product', 'Yes', 'message', 'k', 'seller', true, '${SELLER}');
      insert into push_outbox values ('${PUSH_CHAT}', '${KOFI}', 'messages', 'explore_message:${HELLO}:${KOFI}', 'conversation:${CHAT}'),
        ('${PUSH_ASK}', '${SELLER}', 'urmall_message', 'urmall_message:${ASK}:${SELLER}', 'ask'), ('${PUSH_ANSWER}', '${AMA}', 'urmall_message', 'urmall_message:${ANSWER}:${AMA}', 'answer'),
        ('${RIDE}', '${DRIVER}', 'urride_request', 'ride', 'urride:trip:${RIDE}'), ('${TAKEN}', '${DRIVER}', 'urride_request', 'taken', 'urride:trip:${TAKEN}');
    `);
    const file = readFileSync(new URL("20270116093700_push_answers_in_place.sql", directory), "utf8");
    for (let round = 0; round < 2; round += 1) await db.exec(file);
    const trip = async (id) => (await db.query(`select status, accepted_by from transport_trips where id = '${id}'`)).rows[0];

    // Accept: the operator's own trip, from a phone they are still signed in on.
    assert.deepEqual(await accept(RIDE, OTHER), { ok: false, reason: "forbidden" });
    assert.deepEqual(await accept(RIDE, DRIVER, "an old phone"), { ok: false, reason: "unavailable" });
    assert.deepEqual(await accept(RIDE, DRIVER, `phone-${OTHER}`), { ok: false, reason: "unavailable" });
    assert.equal((await trip(RIDE)).status, "requested");
    const accepted = { ok: true, name: "Aminata", place: "Lumley", delivery: false, scheduled_at: null };
    assert.deepEqual(await accept(RIDE), accepted);
    assert.deepEqual(await trip(RIDE), { status: "accepted", accepted_by: DRIVER });
    assert.deepEqual(await accept(RIDE), accepted, "a second tap is still yes");
    assert.equal((await accept(OPEN)).ok, true);
    assert.deepEqual(await trip(OPEN), { status: "accepted", accepted_by: DRIVER });
    assert.deepEqual(await accept(TAKEN), { ok: false, reason: "taken" });
    assert.deepEqual(await accept(PARCEL), { ok: false, reason: "busy" });
    await db.exec(`update transport_trips set passenger_name = 'Isha', broadcast_expires_at = now() - interval '1 minute' where id = '${PARCEL}'`);
    assert.deepEqual(await accept(PARCEL), { ok: false, reason: "unavailable" });
    await db.exec(`update transport_trips set broadcast_expires_at = null where id = '${PARCEL}'`);
    assert.equal((await accept(PARCEL)).delivery, true);
    await db.exec(`update transport_trips set status = 'cancelled' where id = '${RIDE}'`);
    assert.deepEqual(await accept(RIDE), { ok: false, reason: "unavailable" });

    // An Explore chat: read, then a reply that is saved once however often it is sent.
    const chat = async () => (await db.query("select sender_id, body, read from explore_messages order by created_at, id")).rows;
    assert.deepEqual(await answer("read", PUSH_CHAT, AMA), { ok: false, reason: "unavailable" });
    assert.deepEqual(await answer("read", PUSH_CHAT, KOFI), { ok: true });
    assert.deepEqual(await chat(), [{ sender_id: AMA, body: "Hello", read: true }]);
    for (const [text, id] of [["  ", reply(1)], ["Hi", null], ["x".repeat(4001), reply(1)]]) {
      assert.deepEqual(await answer("reply", PUSH_CHAT, KOFI, text, id), { ok: false, reason: "invalid" });
    }
    for (let round = 0; round < 2; round += 1) assert.deepEqual(await answer("reply", PUSH_CHAT, KOFI, " On my way ", reply(1)), { ok: true });
    assert.deepEqual((await chat())[1], { sender_id: KOFI, body: "On my way", read: false });
    assert.equal((await chat()).length, 2);
    assert.deepEqual(await answer("reply", PUSH_CHAT, KOFI, "Hi", HELLO), { ok: false, reason: "unavailable" }, "another message's id");
    await db.exec(`insert into explore_blocks values ('${AMA}', '${KOFI}')`);
    assert.deepEqual(await answer("reply", PUSH_CHAT, KOFI, "Hi", reply(2)), { ok: false, reason: "blocked" });
    assert.equal((await chat()).length, 2);

    // UrMall: the store answers the buyer, the buyer answers the store.
    const mall = async (id) => (await db.query(`select buyer_id, preview, topic, sender_role, unread, sent_by from marketplace_customer_messages where id = '${id}'`)).rows[0];
    assert.deepEqual(await answer("reply", PUSH_ASK, SELLER, "Size 42?", reply(3)), { ok: true });
    assert.deepEqual(await mall(reply(3)), { buyer_id: AMA, preview: "Size 42?", topic: "Product", sender_role: "seller", unread: true, sent_by: SELLER });
    assert.equal((await mall(ASK)).unread, false);
    assert.equal((await mall(ANSWER)).unread, true);
    assert.deepEqual(await answer("reply", PUSH_ANSWER, AMA, "Yes please", reply(4)), { ok: true });
    assert.deepEqual(await mall(reply(4)), { buyer_id: AMA, preview: "Yes please", topic: "Product", sender_role: "buyer", unread: true, sent_by: AMA });
    assert.equal((await mall(ANSWER)).unread, false);

    // Answered pushes leave the number on the icon; the lost trip's stays.
    const waiting = (await db.query("select route from push_outbox where answered_at is null")).rows.map((row) => row.route);
    assert.deepEqual(waiting, [`urride:trip:${TAKEN}`]);

    // Only the server's own function may call these.
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(db.query(`select push_trip_accept('${RIDE}', '${DRIVER}', 'x')`), /permission denied/);
      await assert.rejects(db.query(`select push_message_answer('read', '${PUSH_CHAT}', '${KOFI}', 'x')`), /permission denied/);
      await assert.rejects(db.query(`select push_device_is_theirs('${KOFI}', 'x')`), /permission denied/);
      await db.exec("reset role");
    }
    await db.exec(`select set_config('request.jwt.claim.sub', '${KOFI}', false)`);
    await db.exec(`select set_push_device_features('phone-${KOFI}', '{trip_actions,message_answers,anything}')`);
    assert.deepEqual((await db.query(`select features from push_device_tokens where user_id = '${KOFI}'`)).rows[0].features, ["message_answers", "trip_actions"]);
  } finally {
    await db.close();
  }
});

test("live routing: 100 free km once per person, credits taken once, distance counted only where there is traffic", async () => {
  const db = new PGlite();
  const [AMA, KOFI, AGAIN, GUEST] = [1, 2, 3, 4].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
  const id = (n) => `5000000${n}-0000-4000-8000-000000000000`;
  const as = async (user, sql) => {
    await db.exec(`begin; set local role authenticated; set local request.jwt.claim.sub = '${user}'`);
    try {
      const { rows } = await db.query(`select ${sql} as answer`);
      await db.exec("commit");
      return rows[0].answer;
    } catch (error) {
      await db.exec("rollback");
      throw error;
    }
  };
  const server = async (sql) => {
    await db.exec("begin; set local role service_role");
    const { rows } = await db.query(`select ${sql} as answer`);
    await db.exec("commit");
    return rows[0].answer;
  };
  const admit = (session, user = AMA) => server(`live_route_admit('${user}', '${session}')`);
  const earlier = (session, time) => db.exec(`update live_route_sessions set started_at = now() - interval '${time}' where id = '${session}'`);
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated, service_role;
      create table auth.users (id uuid primary key, email text, phone text, raw_user_meta_data jsonb, is_anonymous boolean default false);
      create function kunthai_credit_identity_hashes(p_email text, p_phone text, p_meta jsonb) returns table (identity_kind text, identity_hash text)
        language sql immutable as $$ select 'email', 'h:' || lower(p_email) where p_email is not null union all select 'phone', 'h:' || p_phone where p_phone is not null $$;
      create table visibility_credit_wallets (user_id uuid primary key, balance integer not null);
      create table spends (user_id uuid, amount integer, reference_type text, reference_id uuid);
      create function spend_visibility_credits(p_amount integer, p_surface text default 'platform', p_reference_type text default null, p_reference_id uuid default null, p_metadata jsonb default '{}')
        returns visibility_credit_wallets language plpgsql security definer as $$ declare w visibility_credit_wallets; begin
          select * into w from visibility_credit_wallets where user_id = auth.uid() for update;
          if coalesce(w.balance, 0) < p_amount then raise exception 'Not enough Visibility Credits. Available: %, required: %', coalesce(w.balance, 0), p_amount; end if;
          update visibility_credit_wallets set balance = balance - p_amount where user_id = auth.uid() returning * into w;
          insert into spends values (auth.uid(), p_amount, p_reference_type, p_reference_id); return w; end $$;
      insert into auth.users (id, email, phone, is_anonymous) values ('${AMA}', 'ama@x.test', '+1', false), ('${KOFI}', 'kofi@x.test', null, false), ('${GUEST}', null, null, true);
      insert into visibility_credit_wallets values ('${AMA}', 12);
    `);
    const file = readFileSync(new URL("20270117093700_live_route_kilometres.sql", directory), "utf8");
    for (let round = 0; round < 2; round += 1) await db.exec(file);

    // Applying the file switches nothing on.
    assert.deepEqual(await as(AMA, "live_route_status()"), { available: false });
    assert.deepEqual(await as(AMA, "live_route_turn_on()"), { available: false });
    assert.equal((await admit(id(1))).reason, "off");
    // A tester has it while nobody else does.
    await db.exec(`update live_route_settings set testers = '{${KOFI}}'`);
    assert.equal((await as(KOFI, "live_route_status()")).available, true);
    assert.equal((await as(AMA, "live_route_status()")).available, false);

    await db.exec("update live_route_settings set enabled = true, testers = '{}'");
    assert.deepEqual(await as(GUEST, "live_route_status()"), { available: false });
    const first = await as(AMA, "live_route_status()");
    assert.deepEqual([first.on, first.meters_left, first.free_meters, first.credits, first.buying], [false, 0, 100000, 12, false]);
    assert.equal((await admit(id(1))).reason, "off", "not before the person turned it on");
    for (let round = 0; round < 2; round += 1) {
      const on = await as(AMA, "live_route_turn_on()");
      assert.deepEqual([on.on, on.meters_left, on.free_meters], [true, 100000, 0]);
    }

    // About one request for each km, and never for someone else's route.
    for (let n = 0; n < 3; n += 1) assert.equal((await admit(id(1))).ok, true);
    assert.equal((await admit(id(1))).reason, "wait");
    await as(KOFI, "live_route_turn_on()");
    assert.equal((await admit(id(1), KOFI)).reason, "off");

    // No distance is used where the answer did not know the traffic.
    await earlier(id(1), "10 minutes");
    await server(`live_route_answered('${id(1)}', false)`);
    assert.equal((await as(AMA, `live_route_progress('${id(1)}', 2000)`)).meters_left, 100000);
    assert.equal((await admit(id(1))).ok, true);
    await server(`live_route_answered('${id(1)}', true)`);
    // A running total: the same number again takes nothing more.
    assert.equal((await as(AMA, `live_route_progress('${id(1)}', 5000)`)).meters_left, 95000);
    assert.equal((await as(AMA, `live_route_progress('${id(1)}', 5000)`)).meters_left, 95000);
    assert.equal((await as(AMA, `live_route_progress('${id(1)}', 100)`)).meters_left, 95000);
    assert.equal((await as(KOFI, `live_route_progress('${id(1)}', 9000)`)).meters_left, 100000, "only the person whose route it is");
    // A GPS jump cannot take more than a fast car could have driven.
    await admit(id(2));
    await server(`live_route_answered('${id(2)}', true)`);
    await earlier(id(2), "60 seconds");
    assert.ok((await as(AMA, `live_route_progress('${id(2)}', 90000)`)).meters_left >= 95000 - 4600);

    // Buying is its own switch; one tap is one purchase; no credits, no distance.
    await assert.rejects(as(AMA, `live_route_buy(100000, '${id(7)}')`), /not open yet/);
    await db.exec("update live_route_settings set buying = true; update live_route_wallets set meters_left = 1000");
    await assert.rejects(as(AMA, `live_route_buy(5000, '${id(7)}')`), /distances shown/);
    for (let round = 0; round < 2; round += 1) {
      const bought = await as(AMA, `live_route_buy(200000, '${id(7)}')`);
      assert.deepEqual([bought.meters_left, bought.credits], [201000, 2]);
    }
    await assert.rejects(as(AMA, `live_route_buy(100000, '${id(8)}')`), /Not enough Visibility Credits/);
    assert.equal((await as(AMA, "live_route_status()")).meters_left, 201000);
    assert.equal((await db.query("select count(*)::int as n from live_route_purchases")).rows[0].n, 1);
    assert.deepEqual((await db.query("select amount, reference_type from spends")).rows, [{ amount: 10, reference_type: "live_route" }]);

    // Used up: the balance stops at zero and no more requests go out.
    await db.exec("update live_route_wallets set meters_left = 300");
    await earlier(id(1), "20 minutes");
    assert.equal((await as(AMA, `live_route_progress('${id(1)}', 9000)`)).meters_left, 0);
    assert.equal((await admit(id(3))).reason, "no_distance");

    // Opening many routes and driving none of them rests for the day.
    for (let n = 0; n < 15; n += 1) assert.equal((await admit(`60000000-0000-4000-8000-0000000000${10 + n}`, KOFI)).ok, true);
    assert.equal((await admit(id(4), KOFI)).reason, "resting");

    // The same person on a new account does not get the free distance again.
    await db.exec(`delete from auth.users where id = '${AMA}'; insert into auth.users (id, email, phone) values ('${AGAIN}', 'Ama@x.test', '+2')`);
    assert.equal((await as(AGAIN, "live_route_status()")).free_meters, 0);
    assert.equal((await as(AGAIN, "live_route_turn_on()")).meters_left, 0);

    // Nobody reaches the tables or the server's functions from the app.
    for (const sql of ["(select count(*) from live_route_wallets)", "(select count(*) from live_route_sessions)", `live_route_admit('${KOFI}', '${id(5)}')`, `live_route_is_open('${KOFI}')`]) {
      await assert.rejects(as(KOFI, sql), /permission denied/);
    }
  } finally {
    await db.close();
  }
});

test("a trip's live route reaches only its driver and its passenger, and only while it is being worked on", async () => {
  const db = new PGlite();
  const [DRIVER, PASSENGER, OTHER, TRIP, LATER] = [1, 2, 3, 4, 5].map((n) => `0000000${n}-0000-4000-8000-000000000000`);
  // What Realtime does as a phone joins: read and write one row, as that person.
  const mayJoin = async (user, topic) => {
    const allowed = [];
    for (const sql of ["select count(*)::int as n from realtime.messages", "insert into realtime.messages (topic, extension) values (current_setting('realtime.topic'), 'broadcast') returning 1 as n"]) {
      await db.exec(`begin; set local role authenticated; set local request.jwt.claim.sub = '${user}'; set local realtime.topic = '${topic}'`);
      try {
        allowed.push((await db.query(sql)).rows[0].n > 0);
      } catch (error) {
        assert.match(error.message, /row-level security/);
        allowed.push(false);
      }
      await db.exec("rollback");
    }
    assert.equal(allowed[0], allowed[1], "listening and sending follow the same rule");
    return allowed[0];
  };
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth; create schema realtime;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
      create table realtime.messages (topic text, extension text);
      alter table realtime.messages enable row level security;
      grant usage on schema auth, realtime to authenticated; grant select, insert on realtime.messages to authenticated;
      insert into realtime.messages values ('any', 'broadcast');
      create table transport_operators (id integer primary key, user_id uuid);
      create table transport_fleets (id integer primary key, operator_id integer);
      create table transport_trips (id uuid primary key, fleet_id integer, passenger_id uuid, status text, scheduled_at timestamptz, operator_on_way_at timestamptz);
      insert into transport_operators values (1, '${DRIVER}'); insert into transport_fleets values (1, 1);
      insert into transport_trips values ('${TRIP}', 1, '${PASSENGER}', 'accepted', null, null), ('${LATER}', 1, '${PASSENGER}', 'accepted', now() + interval '3 days', null);
    `);
    const reminders = readFileSync(new URL("20261209150700_urride_scheduled_trip_reminders.sql", directory), "utf8");
    await db.exec(reminders.match(/create or replace function public\.transport_trip_working_now\([\s\S]*?\$\$;/)[0]);
    const file = readFileSync(new URL("20270118093700_trip_live_route_channel.sql", directory), "utf8");
    for (let round = 0; round < 2; round += 1) await db.exec(file);

    const topic = `trip-route:${TRIP}`;
    assert.equal(await mayJoin(DRIVER, topic), true);
    assert.equal(await mayJoin(PASSENGER, topic), true);
    assert.equal(await mayJoin(OTHER, topic), false);
    assert.equal(await mayJoin(PASSENGER, `trip-route:${LATER}`), false, "not days before the pickup");
    for (const name of ["trip-route:", "trip-route:not-a-trip", `explore-user:${TRIP}`]) assert.equal(await mayJoin(DRIVER, name), false);
    for (const status of ["requested", "completed", "cancelled"]) {
      await db.exec(`update transport_trips set status = '${status}' where id = '${TRIP}'`);
      assert.equal(await mayJoin(DRIVER, topic), false, status);
      assert.equal(await mayJoin(PASSENGER, topic), false, status);
    }
    await db.exec(`update transport_trips set status = 'in_progress' where id = '${TRIP}'`);
    assert.equal(await mayJoin(PASSENGER, topic), true);
  } finally {
    await db.close();
  }
});

test("KunThai's own traffic: speeds without names, and reports that people confirm or end", async () => {
  const db = new PGlite();
  const people = Array.from({ length: 6 }, (_, n) => `a000000${n + 1}-0000-4000-8000-000000000000`);
  const [AMA, KOFI, FATU, MUSA, JOHN, GUEST] = people;
  const as = async (user, call) => {
    await db.exec(`begin; set local role authenticated; set local request.jwt.claim.sub = '${user}'`);
    try {
      const { rows } = await db.query(`select ${call} as answer`);
      await db.exec("commit");
      return rows[0].answer;
    } catch (error) {
      await db.exec("rollback");
      throw error;
    }
  };
  const share = (user, readings) => as(user, `share_road_speeds('{${readings.flat()}}')`);
  const PLACE = [51.5, -0.12];
  const look = (user, squares = [], place = PLACE) => as(user, `road_traffic(${place}, '{${squares}}')`);
  const report = (user, kind, [lat, lng] = PLACE) => as(user, `report_road('${kind}', ${lat}, ${lng}, 90)`);
  const answer = (user, id, still) => as(user, `answer_road_report('${id}', ${still})`);
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated, service_role;
      create table auth.users (id uuid primary key, is_anonymous boolean default false);
      insert into auth.users values ${people.map((id) => `('${id}', ${id === GUEST})`).join(", ")};
    `);
    const file = readFileSync(new URL("20270119093700_road_traffic.sql", directory), "utf8");
    for (let round = 0; round < 2; round += 1) await db.exec(file);

    // The same squares as the app's own sums (roadSquares.test.js).
    assert.deepEqual((await db.query("select road_square_x(-0.12) as x, road_square_y(51.5) as y")).rows, [{ x: 130984, y: 87178 }]);
    assert.equal(Math.round((await db.query("select road_meters(8.48, -13.23, 8.49, -13.23) as m")).rows[0].m), 1112);

    // One phone on a road nobody else has used: nothing is shown.
    await share(AMA, [[100, 200, 4, 100, 5]]);
    assert.deepEqual((await look(KOFI, [100, 200])).speeds, []);
    // A second phone, a little to the side of the same direction.
    await share(KOFI, [[100, 200, 5, 110, 5]]);
    const clear = (await look(FATU, [100, 200])).speeds;
    assert.equal(clear.length, 2);
    for (const [x, y, , level, kmh, few] of clear) assert.deepEqual([x, y, level, kmh, few], [100, 200, 1, 40, 0]);
    assert.deepEqual((await look(FATU, [101, 200])).speeds, [], "only the squares that were asked for");

    // The square learns its usual speed; then two slow phones are a jam there,
    // while one slow phone is marked as just one.
    for (let n = 0; n < 8; n += 1) await share([AMA, KOFI][n % 2], [[300, 400, 8, 100, 1]]);
    await db.exec("delete from road_speed_now");
    await share(FATU, [[300, 400, 8, 20, 1]]);
    assert.deepEqual((await look(JOHN, [300, 400])).speeds, [[300, 400, 8, 3, 5, 1]]);
    await share(MUSA, [[300, 400, 8, 24, 1]]);
    assert.deepEqual((await look(JOHN, [300, 400])).speeds, [[300, 400, 8, 3, 10, 0]]);
    const usual = (await db.query("select speed, shared, mark from road_speed_usual where x = 300")).rows[0];
    assert.ok(usual.speed > 85 && usual.speed < 100, `slow phones hardly change the usual speed: ${usual.speed}`);
    assert.deepEqual([usual.shared, usual.mark], [true, null]);

    // Old speeds stop counting, and are gone at the next clean-up.
    await db.exec("update road_speed_now set at = now() - interval '25 minutes'");
    assert.deepEqual((await look(JOHN, [300, 400])).speeds, []);
    await db.exec("update road_speed_now set at = now() - interval '31 minutes'; select road_traffic_cleanup()");
    assert.equal((await db.query("select count(*)::int as n from road_speed_now")).rows[0].n, 0);

    // Nothing stored says who, and nonsense is left out without an error.
    const columns = (await db.query("select string_agg(column_name, ',') as names from information_schema.columns where table_name in ('road_speed_now', 'road_speed_usual')")).rows[0].names;
    assert.doesNotMatch(columns, /user|person|phone|lat|lng|trip/);
    for (const bad of [[[1, 2, 99, 100, 1]], [[1, 2, 3, 9000, 1]], [[1, 2, 3, 100, 99999]], [[-1, 2, 3, 100, 1]], [[1, 2, 3, 0, 1]], [[1, 2, 3]], [[1, 2, "null", 100, 1]], []]) await share(AMA, bad);
    await share(GUEST, [[1, 2, 3, 100, 1]]);
    assert.equal((await db.query("select count(*)::int as n from road_speed_now")).rows[0].n, 0);
    // A phone that sends more than a phone could measure is not heard.
    for (let n = 0; n < 6; n += 1) await share(JOHN, Array.from({ length: 60 }, (_, index) => [1000 + n * 60 + index, 7, 3, 100, 1]));
    assert.ok((await db.query("select count(*)::int as n from road_speed_now")).rows[0].n <= 240);

    // A report is there for everyone near, without who sent it.
    const jam = await report(AMA, "traffic");
    assert.deepEqual([jam.ok, jam.joined], [true, false]);
    const [seen] = (await look(KOFI)).reports;
    assert.deepEqual(Object.keys(seen).sort(), ["answered", "confirmed", "heading", "id", "kind", "lat", "lng", "meters", "mine", "minutes", "seconds_left"]);
    assert.deepEqual([seen.kind, seen.confirmed, seen.mine, seen.answered, seen.minutes], ["traffic", false, false, false, 0]);
    assert.equal((await look(AMA)).reports[0].mine, true);
    assert.equal((await look(GUEST)).reports.length, 1, "guests see it too");
    assert.equal((await look(KOFI, [], [8.48, -13.23])).reports.length, 0, "not on another continent");
    assert.equal((await look(KOFI, [130984, 87178], [8.48, -13.23])).reports.length, 1, "but on a route that goes there");

    // The same thing reported again beside it confirms the first one.
    const again = await report(KOFI, "traffic", [51.5009, -0.12]);
    assert.deepEqual([again.id, again.joined], [jam.id, true]);
    assert.deepEqual((await look(FATU)).reports.map((item) => [item.id, item.confirmed]), [[jam.id, true]]);
    // Confirmed, so it takes two people to end it; one person counts once.
    assert.equal((await answer(FATU, jam.id, false)).open, true);
    assert.equal((await answer(FATU, jam.id, false)).open, true);
    assert.equal((await answer(MUSA, jam.id, true)).open, true, "still there starts the count again");
    assert.equal((await answer(JOHN, jam.id, false)).open, true);
    assert.equal((await answer(KOFI, jam.id, false)).open, false);
    assert.deepEqual((await look(FATU)).reports, []);

    // Not confirmed: one person who passes can end it, and so can its sender.
    const crash = await report(AMA, "accident");
    assert.equal((await answer(KOFI, crash.id, false)).open, false);
    const closed = await report(KOFI, "closed");
    await answer(KOFI, closed.id, true);
    assert.equal((await look(AMA)).reports[0].confirmed, false, "nobody confirms their own report");
    assert.equal((await answer(KOFI, closed.id, false)).open, false);
    assert.equal((await answer(AMA, closed.id, true)).open, false, "an ended report stays ended");

    // Limits, guests, wrong kinds, and the switch.
    for (let n = 1; n <= 3; n += 1) assert.equal((await report(MUSA, "closed", [51 + n, 0])).ok, true);
    assert.equal((await report(MUSA, "closed", [56, 0])).reason, "limit");
    assert.equal((await report(GUEST, "traffic")).reason, "off");
    assert.equal((await report(FATU, "party")).reason, "place");
    await db.exec("update road_reports set expires_at = now() - interval '1 second'");
    assert.deepEqual((await look(AMA, [], [52, 0])).reports, []);
    await db.exec("update road_traffic_settings set enabled = false");
    assert.equal((await report(FATU, "traffic")).reason, "off");
    assert.deepEqual(await look(FATU, [1000, 7]), { speeds: [], reports: [] });

    // Nobody reaches the tables or the helpers from the app.
    for (const sql of ["(select count(*) from road_speed_now)", "(select count(*) from road_speed_usual)", "(select count(*) from road_reports)", "(select count(*) from road_report_answers)", "(select secret from road_traffic_settings)", "road_traffic_cleanup()", `road_traffic_member('${AMA}')`]) {
      await assert.rejects(as(AMA, sql), /permission denied/);
    }
    await db.exec("begin; set local role anon");
    await assert.rejects(db.query("select road_traffic(1, 1)"), /permission denied/);
    await db.exec("rollback");
    // An account that is deleted takes its reports with it.
    await db.exec(`delete from auth.users where id = '${MUSA}'`);
    assert.equal((await db.query(`select count(*)::int as n from road_reports where reporter_id = '${MUSA}'`)).rows[0].n, 0);
  } finally {
    await db.close();
  }
});
