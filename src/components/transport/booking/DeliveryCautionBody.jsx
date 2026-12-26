import { t, useI18n } from "../../../i18n";

// What a sender agrees to before their first delivery: about the parcel and
// the codes, not about riding.
export default function DeliveryCautionBody() {
  useI18n();
  return (
    <div className="grid gap-3 rounded-2xl border border-slate-100 bg-white p-4 text-sm font-semibold leading-6 text-slate-600 shadow-sm">
      <p>{t("urrideDelivery.caution1")}</p>
      <p>{t("urrideDelivery.caution2")}</p>
      <p>{t("urrideDelivery.caution3")}</p>
      <p>{t("urrideDelivery.caution4")}</p>
      <p>{t("urrideDelivery.caution5")}</p>
      <p>{t("urride.booking.cautionP3")}</p>
    </div>
  );
}
