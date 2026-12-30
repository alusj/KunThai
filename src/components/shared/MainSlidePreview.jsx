import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { MainScreenSkeleton } from "./AppStartupSkeleton";
import UrRideOutline from "./UrRideOutline";
import { mountMainSnapshot } from "./mainScreenSnapshot";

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
