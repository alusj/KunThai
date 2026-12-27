import { test } from "node:test";
import assert from "node:assert/strict";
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
