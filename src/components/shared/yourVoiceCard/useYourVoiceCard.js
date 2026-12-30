import { useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

import { mainScreenIsCalm } from "../newUserTips";
import { countOpening, markYourVoiceCardRead } from "./yourVoiceCardModel";

const CHECK_MS = 300;
// A main screen must stand still this long first, so the card never cuts into
// the app opening, a screen change or something being read.
const CALM_CHECKS = 8;

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// Only the iPhone and Android apps notice a screenshot, so only they may
// promise the button. (Tests set window.__ktScreenshots.)
function noticesScreenshots() {
  try {
    return Capacitor.isNativePlatform() || Boolean(import.meta.env.DEV && window.__ktScreenshots);
  } catch {
    return false;
  }
}

function somethingIsPlaying() {
  return Array.from(document.querySelectorAll("video, audio")).some((media) => !media.paused && !media.muted);
}

// On the road: a ride or parcel of their own is running, or they are an
// operator on duty. Asked once, when the card is about to come up.
async function isOnTheRoad() {
  const [{ isOperatorLiveLocationRunning }, { fetchActiveTripCount }] = await Promise.all([
    import("../../services/operatorLiveLocationService"),
    import("../../services/passengerTransportService"),
  ]);
  return isOperatorLiveLocationRunning() || (await fetchActiveTripCount()) > 0;
}

// `ready`: a main screen is in front and no other hint goes first.
export function useYourVoiceCard({ userId, ready }) {
  // "" (not in this opening), "waiting" or "open".
  const [state, setState] = useState("");

  useEffect(() => {
    setState(noticesScreenshots() && countOpening(browserStorage(), userId) ? "waiting" : "");
  }, [userId]);

  useEffect(() => {
    if (state !== "waiting" || !ready) return undefined;
    let alive = true;
    let asking = false;
    let calm = 0;
    const isCalm = () => mainScreenIsCalm() && !somethingIsPlaying();
    const timer = window.setInterval(async () => {
      if (asking) return;
      calm = isCalm() ? calm + 1 : 0;
      if (calm < CALM_CHECKS) return;
      asking = true;
      // On the road, or no answer: not now. It comes the next time KunThai is
      // opened.
      const busy = await isOnTheRoad().catch(() => true);
      if (!alive) return;
      asking = false;
      calm = 0;
      if (busy) setState("");
      else if (isCalm()) setState("open");
    }, CHECK_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [ready, state]);

  const done = useCallback(() => {
    markYourVoiceCardRead(browserStorage(), userId);
    setState("");
  }, [userId]);

  return { open: state === "open", waiting: state === "waiting", done };
}
