import { useState } from "react";

import { useExploreFollows } from "../../../../../Backend/hooks/useExploreFollows";
import { isIdentityFollowed } from "../../../../../Backend/services/explore/followState";
import { showToast } from "../../../../../Backend/services/toastService";

const target = (person) => ({ identityType: "profile", identityId: person.userId });

// Connect for the people found among the contacts.
export function useConnectContact(currentUserId) {
  const { followedUsers, toggleFollow } = useExploreFollows(currentUserId);
  const [connecting, setConnecting] = useState(() => new Set());

  async function connect(person) {
    if (connecting.has(person.userId)) return;
    setConnecting((current) => new Set(current).add(person.userId));
    try {
      if (await toggleFollow(target(person))) showToast("You're now connected", "success");
    } finally {
      setConnecting((current) => {
        const next = new Set(current);
        next.delete(person.userId);
        return next;
      });
    }
  }

  return {
    connect,
    isConnected: (person) => isIdentityFollowed(followedUsers, target(person)),
    isConnecting: (person) => connecting.has(person.userId),
  };
}
