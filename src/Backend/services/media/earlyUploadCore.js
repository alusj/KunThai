// Uploading a photo, video or document the moment it is picked (2026-12-30).
//
// People pick a file, then fill in the rest of a form. The file goes up while
// they do, so Continue, Save, Post or Add has little or nothing left to wait
// for. The rules, kept free of the network so they can be tested:
//
// - An early upload belongs to one File and one place (`key`). The form's own
//   upload function asks for it (`uploadOnce`) and gets the upload already
//   under way or finished; without one it simply uploads, exactly as before.
// - An early upload can never make a save fail: if it failed, the save
//   uploads the file again by itself.
// - A file taken off the form again, or a form left without saving, does not
//   stay in storage: what was uploaded is deleted a little later. If KunThai
//   is closed before that, the next start does it (a small list on the phone).
// - At most two at a time, so picking many photos never chokes the phone; the
//   ones a save is waiting for go first.

export const EARLY_AT_ONCE = 2;
// How long after a file left the form its upload is deleted. Forms sometimes
// clear themselves just before they save.
export const DROP_AFTER_MS = 45 * 1000;
// Older than this, an upload nobody used is not trusted any more: another
// window's clean-up may have deleted it.
export const TOO_OLD_MS = 2 * 60 * 60 * 1000;
export const SWEEP_AFTER_MS = 3 * 60 * 60 * 1000;
// A save under way keeps the files it still has to come to.
export const HOLD_MS = 10 * 60 * 1000;
const RETRY_AFTER_MS = [4000, 15000];

export function createEarlyUploads({
  remove = async () => {},
  ledger = { add() {}, drop() {} },
  isOnline = () => true,
  now = () => Date.now(),
  later = (run, ms) => setTimeout(run, ms),
  cancel = (timer) => clearTimeout(timer),
} = {}) {
  const byFile = new WeakMap(); // File -> Map(key -> entry)
  const byText = new Map(); // a recording kept as a data: address -> the same
  const waiting = new Set(); // entries not started yet (or waiting to try again)
  let running = 0;

  const isText = (file) => typeof file === "string" && file.startsWith("data:");
  const usable = (file) => Boolean(file) && (typeof file === "object" || isText(file));

  function entriesOf(file) {
    if (!usable(file)) return undefined;
    return (isText(file) ? byText : byFile).get(file);
  }

  function entryOf(file, key) {
    return entriesOf(file)?.get(key) || null;
  }

  function forget(entry) {
    waiting.delete(entry);
    cancel(entry.retryTimer);
    cancel(entry.dropTimer);
    const entries = entriesOf(entry.file);
    if (entries?.get(entry.key) === entry) entries.delete(entry.key);
    if (entries && !entries.size && isText(entry.file)) byText.delete(entry.file);
  }

  function pump() {
    if (!isOnline()) return;
    for (const entry of waiting) {
      if (running >= EARLY_AT_ONCE) return;
      if (!entry.retryTimer) launch(entry);
    }
  }

  function launch(entry) {
    waiting.delete(entry);
    cancel(entry.retryTimer);
    entry.retryTimer = 0;
    entry.state = "running";
    entry.tries += 1;
    running += 1;
    const report = (loaded, total) => {
      entry.progress = [loaded, total];
      entry.listeners.forEach((listen) => listen(loaded, total));
    };
    entry.promise = Promise.resolve()
      .then(() => entry.run(report))
      .then((result) => {
        entry.state = "done";
        entry.result = result;
        entry.finishedAt = now();
        // Taken off the form while it was still going up.
        if (entry.dropped) remove(result).catch(() => {});
        else if (!entry.taken) ledger.add(result);
        return result;
      })
      .finally(() => {
        running -= 1;
        pump();
      });
    entry.promise.catch((error) => {
      if (entry.taken || entry.dropped) {
        forget(entry);
        return;
      }
      // Too large stays too large: the save says so.
      const wait = error?.code === "MEDIA_TOO_LARGE" ? null : RETRY_AFTER_MS[entry.tries - 1];
      if (wait == null) {
        // Given up: the save uploads it itself.
        forget(entry);
        return;
      }
      entry.state = "waiting";
      waiting.add(entry);
      entry.retryTimer = later(() => {
        entry.retryTimer = 0;
        pump();
      }, wait);
    });
    return entry.promise;
  }

  // `run(report)` uploads the file and resolves with where it went. Returns
  // `key`, to drop just this one later.
  function start(file, key, run) {
    if (!usable(file)) return key;
    const known = entryOf(file, key);
    if (known) {
      // Back on the form (or still there): it stays.
      cancel(known.dropTimer);
      known.dropTimer = 0;
      return key;
    }
    const entry = {
      file, key, run, state: "waiting", tries: 0, promise: null, result: null, finishedAt: 0,
      progress: null, listeners: new Set(), taken: false, dropped: false, heldUntil: 0, retryTimer: 0, dropTimer: 0,
    };
    if (!entriesOf(file)) (isText(file) ? byText : byFile).set(file, new Map());
    entriesOf(file).set(key, entry);
    waiting.add(entry);
    pump();
    return key;
  }

  // Deletes what a file no longer on the form uploaded.
  function dropNow(entry) {
    if (entry.taken || entry.dropped) return;
    entry.dropped = true;
    forget(entry);
    if (entry.state !== "done") return;
    remove(entry.result).then(() => ledger.drop(entry.result), () => {});
  }

  function drop(file, { key = "", afterMs = DROP_AFTER_MS } = {}) {
    const entries = entriesOf(file);
    if (!entries) return;
    for (const entry of [...entries.values()]) {
      if (key && entry.key !== key) continue;
      cancel(entry.dropTimer);
      entry.dropTimer = later(() => dropNow(entry), Math.max(afterMs, entry.heldUntil - now()));
    }
  }

  // A save that goes through its files one by one says so first: its form may
  // close long before the last one.
  function hold(files) {
    for (const file of files || []) {
      for (const entry of entriesOf(file)?.values() || []) {
        entry.heldUntil = now() + HOLD_MS;
      }
    }
  }

  // What a save calls: the early upload if there is one, else a new upload.
  async function uploadOnce(file, key, run, { onProgress } = {}) {
    const entry = entryOf(file, key);
    const fresh = entry && !entry.dropped && !(entry.state === "done" && now() - entry.finishedAt > TOO_OLD_MS);
    if (!fresh) return run(onProgress || (() => {}));
    entry.taken = true;
    if (onProgress) {
      entry.listeners.add(onProgress);
      if (entry.progress) onProgress(...entry.progress);
    }
    try {
      const result = await (entry.state === "waiting" ? launch(entry) : entry.promise);
      ledger.drop(result);
      return result;
    } catch {
      // The early one was lost on the way (a dropped connection, the app in
      // the background): this one is the save's own, with its own messages.
      return run(onProgress || (() => {}));
    } finally {
      forget(entry);
    }
  }

  return { start, drop, hold, uploadOnce, pump };
}
