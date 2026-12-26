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
