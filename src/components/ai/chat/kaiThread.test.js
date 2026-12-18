import assert from "node:assert/strict";
import test from "node:test";

import { threadStops } from "./kaiThread.js";

const kai = (id, text) => ({ id, from: "kai", text });
const user = (id, text) => ({ id, from: "user", text });

test("the opening sentence stays a message; answers join the question they answer", () => {
  const { lead, stops } = threadStops(
    [user("u1", "I need a keke to Upgun for 3 people now"), kai("k1", "Where should the driver pick you up?"), user("u2", "Lumley"), kai("k2", "Use your saved name and number?")],
    true,
  );
  assert.deepEqual(lead.map((entry) => entry.id), ["u1"]);
  assert.deepEqual(stops.map((stop) => stop.status), ["done", "current"]);
  assert.deepEqual(stops[0].answers.map((entry) => entry.text), ["Lumley"]);
});

test("a message that needs no answer is a note, and nothing is current once the session ends", () => {
  const transcript = [kai("k1", "I found Upgun Turntable."), kai("k2", "Pickup?"), user("u1", "Here"), kai("k3", "The form is open.")];
  assert.deepEqual(threadStops(transcript, true).stops.map((stop) => stop.status), ["note", "done", "current"]);
  assert.deepEqual(threadStops(transcript, false).stops.map((stop) => stop.status), ["note", "done", "note"]);
});
