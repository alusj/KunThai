// header/Radar.jsx
// Passenger operator scanner.

import { useEffect, useMemo, useState } from "react";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";
import { MapPin, Radio, Target, X } from "lucide-react";

import AppPortal from "../../shared/AppPortal";
import { PremiumHeaderButton } from "../../shared/PremiumHeader";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
import { attachFleetDistances, fetchTransportFleets } from "../../services/transportFleetService";
import { getPassengerPosition } from "../../services/passengerPosition";
import VerificationBadge from "../verification/VerificationBadge";
import { useI18n, t } from "../../../i18n";
import RentalCatalogue from "../rentals/RentalCatalogue";
import { t as i18nText } from "../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import FleetTypeIcon from "../shared/FleetTypeIcon";
import GrowLocalShareCard from "../../shared/GrowLocalShareCard";

function formatDistance(fleet) {
  const distance = Number(fleet.distanceKm || 0);
  if (distance > 0) return t("urride.radar.approxKm", { km: distance.toFixed(1) });
  if (fleet.currentLocation) return fleet.currentLocation;
  return t("urride.radar.distancePending");
}

function formatEta(fleet) {
  const eta = Number(fleet.etaMinutes || 0);
  if (eta > 0) return t("urride.radar.eta", { eta });
  return fleet.activeStatus === "active" ? t("urride.radar.availableNow") : fleet.lastActive;
}

function sortNearby(fleets) {
  return [...fleets].sort((a, b) => {
    const distanceA = Number(a.distanceKm || Number.MAX_SAFE_INTEGER);
    const distanceB = Number(b.distanceKm || Number.MAX_SAFE_INTEGER);
    if (distanceA !== distanceB) return distanceA - distanceB;
    return (b.rating || 0) - (a.rating || 0);
  });
}

export default function Radar({ onOpenChange, onViewFleet }) {
  useI18n();
  const [open, setOpen] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [operators, setOperators] = useState([]);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("operators");
  useBackToClose(open, () => setOpen(false), "transport-radar");

  const nearbyOperators = useMemo(
    () => sortNearby(operators.filter((fleet) => fleet.activeStatus === "active")),
    [operators],
  );

  async function runScan() {
    setOpen(true);
    setScanning(true);
    setError("");

    const startedAt = Date.now();

    try {
      const listed = await fetchTransportFleets({ mode: "topRated", fleetType: null });
      // Real distances when the passenger's location is already available.
      const position = await getPassengerPosition().catch(() => null);
      const fleets = position ? await attachFleetDistances(listed, position) : listed;
      const remainingAnimation = Math.max(0, 900 - (Date.now() - startedAt));

      window.setTimeout(() => {
        setOperators(fleets);
        setScanning(false);
      }, remainingAnimation);
    } catch (err) {
      const remainingAnimation = Math.max(0, 900 - (Date.now() - startedAt));

      window.setTimeout(() => {
        setError(inlineErrorMessage(err, t("urride.radar.scanError")));
        setOperators([]);
        setScanning(false);
      }, remainingAnimation);
    }
  }

  useEffect(() => {
    onOpenChange?.(open);
    if (!open) {
      setScanning(false);
    }
    return () => onOpenChange?.(false);
  }, [onOpenChange, open]);

  useBodyScrollLock(open);

  return (
    <>
      <PremiumHeaderButton
        active
        accent="emerald"
        className={scanning ? "after:absolute after:inset-0 after:rounded-full after:bg-emerald-300/40 after:content-[''] after:animate-ping" : ""}
        icon={Target}
        label={t("urride.radar.button")}
        onClick={runScan}
      />

      {open ? (
        <AppPortal>
        <div className="kt-backdrop fixed inset-0 z-[1200] overflow-hidden overscroll-none px-3 py-4 touch-none">
          <div className="mx-auto flex h-full w-full max-w-lg items-center justify-center">
            {/* Scrolls on short phones (the empty scan adds the invite card). */}
            <section className="kt-modal-enter max-h-full w-full overflow-y-auto overscroll-contain rounded-3xl bg-white shadow-2xl touch-pan-y">
              <header className="flex items-start justify-between gap-4 border-b border-slate-100 px-4 py-4">
                <div>
                  <p className="text-xs font-black uppercase tracking-wide text-green-700">
                    {t("urride.radar.eyebrow")}
                  </p>
                  <h2 className="mt-1 text-xl font-black text-slate-950">
                    {t("urride.radar.title")}
                  </h2>
                  <p className="mt-1 text-sm font-semibold text-slate-500">
                    {t("urride.radar.subtitle")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200"
                  aria-label={t("urride.radar.close")}
                >
                  <X size={18} />
                </button>
              </header>

              <div className="px-4 py-5">
                <div className="mb-4 flex gap-2" role="group" aria-label={i18nText("ui.literals.k51c3fc9b1e99")}>
                  <button type="button" onClick={() => setCategory("operators")} className={`flex-1 rounded-xl px-3 py-2 text-sm font-bold ${category === "operators" ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-700"}`}>{i18nText("ui.literals.k886d9ce16cd6")}</button>
                  <button type="button" onClick={() => setCategory("rentals")} className={`flex-1 rounded-xl px-3 py-2 text-sm font-bold ${category === "rentals" ? "bg-amber-600 text-white" : "bg-slate-100 text-slate-700"}`}>{i18nText("ui.literals.k05793976369d")}</button>
                </div>
                {category === "rentals" ? <RentalCatalogue radar onOpenRental={(rentalId) => { setOpen(false); window.dispatchEvent(new CustomEvent("kunthai-open-rental", { detail: { rentalId } })); }} /> : <>
                <div className="relative mx-auto flex h-52 w-52 items-center justify-center rounded-full bg-green-50">
                  <span className="absolute h-full w-full rounded-full border border-green-200" />
                  <span className="absolute h-36 w-36 rounded-full border border-green-300" />
                  <span className="absolute h-20 w-20 rounded-full border border-green-400" />
                  <span className="absolute h-3 w-3 rounded-full bg-green-700 shadow-lg shadow-green-700/30" />
                  <span
                    className={`absolute h-24 w-1 origin-bottom rounded-full bg-gradient-to-t from-green-600 to-transparent ${
                      scanning ? "animate-spin" : ""
                    }`}
                    style={{ bottom: "50%" }}
                  />
                  <Radio className={`text-green-700 ${scanning ? "animate-pulse" : ""}`} size={28} />
                </div>

                <div className="mt-5">
                  {scanning ? (
                    <ScannerState title={t("urride.radar.scanningTitle")} body={t("urride.radar.scanningBody")} />
                  ) : error ? (
                    <ScannerState title={t("urride.radar.failedTitle")} body={error} danger />
                  ) : nearbyOperators.length === 0 ? (
                    <div className="grid gap-3">
                      <ScannerState title={t("urride.radar.emptyTitle")} body={t("urride.radar.emptyBody")} />
                      <GrowLocalShareCard service="urride" compact />
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-black text-slate-950">
                          {t("urride.radar.available", { count: nearbyOperators.length })}
                        </p>
                        <button
                          type="button"
                          onClick={runScan}
                          className="text-sm font-black text-green-700 hover:text-green-800"
                        >
                          {t("urride.radar.scanAgain")}
                        </button>
                      </div>

                      <div className="max-h-72 space-y-3 overflow-y-auto overscroll-contain pr-1 touch-pan-y">
                        {nearbyOperators.map((operator) => (
                          <article key={operator.id} className="rounded-2xl border border-slate-100 p-3 shadow-sm">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <h3 className="flex min-w-0 items-center gap-2 text-sm font-black text-slate-950">
                                  <FleetTypeIcon fleet={operator} size={13} />
                                  <span className="truncate">{operator.fleetName}</span>
                                </h3>
                                <p className="mt-1 text-xs font-semibold text-slate-500">
                                  {operator.displayType} - {operator.plateNumber}
                                </p>
                              </div>
                              <VerificationBadge status={operator.verificationStatus} />
                            </div>

                            <div className="mt-3 grid gap-2 text-xs font-semibold text-slate-600 sm:grid-cols-2">
                              <span className="flex items-center gap-1">
                                <MapPin size={14} />
                                {formatDistance(operator)}
                              </span>
                              <span>{formatEta(operator)}</span>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                setOpen(false);
                                onViewFleet?.(operator.id);
                              }}
                              className="mt-3 h-10 w-full rounded-2xl bg-green-600 text-sm font-black text-white transition hover:bg-green-700"
                            >
                              {t("urride.radar.viewOperator")}
                            </button>
                          </article>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
                </>}
              </div>
            </section>
          </div>
        </div>
        </AppPortal>
      ) : null}
    </>
  );
}

function ScannerState({ title, body, danger = false }) {
  useUiLocale();
  return (
    <div className={`rounded-2xl border p-4 text-center ${danger ? "border-red-100 bg-red-50" : "border-slate-100 bg-slate-50"}`}>
      <h3 className={`text-sm font-black ${danger ? "text-red-700" : "text-slate-950"}`}>
        {translateUi(title)}
      </h3>
      <p className={`mt-1 text-sm font-semibold ${danger ? "text-red-600" : "text-slate-500"}`}>
        {body}
      </p>
    </div>
  );
}
