// What waits for staff on the People & services page: the admin menu badge,
// the page's tabs and the dashboard row all read these. Reloads after every
// decision made on that page.
import { useCallback, useEffect, useState } from "react";

import {
  adminFetchPeopleCounts,
  PEOPLE_ADMIN_CHANGED_EVENT,
} from "../../Backend/services/marketplace/peopleMarketService";

export const EMPTY_PEOPLE_COUNTS = Object.freeze({ providersWaiting: 0, reportedListings: 0, liveProviders: 0, liveListings: 0 });

export function peopleWaitingCount(counts = EMPTY_PEOPLE_COUNTS) {
  return (counts.providersWaiting || 0) + (counts.reportedListings || 0);
}

export function usePeopleServicesCounts(enabled) {
  const [counts, setCounts] = useState(EMPTY_PEOPLE_COUNTS);

  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      setCounts(await adminFetchPeopleCounts());
    } catch {
      // The badge and tiles keep their last numbers; the page shows its own error.
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    reload();
    window.addEventListener(PEOPLE_ADMIN_CHANGED_EVENT, reload);
    return () => window.removeEventListener(PEOPLE_ADMIN_CHANGED_EVENT, reload);
  }, [enabled, reload]);

  return { counts: enabled ? counts : EMPTY_PEOPLE_COUNTS, reload };
}
