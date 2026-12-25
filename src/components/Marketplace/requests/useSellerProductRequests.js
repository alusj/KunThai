// A shop's open product requests, kept fresh, its two answers, and taking one
// off the list.
import { useCallback, useEffect, useRef, useState } from "react";

import {
  PRODUCT_REQUESTS_CHANGED_EVENT,
  answerProductRequest,
  fetchBusinessProductRequests,
  removeProductRequest,
} from "../../../Backend/services/marketplace/productRequestService";
import { PRODUCT_REQUEST_NOTICE_TYPE } from "../../../Backend/services/marketplace/productRequestNotice.js";
import { keepRequestPlaces } from "../../../Backend/services/marketplace/productRequestRules.js";
import { NATIVE_PUSH_RECEIVED_EVENT } from "../../../Backend/services/nativePushLogic.js";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../../../Backend/services/surfaceNotificationModels";
import { showToast } from "../../../Backend/services/toastService";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { t } from "../../../i18n";

// The row folds away before it leaves the list.
const LEAVE_MS = 300;

export function useSellerProductRequests(businessId) {
  const [items, setItems] = useState([]);
  // "loading" until the first answer for this shop, then "ready" or "failed".
  const [status, setStatus] = useState("loading");
  // The request whose "I have it" is being sent.
  const [busy, setBusy] = useState("");
  // Folding away right now, and every one taken off: a list read before the
  // server heard about it must not bring the card back.
  const [leaving, setLeaving] = useState(() => new Set());
  const goneRef = useRef(new Set());
  const shownForRef = useRef("");

  const load = useCallback(async () => {
    if (!businessId) return;
    if (shownForRef.current !== businessId) {
      shownForRef.current = businessId;
      setItems([]);
      setStatus("loading");
    }
    try {
      const next = await fetchBusinessProductRequests(businessId);
      if (shownForRef.current !== businessId) return;
      setItems((current) => keepRequestPlaces(next.filter((row) => !goneRef.current.has(row.id)
        // Still folding away: left in place until it has.
        || current.some((shown) => shown.id === row.id)), current));
      setStatus("ready");
    } catch {
      // What is shown stays; the next visit or notice tries again.
      if (shownForRef.current === businessId) setStatus((current) => (current === "ready" ? current : "failed"));
    }
  }, [businessId]);

  useEffect(() => {
    load();
    const onPush = (event) => {
      const kind = String(event?.detail?.kind || "");
      if (kind.startsWith(PRODUCT_REQUEST_NOTICE_TYPE) || String(event?.detail?.route || "").startsWith("urmall:business")) load();
    };
    const onNotice = (event) => {
      if (event?.detail?.type === PRODUCT_REQUEST_NOTICE_TYPE) load();
    };
    const onVisible = () => {
      if (!document.hidden) load();
    };
    window.addEventListener(PRODUCT_REQUESTS_CHANGED_EVENT, load);
    window.addEventListener(NATIVE_PUSH_RECEIVED_EVENT, onPush);
    window.addEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, onNotice);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(PRODUCT_REQUESTS_CHANGED_EVENT, load);
      window.removeEventListener(NATIVE_PUSH_RECEIVED_EVENT, onPush);
      window.removeEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, onNotice);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  // Off the list at once; back in its place if the server refuses.
  async function takeOff(item, send) {
    goneRef.current.add(item.id);
    setLeaving((current) => new Set(current).add(item.id));
    const folded = new Promise((resolve) => { window.setTimeout(resolve, LEAVE_MS); }).then(() => {
      if (goneRef.current.has(item.id)) setItems((current) => current.filter((row) => row.id !== item.id));
      setLeaving((current) => new Set([...current].filter((id) => id !== item.id)));
    });
    try {
      // The buyer closed it meanwhile: gone either way.
      await send().catch((err) => {
        if (err?.reason !== "errorClosed") throw err;
      });
      showToast(t("productRequests.removedToast"), "success");
      return true;
    } catch (err) {
      goneRef.current.delete(item.id);
      await folded;
      showToast(shortErrorToast(err, t("productRequests.toastFailed")), "danger");
      load();
      return false;
    }
  }

  async function answer(item, choice) {
    if (choice === "dont_have") return takeOff(item, () => answerProductRequest(item.id, businessId, choice));
    setBusy(item.id);
    try {
      const result = await answerProductRequest(item.id, businessId, choice);
      setItems((current) => current.map((row) => (row.id === item.id ? { ...row, answer: "have", phone: result.phone, answeredHere: true } : row)));
      return true;
    } catch (err) {
      showToast(shortErrorToast(err, t("productRequests.toastFailed")), "danger");
      load();
      return false;
    } finally {
      setBusy("");
    }
  }

  // unavailable: the shop said it has the product and has run out since.
  function remove(item, { unavailable = false } = {}) {
    return takeOff(item, () => (item.answer === "have"
      ? removeProductRequest(item.id, businessId, { unavailable })
      : answerProductRequest(item.id, businessId, "dont_have")));
  }

  return { items, status, busy, leaving, answer, remove, reload: load };
}
