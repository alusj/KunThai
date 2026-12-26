import { createElement, useEffect, useRef, useState } from "react";
import { FiBriefcase, FiClock, FiMapPin, FiNavigation, FiRefreshCw, FiStar } from "react-icons/fi";
import {
  attachFleetDistances,
  fetchTopRatedNearby,
  fetchTransportFleets,
  getTransportFleets,
  subscribeToFleetUpdates,
} from "../services/transportFleetService";
import { getPassengerPosition } from "../services/passengerPosition";
import { formatCountryMoney } from "../../data/globalCountryProfiles";
import AppBackTab from "../shared/AppBackTab";
import VerificationBadge from "./verification/VerificationBadge";
import { verificationStatuses } from "./verification/verificationStatus";
import { useI18n, t } from "../../i18n";
import SaveOperatorButton from "./SaveOperatorButton";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import GrowLocalShareCard, { GrowLocalListEnd } from "../shared/GrowLocalShareCard";
import FleetTypeIcon from "./shared/FleetTypeIcon";
import { liveDistanceLine } from "./shared/liveDistanceText";
import { useFleetSeen } from "./shared/useFleetSeen";
import { canBookFleet } from "../services/fleetServiceOffer";

function filterFleetsForSelection(items, selection) {
  return selection.verifiedOnly
    ? items.filter((fleet) => ["verified", "recommended"].includes(fleet.verificationStatus))
    : items;
}

export default function FleetListScreen({ selection, onBack, onViewCompany, onViewFleet, onShowVerification, onOpenBooking }) {
  useI18n();
  const initialFleets = filterFleetsForSelection(getTransportFleets(selection), selection);
  const [fleets, setFleets] = useState(() => initialFleets);
  const [loading, setLoading] = useState(() => initialFleets.length === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  // Top Rated is ranked around the passenger. status: "locating" | "nearby" |
  // "country" (no position yet, or ranking unavailable).
  const isTopRated = selection.mode === "topRated" && !selection.includeOffline;
  const [nearby, setNearby] = useState({ status: isTopRated ? "locating" : "", radiusKm: null, place: "", fresh: [] });
  const [locationRequest, setLocationRequest] = useState(0);
  // Refresh tapped: reload with a new, precise passenger position.
  const [refreshTick, setRefreshTick] = useState(0);
  const freshPositionRef = useRef(false);
  const fleetsRef = useRef(fleets);

  useEffect(() => {
    fleetsRef.current = fleets;
  }, [fleets]);

  const modeLabel =
    selection.mode === "topRated" ? t("urride.fleetList.modeAll") : selection.mode === "ride" ? t("urride.fleetList.modeRide") : t("urride.fleetList.modeDelivery");

  const helperText =
    selection.includeOffline
      ? t("urride.fleetList.helperOffline")
      : nearby.status === "nearby"
        ? nearby.place
          ? t("urride.fleetList.helperNearbyPlace", { km: nearby.radiusKm, place: nearby.place })
          : t("urride.fleetList.helperNearby", { km: nearby.radiusKm })
        : nearby.status === "locating"
          ? t("urride.fleetList.locating")
          : isTopRated
            ? t("urride.fleetList.helperCountry")
            : t("urride.fleetList.helperLive");

  useEffect(() => {
    let alive = true;

    async function loadFleets() {
      const fresh = freshPositionRef.current;
      freshPositionRef.current = false;
      const localItems = filterFleetsForSelection(getTransportFleets(selection), selection);
      const hasExistingFleets = fleetsRef.current.length > 0 || localItems.length > 0;

      try {
        if (localItems.length) {
          setFleets(localItems);
          fleetsRef.current = localItems;
        }
        if (hasExistingFleets) {
          setLoading(false);
          setRefreshing(true);
        } else {
          setLoading(true);
          setRefreshing(false);
        }
        setError("");

        if (isTopRated) {
          const position = await getPassengerPosition({ prompt: locationRequest > 0, fresh });
          if (position) {
            try {
              const ranked = await fetchTopRatedNearby({
                latitude: position.latitude,
                longitude: position.longitude,
                accuracy: position.accuracy,
                countryIso: selection.countryIso || selection.countryCode || selection.country || "",
                fleetType: selection.fleetType || null,
              });
              if (!alive) return;
              setFleets(filterFleetsForSelection(ranked.rated, selection));
              setNearby({
                status: "nearby",
                radiusKm: ranked.radiusKm || 50,
                place: position.place || "",
                fresh: filterFleetsForSelection(ranked.fresh, selection),
              });
              return;
            } catch {
              // Ranking unavailable (e.g. not deployed yet): country list below.
            }
          }
          if (alive) setNearby({ status: "country", radiusKm: null, place: "", fresh: [] });
        }

        const items = await fetchTransportFleets(selection);
        const visibleItems = filterFleetsForSelection(items, selection);
        if (alive) setFleets(visibleItems);

        // Category lists: add real distances when the passenger's location is
        // already available (never prompts here).
        if (!isTopRated && visibleItems.length) {
          const position = await getPassengerPosition({ fresh });
          if (position && alive) {
            const measured = await attachFleetDistances(visibleItems, position);
            if (alive) setFleets(measured);
          }
        }
      } catch (err) {
        if (alive) {
          setError(hasExistingFleets ? "" : inlineErrorMessage(err, t("urride.fleetList.loadError")));
          if (!hasExistingFleets) {
            setFleets([]);
          }
        }
      } finally {
        if (alive) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    loadFleets();

    const unsubscribe = subscribeToFleetUpdates(() => {
      loadFleets();
    });

    return () => {
      alive = false;
      unsubscribe?.();
    };
    // isTopRated derives from selection; locationRequest re-runs after "Use my location".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, locationRequest, refreshTick]);

  return (
    <div className="kt-mobile-viewport kt-safe-screen bg-gray-50" data-back-swipe-scope data-swipe-follow>
      <header className="sticky top-0 z-30 border-b border-gray-100 bg-white px-3 py-3 shadow-sm sm:px-4">
        <div className="flex w-full items-center gap-3">
          <AppBackTab
            onBack={onBack}
            label={t("urride.fleetList.back")}
            historyKey="transport-fleet-list"
            className="rounded-full border border-gray-200 bg-white hover:bg-gray-50"
          />

          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-bold text-gray-950">{translateUi(selection.label)}</h1>
            <p className="truncate text-xs text-gray-500">{helperText}</p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (refreshing) return;
                freshPositionRef.current = true;
                setRefreshTick((value) => value + 1);
              }}
              disabled={refreshing}
              aria-label={refreshing ? t("urrideLiveDiscovery.refreshingNearby") : t("urrideLiveDiscovery.refreshNearby")}
              title={t("urrideLiveDiscovery.refreshNearby")}
              className="kt-touchable flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-80"
            >
              <FiRefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
            </button>
            <span className="rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-xs font-bold text-sky-700">
              {t("urride.fleetList.registeredCount", { count: fleets.length })}
            </span>

            <button
              type="button"
              onClick={() => onOpenBooking?.({ selection })}
              className="hidden h-10 rounded-full border border-sky-300 bg-white px-4 text-sm font-black text-sky-800 hover:bg-sky-50 sm:block"
            >
              {t("urride.fleetList.openBooking")}
            </button>
          </div>
        </div>
      </header>

      <main className="w-full px-3 py-4 sm:px-5 sm:py-5 xl:px-8">
        <div className="mb-4 grid gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm md:grid-cols-3">
          <SummaryItem
            label={t("urride.fleetList.sortLabel")}
            value={nearby.status === "nearby" ? t("urride.fleetList.sortNearby") : selection.mode === "topRated" ? t("urride.fleetList.sortTopRated") : t("urride.fleetList.sortOther")}
          />
          <SummaryItem label={t("urride.fleetList.typeLabel")} value={selection.mode === "topRated" ? t("urride.fleetList.typeAll") : selection.label} />
          <SummaryItem label={t("urride.fleetList.modeLabel")} value={selection.verifiedOnly ? t("urride.fleetList.modeVerifiedOnly") : modeLabel} />
        </div>
        {nearby.status === "country" ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="min-w-0 flex-1 text-sm font-semibold text-amber-900">{t("urride.fleetList.helperCountry")}</p>
            <button
              type="button"
              onClick={() => setLocationRequest((value) => value + 1)}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-slate-950 px-4 text-sm font-black text-white"
            >
              <FiNavigation size={15} />
              {t("urride.fleetList.useMyLocation")}
            </button>
          </div>
        ) : null}
        {refreshing && fleets.length ? (
          <p className="mb-3 rounded-xl border border-sky-100 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-700">
            {t("urride.fleetList.refreshing")}
          </p>
        ) : null}

        {error ? (
          <EmptyState title={t("urride.fleetList.loadErrorTitle")} body={error} />
        ) : loading && !fleets.length ? (
          <EmptyState title={t("urride.fleetList.loadingTitle")} body={t("urride.fleetList.loadingBody")} />
        ) : fleets.length === 0 && nearby.status === "nearby" && !nearby.fresh.length ? (
          <div className="grid gap-3">
            <EmptyState title={t("urride.fleetList.noNearbyTitle")} body={t("urride.fleetList.noNearbyBody")} />
            <GrowLocalShareCard service="urride" delivery={selection.mode === "delivery"} />
          </div>
        ) : fleets.length === 0 && !nearby.fresh.length ? (
          <div className="grid gap-3">
            <EmptyState title={t("urride.fleetList.emptyTitle")} body={t("urride.fleetList.emptyBody")} />
            <GrowLocalShareCard service="urride" delivery={selection.mode === "delivery"} />
          </div>
        ) : (
          <div className="grid gap-3 2xl:grid-cols-2">
            {fleets.map((fleet) => (
              <FleetListCard
                key={fleet.id}
                fleet={fleet}
                onViewCompany={() => onViewCompany?.(fleet.companyId)}
                onViewFleet={() => onViewFleet(fleet.id)}
                onShowVerification={() => onShowVerification(fleet)}
                onOpenBooking={() => onOpenBooking?.({ fleet, selection })}
              />
            ))}
          </div>
        )}

        {nearby.status === "nearby" && nearby.fresh.length ? (
          <section className="mt-6">
            <h2 className="text-base font-black text-gray-950">{t("urride.fleetList.newNearYou")}</h2>
            <p className="mb-3 text-xs font-semibold text-gray-500">{t("urride.fleetList.newNearYouHint")}</p>
            <div className="grid gap-3 2xl:grid-cols-2">
              {nearby.fresh.map((fleet) => (
                <FleetListCard
                  key={fleet.id}
                  fleet={fleet}
                  onViewCompany={() => onViewCompany?.(fleet.companyId)}
                  onViewFleet={() => onViewFleet(fleet.id)}
                  onShowVerification={() => onShowVerification(fleet)}
                  onOpenBooking={() => onOpenBooking?.({ fleet, selection })}
                />
              ))}
            </div>
          </section>
        ) : null}

        {/* The list has ended: invite operators who aren't on KunThai yet.
            Empty lists already carry the big invite card above. */}
        {!error && (fleets.length > 0 || (nearby.status === "nearby" && nearby.fresh.length > 0)) ? (
          <GrowLocalListEnd delivery={selection.mode === "delivery"} className="mt-8" />
        ) : null}
      </main>
    </div>
  );
}

function FleetListCard({ fleet, onViewCompany, onViewFleet, onShowVerification, onOpenBooking }) {
  useI18n();
  const status = verificationStatuses[fleet.verificationStatus] || verificationStatuses.pending;
  const isActive = fleet.activeStatus === "active";
  // Being shown in the list counts for the operator's "Get more passengers".
  const seenRef = useFleetSeen(fleet.id);

  const moneyScope = fleet.currency || fleet.countryCode || fleet.country;

  return (
    <article ref={seenRef} className={`grid gap-4 rounded-2xl border bg-white p-4 shadow-sm lg:grid-cols-[minmax(260px,1fr)_minmax(260px,1fr)_auto] lg:items-center ${
      isActive ? "border-sky-200 shadow-sky-100/70" : "border-slate-200 shadow-slate-100/80"
    }`}>
      <div className="min-w-0">
        <div className="flex items-start justify-between gap-3 lg:block">
          <div className="min-w-0">
            <h2 className="flex min-w-0 items-center gap-2 text-base font-bold text-gray-950">
              <FleetTypeIcon fleet={fleet} />
              <span className="truncate">{fleet.fleetName}</span>
            </h2>
            {fleet.isCompanyFleet ? (
              <button type="button" onClick={onViewCompany} className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-blue-700 hover:bg-blue-100">
                <FiBriefcase className="shrink-0" />
                <span className="truncate">{t("urride.fleetList.companyFleet", { company: fleet.companyName })}</span>
              </button>
            ) : null}
            <p className="mt-1 text-xs text-gray-500">
              {[fleet.operatorId, fleet.displayType, fleet.plateNumber].filter(Boolean).join(" - ")}
            </p>
            <p className="mt-1 text-xs font-semibold text-gray-600">
              {[fleet.serviceCategory, fleet.fleetType, fleet.color].filter(Boolean).join(" - ")}
            </p>
          </div>

          <div className="lg:mt-3">
            <StatusPill active={isActive} />
          </div>
        </div>

        <div className="mt-3">
          <VerificationBadge status={fleet.verificationStatus} onClick={onShowVerification} />
          <button
            type="button"
            onClick={onShowVerification}
            className={`mt-2 block text-left text-xs font-bold hover:underline ${status.textClass || "text-gray-500"}`}
          >
            {t("urride.fleetList.readMore", { status: status.shortText })}
          </button>
        </div>
      </div>

      <div className="grid gap-2 text-sm text-gray-600">
        {isActive ? (
          <>
            {/* Only a distance measured from the passenger is shown; other
                lists have none, so no "0 km away" placeholder. A live
                distance and place read exactly like "Available near you":
                the place the operator's phone last shared, and a rough
                position said as rough. */}
            {fleet.distanceSource === "live" && liveDistanceLine(fleet) ? (
              <InfoLine icon={FiNavigation} text={liveDistanceLine(fleet)} tone="distance" />
            ) : fleet.distanceSource === "recent" ? (
              <InfoLine icon={FiNavigation} text={t("urride.fleetList.distanceRecent", { distance: Math.round(fleet.distanceKm * 10) / 10 })} tone="distance" />
            ) : null}
            <InfoLine icon={FiMapPin} text={(fleet.distanceSource && fleet.lastSeenPlace) || fleet.currentLocation} />
          </>
        ) : (
          <>
            <InfoLine icon={FiClock} text={fleet.lastActive} />
            <InfoLine icon={FiMapPin} text={t("urride.fleetList.lastSeen", { location: fleet.lastKnownLocation })} />
          </>
        )}

        <InfoLine icon={FiStar} text={t("urride.fleetList.ratingTrips", { rating: fleet.rating || t("urride.fleetList.ratingNew"), trips: fleet.trips || 0 })} />
        {fleet.operatorName ? <InfoLine icon={FiClock} text={t("urride.fleetList.operatorLabel", { name: fleet.operatorName })} /> : null}
      </div>

      <div className="flex flex-col gap-2 lg:items-end">
        <span className="text-sm font-bold text-gray-950 lg:text-right">
          {fleet.pricePerKm ? t("urride.fleetList.rateKm", { price: formatCountryMoney(fleet.pricePerKm, moneyScope, { maximumFractionDigits: 0 }) }) : fleet.priceHint}
          {fleet.pricePerHour ? <span className="block text-xs text-gray-500">{t("urride.fleetList.rateHour", { price: formatCountryMoney(fleet.pricePerHour, moneyScope, { maximumFractionDigits: 0 }) })}</span> : null}
        </span>

        <button
          type="button"
          onClick={onOpenBooking}
          disabled={!canBookFleet(fleet)}
          className="h-10 rounded-2xl border border-sky-300 bg-white px-4 text-sm font-semibold text-sky-800 transition hover:bg-sky-50 disabled:border-slate-200 disabled:bg-white disabled:text-slate-400"
        >
          {canBookFleet(fleet) ? t("urride.fleetList.openBooking") : t("urride.fleetList.offline")}
        </button>
        {!isActive && canBookFleet(fleet) ? <p className="text-xs font-semibold leading-5 text-gray-500 lg:max-w-44 lg:text-right">{t("urrideReach.offlineReached")}</p> : null}

        <button
          type="button"
          onClick={onViewFleet}
          className="h-10 rounded-2xl border border-gray-200 px-4 text-sm font-semibold text-gray-700 transition hover:bg-gray-50"
        >
          {t("urride.fleetList.viewFleetProfile")}
        </button>
        <SaveOperatorButton fleet={fleet} />
      </div>
    </article>
  );
}

function StatusPill({ active }) {
  useUiLocale();
  return (
    <span
      className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-bold ${
        active
          ? "border-sky-200 bg-sky-50 text-sky-700"
          : "border-gray-200 bg-gray-100 text-gray-600"
      }`}
    >
      {active ? t("urride.fleetList.active") : t("urride.fleetList.offline")}
    </span>
  );
}

// tone "distance": the live distance line stands out in sky blue, so the
// first thing a passenger reads is how far away the operator is.
function InfoLine({ icon, text, tone = "" }) {
  useUiLocale();
  const distance = tone === "distance";
  return (
    <div className="flex min-w-0 items-center gap-2">
      {createElement(icon, { size: 15, className: `shrink-0 ${distance ? "text-sky-700" : "text-gray-500"}` })}
      <span className={`truncate ${distance ? "font-bold text-sky-700" : ""}`}>{translateUi(text)}</span>
    </div>
  );
}

function SummaryItem({ label, value }) {
  useUiLocale();
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">{translateUi(label)}</p>
      <p className="mt-1 text-sm font-bold text-gray-900">{value}</p>
    </div>
  );
}

function EmptyState({ title, body }) {
  useUiLocale();
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-6 text-center shadow-sm">
      <h2 className="text-base font-black text-gray-950">{translateUi(title)}</h2>
      <p className="mt-2 text-sm font-semibold text-gray-500">{body}</p>
    </div>
  );
}
