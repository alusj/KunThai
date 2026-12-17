import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261208235300_urmall_people_and_services.sql");
const adminView = read("../../../admin/views/AdminPeopleServicesView.jsx");
const adminConfig = read("../../../admin/adminConfig.js");

// The body of one function in the migration, from its create line to the closing $$;.
function functionBody(name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.notEqual(start, -1, `${name} is missing`);
  const open = sql.indexOf("as $$", start);
  return sql.slice(start, sql.indexOf("$$;", open + 5));
}

test("staff rights follow the admin roles, not any admin", () => {
  assert.doesNotMatch(sql, /is_kunthai_admin\(/, "every admin check names a permission");
  assert.match(functionBody("urmall_admin_review_service_provider"), /urmall_people_admin_can\('marketplace\.verify'\)/);
  for (const name of ["urmall_admin_remove_people_listing", "urmall_admin_keep_people_listing", "urmall_admin_remove_service_review"]) {
    assert.match(functionBody(name), /urmall_people_admin_can\('marketplace\.moderate'\)/, name);
  }
  assert.match(functionBody("urmall_admin_people_counts"), /urmall_people_admin_can\('marketplace\.view'\)/);
  assert.match(sql, /read service documents[\s\S]{0,200}urmall_people_admin_can\('marketplace\.verify'\)/, "ID photos need the verify right");
  assert.match(adminConfig, /id: "urmall-people"[^}]*permission: "marketplace\.view", sector: "marketplace"/);
  assert.match(adminView, /canAccess\(access, "marketplace\.verify", "marketplace"\)/);
  assert.match(adminView, /canAccess\(access, "marketplace\.moderate", "marketplace"\)/);
  // Reviews come off only through the logged action, and only moderators see the button.
  assert.match(adminView, /adminRemoveServiceReview\(review\.id, reason\.trim\(\)\)/);
  assert.match(adminView, /\{canModerate && !removing \?/);
});

test("every admin decision is written to the shared action log", () => {
  const logged = {
    urmall_admin_remove_people_listing: "marketplace.people_listing_removed",
    urmall_admin_keep_people_listing: "marketplace.people_reports_dismissed",
    urmall_admin_remove_service_review: "marketplace.service_review_removed",
  };
  for (const [name, key] of Object.entries(logged)) {
    const body = functionBody(name);
    assert.match(body, /perform public\.admin_log_action\(/, name);
    assert.ok(body.includes(`'${key}'`), `${name} logs ${key}`);
  }
  const review = functionBody("urmall_admin_review_service_provider");
  assert.match(review, /perform public\.admin_log_action\(\s*v_action, 'marketplace', 'service_provider'/);
  for (const key of ["approved", "rejected", "certified"]) assert.ok(review.includes(`'marketplace.service_provider_${key}'`), key);
});

test("admins change listings and profiles only through the logged functions", () => {
  // No direct admin writes: the guards let only the functions through.
  assert.match(functionBody("urmall_personal_listing_guard"), /if public\.urmall_people_rpc_active\(\) then\s+return new;/);
  assert.match(functionBody("urmall_service_profile_guard"), /if public\.urmall_people_rpc_active\(\) then\s+return new;/);
  assert.doesNotMatch(sql, /admins close reports|admins remove service reviews/);
  for (const name of ["urmall_admin_remove_people_listing", "urmall_admin_review_service_provider"]) {
    assert.match(functionBody(name), /set_config\('kunthai\.people_rpc', 'on', true\)/, name);
  }
});

test("accounts the admin suspended or restricted in UrMall can't sell or take jobs", () => {
  const blocked = functionBody("urmall_people_account_blocked");
  assert.match(blocked, /status in \('suspended', 'banned'\)/);
  assert.match(blocked, /restricted_sectors && array\['all', 'marketplace'\]/);
  assert.match(blocked, /expires_at is null or control\.expires_at > now\(\)/);
  const guarded = [
    "urmall_personal_listing_guard",
    "urmall_people_listing_answer",
    "urmall_people_listing_relist",
    "urmall_service_profile_guard",
    "urmall_service_job_insert_guard",
    "urmall_service_job_action",
    "urmall_service_review_guard",
  ];
  for (const name of guarded) assert.match(functionBody(name), /urmall_people_account_blocked\(/, name);
  for (const name of ["urmall_services_near", "urmall_services_area_summary"]) {
    assert.match(functionBody(name), /not public\.urmall_people_account_blocked\(profile\.user_id\)/, `${name} hides blocked providers`);
  }
  assert.match(sql, /status in \('active', 'awaiting_reply'\) and not public\.urmall_people_account_blocked\(seller_id\)/, "blocked sellers' items are hidden");
});
