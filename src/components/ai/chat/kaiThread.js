// KAI — a guided session read as a route of stops.
//
// Each message KAI says starts a stop; the person's answers after it belong to
// that stop. What the person typed before KAI's first message (the sentence
// that started the session) stays a message of its own.

/** { lead: the person's opening messages, stops: [{ entry, answers }] } */
export function groupStops(transcript = []) {
  const lead = [];
  const stops = [];
  transcript.forEach((entry) => {
    if (entry.from === "user") {
      if (stops.length) stops[stops.length - 1].answers.push(entry);
      else lead.push(entry);
    } else {
      stops.push({ entry, answers: [] });
    }
  });
  return { lead, stops };
}

/**
 * done: answered. current: the question KAI is waiting on now. note: something
 * KAI said that needed no answer (a found place, a hand-off, a caution).
 */
export function stopStatus(stop, index, count, waiting) {
  if (stop.answers.length) return "done";
  if (waiting && index === count - 1) return "current";
  return "note";
}

/** Stops with their status, ready to draw. */
export function threadStops(transcript, waiting) {
  const { lead, stops } = groupStops(transcript);
  return {
    lead,
    stops: stops.map((stop, index) => ({ ...stop, status: stopStatus(stop, index, stops.length, waiting) })),
  };
}

/** Class names for an answer row, for flows that draw their own (a file picker). */
export function kaiChoiceClass(primary) {
  return `kai-choice ${primary ? "kai-choice-primary" : ""} flex w-full min-h-[52px] cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left transition`;
}
