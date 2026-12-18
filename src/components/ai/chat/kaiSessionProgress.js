// KAI — how far a guided session has got, for the panel header ("3 of 7
// details", "Part 2 of 4", "Ready to check") and its gold progress line.
//
// Each count follows the details the flow's own check card shows, read from
// the flow's answers. A detail the person's first sentence already gave
// ("… for 3 people now") counts as done straight away.

function result(details, ready) {
  const total = details.length;
  const done = ready ? total : details.filter(Boolean).length;
  return { done, total, ready, fraction: total ? done / total : 0 };
}

/** UrRide booking: destination, vehicle or operator, pickup, passengers or package, billing, when, contact, note, fare. */
export function tripProgress(data = {}, question = null) {
  const step = question?.step || "";
  const operator = data.kind === "operator";
  const byTime = operator && Number(data.fleet?.pricePerHour || 0) > 0;
  return result(
    [
      Boolean(data.dropoff || data.dropoffName),
      operator ? Boolean(data.fleet) : Boolean(data.fleetType),
      Boolean(data.pickup),
      data.mode === "delivery" ? Boolean(data.packageDescription) : Boolean(data.passengers),
      ...(byTime ? [Boolean(data.bookingMethod)] : []),
      Boolean(data.pickupTime),
      // The saved name and number are filled in before KAI asks to use them.
      Boolean(data.phone) && !["contact", "name", "phone"].includes(step),
      data.note !== undefined,
      ...(operator ? [] : [Number(data.offerAmount) > 0]),
    ],
    step === "summary",
  );
}

/** UrMall order: quantity, delivery or pickup, address or pickup note, contact, note. */
export function orderProgress(data = {}, question = null) {
  return result(
    [
      Boolean(data.quantity),
      Boolean(data.fulfillment),
      data.fulfillment === "pickup" ? Boolean(data.pickupNote) : Boolean(data.address),
      Boolean(data.contactDone),
      data.note !== undefined,
    ],
    question?.step === "summary",
  );
}

/** Service quote request: service (when the provider offers several), job, when, where, photos. */
export function quoteProgress(data = {}, question = null, provider = null) {
  const several = (provider?.categories || []).length > 1;
  return result(
    [
      ...(several ? [Boolean(data.category)] : []),
      Boolean(data.description),
      Boolean(data.preferredTime),
      Boolean(data.areaLabel),
      Boolean(data.photosAsked),
    ],
    question?.step === "summary",
  );
}

/** Form filling: the part (screen section) KAI is on, of all the parts. */
export function guideProgress(flow = {}) {
  const total = (flow.sectionOrder || []).length;
  const index = Math.max(0, Math.min(total - 1, Number(flow.sectionIndex) || 0));
  return { done: total ? index + 1 : 0, total, ready: false, fraction: total ? index / total : 0, parts: true };
}
