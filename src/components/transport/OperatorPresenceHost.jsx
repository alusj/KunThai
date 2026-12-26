import { useEffect } from "react";

import { presenceResumeAction } from "../services/operatorLocationPolicy";
import {
  isOperatorLiveLocationRunning,
  operatorLocationPreviouslyGranted,
  startOperatorLiveLocation,
  stopOperatorLiveLocation,
} from "../services/operatorLiveLocationService";
import { applyDueOnlineHours, ONLINE_HOURS_SWITCHED_EVENT } from "../services/operatorOnlineHoursService";
import OperatorBackgroundLocationSheet from "./OperatorBackgroundLocationSheet";

const HOURS_CHECK_MS = 15_000;
// After asking the server, leave it alone a while (no connection, or an end
// that waits for a trip to finish).
const HOURS_REST_MS = 45_000;

// A solo operator who is online keeps sharing their position while KunThai is
// open on any screen (and, in the native app, with the phone locked), so
// passengers see how far away they are ("1.2 km away") and the Area View
// marker stays fresh. The operator dashboard starts and stops it with the
// Active switch; this host only resumes it when the app opens (or returns to
// the foreground) with the operator already online, and only if location was
// allowed before, so it never prompts. It also acts on the operator's automatic
// hours at the minute they start or end (the server's own timer does it when
// KunThai is closed), and hosts the native "stay visible with your phone
// locked" explanation sheet.
export default function OperatorPresenceHost({ userId = "" }) {
  useEffect(() => {
    if (!userId) {
      stopOperatorLiveLocation();
      return undefined;
    }

    let alive = true;

    async function resume() {
      if (!alive || isOperatorLiveLocationRunning() || !operatorLocationPreviouslyGranted()) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const { getOperatorAccount } = await import("../services/transportOperatorAccountService");
        const account = await getOperatorAccount();
        if (!alive) return;
        const action = presenceResumeAction({
          running: isOperatorLiveLocationRunning(),
          previouslyGranted: operatorLocationPreviouslyGranted(),
          account,
        });
        if (action !== "start") return;
        await startOperatorLiveLocation({
          displayName: account.form?.name || "KunThai operator",
          fleetType: (account.activeStatus !== "active" && account.companyActive ? account.companyFleetType : account.form?.fleetType) || "",
          serviceCategory: (account.activeStatus !== "active" && account.companyActive ? account.companyServiceCategory : account.form?.category) || "",
        });
      } catch {
        // Best-effort: without it the fleet stays bookable, just without a distance.
      }
    }

    let askingHours = false;
    let restUntil = 0;
    async function followHours() {
      if (!alive || askingHours || Date.now() < restUntil || navigator.onLine === false) return;
      askingHours = true;
      try {
        if (!(await applyDueOnlineHours())) return;
        restUntil = Date.now() + HOURS_REST_MS;
        if (!alive) return;
        // The hours ended: nobody's position is shared after them.
        const { getOperatorAccount } = await import("../services/transportOperatorAccountService");
        const account = await getOperatorAccount();
        if (!alive) return;
        if (account?.activeStatus === "active" || account?.companyActive) resume();
        else stopOperatorLiveLocation();
      } catch {
        restUntil = Date.now() + HOURS_REST_MS;
      } finally {
        askingHours = false;
      }
    }

    const timer = window.setTimeout(resume, 4000);
    const hoursTimer = window.setInterval(followHours, HOURS_CHECK_MS);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      resume();
      followHours();
    };
    // Went online by accepting a request: share the position right away.
    const onSwitched = (event) => {
      if (event.detail?.fleets?.some((fleet) => fleet.active)) resume();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(ONLINE_HOURS_SWITCHED_EVENT, onSwitched);
    window.addEventListener("online", followHours);

    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.clearInterval(hoursTimer);
      window.removeEventListener("online", followHours);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(ONLINE_HOURS_SWITCHED_EVENT, onSwitched);
      // Signing out (or switching account) stops sharing the old account's
      // position, including the native background watcher.
      stopOperatorLiveLocation();
    };
  }, [userId]);

  return <OperatorBackgroundLocationSheet />;
}
