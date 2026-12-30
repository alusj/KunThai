import { useMemo, useState } from "react";

import { useExploreConnections } from "../../../../Backend/hooks/useExploreConnections";
import { useReturnRefresh } from "../../../../Backend/hooks/useReturnRefresh";
import ConnectionsSummary from "./components/ConnectionsSummary";
import ContactsIntro from "./contacts/ContactsIntro";
import Discover from "./discover/Discover";
import MyCircle from "./myCircle/MyCircle";

import { useLifecycleAudit } from "../../../../Backend/services/lifecycleAudit";
const CONNECTION_TAB_ORDER = ["mycircle", "followers", "discover"];

// `active`: the tab is the one in front (a neighbour may be built already).
export default function Connections({ active = true, currentUserId = "", onOpenContacts, onViewProfile, placeRef }) {
  useLifecycleAudit("section", "Connections");
  // Opens on Suggested: new accounts have no connections yet, and discovery
  // is where most visits start.
  const [tab, setTab] = useState(() => placeRef?.current?.userId === currentUserId ? (placeRef.current.tab || "discover") : "discover");
  const [slideDirection, setSlideDirection] = useState("forward");
  const circle = useExploreConnections("mycircle", currentUserId, placeRef);
  const followers = useExploreConnections("followers", currentUserId, placeRef);
  const discover = useExploreConnections("discover", currentUserId, placeRef);

  // Under the skeleton the lists are simply the new ones; without it (the
  // internet came back, or a slow answer) nobody on the screen moves.
  useReturnRefresh("Connections", ({ covered }) => {
    const keepPlace = () => !covered();
    return Promise.all([circle, followers, discover].map((list) => list.reload({ keepPlace })));
  });

  const counts = useMemo(
    () => ({
      circle: circle.totalCount ?? circle.items.length,
      followers: followers.totalCount ?? followers.items.length,
      discover: discover.totalCount ?? discover.items.length,
    }),
    [circle.items.length, circle.totalCount, discover.items.length, discover.totalCount, followers.items.length, followers.totalCount],
  );

  function switchConnectionTab(nextTab) {
    if (nextTab === tab) return;

    const currentIndex = CONNECTION_TAB_ORDER.indexOf(tab);
    const nextIndex = CONNECTION_TAB_ORDER.indexOf(nextTab);
    setSlideDirection(nextIndex >= currentIndex ? "forward" : "backward");
    if (placeRef) {
      const previous = placeRef.current?.userId === currentUserId ? placeRef.current : {};
      placeRef.current = { ...previous, userId: currentUserId, tab: nextTab };
    }
    setTab(nextTab);
  }

  function getChildTabClass(panelTab) {
    if (tab !== panelTab) return "hidden";
    return `block ${slideDirection === "backward" ? "kt-parent-tab-slide-backward" : "kt-parent-tab-slide-forward"}`;
  }

  return (
    <div className="w-full space-y-4 px-4 pt-4 sm:px-5 lg:px-8">
      <ContactsIntro active={active} currentUserId={currentUserId} />
      <ConnectionsSummary
        activeTab={tab}
        counts={counts}
        // Each tile keeps its skeleton until its own list has answered, so
        // no tile ever shows 0 before its real number.
        loading={{ mycircle: circle.loading, followers: followers.loading, discover: discover.loading }}
        onSelect={switchConnectionTab}
        slideDirection={slideDirection}
      />

      <div className={getChildTabClass("mycircle")} aria-hidden={tab !== "mycircle"}>
        <MyCircle connectionState={circle} onViewProfile={onViewProfile} />
      </div>
      <div className={getChildTabClass("followers")} aria-hidden={tab !== "followers"}>
        <MyCircle connectionState={followers} kind="followers" onViewProfile={onViewProfile} />
      </div>
      <div className={getChildTabClass("discover")} aria-hidden={tab !== "discover"}>
        <Discover connectionState={discover} currentUserId={currentUserId} onOpenContacts={onOpenContacts} onViewProfile={onViewProfile} />
      </div>
    </div>
  );
}
