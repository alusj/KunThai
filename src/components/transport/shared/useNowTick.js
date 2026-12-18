import { useEffect, useState } from "react";

// The current time, refreshed every `intervalMs` while mounted: lets screens
// move a trip booked for later from "upcoming" to "busy" as pickup nears.
export default function useNowTick(intervalMs = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
