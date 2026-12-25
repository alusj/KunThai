// Runs the keeper against the real Realtime library over a pretend socket.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

import { createLiveConnectionKeeper, keepSlowLines, signJoins } from "./liveConnection.js";

const { RealtimeClient } = createRequire(import.meta.url)("@supabase/realtime-js");
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function network() {
  const net = { up: true, silent: false, joinMs: 5, sockets: [], joins: 0, leaves: 0, signIns: [] };
  net.Socket = class {
    constructor() {
      this.readyState = 0;
      net.sockets.push(this);
      setTimeout(() => {
        if (net.up) {
          this.readyState = 1;
          this.onopen?.({});
        } else {
          this.close();
        }
      }, 5);
    }

    send(data) {
      const message = JSON.parse(data);
      if (message.event === "phx_join") {
        net.joins += 1;
        net.signIns.push(message.payload.access_token);
      }
      if (message.event === "phx_leave") net.leaves += 1;
      if (net.silent) return;
      const reply = { topic: message.topic, event: "phx_reply", ref: message.ref, payload: { status: "ok", response: {} } };
      setTimeout(() => {
        if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(reply) });
      }, message.event === "phx_join" ? net.joinMs : 2);
    }

    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.({});
    }
  };
  net.last = () => net.sockets[net.sockets.length - 1];
  return net;
}

// Every timer the library keeps, so the test run can end.
function hangUp(client) {
  client.connect = () => {};
  client.getChannels().forEach((channel) => channel.teardown());
  client.disconnect();
  client.reconnectTimer.reset();
  clearInterval(client.heartbeatTimer);
}

async function openLine(net, t) {
  const client = new RealtimeClient("wss://live.test/realtime/v1", { transport: net.Socket, params: { apikey: "key" } });
  // First of all: a test that fails halfway still ends the run.
  t.after(() => hangUp(client));
  keepSlowLines(client);
  const line = client.channel("explore-user:me").on("broadcast", { event: "message" }, () => {}).subscribe();
  // Normally some 15 ms; a busy computer gets longer.
  for (let waited = 0; line.state !== "joined" && waited < 3000; waited += 10) await wait(10);
  assert.equal(line.state, "joined");
  return { client, line };
}

test("back in the app, a dropped line is joined again at once", async (t) => {
  const net = network();
  const { client, line } = await openLine(net, t);
  net.last().close();
  assert.equal(line.state, "errored");

  let restored = 0;
  const started = Date.now();
  const result = await createLiveConnectionKeeper(client, { onRestored: () => { restored += 1; } }).check();
  assert.equal(result, "restored");
  assert.equal(line.state, "joined");
  assert.equal(restored, 1);
  // The library alone needs 1 s for the socket and up to 10 s for the line.
  assert.ok(Date.now() - started < 600, `took ${Date.now() - started} ms`);
});

test("a healthy connection is left alone", async (t) => {
  const net = network();
  const { client } = await openLine(net, t);
  let restored = 0;
  const result = await createLiveConnectionKeeper(client, { onRestored: () => { restored += 1; } }).check();
  assert.equal(result, "healthy");
  assert.equal(net.sockets.length, 1);
  assert.equal(net.joins, 1);
  assert.equal(restored, 0);
});

test("a connection that looks open but does not answer is replaced", async (t) => {
  const net = network();
  const { client, line } = await openLine(net, t);
  const old = net.last();
  net.silent = true;
  const check = createLiveConnectionKeeper(client, { answerMs: 80 }).check();
  await wait(100);
  net.silent = false;
  assert.equal(await check, "restored");
  assert.notEqual(net.last(), old);
  assert.equal(line.state, "joined");
});

test("without internet it stops waiting once KunThai is left", async (t) => {
  const net = network();
  const { client } = await openLine(net, t);
  net.up = false;
  net.last().close();
  let visible = true;
  setTimeout(() => { visible = false; }, 120);
  assert.equal(await createLiveConnectionKeeper(client, { isVisible: () => visible }).check(), "unreachable");
});

test("checks that come together run once", async (t) => {
  const net = network();
  const { client } = await openLine(net, t);
  const keeper = createLiveConnectionKeeper(client);
  const first = keeper.check();
  assert.equal(keeper.check(), first);
  await first;
});

test("signed out, no connection is opened", async () => {
  const net = network();
  const client = new RealtimeClient("wss://live.test/realtime/v1", { transport: net.Socket, params: { apikey: "key" } });
  assert.equal(await createLiveConnectionKeeper(client).check(), "idle");
  assert.equal(net.sockets.length, 0);
});

test("a line whose answer is slower than the retry wait never leaves itself", async (t) => {
  const net = network();
  const { client, line } = await openLine(net, t);
  net.last().close();
  client.connect();
  await wait(30);
  net.joinMs = 60;
  line._rejoin();
  await wait(20);
  line._rejoin();
  await wait(120);
  assert.equal(net.leaves, 0);
  assert.equal(line.state, "joined");
});

// The saved sign-in is read from the phone while the first lines are asked for.
function startingUp(net, readMs, { failFirst = false } = {}) {
  let reads = 0;
  const client = new RealtimeClient("wss://live.test/realtime/v1", {
    transport: net.Socket,
    params: { apikey: "key" },
    accessToken: async () => {
      await wait(readMs);
      reads += 1;
      if (failFirst && reads === 1) throw new Error("no connection");
      return "my-sign-in";
    },
  });
  keepSlowLines(client);
  signJoins(client);
  return client;
}

for (const [when, readMs] of [["before", 1], ["after", 40]]) {
  test(`the first lines join signed in when the sign-in is read ${when} the connection opens`, async (t) => {
    const net = network();
    const client = startingUp(net, readMs);
    t.after(() => hangUp(client));
    const lines = ["explore-user:me", "messages:me"].map((name) => client.channel(name).on("broadcast", { event: "message" }, () => {}).subscribe());
    await wait(110);
    assert.deepEqual(net.signIns, ["my-sign-in", "my-sign-in"]);
    assert.deepEqual(lines.map((line) => line.state), ["joined", "joined"]);
  });
}

test("a line closed before the sign-in was read is never joined", async (t) => {
  const net = network();
  const client = startingUp(net, 40);
  t.after(() => hangUp(client));
  const kept = client.channel("kept").on("broadcast", { event: "message" }, () => {}).subscribe();
  client.removeChannel(client.channel("closed").on("broadcast", { event: "message" }, () => {}).subscribe());
  await wait(110);
  assert.equal(net.joins, 1);
  assert.equal(kept.state, "joined");
});

test("lines still join when the sign-in could not be read at first", async (t) => {
  const net = network();
  const client = startingUp(net, 10, { failFirst: true });
  t.after(() => hangUp(client));
  const line = client.channel("public-posts").on("broadcast", { event: "message" }, () => {}).subscribe();
  await wait(80);
  assert.equal(line.state, "joined");
});
