import { useEffect, useRef } from "react";

import { onReturnRefresh } from "../services/returnRefresh";

// How this list gets everything new when the person is back after a few
// minutes (returnRefresh.js). `refresh` returns a promise that settles once
// the new content is in.
export function useReturnRefresh(surface, refresh) {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!surface) return undefined;
    return onReturnRefresh(surface, (context) => refreshRef.current?.(context));
  }, [surface]);
}
