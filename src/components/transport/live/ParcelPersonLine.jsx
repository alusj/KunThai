import { useState } from "react";
import { FiCheckCircle, FiShare2 } from "react-icons/fi";

import { showToast } from "../../../Backend/services/toastService";
import { t, useI18n } from "../../../i18n";
import { buildParcelTrackingUrl, buildReceiverSmsUrl } from "../../services/parcelHandoverService";
import StepButton from "../shared/StepButton";

// The phone's own share sheet first (WhatsApp, a message, anything the other
// person uses), then a text message, then a copy.
async function passOn(message, phone) {
  if (navigator.share) {
    try {
      await navigator.share({ text: message });
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }
  const smsUrl = window.matchMedia?.("(pointer: coarse)")?.matches ? buildReceiverSmsUrl(phone, message) : "";
  if (smsUrl) {
    window.location.href = smsUrl;
    return;
  }
  try {
    await navigator.clipboard.writeText(message);
    showToast(t("urrideDelivery.people.copied"), "success");
  } catch {
    showToast("Couldn't copy the link", "warning");
  }
}

/**
 * For the booker: how the person at one end of the delivery gets their part.
 * On KunThai they have it already; anyone else gets a link the booker sends.
 * Nothing when the booker is that person.
 */
export default function ParcelPersonLine({ trip, tracking, role, operatorName, className = "" }) {
  useI18n();
  const [sending, setSending] = useState(false);
  if (!tracking) return null;
  const giver = role === "giver";
  if (giver ? tracking.giverIsMe : tracking.receiverIsMe) return null;
  const link = buildParcelTrackingUrl(giver ? tracking.pickupToken : tracking.trackingToken);
  const name = (giver ? tracking.giverName : tracking.receiverName || trip?.receiverName) || t(giver ? "urrideDelivery.from" : "urrideDelivery.to");

  if (giver ? tracking.giverInApp : tracking.receiverInApp) {
    return (
      <p className={`flex items-start gap-2 text-sm font-bold leading-5 text-emerald-700 ${className}`} data-testid={`parcel-person-${role}`} data-in-app="true">
        <FiCheckCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{t(giver ? "urrideDelivery.people.giverHas" : "urrideDelivery.people.receiverHas", { name })}</span>
      </p>
    );
  }
  if (!link) return null;

  async function send() {
    setSending(true);
    try {
      await passOn(
        giver
          ? t("urrideDelivery.people.giverMessage", { rider: operatorName, link, code: tracking.pickupCode })
          : t("urrideParcel.receiverMessage", { link, code: tracking.dropoffCode }),
        giver ? tracking.giverPhone : tracking.receiverPhone,
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <div className={className} data-testid={`parcel-person-${role}`} data-in-app="false">
      <StepButton
        tone="quiet"
        wrap
        className="min-h-11"
        icon={FiShare2}
        label={t(giver ? "urrideDelivery.people.giverSend" : "urrideDelivery.people.receiverSend", { name })}
        busyLabel={t("urrideDelivery.people.opening")}
        busy={sending}
        onClick={send}
      />
    </div>
  );
}
