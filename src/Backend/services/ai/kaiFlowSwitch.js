// KAI — one guided flow at a time.
//
// The guided UrRide booking, the guided form filling and the guided UrMall
// order each run in the chat. Starting one clears the others (their questions
// and messages), the way "New chat" does. Each flow registers how it is
// cleared, so none of them has to import the others.

const flows = new Map();

/** `clear` wipes the flow completely, without a message. */
export function registerKaiFlow(name, clear) {
  if (typeof clear === "function") flows.set(name, clear);
}

/** Called by a flow as it starts: every other flow is cleared. */
export function enterKaiFlow(name) {
  flows.forEach((clear, other) => {
    if (other !== name) clear();
  });
}
