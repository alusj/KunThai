import { useEffect, useState } from "react";

import {
  getCachedIdentity,
  requestIdentities,
  subscribeIdentities,
} from "../services/explore/verifiedIdentityService";
import { isVerifiableUserId } from "../services/explore/verifiedIdentityModel";

// The verified identity for one user id: an object, null (not verified) or
// undefined (not loaded yet). Headers on the same screen share one request.
export default function useVerifiedIdentity(userId) {
  const id = isVerifiableUserId(userId) ? userId : "";
  const [identity, setIdentity] = useState(() => (id ? getCachedIdentity(id) : null));

  useEffect(() => {
    if (!id) {
      setIdentity(null);
      return undefined;
    }
    setIdentity(getCachedIdentity(id));
    const unsubscribe = subscribeIdentities((ids) => {
      if (ids.includes(id)) setIdentity(getCachedIdentity(id));
    });
    requestIdentities([id]);
    return unsubscribe;
  }, [id]);

  return identity;
}
