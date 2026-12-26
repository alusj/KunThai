import { useCallback, useEffect, useState } from "react";
import { RadioTower, Truck } from "lucide-react";

import OperatorButton from "./Operator/OperatorButton";
import SearchButton from "./SearchButton";
import NotificationButton from "./NotificationButton"
import MenuButton from "./MenuButton";
import Radar from "./Radar";
import TransportMenuDrawer from "./TransportMenuDrawer";
import PremiumHeader, { PremiumHeaderButton } from "../../shared/PremiumHeader";
import { uiText as translateUi } from "../../../i18n/index.js";
import CenteredModal from "../../shared/CenteredModal";
import {
  subscribeNotificationSeen,
} from "../../../Backend/services/notificationSeenStore";
import { lastOperationCount } from "../../../Backend/services/urrideOperationCount";
import { fetchTransportOperationBadgeState } from "../../services/transportHeaderService";
import { onLiveActivity } from "../../../Backend/services/liveActivity";
import { PLATFORM_NOTIFICATIONS_CHANGED_EVENT } from "../../../Backend/services/surfaceNotificationModels";
import { useI18n, t } from "../../../i18n";

const NO_ACTIVITY = { bookingCount: 0, notificationCount: 0, totalCount: 0, bookingItems: [] };

export default function Header({
  accountHint = null,
  accountTypeLoading = false,
  openBookingInHeader = false,
  onOpenBooking,
  companyAccount,
  companyLoading = false,
  operatorAccount,
  operatorLoading = false,
  notificationOpenRequest = 0,
  onActivityChange,
  onNotificationCountChange,
  onRegisterFleet,
  onViewCompany,
  onViewFleet,
  onViewTrip,
  onOpenEmergencyArea,
}) {
  useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [radarOpen, setRadarOpen] = useState(false);
  const [passengerNotificationCount, setPassengerNotificationCount] = useState(0);
  const [operatorActivity, setOperatorActivity] = useState(() => lastOperationCount(operatorAccount, companyAccount) || NO_ACTIVITY);
  const [fleetPickerOpen, setFleetPickerOpen] = useState(false);
  const operatorBadgeCount = operatorActivity.totalCount;

  // Booking-carrying fleets, deduped, so a booked operator can jump straight to
  // the fleet that needs action even when they run fleets across companies.
  const bookedFleets = (() => {
    const seen = new Map();
    for (const item of operatorActivity.bookingItems || []) {
      if (!item?.fleetId) continue;
      const existing = seen.get(item.fleetId);
      if (existing) existing.count += 1;
      else seen.set(item.fleetId, { fleetId: item.fleetId, fleetName: item.fleetName || t("urride.header.fleetFallback"), count: 1 });
    }
    return Array.from(seen.values());
  })();

  function handleOperatorOpen() {
    // The operator icon must open the operator's OWN surface (their operator
    // dashboard, or company workspace) so they can see and manage bookings.
    // onRegisterFleet already routes: operatorAccount -> operator dashboard,
    // companyAccount -> company workspace, neither -> registration chooser.
    //
    // It must NEVER route through onViewFleet: that opens the passenger-facing
    // FleetProfileScreen, which is exactly the "viewing as a passenger" bug an
    // operator hit after a passenger booked their ride.
    onRegisterFleet?.();
  }
  const hasOperatorAccount = Boolean(operatorAccount);
  const hasCompanyAccount = Boolean(companyAccount?.id || companyAccount?.companyName || companyAccount?.companyCode);
  const accountLoading = operatorLoading || companyLoading;
  // A fresh start: the entrance this account had last time shows at once.
  // Tapped before the live check answers, Transport opens a loading screen at
  // once and turns it into the right place when the check is done.
  const hintedEntrance = accountLoading && Boolean(accountHint?.operator || accountHint?.company);
  const handleNotificationCountChange = useCallback((count) => {
    setPassengerNotificationCount(Number(count || 0));
  }, []);

  useEffect(() => {
    onNotificationCountChange?.(passengerNotificationCount + operatorBadgeCount);
  }, [onNotificationCountChange, operatorBadgeCount, passengerNotificationCount]);

  useEffect(() => {
    let alive = true;
    let intervalId = null;

    async function refreshOperatorBadge() {
      if (!operatorAccount?.id && !companyAccount?.id) {
        if (alive) setOperatorActivity(NO_ACTIVITY);
        return;
      }

      try {
        const state = await fetchTransportOperationBadgeState(operatorAccount, companyAccount);
        if (alive) setOperatorActivity(state);
      } catch {
        // Keep the number shown; the next refresh asks again.
      }
    }

    // Accounts that were still loading: their last count, until the fresh one.
    const last = lastOperationCount(operatorAccount, companyAccount);
    if (last) setOperatorActivity(last);
    refreshOperatorBadge();
    // Events below drive live updates; this interval is only a missed-event
    // backstop, so it can run infrequently to save Egress.
    intervalId = window.setInterval(refreshOperatorBadge, 60000);
    const unsubscribeSeen = subscribeNotificationSeen(refreshOperatorBadge);
    window.addEventListener("transport-trip-updated", refreshOperatorBadge);
    window.addEventListener("transport-booking-created", refreshOperatorBadge);
    window.addEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshOperatorBadge);
    const stopLive = onLiveActivity("transport", refreshOperatorBadge);

    return () => {
      alive = false;
      stopLive();
      if (intervalId) window.clearInterval(intervalId);
      window.removeEventListener(PLATFORM_NOTIFICATIONS_CHANGED_EVENT, refreshOperatorBadge);
      unsubscribeSeen?.();
      window.removeEventListener("transport-trip-updated", refreshOperatorBadge);
      window.removeEventListener("transport-booking-created", refreshOperatorBadge);
    };
  }, [companyAccount, operatorAccount]);

  useEffect(() => {
    onActivityChange?.(menuOpen || searchOpen || notificationsOpen || radarOpen);
    return () => onActivityChange?.(false);
  }, [menuOpen, notificationsOpen, onActivityChange, radarOpen, searchOpen]);

  return (
    <>
      <PremiumHeader
        accent="emerald"
        centerIcon={Truck}
        title="UrRide"
        left={(
          <>
            {hintedEntrance ? (
              <OperatorButton
                badge={0}
                hasCompanyAccount={Boolean(accountHint?.company)}
                hasOperatorAccount={Boolean(accountHint?.operator)}
                onClick={() => onRegisterFleet?.(accountHint?.operator ? "operator" : "company")}
              />
            ) : accountLoading || accountTypeLoading ? (
              // Same placeholder UrMall's seller entry uses: until the operator
              // and company accounts are known, never show a guessed icon
              // (the "register" + flashing before "my fleet").
              <div
                className="kt-premium-icon-button kt-premium-icon-button-square kt-startup-shimmer rounded-full border-slate-200 bg-slate-200/70"
                data-loading-region="operator-entry"
                aria-hidden="true"
              />
            ) : openBookingInHeader ? (
              // Personal account: the registration slot books an open ride.
              <PremiumHeaderButton
                active
                accent="emerald"
                direction="urride-open-booking"
                icon={RadioTower}
                iconSize={18}
                label={translateUi("Open booking")}
                onClick={onOpenBooking}
              />
            ) : (
              <OperatorButton
                badge={operatorBadgeCount}
                hasCompanyAccount={hasCompanyAccount}
                hasOperatorAccount={hasOperatorAccount}
                onClick={handleOperatorOpen}
              />
            )}
            <Radar onOpenChange={setRadarOpen} onViewFleet={onViewFleet} />
          </>
        )}
        right={(
          <>
            <SearchButton onOpenChange={setSearchOpen} onViewCompany={onViewCompany} onViewFleet={onViewFleet} />
            <NotificationButton
              companyAccount={companyAccount}
              operatorAccount={operatorAccount}
              onOpenChange={setNotificationsOpen}
              onUnreadCountChange={handleNotificationCountChange}
              onViewFleet={onViewFleet}
              onViewTrip={onViewTrip}
              openRequest={notificationOpenRequest}
            />
            <MenuButton onClick={() => setMenuOpen(true)} />
          </>
        )}
      />

      <TransportMenuDrawer
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onViewFleet={onViewFleet}
        onOpenEmergencyArea={onOpenEmergencyArea}
      />

      <CenteredModal open={fleetPickerOpen} onClose={() => setFleetPickerOpen(false)} maxWidth="max-w-sm" labelledBy="fleet-picker-title">
        <h2 id="fleet-picker-title" className="text-lg font-black text-slate-950">{t("urride.header.openBookedFleetTitle")}</h2>
        <p className="mt-1 text-sm font-semibold leading-6 text-slate-500">{t("urride.header.openBookedFleetBody")}</p>
        <div className="mt-4 space-y-2">
          {bookedFleets.map((fleet) => (
            <button
              key={fleet.fleetId}
              type="button"
              onClick={() => {
                setFleetPickerOpen(false);
                onViewFleet?.(fleet.fleetId);
              }}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-left"
            >
              <span className="min-w-0 truncate text-sm font-black text-slate-950">{fleet.fleetName}</span>
              <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-xs font-black text-white">{fleet.count}</span>
            </button>
          ))}
        </div>
      </CenteredModal>
    </>
  );
}
