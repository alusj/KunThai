// The driver's route, live on the passenger's map. Both phones join the trip's
// private channel, "trip-route:<trip id>"; the database lets in only that
// trip's driver and passenger, while the trip is being worked on (migration
// 20270118093700). Nothing is stored, and only the driver's phone ever asks
// for a route.
//
// The passenger's phone says "hello" while its map is open; without that the
// driver's phone sends nothing.

import supabase from "../../Backend/lib/supabaseClient";
import { packTripRoute, unpackTripRoute } from "./tripRoutePacket";

const HELLO_EVERY_MS = 20_000;
const LISTENER_GONE_MS = 50_000;
const POSITION_EVERY_MS = 3_000;
const STILL_HERE_EVERY_MS = 15_000;
const DRIVER_GONE_MS = 50_000;
const REJOIN_MS = 30_000;
const TRIP_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Stays in the trip's channel until stopped. Refused (the trip is not being
// worked on yet) or cut off: it tries again a little later.
function joinTrip(tripId, events, onJoined) {
  let channel = null;
  let timer = 0;
  let stopped = false;

  function leave() {
    const old = channel;
    channel = null;
    if (old) supabase.removeChannel(old);
  }

  function join() {
    if (stopped) return;
    const mine = supabase.channel(`trip-route:${String(tripId).toLowerCase()}`, { config: { private: true } });
    channel = mine;
    for (const [event, listener] of Object.entries(events)) {
      mine.on("broadcast", { event }, ({ payload }) => {
        if (!stopped) listener(payload || {});
      });
    }
    mine.subscribe((status) => {
      if (stopped || channel !== mine) return;
      if (status === "SUBSCRIBED") {
        onJoined();
      } else {
        leave();
        timer = window.setTimeout(join, REJOIN_MS);
      }
    });
  }
  join();

  return {
    send(event, payload = {}) {
      if (channel?.state === "joined") channel.send({ type: "broadcast", event, payload })?.catch?.(() => {});
    },
    stop() {
      stopped = true;
      window.clearTimeout(timer);
      leave();
    },
  };
}

/** The driver's side. Returns null when this is not a trip's route. */
export function shareTripRoute(tripId) {
  if (!TRIP_ID.test(String(tripId || ""))) return null;
  let packet = null;
  let position = null;
  let heardAt = 0;
  let sentAt = 0;

  const listening = () => Date.now() - heardAt < LISTENER_GONE_MS;
  const sendRoute = () => {
    if (packet && listening()) line.send("route", packet);
  };
  const sendPosition = () => {
    if (!position || !listening() || document.visibilityState !== "visible") return;
    sentAt = Date.now();
    line.send("position", position);
  };
  const line = joinTrip(tripId, {
    hello: () => {
      const arrived = !listening();
      heardAt = Date.now();
      if (!arrived) return;
      sendRoute();
      sendPosition();
    },
  }, () => line.send("ready"));
  // Standing still sends no new places: say now and then that it is still here.
  const timer = window.setInterval(() => {
    if (Date.now() - sentAt >= STILL_HERE_EVERY_MS) sendPosition();
  }, 5_000);

  return {
    setRoute(route, stops) {
      packet = route ? packTripRoute(route, stops) : null;
      if (packet) sendRoute();
      else line.send("stop");
    },
    /** `next`: { lat, lng, heading, left, next: { stop, meters, seconds } } */
    setPosition(next) {
      position = next;
      if (Date.now() - sentAt >= POSITION_EVERY_MS) sendPosition();
    },
    close() {
      window.clearInterval(timer);
      line.send("stop");
      line.stop();
    },
  };
}

/**
 * The passenger's side. `onChange({ trip, position })`: `trip` is
 * { route, pickup, dropoff } or null, `position` the driver's latest place on
 * it or null. Returns a function that stops listening.
 */
export function watchTripRoute(tripId, onChange) {
  if (!TRIP_ID.test(String(tripId || ""))) return () => {};
  let state = { trip: null, position: null };
  let heardAt = 0;
  const change = (next) => {
    state = { ...state, ...next };
    onChange(state);
  };
  const line = joinTrip(tripId, {
    // The driver opened the route after this phone did.
    ready: () => line.send("hello"),
    route: (payload) => {
      const trip = unpackTripRoute(payload);
      if (!trip) return;
      heardAt = Date.now();
      change({ trip });
    },
    position: (payload) => {
      const [lat, lng] = [Number(payload.lat), Number(payload.lng)];
      if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return;
      heardAt = Date.now();
      change({ position: { lat, lng, heading: Number.isFinite(payload.heading) ? payload.heading : null, left: Number.isFinite(payload.left) ? payload.left : undefined, next: payload.next || null, at: heardAt } });
    },
    stop: () => change({ trip: null, position: null }),
  }, () => line.send("hello"));

  const hello = window.setInterval(() => {
    if (document.visibilityState === "visible") line.send("hello");
  }, HELLO_EVERY_MS);
  // The driver closed the app or lost the internet: an old route and time
  // must not stay as if they were live.
  const watchdog = window.setInterval(() => {
    if (state.trip && Date.now() - heardAt > DRIVER_GONE_MS) change({ trip: null, position: null });
  }, 5_000);

  return () => {
    window.clearInterval(hello);
    window.clearInterval(watchdog);
    line.stop();
  };
}
