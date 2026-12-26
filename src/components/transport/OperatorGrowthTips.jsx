import { useEffect, useState } from "react";

import { operatorGrowthReasons, sumReach } from "../../Backend/services/growth/growthReasons";
import { loadFleetMarket, loadFleetReach } from "../../Backend/services/growth/growthDataService";
import { turnOnPhoneAlerts } from "../../Backend/services/phoneAlertsService";
import { getPushStatus } from "../../Backend/services/pushService";
import { shortErrorToast } from "../../Backend/services/friendlyErrorService";
import { showToast } from "../../Backend/services/toastService";
import { t } from "../../i18n";
import GrowthTipsCard from "../shared/growthTips/GrowthTipsCard";

// "Get more passengers" on the solo operator dashboard (kind "operator") and
// in Fleet HQ (kind "company"). It loads this week's reach and the fare
// comparison; the dashboard passes what it already knows in `base`.
const CACHE_MS = 2 * 60 * 1000;
const cache = new Map();
const MAX_MARKET_FLEETS = 5;

// The vehicle whose fare stands out most against similar vehicles nearby.
function pickFare(markets) {
  let best = null;
  for (const market of markets) {
    if (!market || !(market.medianPerKm > 0) || !(market.pricePerKm > 0)) continue;
    const ratio = market.pricePerKm / market.medianPerKm;
    if (!best || ratio > best.ratio) best = { ...market, ratio };
  }
  return best ? { pricePerKm: best.pricePerKm, medianPerKm: best.medianPerKm, count: best.comparable } : null;
}

function pushState(status) {
  if (status === "enabled") return true;
  if (status === "disabled" || status === "denied") return false;
  return null;
}

/**
 * fleetIds: the vehicles whose reach counts (transport_fleets ids)
 * fareFleets: [{ id, pricePerKm }] to compare fares for (first few are used)
 * base: { isActive, verificationStatus, setupScore, photoCount, rating,
 *   reviewCount, areaName, company: { vehiclesWithoutOperator, waitingRequests } }
 * actions: { [actionId]: () => void } for every fix but "requestAlerts"
 */
export default function OperatorGrowthTips({ kind = "operator", fleetIds = [], fareFleets = [], base = {}, actions = {}, className = "" }) {
  const idsKey = [...new Set(fleetIds.filter(Boolean))].sort().join(",");
  const fareKey = fareFleets.slice(0, MAX_MARKET_FLEETS).map((fleet) => `${fleet.id}:${fleet.pricePerKm}`).join(",");
  const cacheKey = `${kind}|${idsKey}|${fareKey}`;
  const [figures, setFigures] = useState(() => cache.get(cacheKey)?.figures || null);
  const [busyAction, setBusyAction] = useState("");

  useEffect(() => {
    if (!idsKey) return undefined;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_MS) {
      setFigures(cached.figures);
      return undefined;
    }
    let active = true;
    const ids = idsKey.split(",");
    const fares = fareKey ? fareKey.split(",").map((entry) => {
      const [id, price] = entry.split(":");
      return { id, pricePerKm: Number(price || 0) };
    }) : [];
    Promise.all([
      loadFleetReach(ids).catch(() => null),
      Promise.all(fares.map((fleet) => loadFleetMarket(fleet.id)
        .then((market) => (market ? { ...market, pricePerKm: fleet.pricePerKm } : null))
        .catch(() => null))),
      kind === "operator" ? getPushStatus().catch(() => "unsupported") : Promise.resolve("unsupported"),
    ]).then(([reachRows, markets, push]) => {
      const withRequests = markets.filter((market) => market && market.areaRequests !== null);
      const next = {
        reach: reachRows ? sumReach(reachRows) : null,
        fare: pickFare(markets),
        areaRequests: withRequests.length ? Math.max(...withRequests.map((market) => market.areaRequests)) : null,
        areaName: markets.find((market) => market?.areaName)?.areaName || "",
        pushEnabled: pushState(push),
      };
      cache.set(cacheKey, { at: Date.now(), figures: next });
      if (active) setFigures(next);
    });
    return () => {
      active = false;
    };
  }, [cacheKey, idsKey, fareKey, kind]);

  // Nothing until the week's figures are here: only they tell whether this
  // operator is doing well (then the card stays away).
  if (!idsKey || !figures?.reach) return null;
  const result = operatorGrowthReasons({
    ...base,
    company: kind === "company" ? base.company || {} : null,
    reach: figures?.reach || null,
    fare: figures?.fare || null,
    areaRequests: figures?.areaRequests ?? null,
    areaName: base.areaName || figures?.areaName || "",
    pushEnabled: figures ? figures.pushEnabled : null,
  });

  async function handleAction(action) {
    if (action.id !== "requestAlerts") {
      actions[action.id]?.();
      return;
    }
    setBusyAction("requestAlerts");
    try {
      await turnOnPhoneAlerts();
      const next = { ...(figures || {}), pushEnabled: true };
      cache.set(cacheKey, { at: Date.now(), figures: next });
      setFigures(next);
      showToast(t("growthTips.alertsOn"), "success");
    } catch (error) {
      showToast(shortErrorToast(error, t("growthTips.alertsFailed")), "danger");
    } finally {
      setBusyAction("");
    }
  }

  return (
    <GrowthTipsCard
      kind={kind}
      result={result}
      onAction={handleAction}
      busyActionId={busyAction}
      canRun={(id) => id === "requestAlerts" || typeof actions[id] === "function"}
      className={className}
    />
  );
}
