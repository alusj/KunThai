import { useEffect, useRef } from "react";
import { Capacitor } from "@capacitor/core";

import { DIRECTION_SEEN_EVENT, HIDE_ALL_DIRECTIONS } from "./directionCards/directionCardModel";
import { YOUR_VOICE_TIP, mainScreenIsCalm, needsYourVoiceIntro } from "./newUserTips";

const CHECK_MS = 1000;
// Time in the app before the button introduces itself, and how long nothing
// else may have been on the screen just before it does.
const USE_BEFORE_MS = 40_000;
const CALM_CHECKS = 3;

function isNativeApp() {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// New accounts meet the Your Voice button once without taking a screenshot:
// `onIntroduce` brings it up (its direction card explains it), `onSeen` is
// told once that card was read.
export function useYourVoiceIntro({ userId, createdAt, onIntroduce, onSeen }) {
  const latestRef = useRef({});
  latestRef.current = { onIntroduce, onSeen };

  useEffect(() => {
    const ask = () => needsYourVoiceIntro({ storage: browserStorage(), userId, createdAt, screenshots: isNativeApp() });
    if (!ask()) return undefined;
    let used = 0;
    let calm = 0;
    let introduced = false;
    const timer = window.setInterval(() => {
      if (introduced || document.hidden) return;
      used += CHECK_MS;
      calm = mainScreenIsCalm() ? calm + 1 : 0;
      if (used < USE_BEFORE_MS || calm < CALM_CHECKS) return;
      introduced = true;
      window.clearInterval(timer);
      if (ask()) latestRef.current.onIntroduce();
    }, CHECK_MS);
    const onSeen = (event) => {
      const ids = event.detail?.ids || [];
      if (ids.includes(YOUR_VOICE_TIP) || ids.includes(HIDE_ALL_DIRECTIONS)) latestRef.current.onSeen();
    };
    window.addEventListener(DIRECTION_SEEN_EVENT, onSeen);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(DIRECTION_SEEN_EVENT, onSeen);
    };
  }, [createdAt, userId]);
}
