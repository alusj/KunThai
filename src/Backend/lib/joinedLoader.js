// One read at a time, shared by everybody who asks for the same thing.
//
// A message in UrMall used to start the same read of the seller's badges up to
// nine times (three screens, several live changes); with six requests open at
// once, the message itself waited in line behind them (2026-12-25).
//
// Asking while nothing runs starts the read. Asking while it runs waits for
// one more read after it: the one under way may have started before the change
// the caller wants to see. Everybody who asks meanwhile shares that next read.
export function createJoinedLoader(load) {
  let running = null;
  let next = null;

  function start() {
    const current = Promise.resolve().then(load);
    running = current;
    const done = () => {
      if (running === current) running = null;
    };
    current.then(done, done);
    return current;
  }

  return function joinedLoad() {
    if (next) return next;
    if (!running) return start();
    const waitFor = running;
    next = waitFor.then(() => {}, () => {}).then(() => {
      next = null;
      return start();
    });
    return next;
  };
}
