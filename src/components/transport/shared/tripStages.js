// The stages of a trip as people see them. A ride and a delivery do not have
// the same ones: nobody boards a parcel, it is collected and handed over
// against a code.
//
// `pending`: the stage a tapped button is taking the trip to. It shows at once,
// before the server has answered.

export const RIDE_STAGES = [
  { key: "requested", labelKey: "urride.activeTrips.stepRequested" },
  { key: "accepted", labelKey: "urride.activeTrips.stepAccepted" },
  { key: "arrived", labelKey: "urride.activeTrips.stepArrived" },
  { key: "in_progress", labelKey: "urride.activeTrips.stepOnTrip" },
  { key: "completed", labelKey: "urride.activeTrips.stepDone" },
];

export const DELIVERY_STAGES = [
  { key: "requested", labelKey: "urrideParcel.stepRequested" },
  { key: "accepted", labelKey: "urrideParcel.stepAccepted" },
  { key: "in_progress", labelKey: "urrideParcel.stepCollected", code: true },
  { key: "completed", labelKey: "urrideParcel.stepDelivered", code: true },
];

export function tripStages(kind) {
  return kind === "delivery" ? DELIVERY_STAGES : RIDE_STAGES;
}

const RIDE_INDEX = {
  requested: 0, waiting_operator: 0, pending_confirmation: 0,
  accepted: 1, on_the_way: 1, arrived: 2, start_requested: 2, in_progress: 3, paused: 3, completed: 4,
};
const DELIVERY_INDEX = {
  requested: 0, waiting_operator: 0, pending_confirmation: 0,
  accepted: 1, on_the_way: 1, arrived: 1, start_requested: 1,
  in_progress: 2, paused: 2, parcel_collected: 2, completed: 3, parcel_delivered: 3,
};

/** Position of a status (or of the step being saved) on the line; -1 when it has none (cancelled). */
export function stageIndex(status, kind) {
  const index = (kind === "delivery" ? DELIVERY_INDEX : RIDE_INDEX)[String(status || "")];
  return index === undefined ? -1 : index;
}

/**
 * [{ key, labelKey, code, state }] with state "done" | "now" | "saving" | "next".
 * `pending` is the status a tapped button asks for.
 */
export function stageStates(status, kind, pending = "") {
  const reached = stageIndex(status, kind);
  const target = pending ? stageIndex(pending, kind) : -1;
  const stages = tripStages(kind);
  return stages.map((stage, index) => {
    let state = "next";
    if (target > reached) {
      if (index < target) state = "done";
      else if (index === target) state = "saving";
    } else if (index < reached || (index === reached && index === stages.length - 1)) state = "done";
    else if (index === reached) state = "now";
    return { ...stage, state };
  });
}

// What a saved step changes on the trip, so the screen moves on with the
// server's answer and does not wait for the whole list to load again.
export function tripPatchForStep(step, now = new Date().toISOString()) {
  switch (step) {
    case "on_the_way": return { operator_on_way_at: now };
    case "start_requested": return { status: "start_requested", start_requested_at: now };
    case "parcel_collected": return { status: "in_progress", started_at: now, paused_at: null };
    case "parcel_delivered": return { status: "completed", completed_at: now };
    default: return { status: step };
  }
}

const RANK = { requested: 0, waiting_operator: 0, pending_confirmation: 0, accepted: 1, arrived: 2, start_requested: 3, in_progress: 4, paused: 4, completed: 6, cancelled: 6, taken: 6, withdrawn: 6, expired: 6 };

/**
 * A list read from the server just before a step was saved can arrive after
 * it: that older copy never takes the trip back a step.
 * `saved`: Map of trip id → { row, at }. Rows older than `keepMs` are let go.
 */
export function withSavedSteps(rows, saved, now = Date.now(), keepMs = 8000) {
  if (!saved?.size) return rows;
  return rows.reduce((list, row) => {
    const step = saved.get(String(row.id));
    if (!step || now - step.at > keepMs) return [...list, row];
    const older = (RANK[row.status] ?? 0) < (RANK[step.row.status] ?? 0)
      || (step.row.operator_on_way_at && !row.operator_on_way_at);
    if (!older) return [...list, row];
    // Finished or declined: it has left this list.
    if ((RANK[step.row.status] ?? 0) >= 6) return list;
    return [...list, { ...row, ...step.row }];
  }, []);
}
