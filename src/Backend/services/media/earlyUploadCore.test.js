import assert from "node:assert/strict";
import test from "node:test";

import { createEarlyUploads, DROP_AFTER_MS, EARLY_AT_ONCE, HOLD_MS, TOO_OLD_MS } from "./earlyUploadCore.js";

const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

// A clock moved by hand, a list of what is stored, and uploads that finish
// when told to.
function setup({ online = true } = {}) {
  const world = { time: 0, timers: new Map(), online, removed: [], ledger: [], runs: [] };
  let ids = 0;
  const uploads = createEarlyUploads({
    now: () => world.time,
    later: (run, ms) => { ids += 1; world.timers.set(ids, { run, at: world.time + ms }); return ids; },
    cancel: (id) => world.timers.delete(id),
    isOnline: () => world.online,
    remove: async (result) => { world.removed.push(result); },
    ledger: { add: (r) => world.ledger.push(r), drop: (r) => { world.ledger = world.ledger.filter((x) => x !== r); } },
  });
  const run = (name) => (report) => new Promise((resolve, reject) => {
    world.runs.push({ name, report, done: () => resolve(name), fail: () => reject(new Error("lost")) });
  });
  const pass = async (ms) => {
    world.time += ms;
    for (const [id, timer] of [...world.timers]) if (timer.at <= world.time) { world.timers.delete(id); timer.run(); }
    await settle();
  };
  return { world, uploads, run, pass };
}

test("a save gets the upload that began when the file was picked", async () => {
  const { world, uploads, run } = setup();
  const file = {};
  uploads.start(file, "logo", run("early"));
  await settle();
  world.runs[0].done();
  await settle();
  assert.deepEqual(world.ledger, ["early"]);
  assert.equal(await uploads.uploadOnce(file, "logo", run("again")), "early");
  assert.equal(world.runs.length, 1);
  assert.deepEqual(world.ledger, []);
});

test("a save pressed half way waits for the rest, with its progress", async () => {
  const { world, uploads, run } = setup();
  const file = {};
  const seen = [];
  uploads.start(file, "video", run("early"));
  await settle();
  world.runs[0].report(40, 100);
  const saving = uploads.uploadOnce(file, "video", run("again"), { onProgress: (a, b) => seen.push([a, b]) });
  world.runs[0].report(90, 100);
  world.runs[0].done();
  assert.equal(await saving, "early");
  assert.deepEqual(seen, [[40, 100], [90, 100]]);
  assert.deepEqual(world.ledger, []);
});

test("a lost early upload never fails the save", async () => {
  const { world, uploads, run } = setup();
  const file = {};
  uploads.start(file, "id", run("early"));
  await settle();
  const saving = uploads.uploadOnce(file, "id", run("again"));
  world.runs[0].fail();
  await settle();
  world.runs[1].done();
  assert.equal(await saving, "again");
});

test("without an early upload, or for another place, it uploads as before", async () => {
  const { world, uploads, run } = setup();
  const file = {};
  uploads.start(file, "logo", run("early"));
  await settle();
  const saving = uploads.uploadOnce(file, "cover", run("own"));
  await settle();
  world.runs[1].done();
  assert.equal(await saving, "own");
  const plain = uploads.uploadOnce({}, "cover", run("plain"));
  await settle();
  world.runs[2].done();
  assert.equal(await plain, "plain");
});

test("a file taken off the form is deleted, unless it comes back or is used", async () => {
  const { world, uploads, run, pass } = setup();
  const gone = {}, back = {}, used = {};
  for (const [file, name] of [[gone, "gone"], [back, "back"], [used, "used"]]) {
    uploads.start(file, "p", run(name));
    await settle();
    world.runs.at(-1).done();
    await settle();
    uploads.drop(file);
  }
  uploads.start(back, "p", run("back again"));
  assert.equal(await uploads.uploadOnce(used, "p", run("x")), "used");
  await pass(DROP_AFTER_MS);
  assert.deepEqual(world.removed, ["gone"]);
  assert.deepEqual(world.ledger, ["back"]);
  assert.equal(world.runs.length, 3);
});

test("a file taken off while still going up is deleted once it is there", async () => {
  const { world, uploads, run, pass } = setup();
  const file = {};
  uploads.start(file, "p", run("late"));
  uploads.drop(file);
  await pass(DROP_AFTER_MS);
  assert.deepEqual(world.removed, []);
  world.runs[0].done();
  await settle();
  assert.deepEqual(world.removed, ["late"]);
  assert.deepEqual(world.ledger, []);
});

test("two at a time; what a save waits for goes first", async () => {
  const { world, uploads, run } = setup();
  const files = [{}, {}, {}, {}];
  files.forEach((file, i) => uploads.start(file, "p", run(i)));
  await settle();
  assert.equal(world.runs.length, EARLY_AT_ONCE);
  const saving = uploads.uploadOnce(files[3], "p", run("own"));
  await settle();
  assert.deepEqual(world.runs.map((r) => r.name), [0, 1, 3]);
  world.runs[2].done();
  assert.equal(await saving, 3);
  world.runs[0].done();
  world.runs[1].done();
  await settle();
  assert.deepEqual(world.runs.map((r) => r.name), [0, 1, 3, 2]);
});

test("no internet: it waits, and starts when the internet is back", async () => {
  const { world, uploads, run, pass } = setup({ online: false });
  const file = {};
  uploads.start(file, "p", run("a"));
  await settle();
  assert.equal(world.runs.length, 0);
  world.online = true;
  uploads.pump();
  await settle();
  assert.equal(world.runs.length, 1);
  // Lost: tried again twice more, then left to the save.
  world.runs[0].fail();
  await settle();
  await pass(4000);
  world.runs[1].fail();
  await settle();
  await pass(15000);
  world.runs[2].fail();
  await settle();
  await pass(60000);
  assert.equal(world.runs.length, 3);
  const saving = uploads.uploadOnce(file, "p", run("own"));
  await settle();
  world.runs[3].done();
  assert.equal(await saving, "own");
});

test("an upload hours old is not trusted", async () => {
  const { world, uploads, run } = setup();
  const file = {};
  uploads.start(file, "p", run("old"));
  await settle();
  world.runs[0].done();
  await settle();
  world.time += TOO_OLD_MS + 1;
  const saving = uploads.uploadOnce(file, "p", run("new"));
  await settle();
  world.runs[1].done();
  assert.equal(await saving, "new");
});

test("a save under way keeps its files after the form closed", async () => {
  const { world, uploads, run, pass } = setup();
  const file = {};
  uploads.start(file, "p", run("a"));
  await settle();
  world.runs[0].done();
  await settle();
  uploads.hold([file, null, "text"]);
  uploads.drop(file);
  await pass(DROP_AFTER_MS * 2);
  assert.deepEqual(world.removed, []);
  await pass(HOLD_MS);
  assert.deepEqual(world.removed, ["a"]);
});

test("only the part of a video no longer used is dropped", async () => {
  const { world, uploads, run, pass } = setup();
  const file = {};
  const first = uploads.start(file, "video:0-5", run("0-5"));
  uploads.start(file, "video:2-7", run("2-7"));
  await settle();
  world.runs.forEach((r) => r.done());
  await settle();
  uploads.drop(file, { key: first });
  await pass(DROP_AFTER_MS);
  assert.deepEqual(world.removed, ["0-5"]);
  assert.equal(await uploads.uploadOnce(file, "video:2-7", run("x")), "2-7");
});

test("a recording kept as text works like a file, anything else is left alone", async () => {
  const { world, uploads, run, pass } = setup();
  const voice = "data:audio/webm;base64,AAAA";
  uploads.start(voice, "audio", run("voice"));
  uploads.start("https://kunthai.app/photo.jpg", "audio", run("no"));
  await settle();
  assert.equal(world.runs.length, 1);
  world.runs[0].done();
  await settle();
  assert.equal(await uploads.uploadOnce(voice, "audio", run("again")), "voice");
  uploads.start(voice, "audio", run("second"));
  await settle();
  world.runs[1].done();
  await settle();
  uploads.drop(voice);
  await pass(DROP_AFTER_MS);
  assert.deepEqual(world.removed, ["second"]);
});

test("a file that is too large is not tried again", async () => {
  const { uploads, pass } = setup();
  let tries = 0;
  const run = async () => {
    tries += 1;
    throw Object.assign(new Error("too large"), { code: "MEDIA_TOO_LARGE" });
  };
  const file = {};
  uploads.start(file, "p", run);
  await settle();
  await pass(60 * 1000);
  assert.equal(tries, 1);
  await assert.rejects(uploads.uploadOnce(file, "p", run), /too large/);
});
