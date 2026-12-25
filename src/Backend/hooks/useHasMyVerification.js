import { useEffect, useState } from "react";

import { hasVerificationRecord } from "../services/explore/exploreVerificationModel";
import { MY_VERIFICATION_CHANGED_EVENT, readCachedMyVerification } from "../services/explore/myVerificationCache";

// Whether one's own account has anything on the Verification screen (an
// application, a badge), from the copy on the phone. Follows every fresh load.
export function useHasMyVerification(enabled = true) {
  const [has, setHas] = useState(() => enabled && hasVerificationRecord(readCachedMyVerification()));

  useEffect(() => {
    if (!enabled) return undefined;
    setHas(hasVerificationRecord(readCachedMyVerification()));
    function onChanged(event) { if (event.detail) setHas(hasVerificationRecord(event.detail)); }
    window.addEventListener(MY_VERIFICATION_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(MY_VERIFICATION_CHANGED_EVENT, onChanged);
  }, [enabled]);

  return enabled && has;
}
