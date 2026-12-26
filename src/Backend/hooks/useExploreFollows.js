import { useEffect, useRef, useState } from "react";
import { shortErrorToast } from "../services/friendlyErrorService";

import {
  SPACE_IDENTITY_TYPE,
  createExploreNotification,
  fetchExploreFollowing,
  fetchExploreSpace,
  normalizeIdentityTarget,
  syncExploreFollow,
} from "../services/exploreService";
import { isIdentityFollowed, withFollow } from "../services/explore/followState";
import { guardGuestAction, isGuestMode } from "../services/guestModeService";
import { haptics } from "../services/feedbackService";
import { showToast } from "../services/toastService";

const FOLLOW_STORAGE_KEY = "explore-followed-users";
export const EXPLORE_FOLLOW_CHANGED_EVENT = "explore-follow-changed";

function readStoredFollows() {
  try {
    const value = JSON.parse(localStorage.getItem(FOLLOW_STORAGE_KEY) || "[]");
    return new Set(Array.isArray(value) ? value : []);
  } catch {
    return new Set();
  }
}

function writeStoredFollows(value) {
  try {
    localStorage.setItem(FOLLOW_STORAGE_KEY, JSON.stringify(Array.from(value)));
  } catch {
    // A full or disabled local cache must not prevent syncing the connection.
  }
}

export function useExploreFollows(currentUserId) {
  const [followedUsers, setFollowedUsers] = useState(() => (isGuestMode() ? new Set() : readStoredFollows()));

  // Connections changed since the list was last asked for: an answer that was
  // already on its way must not undo a tap.
  const changesRef = useRef(new Map());

  // A connection made on another screen (a profile, a post) shows here too.
  useEffect(() => {
    function handleFollowChanged(event) {
      const { identityKey, active } = event.detail || {};
      if (!identityKey) return;
      changesRef.current.set(identityKey, Boolean(active));
      setFollowedUsers((current) => (
        isIdentityFollowed(current, identityKey) === Boolean(active) ? current : withFollow(current, identityKey, active)
      ));
    }
    window.addEventListener(EXPLORE_FOLLOW_CHANGED_EVENT, handleFollowChanged);
    return () => window.removeEventListener(EXPLORE_FOLLOW_CHANGED_EVENT, handleFollowChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    changesRef.current = new Map();

    if (isGuestMode()) {
      setFollowedUsers(new Set());
      return () => {
        cancelled = true;
      };
    }

    fetchExploreFollowing()
      .then((items) => {
        if (cancelled) {
          return;
        }

        let next = new Set(items);
        changesRef.current.forEach((active, key) => {
          next = withFollow(next, key, active);
        });
        setFollowedUsers(next);
        writeStoredFollows(next);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentUserId]);

  async function toggleFollow(targetIdentity) {
    const target = normalizeIdentityTarget(targetIdentity || "");

    if (!target.id || (target.type !== SPACE_IDENTITY_TYPE && target.id === currentUserId)) {
      return false;
    }
    if (guardGuestAction("follow", "profile")) {
      return false;
    }

    haptics.medium("explore");
    // Decide the new state from the state this tap saw. Computing it inside a
    // setState updater left it unset until React ran the updater, so the
    // server could receive the wrong direction.
    const previous = new Set(followedUsers);
    const nextActive = !isIdentityFollowed(previous, target);
    const next = withFollow(previous, target, nextActive);
    changesRef.current.set(target.key, nextActive);
    setFollowedUsers(next);
    writeStoredFollows(next);

    try {
      await syncExploreFollow(target, nextActive);
      if (nextActive) {
        if (target.type === SPACE_IDENTITY_TYPE) {
          fetchExploreSpace(target.id)
            .then((space) => {
              if (!space?.ownerUserId) return null;
              return createExploreNotification({
                user_id: space.ownerUserId,
                type: "connect",
                media_type: "Space",
                post_preview: `New connection for ${space.displayName || "your Space"}`,
                recipient_space_id: target.id,
              });
            })
            .catch(() => {});
        } else {
          createExploreNotification({
            user_id: target.id,
            type: "connect",
            media_type: "profile",
            post_preview: "New connection",
          }).catch(() => {});
        }
      }
    } catch (error) {
      // Only this connection goes back; others tapped meanwhile stay.
      changesRef.current.set(target.key, !nextActive);
      setFollowedUsers((current) => withFollow(current, target, !nextActive));
      writeStoredFollows(withFollow(readStoredFollows(), target, !nextActive));
      showToast(shortErrorToast(error, "Connection not updated"), "error");
      return !nextActive;
    }
    window.dispatchEvent(new CustomEvent(EXPLORE_FOLLOW_CHANGED_EVENT, {
      detail: {
        userId: target.type === SPACE_IDENTITY_TYPE ? "" : target.id,
        identityKey: target.key,
        identityType: target.type,
        identityId: target.id,
        active: nextActive,
      },
    }));
    return nextActive;
  }

  return { followedUsers, toggleFollow };
}
