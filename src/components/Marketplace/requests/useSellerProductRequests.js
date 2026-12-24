// A shop's open product requests, kept fresh, and its two answers.
import { useCallback, useEffect, useRef, useState } from "react";

import {
  PRODUCT_REQUESTS_CHANGED_EVENT,
  answerProductRequest,
  fetchBusinessProductRequests,
} from "../../../Backend/services/marketplace/productRequestService";
import { PRODUCT_REQUEST_NOTICE_TYPE } from "../../../Backend/services/marketplace/productRequestNotice.js";
import { NATIVE_PUSH_RECEIVED_EVENT } from "../../../Backend/services/nativePushLogic.js";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../../../Backend/services/surfaceNotificationModels";
import { showToast } from "../../../Backend/services/toastService";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { t } from "../../../i18n";

export function useSellerProductRequests(businessId) {
  const [items, setItems] = useState([]);
  // "loading" until the first answer for this shop, then "ready" or "failed".
  const [status, setStatus] = useState("loading");
  const [busy, setBusy] = useState("");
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
      setItems(next);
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

  async function answer(item, choice) {
    setBusy(`${item.id}:${choice}`);
    try {
      const result = await answerProductRequest(item.id, businessId, choice);
      setItems((current) => (choice === "dont_have"
        ? current.filter((row) => row.id !== item.id)
        : current.map((row) => (row.id === item.id ? { ...row, answer: "have", phone: result.phone } : row))));
      return true;
    } catch (err) {
      showToast(shortErrorToast(err, t("productRequests.toastFailed")), "danger");
      load();
      return false;
    } finally {
      setBusy("");
    }
  }

  return { items, status, busy, answer, reload: load };
}
