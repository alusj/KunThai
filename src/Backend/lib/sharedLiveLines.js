// One live line (Realtime channel) per topic, shared by everything listening.
//
// The bottom tab, the Explore header, the Explore menu and Messages all listen
// for the same incoming messages. Each used to subscribe and unsubscribe by
// itself, and supabase-js hands every one of them the same channel for the
// same topic: closing the Explore menu once closed the line for the badge too,
// and nothing opened it again until KunThai was restarted (2026-12-25).
//
// Here the line opens with the first listener and closes a little after the
// last one has gone, so a screen that closes, or an effect that runs again,
// never takes it from the others.

const LINGER_MS = 4000;

export function createSharedLiveLines({
  open,
  close,
  lingerMs = LINGER_MS,
  setTimer = (run, ms) => setTimeout(run, ms),
  clearTimer = (timer) => clearTimeout(timer),
}) {
  const lines = new Map();
  // topic -> the close still under way: supabase-js would hand back that
  // closing channel, and it never joins again.
  const closing = new Map();

  function start(key, line) {
    line.channel = open(key, (...event) => {
      [...line.listeners].forEach((entry) => {
        try {
          entry.listener(...event);
        } catch (error) {
          console.error("[KunThai live] listener failed", error);
        }
      });
    });
  }

  function stop(key, line) {
    if (line.listeners.size || lines.get(key) !== line) return;
    lines.delete(key);
    if (!line.channel) return;
    const done = Promise.resolve(close(line.channel)).catch(() => {}).then(() => {
      if (closing.get(key) === done) closing.delete(key);
    });
    closing.set(key, done);
  }

  return function listen(key, listener) {
    let line = lines.get(key);
    if (!line) {
      line = { listeners: new Set(), channel: null, timer: 0 };
      lines.set(key, line);
      const opened = line;
      const pending = closing.get(key);
      if (pending) pending.then(() => { if (lines.get(key) === opened) start(key, opened); });
      else start(key, opened);
    }
    clearTimer(line.timer);

    const entry = { listener };
    line.listeners.add(entry);
    const joined = line;
    return () => {
      if (!joined.listeners.delete(entry) || joined.listeners.size) return;
      clearTimer(joined.timer);
      joined.timer = setTimer(() => stop(key, joined), lingerMs);
    };
  };
}
