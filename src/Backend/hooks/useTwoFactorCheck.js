import { useCallback, useEffect, useMemo, useState } from "react";

import { checkTwoFactorChallenge, savedTwoFactorAnswer } from "../services/twoFactorService";

// How long to wait for supabase-js when the saved sign-in could not answer.
const CHECK_WAIT_MS = 3000;
const RETRY_MS = 30_000;

/**
 * Whether the signed-in account may open: "checking", "required" (it owes its
 * authenticator code) or "open".
 *
 * The answer nearly always comes from the sign-in saved on the phone, at once.
 * Only without one is supabase-js asked, and a phone that cannot reach it opens
 * the cached app and asks again. From there the status can only go to
 * "required", and "required" ends only with a right code (`pass`). It used to
 * be able to go back: on a slow connection the check gave up, the dashboard
 * opened, the retry asked for the code, and the check gave up again at once.
 * The dashboard and the loading screen then replaced each other without end.
 */
export function useTwoFactorCheck(userId, { guest = false } = {}) {
  const needsCheck = Boolean(userId) && !guest;
  const saved = useMemo(() => (needsCheck ? savedTwoFactorAnswer(userId) : ""), [needsCheck, userId]);
  const [answer, setAnswer] = useState({ userId: "", status: "" });

  useEffect(() => {
    if (!needsCheck) return undefined;
    let active = true;
    let answered = false;
    let retry = 0;
    const settle = (status) => {
      if (active) setAnswer({ userId, status });
    };
    const ask = async () => {
      const result = await checkTwoFactorChallenge().catch(() => ({ checked: false }));
      if (!active || !result.checked) return false;
      if (answered) return true;
      answered = true;
      window.clearInterval(retry);
      window.removeEventListener("online", ask);
      settle(result.required ? "required" : "open");
      return true;
    };

    let giveUp = 0;
    if (!saved) {
      giveUp = window.setTimeout(() => settle("open"), CHECK_WAIT_MS);
      window.addEventListener("online", ask);
      retry = window.setInterval(ask, RETRY_MS);
      ask().then((known) => {
        window.clearTimeout(giveUp);
        if (!known) settle("open");
      });
    }

    return () => {
      active = false;
      window.clearTimeout(giveUp);
      window.clearInterval(retry);
      window.removeEventListener("online", ask);
      // Signing in again, even to the same account, is a new check.
      setAnswer({ userId: "", status: "" });
    };
  }, [needsCheck, saved, userId]);

  const pass = useCallback(() => setAnswer({ userId, status: "open" }), [userId]);
  const status = !needsCheck
    ? "open"
    : (answer.userId === userId && answer.status) || saved || "checking";

  return { status, pass };
}
