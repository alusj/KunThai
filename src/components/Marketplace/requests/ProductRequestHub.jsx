// Mounted once by UrMall. Opens "Request a product" and "My product requests"
// when asked through openProductRequest() (search, an out-of-stock product,
// the buyer menu, notifications).
import { useEffect, useState } from "react";

import { guardGuestAction } from "../../../Backend/services/guestModeService";
import MyProductRequestsScreen from "./MyProductRequestsScreen";
import ProductRequestSheet from "./ProductRequestSheet";
import { OPEN_PRODUCT_REQUEST_EVENT } from "./productRequestEvents";

export default function ProductRequestHub() {
  const [form, setForm] = useState({ open: false, prefill: null });
  const [mine, setMine] = useState({ open: false, focusId: "" });

  useEffect(() => {
    function handler(event) {
      const detail = event.detail || {};
      if (guardGuestAction("request", "product")) return;
      if (detail.screen === "mine") {
        setForm({ open: false, prefill: null });
        setMine({ open: true, focusId: String(detail.requestId || "") });
      } else {
        setForm({ open: true, prefill: detail.prefill || null });
      }
    }
    window.addEventListener(OPEN_PRODUCT_REQUEST_EVENT, handler);
    return () => window.removeEventListener(OPEN_PRODUCT_REQUEST_EVENT, handler);
  }, []);

  return (
    <>
      <MyProductRequestsScreen
        open={mine.open}
        focusId={mine.focusId}
        onClose={() => setMine({ open: false, focusId: "" })}
        onNewRequest={() => setForm({ open: true, prefill: null })}
      />
      <ProductRequestSheet
        open={form.open}
        prefill={form.prefill}
        onClose={() => setForm({ open: false, prefill: null })}
        onOpenMine={() => {
          setForm({ open: false, prefill: null });
          setMine({ open: true, focusId: "" });
        }}
      />
    </>
  );
}
