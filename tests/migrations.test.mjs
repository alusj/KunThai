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
