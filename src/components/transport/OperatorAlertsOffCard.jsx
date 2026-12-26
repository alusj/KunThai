import { useEffect, useState } from "react";
import { FiBellOff } from "react-icons/fi";

import { shortErrorToast } from "../../Backend/services/friendlyErrorService";
import { turnOnPhoneAlerts } from "../../Backend/services/phoneAlertsService";
import { getPushStatus } from "../../Backend/services/pushService";
import { showToast } from "../../Backend/services/toastService";
import { t, useI18n } from "../../i18n";
import StepButton from "./shared/StepButton";

// An operator whose phone alerts are off gets every request, but hears nothing
// while KunThai is closed. Shown on the dashboard only then; one tap turns the
// alerts on. Never switched on without the operator's own tap.
export default function OperatorAlertsOffCard({ className = "" }) {
  useI18n();
  const [off, setOff] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      getPushStatus()
        .then((status) => {
          if (alive) setOff(status === "disabled" || status === "denied");
        })
        .catch(() => {});
    };
    check();
    // Also after coming back from the phone's own settings.
    document.addEventListener("visibilitychange", check);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  async function turnOn() {
    if (saving) return;
    setSaving(true);
    try {
      await turnOnPhoneAlerts();
      setOff(false);
      showToast(t("growthTips.alertsOn"), "success");
    } catch (error) {
      showToast(shortErrorToast(error, t("growthTips.alertsFailed")), "danger");
    } finally {
      setSaving(false);
    }
  }

  if (!off) return null;

  return (
    <section className={`rounded-2xl border border-amber-200 bg-amber-50 p-4 ${className}`} data-testid="operator-alerts-off">
      <div className="flex items-start gap-3">
        <FiBellOff className="mt-0.5 shrink-0 text-amber-700" size={20} aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-sm font-black text-amber-900">{t("urrideReach.alertsOffTitle")}</h2>
          <p className="mt-1 text-sm font-semibold leading-6 text-amber-800">{t("urrideReach.alertsOffBody")}</p>
        </div>
      </div>
      <StepButton
        onClick={turnOn}
        busy={saving}
        tone="primary"
        label={t("urrideReach.alertsTurnOn")}
        busyLabel={t("urrideReach.alertsTurningOn")}
        className="mt-3 h-11 w-full"
        data-testid="operator-alerts-turn-on"
      />
    </section>
  );
}
