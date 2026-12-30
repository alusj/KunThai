import { MainScreenSkeleton } from "./AppStartupSkeleton";
import UrRideOutline from "./UrRideOutline";

// The skeleton over the main screen in front while it gets everything new:
// KunThai opened again after a few minutes (returnRefresh.js). It lies under
// the bottom tabs, which keep working, and fades once the content is in.
export default function ReturnRefreshCover({ surface, leaving = false }) {
  let outline;
  if (surface === "transport") outline = <UrRideOutline />;
  else if (surface === "marketplace") outline = <MainScreenSkeleton page="marketplace" />;
  else outline = <MainScreenSkeleton page="explore" exploreTab={surface} />;

  return (
    <div
      className="kt-return-cover"
      data-return-skeleton={surface}
      data-leaving={leaving || undefined}
      aria-busy="true"
    >
      {outline}
    </div>
  );
}
