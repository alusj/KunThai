// Keeps the live connection (Supabase Realtime) awake while KunThai is open.
//
// The phone cuts the connection when KunThai is left. The library then retries
// less and less often, and coming back does not speed it up: on a Galaxy A06
// the socket was back after 2 s, but the badges and messages joined it again
// only 12 s after returning (2026-12-25). Everything sent in between waited.
//
// So on return, when the internet comes back, and when a phone notification
// arrives while KunThai is open:
//   1. a connection that looks open is tested, and replaced if nothing answers;
//   2. a closed one is opened now, not at the next retry;
//   3. every live line joins again at once;
//   4. LIVE_CONNECTION_RESTORED_EVENT tells the badges to read what they missed.
//
// The library's inner parts used here (rejoinTimer, _rejoin, reconnectTimer,
// pendingHeartbeatRef, _authPromise, accessTokenValue) are checked against the real library in
// liveConnection.test.js, so an update that changes them fails there.

export const LIVE_CONNECTION_RESTORED_EVENT = "kunthai-live-connection-restored";

const ANSWER_MS = 2500;
const POLL_MS = 60;
const CONNECT_LIMIT_MS = 15_000;
const JOIN_LIMIT_MS = 8000;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const lines = (client, ...states) => client.getChannels().filter((channel) => channel.joinedOnce && states.includes(channel.state));

// A connection the phone dropped without a word: its close event can take a
// minute to come, and must not then hit the new connection.
function dropSocket(client) {
  const socket = client.conn;
  if (socket) {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // Already gone.
    }
  }
  client.pendingHeartbeatRef = null;
  client._onConnClose?.({ code: 1000, reason: "no answer" });
}

// A line that is slow to join again must not lose itself. When an answer takes
// longer than the retry wait (5 s), the library's "leave a duplicate topic"
// step finds the line's own earlier attempt and closes the line for good; and
// a repeat sent while that attempt still waits goes out without a reference,
// so its answer is never recognised. channel() never makes two lines for one
// topic, so there is no duplicate to leave: the earlier attempt is dropped
// instead, and the repeat counts.
export function keepSlowLines(client) {
  if (typeof client?._leaveOpenTopic !== "function") return;
  client._leaveOpenTopic = (topic) => {
    client.getChannels().find((channel) => channel.topic === topic)?.joinPush?.destroy?.();
  };
}

// Every line joins with the person's sign-in. Right after KunThai starts, the
// first lines are asked for while the saved sign-in is still being read. The
// library sent those joins without it, and a line still joining when the
// sign-in arrived was never told: the instant message line was refused and
// had to try again, and the saved messages line stayed a stranger's, which
// hears no messages, until the sign-in was next renewed (up to an hour).
export function signJoins(client) {
  if (typeof client?.push !== "function") return;
  const push = client.push.bind(client);
  client.push = (data) => {
    if (data?.event !== "phx_join") {
      push(data);
      return;
    }
    // Read when it is really sent: a join can wait for the connection.
    const signed = {
      ...data,
      get payload() {
        return client.accessTokenValue ? { ...data.payload, access_token: client.accessTokenValue } : data.payload;
      },
    };
    const signingIn = client._authPromise;
    if (!signingIn) {
      push(signed);
      return;
    }
    const send = () => {
      // Closed or asked for again meanwhile: this one no longer counts.
      const line = client.getChannels().find((channel) => channel.topic === data.topic);
      if (line?.state === "joining" && line._joinRef() === data.join_ref) push(signed);
    };
    signingIn.then(send, send);
  };
}

export function createLiveConnectionKeeper(client, { onRestored = () => {}, isVisible = () => true, answerMs = ANSWER_MS } = {}) {
  let running = null;

  async function until(check, limitMs) {
    const end = Date.now() + limitMs;
    while (!check()) {
      if (Date.now() >= end || !isVisible()) return false;
      await wait(POLL_MS);
    }
    return true;
  }

  // false when an open connection no longer answers.
  async function answers() {
    if (!client.pendingHeartbeatRef) await client.sendHeartbeat();
    const asked = client.pendingHeartbeatRef;
    if (!asked) return client.isConnected();
    await until(() => client.pendingHeartbeatRef !== asked || !client.isConnected(), answerMs);
    return client.isConnected() && client.pendingHeartbeatRef !== asked;
  }

  async function run() {
    // Nothing is listening (signed out): there is no connection to keep.
    if (!client.getChannels().length) return "idle";
    if (client.isConnected() && (await answers()) && !lines(client, "errored").length) return "healthy";
    if (!isVisible()) return "hidden";

    if (client.isConnected() && client.pendingHeartbeatRef) dropSocket(client);
    if (!client.isConnected()) {
      client.reconnectTimer?.reset?.();
      client.connect();
      if (!(await until(() => client.isConnected(), CONNECT_LIMIT_MS))) return "unreachable";
    }
    lines(client, "errored").forEach((channel) => {
      channel.rejoinTimer?.reset?.();
      channel._rejoin?.();
    });
    await until(() => !lines(client, "errored", "joining").length, JOIN_LIMIT_MS);
    onRestored();
    return "restored";
  }

  return {
    // One at a time: a return, "online" and a push can come together.
    check() {
      if (!running) {
        running = run()
          .catch(() => "failed")
          .finally(() => { running = null; });
      }
      return running;
    },
  };
}

let keeper = null;

/** Called once with supabase.realtime (supabaseClient.js). */
export function startLiveConnectionKeeper(client) {
  if (keeper || !client || typeof window === "undefined" || typeof document === "undefined") return;
  const isVisible = () => document.visibilityState !== "hidden";
  keepSlowLines(client);
  signJoins(client);
  keeper = createLiveConnectionKeeper(client, {
    isVisible,
    onRestored: () => window.dispatchEvent(new CustomEvent(LIVE_CONNECTION_RESTORED_EVENT)),
  });
  document.addEventListener("visibilitychange", checkLiveConnection);
  window.addEventListener("online", checkLiveConnection);
}

/** Make sure live updates are flowing; safe to call at any time. */
export function checkLiveConnection() {
  if (!keeper || document.visibilityState === "hidden") return;
  keeper.check();
}
