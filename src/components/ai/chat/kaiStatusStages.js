// KAI — where an order, ride or quote request has got to, as a short line of
// stages for the status cards. `current` is the stage it is at; `finished`
// when the last stage is done; `stopped` when it was cancelled or declined
// (no line is drawn then, only the status).

const ORDER = ["stageOrdered", "stageShipped", "stageDelivered"];
const RIDE = ["stageRequested", "stageDriverComing", "stageOnTrip", "stageArrived"];
const DELIVERY = ["stageRequested", "stageRiderComing", "stageOnTheWay", "stageDelivered"];
const QUOTE = ["stageSent", "stagePriceIn", "stageBooked"];

const ORDER_AT = { pending: 0, shipped: 1, completed: 2 };
const TRIP_AT = {
  requested: 0,
  pending_confirmation: 0,
  waiting_operator: 0,
  accepted: 1,
  arrived: 1,
  start_requested: 2,
  in_progress: 2,
  paused: 2,
  completed: 3,
};
const QUOTE_AT = { requested: 0, quoted: 1, confirmed: 2, done: 2 };

function line(stages, at, status, { finishedWhen, stoppedWhen }) {
  if (stoppedWhen.includes(status)) return { stages, current: -1, finished: false, stopped: true };
  return { stages, current: at[status] ?? 0, finished: finishedWhen.includes(status), stopped: false };
}

export function orderStages(status) {
  return line(ORDER, ORDER_AT, status, { finishedWhen: ["completed"], stoppedWhen: ["cancelled"] });
}

export function tripStages(trip) {
  const stages = trip?.tripType === "delivery" ? DELIVERY : RIDE;
  return line(stages, TRIP_AT, trip?.rawStatus, { finishedWhen: ["completed"], stoppedWhen: ["cancelled"] });
}

export function quoteStages(status) {
  return line(QUOTE, QUOTE_AT, status, { finishedWhen: ["done"], stoppedWhen: ["cancelled", "declined"] });
}

/** How one stage is drawn: "done" (gold), "current" (gold ring) or "next" (hollow). */
export function stageState(progress, index) {
  if (progress.finished || index < progress.current) return "done";
  return index === progress.current ? "current" : "next";
}
