// Identical database reads sent at the same moment share one request.
//
// The notification bell and the UrMall/UrRide badges both reload when the same
// live event arrives, and both read the same things (the UrRide operator and
// company accounts, buyer orders and messages, notifications). Each used to
// send its own copy of every read. While a read is still on its way, an
// identical one now waits for it and gets its own copy of the same answer.
//
// Only reads in flight are shared: nothing is kept once the answer arrives, so
// a read sent after a change always goes to the server and sees the change.
// Only database reads (GET/HEAD to /rest/v1/) without an abort signal are
// shared; writes, RPCs, sign-in, files and live updates go straight through.

function requestUrl(input) {
  return typeof input === "string" ? input : input?.url || String(input || "");
}

function requestMethod(input, init) {
  return String(init?.method || input?.method || "GET").toUpperCase();
}

function headerEntries(input, init) {
  const headers = init?.headers || input?.headers;
  if (!headers) return [];
  if (typeof headers.forEach === "function" && !Array.isArray(headers)) {
    const entries = [];
    headers.forEach((value, key) => entries.push([String(key).toLowerCase(), String(value)]));
    return entries;
  }
  const list = Array.isArray(headers) ? headers : Object.entries(headers);
  return list.map(([key, value]) => [String(key).toLowerCase(), String(value)]);
}

export function sharedReadKey(input, init = {}) {
  const method = requestMethod(input, init);
  if (method !== "GET" && method !== "HEAD") return "";
  const url = requestUrl(input);
  if (!/\/rest\/v1\//.test(url)) return "";
  if (init?.signal || input?.signal) return "";
  if (init?.body) return "";
  // Every header that can change the answer (who is asking, counts, ranges,
  // schema) is part of the key, so two different reads never share.
  const headers = headerEntries(input, init).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${method} ${url} ${JSON.stringify(headers)}`;
}

export function createSharedReads(baseFetch) {
  const inFlight = new Map();

  function sharedFetch(input, init = {}) {
    const key = sharedReadKey(input, init);
    if (!key) return baseFetch(input, init);

    let pending = inFlight.get(key);
    if (!pending) {
      pending = Promise.resolve()
        .then(() => baseFetch(input, init))
        .finally(() => {
          if (inFlight.get(key) === pending) inFlight.delete(key);
        });
      inFlight.set(key, pending);
    }
    // Each caller reads its own copy; the shared answer itself is never read.
    return pending.then((response) => (typeof response?.clone === "function" ? response.clone() : response));
  }

  sharedFetch.inFlightCount = () => inFlight.size;
  return sharedFetch;
}
