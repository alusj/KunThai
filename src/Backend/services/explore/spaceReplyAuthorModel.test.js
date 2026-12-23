import assert from "node:assert/strict";
import test from "node:test";

import { commentSpaceId, managedSpaceIds } from "./spaceReplyAuthorModel.js";

test("only the owner and administrators can ask who wrote a reply", () => {
  const ids = managedSpaceIds([
    { spaceId: "owned", memberRole: "owner", membershipStatus: "active" },
    { spaceId: "run", memberRole: "administrator", membershipStatus: "active" },
    { spaceId: "help", memberRole: "customer_support", membershipStatus: "active" },
    { spaceId: "invited", memberRole: "administrator", membershipStatus: "pending" },
  ]);
  assert.deepEqual([...ids], ["owned", "run"]);
  assert.equal(managedSpaceIds(null).size, 0);
});

test("a comment belongs to a Space only when it was written as one", () => {
  assert.equal(commentSpaceId({ actor_type: "space", space_id: "s1" }), "s1");
  assert.equal(commentSpaceId({ actor_type: "space", actor_id: "s1" }), "s1");
  assert.equal(commentSpaceId({ actor_type: "profile", actor_id: "u1" }), "");
});
