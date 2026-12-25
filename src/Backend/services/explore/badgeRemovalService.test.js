import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const sql = read("../../../../supabase/migrations/20261226113700_explore_badge_removal_requests.sql");
const service = read("./badgeRemovalService.js");
const reasons = JSON.parse(service.match(/REMOVAL_REASONS = (\[[^\]]+\])/)[1]);

test("the form's reasons are the ones the database accepts, and each has words", async () => {
  const { BADGE_REMOVAL } = await import("../../../i18n/badgeRemoval.js");
  const { REMOVAL_REASON_LABELS } = await import("../../../admin/exploreVerificationRules.js");
  const lists = [...sql.matchAll(/reason (?:in|not in) \(([^)]+)\)/g)].map((match) => match[1].split(",").map((item) => item.trim().replace(/'/g, "")));
  assert.equal(lists.length, 2, "the table's check and the function's");
  for (const list of lists) assert.deepEqual([...list].sort(), [...reasons].sort());
  for (const reason of reasons) assert.ok(BADGE_REMOVAL.en[reason], reason);
  assert.deepEqual(Object.keys(REMOVAL_REASON_LABELS).sort(), [...reasons].sort());
});

test("nobody takes off or hides their own badge", () => {
  const block = (name) => sql.slice(sql.indexOf(`function public.${name}(`)).split("$$;")[0];
  assert.doesNotMatch(block("explore_verification_remove_credential"), /update public\./, "the old button only explains");
  assert.match(block("explore_verification_set_professional_visibility"), /if not coalesce\(p_show, false\) then\s+raise exception/);
  // An officer decides, never about their own account, and the badge comes off then.
  const decide = block("admin_explore_decide_badge_removal");
  assert.match(decide, /explore_verification_require\('explore_verification\.decide'\)/);
  assert.match(decide, /if r\.user_id = v_me then raise exception/);
  assert.match(decide, /status = 'removed'/);
  assert.match(decide, /explore_verification_refresh_public\(c\.user_id\)/);
  // The table is only reachable through these functions.
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on public\.explore_badge_removal_requests from public, anon, authenticated/);
  // The app has no other way in.
  const app = read("./exploreVerificationService.js") + read("../../../components/Explore/SocialMenu/verification/AccountVerificationScreen.jsx");
  assert.doesNotMatch(app, /explore_verification_remove_credential|p_show: show|removeVerificationCredential/);
});
