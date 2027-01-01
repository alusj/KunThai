// Gathers the squares this phone has crossed (roadSpeedCollector.js) and sends
// them a few at a time: [x, y, direction, speed in decimetres, seconds ago, ...].

import { createRoadSpeedCollector } from "./roadSpeedCollector.js";

const SEND_COUNT = 8;
const SEND_AFTER_MS = 60_000;
const TOO_OLD_MS = 19 * 60_000;
const SEND_MOST = 60;
// The map and a driver's location sharing may both be following the phone.
// Only one of them is listened to, until it has been quiet for this long.
const SOURCE_QUIET_MS = 15_000;

export function createRoadSpeedSender({ send, isOn = () => true, now = Date.now, later = setTimeout }) {
  const collector = createRoadSpeedCollector();
  let queue = [];
  let source = "";
  let heardAt = 0;
  let timer = null;
  let sending = false;

  function add(readings) {
    queue.push(...readings);
    if (queue.length >= SEND_COUNT) flush();
    else if (queue.length && !timer) timer = later(flush, SEND_AFTER_MS);
  }

  async function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (sending) return;
    const ready = queue.filter((reading) => now() - reading.at < TOO_OLD_MS).slice(-SEND_MOST);
    queue = [];
    if (!ready.length || !isOn()) return;
    sending = true;
    try {
      await send(ready.flatMap(({ x, y, dir, speed, at }) => [
        x, y, dir, Math.max(1, Math.min(450, Math.round(speed * 10))), Math.max(0, Math.round((now() - at) / 1000)),
      ]));
    } catch {
      // No internet just now: they go with the next ones.
      queue = [...ready, ...queue].slice(-SEND_MOST);
    } finally {
      sending = false;
    }
  }

  return {
    /** `from`: "map" or "driver". `fix`: { lat, lng, accuracy, at }. */
    note(from, fix) {
      const time = now();
      if (!isOn()) {
        if (source) {
          collector.stop();
          queue = [];
          source = "";
        }
        return;
      }
      if (source && source !== from && time - heardAt < SOURCE_QUIET_MS) return;
      if (source && source !== from) add(collector.stop());
      source = from;
      heardAt = time;
      // A phone whose clock is off still measures the time between two places.
      add(collector.feed({ ...fix, at: Math.abs(time - fix.at) < 5 * 60_000 ? Math.min(time, fix.at) : time }));
    },
    flush,
  };
}
