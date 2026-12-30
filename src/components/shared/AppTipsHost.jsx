import { useCallback, useEffect, useState } from "react";

import DirectionCardHost from "./directionCards/DirectionCardHost";
import SlideHint from "./SlideHint";
import YourVoiceCard from "./yourVoiceCard/YourVoiceCard";
import { useYourVoiceCard } from "./yourVoiceCard/useYourVoiceCard";
import { mainScreenIsCalm, markSlideKnown, needsSlideHint } from "./newUserTips";

const CHECK_MS = 300;
// A main screen must stand still this long first, so the hint never cuts into
// the app opening or a screen change.
const CALM_CHECKS = 4;

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Everything KunThai points out by itself, one at a time: a new account first
// sees that the screens slide. The second time the app is opened everyone is
// shown the Your Voice card. Then the tips on the buttons (direction cards).
export default function AppTipsHost({ userId, createdAt = "", mainScreenInFront = false }) {
  // "" (nothing to show), "waiting" or "open".
  const [slideHint, setSlideHint] = useState("");

  useEffect(() => {
    const touch = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    setSlideHint(needsSlideHint({ storage: browserStorage(), userId, createdAt, touch }) ? "waiting" : "");
  }, [createdAt, userId]);

  useEffect(() => {
    if (slideHint !== "waiting" || !mainScreenInFront) return undefined;
    let calm = 0;
    const timer = window.setInterval(() => {
      calm = mainScreenIsCalm() ? calm + 1 : 0;
      if (calm < CALM_CHECKS) return;
      // Slid by themselves while this waited: nothing left to show.
      const touch = true;
      setSlideHint(needsSlideHint({ storage: browserStorage(), userId, createdAt, touch }) ? "open" : "");
    }, CHECK_MS);
    return () => window.clearInterval(timer);
  }, [createdAt, mainScreenInFront, slideHint, userId]);

  const slideHintFirst = slideHint === "open" || (slideHint === "waiting" && mainScreenInFront);
  const voiceCard = useYourVoiceCard({ userId, ready: mainScreenInFront && !slideHintFirst });

  const closeSlideHint = useCallback(() => {
    markSlideKnown(browserStorage(), userId);
    setSlideHint("");
  }, [userId]);

  return (
    <>
      <DirectionCardHost userId={userId} hold={slideHintFirst || voiceCard.open || (voiceCard.waiting && mainScreenInFront)} />
      {slideHint === "open" ? <SlideHint onDone={closeSlideHint} /> : null}
      {voiceCard.open ? <YourVoiceCard onDone={voiceCard.done} /> : null}
    </>
  );
}
