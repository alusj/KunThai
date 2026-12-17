import assert from "node:assert/strict";
import test from "node:test";

import { buildStatusAnswer } from "./statusModels.js";

const ME = "me-1";
const order = (id, status, extra = {}) => ({ id, status, preview: `Item ${id} x1`, sellerName: "Aminata Stores", totalAmount: 120, itemCount: 1, createdAt: "2026-12-14T10:00:00Z", ...extra });
const job = (id, status, extra = {}) => ({ id, status, customer_id: ME, provider_id: "p-1", category: "plumbing", description: "Kitchen tap leaking", provider: { name: "Kamara Fix-It" }, ...extra });
const trip = (id, rawStatus) => ({ id, rawStatus, status: rawStatus, title: "Ride booking", pickup: "Lumley", destination: "Aberdeen", mode: "Ride" });

test("open orders, active trips and open quote requests are shown first", () => {
  const { result, entities } = buildStatusAnswer({
    about: "any",
    orders: { value: [order("o1", "completed"), order("o2", "pending"), order("o3", "shipped")] },
    trips: { value: [trip("t1", "accepted")] },
    jobs: { value: { userId: ME, jobs: [job("j1", "quoted", { quote_amount: 350, currency: "SLE", quote_note: "Includes parts" }), job("j2", "done"), job("j3", "requested", { customer_id: "someone-else" })] } },
  });
  assert.deepEqual(entities.statusOrders.map((item) => item.id), ["o2", "o3"]);
  assert.deepEqual(entities.statusTrips.map((item) => item.id), ["t1"]);
  // A job the person does as a provider is not "my quote".
  assert.deepEqual(entities.statusJobs.map((item) => item.id), ["j1"]);
  assert.equal(result.orders[0].personCanCancel, true);
  assert.equal(result.orders[1].personCanCancel, false);
  assert.equal(result.quoteRequests[0].quote, "350 SLE");
  assert.equal(result.quoteRequests[0].quoteNote, "Includes parts");
  assert.equal(result.openOrders, 2);
  assert.equal(result.openRequests, 1);
  assert.equal(result.activeTrips[0].id, "t1");
});

test("asking about one kind with nothing open shows the latest of that kind", () => {
  const { result, entities } = buildStatusAnswer({
    about: "order",
    orders: { value: [order("o1", "completed"), order("o2", "cancelled"), order("o3", "completed")] },
  });
  assert.deepEqual(entities.statusOrders.map((item) => item.id), ["o1", "o2"]);
  assert.equal(result.openOrders, 0);
  assert.equal("activeTrips" in result, false);
  assert.equal("quoteRequests" in result, false);
});

test("nothing open anywhere: the latest order and request; a failed load is reported", () => {
  const { result, entities } = buildStatusAnswer({
    about: "any",
    orders: { value: [order("o1", "completed"), order("o2", "completed")] },
    trips: { error: "Sign in to see your trips." },
    jobs: { value: { userId: ME, jobs: [job("j1", "done")] } },
  });
  assert.deepEqual(entities.statusOrders.map((item) => item.id), ["o1"]);
  assert.deepEqual(entities.statusJobs.map((item) => item.id), ["j1"]);
  assert.deepEqual(result.couldNotLoad, ["trips"]);
  assert.equal(result.firstError, "Sign in to see your trips.");
});
