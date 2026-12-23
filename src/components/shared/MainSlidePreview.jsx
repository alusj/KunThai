import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Truck } from "lucide-react";

import { MainScreenSkeleton } from "./AppStartupSkeleton";
import PremiumHeader from "./PremiumHeader";
import { mountMainSnapshot } from "./mainScreenSnapshot";

// UrRide's outline, for a finger slide to it before it was opened. Only here:
// at the app's start UrRide still waits for its real screen.
function UrRideOutline() {
  const block = "kt-startup-shimmer";
  return (
    <>
      <PremiumHeader
        accent="emerald"
        centerIcon={Truck}
        title="UrRide"
        left={<div className={`kt-premium-icon-button kt-premium-icon-button-square rounded-2xl border-slate-200 bg-slate-200/70 ${block}`} />}
        right={[0, 1].map((item) => (
          <div key={item} className={`kt-premium-icon-button kt-premium-icon-button-square rounded-2xl border-slate-200 bg-slate-200/70 ${block}`} />
        ))}
      />
      <div className="grid grid-cols-2 gap-3 px-3 pt-5 sm:gap-5">
        {[0, 1, 2, 3, 4, 5].map((item) => <div key={item} className={`h-32 rounded-[24px] ${block}`} />)}
      </div>
      <div className="space-y-3 px-3 pt-6">
        <div className={`h-5 w-40 rounded-full ${block}`} />
        <div className={`h-28 w-full rounded-[24px] ${block}`} />
        <div className={`h-28 w-full rounded-[24px] ${block}`} />
      </div>
    </>
  );
}

// The neighbouring main screen as a finger slides it in: the copy taken when
// it was last left (mainScreenSnapshot.js), or its outline the first time.
// Drawn beside the current screen and moved by useMainScreenSlide; empty and
// hidden the rest of the time.
const MainSlidePreview = forwardRef(function MainSlidePreview({ marketplaceSub = "" }, ref) {
  const outerRef = useRef(null);
  const hostRef = useRef(null);
  const [outline, setOutline] = useState("");

  useImperativeHandle(ref, () => ({
    get node() {
      return outerRef.current;
    },
    show(page, snapshot) {
      // In place before this frame is drawn: the slide starts with it there.
      flushSync(() => setOutline(snapshot ? "" : page));
      if (snapshot) mountMainSnapshot(hostRef.current, snapshot);
    },
    clear() {
      hostRef.current?.replaceChildren();
      setOutline("");
    },
  }), []);

  return (
    <div ref={outerRef} className="kt-main-slide-preview" aria-hidden="true" inert="true">
      <div ref={hostRef} className="kt-main-slide-copy" />
      {outline ? (
        <div className="absolute inset-0 overflow-hidden" data-slide-outline={outline}>
          {outline === "transport" ? <UrRideOutline /> : <MainScreenSkeleton page={outline} marketplaceSub={marketplaceSub} />}
        </div>
      ) : null}
    </div>
  );
});

export default MainSlidePreview;
