import { createElement, useEffect, useMemo, useRef, useState } from "react";
import {
  FiAlertTriangle,
  FiClock,
  FiCreditCard,
  FiMapPin,
  FiNavigation,
  FiPackage,
  FiPhone,
  FiRefreshCw,
  FiSend,
  FiTruck,
  FiUser,
  FiX,
} from "react-icons/fi";

import TransportCautionSheet, { PassengerBookingCautionBody } from "../shared/TransportCautionSheet";
import AppPortal from"../../shared/AppPortal";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
import { useBackSwipeRegistration } from "../../../Backend/hooks/useBackSwipe";
import { useBrowserBack } from "../../../Backend/hooks/useBrowserBack";
import { normalizeAreaLocation } from "../../shared/AddressAreaValidation";
import NearbyAreaScreen from "../NearbyAreaScreen";
import { getOnboardingProfile } from "../../../Backend/services/onboardingService";
import {
  getCountryPhoneHint,
  validateInternationalPhone,
} from "../../../data/globalCountryProfiles";
import { createTransportBooking } from "../../services/bookingService";
import { maxPassengersForVehicle } from "../../services/openBookingModels";
import { PassengerCountSelect, PickupTimeFields } from "./bookingFields";
import { earliestLaterPickupInput, isLaterPickup } from "../shared/tripTiming";
import {
  getNextTransportPlace,
  getTransportSavedPlaces,
  TRANSPORT_SAVED_PLACES_EVENT,
} from "../../services/passengerTransportService";
import { getSavedAddressContact } from "../../shared/savedAddresses/savedAddressModel";
import FrontPictureField from "../../shared/frontPicture/FrontPictureField";
import { haptics, sounds } from "../../../Backend/services/feedbackService";
import { fetchTransportFleets } from "../../services/transportFleetService";
import {
  calculateBookingRoute,
  describeFleetFare,
  formatBookingDistance,
} from "../../services/transportPricingService";
import { getPassengerFleetFilterOptions } from "../../../data/globalTransportCapabilities";
import { useI18n, t } from "../../../i18n";
import { getBookingPickerLabels } from "./bookingPickerLabels";
import {
  getBookingLocationInputValue,
  normalizeBookingLocationPoint,
  resolveBookingLocationPreferences,
} from "./bookingLocationPreferences";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import { requestPreciseLocation } from "../../services/preciseLocationAccess";
import { useLateHourGate } from "./useLateHourGate";
import { getTrustedNow } from "../../../Backend/services/serverClock";
import { useTransportPassengerSetting } from "../shared/useTransportPassengerSetting";
import MultiSeatNotice from "../shared/MultiSeatNotice";
import { bookingServiceFor, defaultFleetService, fleetServices } from "../../services/fleetServiceOffer";
import { deliveryBookingFields, EMPTY_DELIVERY_FIELDS } from "../../services/deliveryBooking";
import { AddressSuggestionInput, FormInput } from "./bookingInputs";
import DeliveryBookingForm from "./DeliveryBookingForm";
import { findDeliveryGap, kaiDeliveryKeys, parcelLabels, showDeliveryField, useDeliverySender } from "./deliveryFormSupport";
import DeliveryCautionBody from "./DeliveryCautionBody";
import StepButton from "../shared/StepButton";
import { KaiFilled, KaiHandoffNote } from "../../ai/KaiFilled";
import { changedKeys, kaiFilledKeys, useKaiFilled } from "../../ai/kaiFilledFields";

const PASSENGER_CAUTION_KEY = "kunthai-passenger-booking-caution-accepted";
const DELIVERY_CAUTION_KEY = "kunthai-delivery-booking-caution-accepted";

// The operator does both and the person has not said which they need (booked
// from the map, a saved operator, a badge): the form asks first.
function mustChooseService(target) {
  if (!target) return false;
  if (typeof target.chooseService === "boolean") return target.chooseService;
  if (["ride", "delivery"].includes(target.selection?.mode)) return false;
  return !target.fleet || fleetServices(target.fleet).length === 2;
}

function modeForFleet(fleet, fallback = "ride") {
  if (fallback === "delivery") return "delivery";
  if (fallback === "ride") return "ride";
  return defaultFleetService(fleet);
}

function selectionFromTarget(target) {
  if (target?.fleet) {
    // Send Delivery stays a delivery, even with an operator who also rides.
    const mode = bookingServiceFor(target.fleet, target.selection?.mode);
    return {
      mode,
      fleetType: target.fleet.fleetType || null,
      label: target.fleet.displayType || target.fleet.fleetType || t("urride.booking.selectedFleetLabel"),
    };
  }

  return {
    mode: target?.selection?.mode === "delivery" ? "delivery" : target?.selection?.mode === "ride" ? "ride" : "topRated",
    fleetType: target?.selection?.fleetType || null,
    label: target?.selection?.label || t("urride.booking.availableTransport"),
  };
}

function isFleetBookable(fleet) {
  const status = String(fleet?.activeStatus || fleet?.status || "").trim().toLowerCase();
  return ["active", "available", "online"].includes(status);
}

function isFleetNearby(fleet) {
  const distance = Number(fleet?.distanceKm || 0);
  const maxDistance = Number(fleet?.maxDistanceKm || 0);
  if (!Number.isFinite(distance) || distance <= 0) return true;
  if (!Number.isFinite(maxDistance) || maxDistance <= 0) return true;
  return distance <= maxDistance;
}

function hasText(value) {
  return String(value || "").trim().length > 1;
}

function getBookingRequirementMessage(form, mode, { operatorOnTrip = false } = {}) {
  if (!hasText(form.pickup)) return t("urride.booking.needPickup");
  if (!hasText(form.dropoff)) return t("urride.booking.needDropoff");
  if (!hasText(form.passengerName)) return t("urride.booking.needName");
  const phoneValidation = validateInternationalPhone(form.phone);
  if (!phoneValidation.valid) return phoneValidation.message;
  if (form.pickupTime === "schedule" && !form.scheduledAt) return t("urride.booking.needScheduledTime");
  // An operator on a trip right now can only be booked for later.
  if (operatorOnTrip && (form.pickupTime !== "schedule" || !isLaterPickup(form.scheduledAt))) return t("tripReminders.booking.busyNeedsLater");
  if (form.bookingMethod === "time" && Number(form.bookedHours || 0) <= 0) return t("urride.booking.needHours");
  if (mode === "delivery" && !hasText(form.packageDescription)) return t("urride.booking.needPackage");
  return "";
}

export default function TransportBookingDrawer({ open, target, onClose, onCreated, onLocateArea }) {
  useI18n();
  // Freeze the page behind the ride-booking drawer so it can't scroll or be
  // tapped while the drawer is open.
  useBodyScrollLock(open);
  // Android's Back and a swipe from the left edge close the drawer, which
  // follows the finger (data-swipe-follow).
  // The caution card covers it all, so there a swipe goes back at once.
  const [showPassengerCaution, setShowPassengerCaution] = useState(false);
  const requestBack = useBrowserBack(open, onClose, "transport-booking", { transient: true, swipe: showPassengerCaution ? "back" : "own" });
  const swipeRef = useBackSwipeRegistration(open, requestBack);
  const initialSelection = useMemo(() => selectionFromTarget(target), [target]);
  const [selection, setSelection] = useState(initialSelection);
  const [availableFleets, setAvailableFleets] = useState([]);
  const [loadingFleets, setLoadingFleets] = useState(false);
  const [routeEstimate, setRouteEstimate] = useState(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeMessage, setRouteMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { confirmLateHour, lateHourWarning } = useLateHourGate();
  const lateHourCheckingRef = useRef(false);
  const [status, setStatus] = useState("");
  // Whether `status` is a success (booking sent) message, tracked separately so
  // translated strings never need pattern matching for styling.
  const [statusSuccess, setStatusSuccess] = useState(false);
  // Why the booking did not go, shown right above the button that was tapped.
  const [sendError, setSendError] = useState("");
  const [searchCenter, setSearchCenter] = useState(null);
  const [storedSavedPlaces, setSavedPlaces] = useState(getTransportSavedPlaces);
  // Settings → UrRide → Saved place suggestions: off hides them in the form.
  const savedPlaceSuggestions = useTransportPassengerSetting("savedPlaceSuggestions");
  const savedPlaces = savedPlaceSuggestions ? storedSavedPlaces : [];
  // Remounts the pickup / drop-off fields each time the drawer opens, so the
  // addresses it opens with do not count as the passenger starting to type.
  const [locationSession, setLocationSession] = useState(0);
  const [areaPicker, setAreaPicker] = useState(null);
  const [dontShowPassengerCaution, setDontShowPassengerCaution] = useState(false);
  // The answers KAI filled keep a gold outline and a "KAI" tag until changed.
  const kai = useKaiFilled();
  const { mark: markKai, clear: clearKai } = kai;

  const [form, setForm] = useState({
    pickup: "",
    dropoff: "",
    pickupPoint: null,
    dropoffPoint: null,
    passengerName: "",
    phone: "",
    pickupTime: "now",
    scheduledAt: "",
    passengers: "1",
    packageDescription: "",
    ...EMPTY_DELIVERY_FIELDS,
    note: "",
    frontPictureUrl: "",
    bookingMethod: "distance",
    bookedHours: "1",
  });

  const activeAvailableFleets = useMemo(() => availableFleets.filter(isFleetBookable), [availableFleets]);
  const nearbyMatchingFleets = useMemo(() => availableFleets.filter(isFleetNearby), [availableFleets]);
  const nearbyActiveFleets = useMemo(() => nearbyMatchingFleets.filter(isFleetBookable), [nearbyMatchingFleets]);
  const selectedFleet = target?.fleet || null;
  const isDirectedBooking = Boolean(selectedFleet);
  const selectionCountry = selectedFleet?.countryCode ||
    selectedFleet?.country ||
    target?.selection?.countryCode ||
    target?.selection?.country ||
    form.pickupPoint?.countryCode ||
    form.pickupPoint?.country ||
    form.dropoffPoint?.countryCode ||
    form.dropoffPoint?.country ||
    "";
  const fleetTypes = useMemo(
    () => getPassengerFleetFilterOptions(selectionCountry, selection.mode),
    [selection.mode, selectionCountry],
  );
  const bookingTargetFleets = useMemo(
    () => (selectedFleet ? [selectedFleet] : nearbyMatchingFleets),
    [nearbyMatchingFleets, selectedFleet],
  );
  const bookingFleet = useMemo(() => {
    return selectedFleet || bookingTargetFleets[0] || activeAvailableFleets[0] || availableFleets[0] || null;
  }, [activeAvailableFleets, availableFleets, bookingTargetFleets, selectedFleet]);

  const displayFleet = bookingFleet;
  // Seats: the chosen fleet's vehicle, else the vehicle filter (motorbike 1,
  // tricycle 3, taxi 4); "any fleet" allows up to 4.
  const maxPassengers = maxPassengersForVehicle(selectedFleet?.fleetType || selection.fleetType);
  // Shown as "Busy" on the map: on a trip right now, so only "Schedule",
  // at least 30 minutes ahead (shared/tripTiming.js).
  const operatorOnTrip = selectedFleet?.liveAvailability === "busy";
  const bookingMode = modeForFleet(bookingFleet, selection.mode);
  const isDelivery = bookingMode === "delivery";
  const chooseService = mustChooseService(target);
  const sender = useDeliverySender(open && isDelivery);
  const bodyRef = useRef(null);
  const cautionsReadRef = useRef(new Set());
  const pricingInput = {
    // A parcel is priced by its route, never by the hour.
    bookingMethod: isDelivery ? "distance" : form.bookingMethod,
    distanceKm: routeEstimate?.distanceKm || 0,
    bookedHours: form.bookedHours,
  };
  const fareEstimate = translateUi(describeFleetFare(displayFleet, pricingInput));
  const deliveryGapNow = isDelivery ? deliveryNeeds() : null;
  const requirementMessage = isDelivery ? deliveryGapNow?.message || "" : getBookingRequirementMessage(form, bookingMode);
  const fleetMessage = !isDirectedBooking && loadingFleets
    ? t("urride.booking.checkingOperators")
    : !isDirectedBooking && !bookingTargetFleets.length
      ? t("urride.booking.noMatchingOperators")
      : "";
  const sendBlockMessage = requirementMessage || fleetMessage;
  const canSendBooking = !submitting && !routeLoading && !requirementMessage && bookingTargetFleets.length > 0;

  // The exact time is asked for now, so Send doesn't have to wait for it.
  useEffect(() => {
    if (open) getTrustedNow().catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!open) return;

    // Rides and deliveries each have their own notice, shown once per opening.
    const key = isDelivery ? DELIVERY_CAUTION_KEY : PASSENGER_CAUTION_KEY;
    setShowPassengerCaution(!cautionsReadRef.current.has(key) && localStorage.getItem(key) !== "true");
    setDontShowPassengerCaution(false);
  }, [open, isDelivery]);

  useEffect(() => {
    if (!open) cautionsReadRef.current.clear();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    getOnboardingProfile()
      .then((profile) => {
        if (!alive || !profile) return;
        const passengerName = String(profile.displayName || profile.fullName || profile.full_name || "").trim();
        const phone = String(profile.phone || profile.phoneNumber || profile.phone_number || "").trim();
        setForm((current) => ({
          ...current,
          passengerName: current.passengerName || passengerName,
          phone: current.phone || phone,
        }));
      })
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const nextSelection = selectionFromTarget(target);
    const draftForm = target?.draftForm || null;
    const preferredPickupPlace = getNextTransportPlace("pickup");
    const preferredDropoffPlace = getNextTransportPlace("dropoff");
    const preferredLocations = resolveBookingLocationPreferences({
      target,
      draftForm,
      preferredPickupPlace,
      preferredDropoffPlace,
    });
    setSelection(nextSelection);
    setSavedPlaces(getTransportSavedPlaces());
    setLocationSession((current) => current + 1);
    setStatus("");
    setRouteEstimate(null);
    setRouteMessage("");
    setAreaPicker(null);
    setForm((current) => ({
      ...current,
      ...(draftForm || {}),
      ...preferredLocations,
      packageDescription: draftForm?.packageDescription || "",
      ...EMPTY_DELIVERY_FIELDS,
      ...Object.fromEntries(Object.keys(EMPTY_DELIVERY_FIELDS).filter((key) => draftForm?.[key] !== undefined).map((key) => [key, draftForm[key]])),
      note: draftForm?.note || "",
      frontPictureUrl: draftForm?.frontPictureUrl || "",
    }));
    if (target?.fromKai && draftForm) {
      markKai(kaiFilledKeys(draftForm, nextSelection.mode === "delivery" ? kaiDeliveryKeys(draftForm) : [
        "pickup", "dropoff", "passengerName", "phone", "pickupTime", "passengers", "note", "bookingMethod",
        ...(draftForm.bookingMethod === "time" ? ["bookedHours"] : []),
      ]));
    } else {
      clearKai();
    }
  }, [open, target, markKai, clearKai]);

  useEffect(() => {
    if (open && operatorOnTrip && form.pickupTime !== "schedule") {
      setForm((current) => ({ ...current, pickupTime: "schedule" }));
    }
  }, [open, operatorOnTrip, form.pickupTime]);

  useEffect(() => {
    if (!open) return undefined;
    const refreshSavedPlaces = () => setSavedPlaces(getTransportSavedPlaces());
    window.addEventListener(TRANSPORT_SAVED_PLACES_EVENT, refreshSavedPlaces);
    return () => window.removeEventListener(TRANSPORT_SAVED_PLACES_EVENT, refreshSavedPlaces);
  }, [open]);

  useEffect(() => {
    if (!open || !navigator.geolocation) return undefined;

    let alive = true;
    // Booking: precise location for the pickup and the operator's distance.
    requestPreciseLocation();
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!alive) return;
        setSearchCenter({
          lat: coords.latitude,
          lng: coords.longitude,
          accuracy: coords.accuracy,
          label: t("urride.booking.currentArea"),
        });
      },
      () => {
        if (alive) setSearchCenter(null);
      },
      { enableHighAccuracy: true, maximumAge: 60000, timeout: 6500 },
    );

    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (Number(form.passengers) > maxPassengers) setForm((current) => ({ ...current, passengers: String(maxPassengers) }));
  }, [form.passengers, maxPassengers]);

  useEffect(() => {
    if (!selection.fleetType) return;
    if (fleetTypes.some((type) => type.value === selection.fleetType)) return;

    setSelection((current) => ({ ...current, fleetType: null }));
  }, [fleetTypes, selection.fleetType]);

  useEffect(() => {
    if (!open || (form.bookingMethod !== "distance" && !isDelivery) || !hasText(form.pickup) || !hasText(form.dropoff)) return undefined;

    let alive = true;
    const timer = window.setTimeout(async () => {
      try {
        setRouteLoading(true);
        setRouteMessage(t("urride.booking.calculatingRoute"));
        const nextRoute = await calculateBookingRoute(form.pickup, form.dropoff, {
          pickupPoint: form.pickupPoint,
          destinationPoint: form.dropoffPoint,
          center: searchCenter,
        });
        if (!alive) return;
        setRouteEstimate(nextRoute);
        setRouteMessage(t("urride.booking.routeSummary", { distance: formatBookingDistance(nextRoute.distanceKm) }) + (nextRoute.approximate ? t("urride.booking.routeApproxSuffix") : ""));
      } catch (error) {
        if (!alive) return;
        setRouteEstimate(null);
        setRouteMessage(inlineErrorMessage(error, t("urride.booking.routeError")));
      } finally {
        if (alive) setRouteLoading(false);
      }
    }, 650);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [
    form.bookingMethod,
    form.dropoff,
    form.dropoffPoint,
    form.pickup,
    form.pickupPoint,
    isDelivery,
    open,
    searchCenter,
  ]);

  useEffect(() => {
    if (!open) return undefined;

    if (target?.fleet) {
      setAvailableFleets([target.fleet]);
      setLoadingFleets(false);
      return undefined;
    }

    let alive = true;
    setLoadingFleets(true);

    fetchTransportFleets({
      mode: selection.mode,
      fleetType: selection.fleetType || null,
    })
      .then((fleets) => {
        if (!alive) return;

        setAvailableFleets(fleets);
      })
      .catch((error) => {
        if (alive) {
          setAvailableFleets([]);
          setStatus(inlineErrorMessage(error, t("urride.booking.noOperatorsAvailable")));
        }
      })
      .finally(() => {
        if (alive) setLoadingFleets(false);
      });

    return () => {
      alive = false;
    };
  }, [open, selection, target]);

  if (!open) return null;

  // What the delivery form still needs: { message, field }, or null.
  function deliveryNeeds() {
    const gap = findDeliveryGap(form, sender);
    if (gap) return { field: gap.field, message: t(`urrideDelivery.need.${gap.key}`) };
    if (form.pickupTime === "schedule" && !form.scheduledAt) return { field: "time", message: t("urride.booking.needScheduledTime") };
    if (operatorOnTrip && (form.pickupTime !== "schedule" || !isLaterPickup(form.scheduledAt))) return { field: "time", message: t("tripReminders.booking.busyNeedsLater") };
    if (!form.senderConfirmed) return { field: "confirm", message: t("urrideDelivery.need.confirm") };
    return null;
  }

  function updateForm(patch) {
    kai.drop(...changedKeys(patch), ...(patch.scheduledAt !== undefined ? ["pickupTime"] : []));
    setForm((current) => ({ ...current, ...patch }));
    setSendError("");
  }

  function updateSelection(patch) {
    setSelection((current) => ({ ...current, ...patch }));
  }

  function acceptPassengerCaution() {
    cautionsReadRef.current.add(isDelivery ? DELIVERY_CAUTION_KEY : PASSENGER_CAUTION_KEY);
    if (dontShowPassengerCaution) {
      localStorage.setItem(isDelivery ? DELIVERY_CAUTION_KEY : PASSENGER_CAUTION_KEY, "true");
    }
    setShowPassengerCaution(false);
  }

  function openBookingLocationPicker(kind, start = "current") {
    setAreaPicker({ kind, start });
    setStatus("");
  }

  function acceptBookingLocation(location) {
    const nextLocation = normalizeAreaLocation(location, areaPicker?.kind === "pickup" ? form.pickup : form.dropoff);
    const nextPoint = normalizeBookingLocationPoint(nextLocation);
    if (!nextPoint) return;

    setStatusSuccess(false);
    if (areaPicker?.kind === "pickup") {
      updateForm({
        pickup: getBookingLocationInputValue(nextPoint),
        pickupPoint: nextPoint,
      });
      setStatus(t("urride.booking.pickupAdded", { address: nextPoint.address }));
    } else {
      updateForm({
        dropoff: getBookingLocationInputValue(nextPoint),
        dropoffPoint: nextPoint,
      });
      setStatus(t("urride.booking.dropoffAdded", { address: nextPoint.address }));
    }
    setAreaPicker(null);
  }

  function buildBookingAreaDestination(kind) {
    const pickupText = form.pickup.trim();
    const dropoffText = form.dropoff.trim();
    const areaText = kind === "pickup" ? pickupText : dropoffText || pickupText;
    const areaPoint = kind === "pickup" ? form.pickupPoint : form.dropoffPoint;

    if (!areaText) return null;

    return {
      id: `booking-${kind}-${Date.now()}`,
      type: "transport-booking",
      name: areaPoint?.name || areaText,
      label: areaPoint?.label || areaPoint?.name || areaText,
      address: areaPoint?.address || areaText,
      category: kind === "pickup" ? "Pickup" : "Destination",
      status: "community",
      description:
        kind === "pickup"
          ? t("urride.booking.pickupAreaDescription")
          : t("urride.booking.routeDescription", { pickup: pickupText || t("urride.booking.currentLocationFallback"), dropoff: dropoffText || areaText }),
      searchQuery: areaText,
      pickup: pickupText,
      destination: dropoffText,
      ...(areaPoint ? { lat: areaPoint.lat, lng: areaPoint.lng, country: areaPoint.country, countryCode: areaPoint.countryCode } : {}),
      fleetId: null,
    };
  }

  function handleLocateArea(kind) {
    const destination = buildBookingAreaDestination(kind);

    if (!destination) {
      setStatusSuccess(false);
      setStatus(kind === "pickup" ? t("urride.booking.needPickupLocate") : t("urride.booking.needDropoffRoute"));
      return;
    }

    onLocateArea?.(destination, {
      autoRoute: true,
      returnTo: "booking",
      bookingTarget: {
        ...target,
        selection,
        chooseService,
        fleet: selectedFleet,
        draftForm: form,
      },
    });
  }

  async function sendBooking() {
    setStatus("");
    setSendError("");
    setStatusSuccess(false);

    if (deliveryGapNow) {
      // Say what is missing and bring it into view.
      haptics.doubleShake("transport");
      showDeliveryField(bodyRef.current, deliveryGapNow.field);
      return;
    }
    const nextRequirementMessage = isDelivery ? "" : getBookingRequirementMessage(form, bookingMode, { operatorOnTrip });
    if (nextRequirementMessage) {
      setStatus(nextRequirementMessage);
      return;
    }

    // Late evening, night or early morning in the booking country: the
    // passenger must read and accept the safety warning before booking.
    if (lateHourCheckingRef.current) return;
    lateHourCheckingRef.current = true;
    const lateHourAccepted = await confirmLateHour({
      country: selectionCountry,
      longitude: form.pickupPoint?.lng ?? form.pickupPoint?.longitude ?? null,
      delivery: isDelivery,
    }).finally(() => { lateHourCheckingRef.current = false; });
    if (!lateHourAccepted) return;

    try {
      setSubmitting(true);
      let resolvedRoute = routeEstimate;
      if ((form.bookingMethod === "distance" || isDelivery) && !resolvedRoute) {
        setRouteLoading(true);
        resolvedRoute = await calculateBookingRoute(form.pickup, form.dropoff, {
          pickupPoint: form.pickupPoint,
          destinationPoint: form.dropoffPoint,
          center: searchCenter,
        });
        setRouteEstimate(resolvedRoute);
        setRouteMessage(t("urride.booking.routeSummary", { distance: formatBookingDistance(resolvedRoute.distanceKm) }) + (resolvedRoute.approximate ? t("urride.booking.routeApproxSuffix") : ""));
      }

      if (!bookingTargetFleets.length) {
        throw new Error(t("urride.booking.noOperatorsAvailable"));
      }

      const nextBookingMode = modeForFleet(bookingFleet || null, selection.mode);
      haptics.medium("transport");
      const booking = await createTransportBooking({
        ...form,
        fleet: bookingFleet || null,
        fleetId: null,
        targetFleets: bookingTargetFleets,
        mode: nextBookingMode,
        pickup: form.pickup,
        dropoff: form.dropoff,
        bookingMethod: form.bookingMethod,
        bookedHours: form.bookingMethod === "time" ? Number(form.bookedHours) : null,
        ...(isDelivery ? deliveryBookingFields(form, sender, parcelLabels()) : {}),
        distanceKm: resolvedRoute?.distanceKm || null,
        pickupPoint: resolvedRoute?.pickupPoint || form.pickupPoint || null,
        destinationPoint: resolvedRoute?.destinationPoint || form.dropoffPoint || null,
      });

      sounds.success("transport");
      setStatus(
        isDirectedBooking
          ? t("urride.booking.sentDirect", { operator: selectedFleet?.operatorName || selectedFleet?.fleetName || t("urride.booking.selectedOperatorFallback") })
          : booking?.notifiedFleetCount > 1
          ? t("urride.booking.sentMultiple", { count: booking.notifiedFleetCount })
          : t("urride.booking.sentSingle"),
      );
      setStatusSuccess(true);

      onCreated?.(booking);
    } catch (error) {
      haptics.doubleShake("transport");
      setSendError(inlineErrorMessage(error, t("urride.booking.sendError")));
      setStatusSuccess(false);
    } finally {
      setSubmitting(false);
      setRouteLoading(false);
    }
  }

  return (
    <AppPortal>
      <div className="fixed inset-0 z-[1200] flex justify-end">
        <button
          type="button"
          aria-label={t("urride.booking.closeOverlay")}
          onClick={onClose}
          className="kt-backdrop absolute inset-0"
        />

        <aside
          ref={swipeRef}
          data-back-swipe-scope
          data-swipe-follow
          data-gesture-layer="active"
          className="kt-panel-enter relative flex h-full w-full max-w-2xl flex-col overflow-hidden bg-gray-50 shadow-2xl"
        >
          <header className="kt-header-glass kt-safe-panel-header flex shrink-0 items-center justify-between px-4 sm:px-5">
            {isDelivery ? (
              <div className="flex min-w-0 items-center gap-3" data-testid="delivery-booking-header">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-500 text-slate-950">
                  <FiPackage size={21} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-xl font-black text-gray-950">{t("urrideDelivery.title")}</h2>
                  {selectedFleet ? (
                    <p className="truncate text-sm font-bold text-gray-600">
                      {t("urrideDelivery.with", { operator: selectedFleet.operatorName || selectedFleet.fleetName || t("urride.booking.selectedOperatorFallback") })}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
            <div className="min-w-0">
              <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-700">
                {t("urride.booking.headerEyebrow")}
              </p>
              <h2 className="mt-1 truncate text-xl font-black text-gray-950">
                {t("urride.booking.headerRide")}
              </h2>
            </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="kt-touchable flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
              aria-label={t("urride.booking.close")}
            >
              <FiX size={20} />
            </button>
          </header>

          <div ref={bodyRef} className="kt-panel-scroll min-h-0 flex-1 px-4 pb-24 pt-4 sm:px-5">
            <KaiHandoffNote show={kai.any} action={isDelivery ? t("urrideDelivery.send") : t("urride.booking.saveNotify")} className="mb-4" />
            {chooseService ? (
              <ServiceSwitch value={bookingMode} onChange={(mode) => updateSelection({ mode })} />
            ) : null}
            {status ? (
              <p
                className={`mb-4 rounded-xl p-3 text-sm font-bold ${
                  statusSuccess ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                }`}
              >
                {translateUi(status)}
              </p>
            ) : null}

            {isDelivery ? (
              <DeliveryBookingForm
                form={form}
                onChange={updateForm}
                sender={sender}
                kai={kai}
                savedPlaces={savedPlaces}
                searchCenter={searchCenter}
                session={locationSession}
                routeLoading={routeLoading}
                routeMessage={routeMessage}
                hasRoute={Boolean(routeEstimate)}
                carries={selectedFleet?.deliveryItems || []}
                onPickLocation={openBookingLocationPicker}
                disabled={submitting}
                pickupTime={(
                  <div data-delivery-field="time" className="grid gap-2">
                    {operatorOnTrip ? (
                      <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold leading-5 text-amber-900">
                        {t("tripReminders.booking.busyNotice")}
                      </p>
                    ) : null}
                    <PickupTimeFields
                      pickupTime={form.pickupTime}
                      scheduledAt={form.scheduledAt}
                      allowNow={!operatorOnTrip}
                      minScheduledAt={operatorOnTrip ? earliestLaterPickupInput() : ""}
                      onChange={updateForm}
                    />
                  </div>
                )}
                fare={displayFleet ? (
                  <section className="flex items-center gap-3 rounded-3xl border border-gray-200 bg-white p-4 shadow-sm">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-emerald-50 text-emerald-700"><FiCreditCard size={20} aria-hidden="true" /></span>
                    <span className="min-w-0">
                      <span className="block text-[13px] font-black text-gray-800">{t("urrideDelivery.fare")}</span>
                      <span className="block text-base font-black text-gray-950">{fareEstimate}</span>
                    </span>
                  </section>
                ) : null}
              />
            ) : (
              <>
            <section className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm">
              <KaiFilled on={kai.has("bookingMethod")} labelled>
              <label className="block space-y-1">
                <span className="text-xs font-black uppercase tracking-[0.16em] text-emerald-700">{t("urride.booking.chooseMethod")}</span>
                <select
                  value={form.bookingMethod}
                  onChange={(event) => updateForm({ bookingMethod: event.target.value })}
                  className="h-12 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm font-black text-gray-950 outline-none focus:border-emerald-500"
                >
                  <option value="distance">{t("urride.booking.byDistance")}</option>
                  <option value="time">{t("urride.booking.byTime")}</option>
                </select>
              </label>
              </KaiFilled>
              <p className="mt-2 text-xs font-semibold leading-5 text-gray-500">
                {form.bookingMethod === "time"
                  ? t("urride.booking.methodHintTime")
                  : t("urride.booking.methodHintDistance")}
              </p>
            </section>

            <section className="mt-4 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              {!isDirectedBooking ? <div className="grid gap-3 md:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-xs font-black uppercase text-gray-500">{t("urride.booking.service")}</span>
                  <select
                    value={selection.mode}
                    onChange={(event) => updateSelection({ mode: event.target.value })}
                    className="h-12 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm font-black text-gray-950 outline-none focus:border-emerald-500"
                  >
                    <option value="topRated">{t("urride.booking.anyService")}</option>
                    <option value="ride">{t("urride.booking.ride")}</option>
                    <option value="delivery">{t("urride.booking.delivery")}</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-xs font-black uppercase text-gray-500">{t("urride.booking.fleetType")}</span>
                  <select
                    value={selection.fleetType || ""}
                    onChange={(event) => updateSelection({ fleetType: event.target.value || null })}
                    className="h-12 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm font-black text-gray-950 outline-none focus:border-emerald-500"
                  >
                    {fleetTypes.map((type) => (
                      <option key={type.value || "all"} value={type.value}>{translateUi(type.label)}</option>
                    ))}
                  </select>
                </label>
              </div> : null}

              {isDirectedBooking ? (
                <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4">
                  <p className="text-xs font-black uppercase tracking-wide text-blue-700">{t("urride.booking.directBooking")}</p>
                  <p className="mt-1 text-lg font-black text-blue-950">
                    {selectedFleet?.operatorName || selectedFleet?.fleetName || t("urride.booking.selectedOperator")}
                  </p>
                  <p className="mt-1 text-xs font-semibold leading-5 text-blue-800">
                    {t("urride.booking.directNotice")}
                  </p>
                  <p className="mt-2 text-xs font-black text-blue-700">
                    {[selectedFleet?.operatorId, selectedFleet?.displayType || selectedFleet?.fleetType, selectedFleet?.plateNumber]
                      .filter(Boolean)
                      .join(" - ")}
                  </p>
                </div>
              ) : <div className="mt-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-3">
                <p className="text-sm font-black text-emerald-950">{t("urride.booking.openRequest")}</p>
                <p className="mt-1 text-xs font-semibold leading-5 text-emerald-800">
                  {t("urride.booking.openRequestBody")}
                </p>
                <p className="mt-2 text-xs font-black text-emerald-700">
                  {loadingFleets
                    ? t("urride.booking.checkingMatching")
                    : t(bookingTargetFleets.length === 1 ? "urride.booking.operatorsReadyOne" : "urride.booking.operatorsReady", { count: bookingTargetFleets.length, active: nearbyActiveFleets.length })}
                </p>
              </div>}

              {displayFleet ? (
                <div className="mt-4 grid gap-2 rounded-xl bg-gray-50 p-3 text-sm font-semibold text-gray-600 sm:grid-cols-2">
                  <InfoLine
                    icon={FiTruck}
                    label={t("urride.booking.requestLabel")}
                    value={isDirectedBooking
                      ? t("urride.booking.onlyNotified", { operator: selectedFleet?.operatorName || selectedFleet?.fleetName || t("urride.booking.selectedOperatorFallback") })
                      : t(bookingTargetFleets.length === 1 ? "urride.booking.countNotifiedOne" : "urride.booking.countNotified", { count: bookingTargetFleets.length })}
                  />
                  <InfoLine icon={FiNavigation} label={t("urride.booking.locationLabel")} value={displayFleet.currentLocation || displayFleet.lastKnownLocation} />
                  <InfoLine
                    icon={FiClock}
                    label={t("urride.booking.operatorStatusLabel")}
                    value={
                      isFleetBookable(displayFleet)
                        ? isDirectedBooking ? t("urride.booking.selectedActiveNow") : t("urride.booking.oneMatchingActive")
                        : t("urrideReach.offlineReached")
                    }
                  />
                  <InfoLine icon={FiCreditCard} label={t("urride.booking.fareLabel")} value={fareEstimate} />
                </div>
              ) : null}
            </section>

            <section className="mt-4 rounded-2xl border border-emerald-100 bg-emerald-50 p-4">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-emerald-700">
                  <FiCreditCard size={19} />
                </span>
                <div>
                  <p className="text-sm font-black text-emerald-950">{t("urride.booking.calculatedFare")}</p>
                  <p className="mt-1 text-sm font-black text-emerald-700">{fareEstimate}</p>
                  <p className="mt-1 text-xs font-semibold leading-5 text-emerald-800">
                    {form.bookingMethod === "distance"
                      ? t("urride.booking.fareHintDistance", { route: routeEstimate ? t("urride.booking.fareHintRoutePart", { distance: formatBookingDistance(routeEstimate.distanceKm) }) : "" })
                      : t(Number(form.bookedHours || 0) === 1 ? "urride.booking.fareHintTimeOne" : "urride.booking.fareHintTime", { hours: Number(form.bookedHours || 0) })}
                  </p>
                </div>
              </div>
            </section>

            <section className="mt-4 grid gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="grid gap-3 md:grid-cols-2">
                <KaiFilled on={kai.has("pickup")} labelled>
                <AddressSuggestionInput
                  key={`pickup-${locationSession}`}
                  icon={FiMapPin}
                  savedPlaces={savedPlaces}
                  label={t("urride.booking.pickupPointLabel")}
                  value={form.pickup}
                  selectedPoint={form.pickupPoint}
                  center={searchCenter || form.dropoffPoint}
                  onChange={(value) => updateForm({ pickup: value, pickupPoint: null })}
                  onSelect={(place, { saved = false } = {}) => {
                    const contact = saved ? getSavedAddressContact(place) : {};
                    updateForm({
                      pickup: getBookingLocationInputValue(place),
                      pickupPoint: normalizeBookingLocationPoint(place),
                      ...(contact.name ? { passengerName: contact.name } : {}),
                      ...(contact.phone ? { phone: contact.phone } : {}),
                      ...(contact.frontPictureUrl ? { frontPictureUrl: contact.frontPictureUrl } : {}),
                    });
                  }}
                  onLocateMe={() => openBookingLocationPicker("pickup", "current")}
                  onDropPin={() => openBookingLocationPicker("pickup", "dropPin")}
                  placeholder={t("urride.booking.pickupPlaceholder")}
                />
                </KaiFilled>

                <KaiFilled on={kai.has("dropoff")} labelled>
                <AddressSuggestionInput
                  key={`dropoff-${locationSession}`}
                  icon={FiNavigation}
                  savedPlaces={savedPlaces}
                  label={t("urride.booking.dropoffPointLabel")}
                  value={form.dropoff}
                  selectedPoint={form.dropoffPoint}
                  center={form.pickupPoint || searchCenter}
                  onChange={(value) => updateForm({ dropoff: value, dropoffPoint: null })}
                  onSelect={(place) => updateForm({ dropoff: getBookingLocationInputValue(place), dropoffPoint: normalizeBookingLocationPoint(place) })}
                  onLocateMe={() => openBookingLocationPicker("dropoff", "current")}
                  onDropPin={() => openBookingLocationPicker("dropoff", "dropPin")}
                  placeholder={t("urride.booking.dropoffPlaceholder")}
                />
                </KaiFilled>

                <KaiFilled on={kai.has("passengerName")} labelled>
                <FormInput
                  icon={FiUser}
                  label={t("urride.booking.passengerName")}
                  value={form.passengerName}
                  onChange={(value) => updateForm({ passengerName: value })}
                  placeholder={t("urride.booking.passengerNamePlaceholder")}
                />
                </KaiFilled>

                <KaiFilled on={kai.has("phone")} labelled>
                <FormInput
                  icon={FiPhone}
                  label={t("urride.booking.phone")}
                  value={form.phone}
                  dialCountry=""
                  onChange={(value) => updateForm({ phone: value })}
                  placeholder={getCountryPhoneHint()}
                />
                </KaiFilled>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <LocateAreaButton
                  icon={FiMapPin}
                  label={t("urride.booking.locatePickup")}
                  detail={t("urride.booking.locatePickupDetail")}
                  disabled={!hasText(form.pickup)}
                  onClick={() => handleLocateArea("pickup")}
                />
                <LocateAreaButton
                  icon={FiNavigation}
                  label={t("urride.booking.routeDropoff")}
                  detail={t("urride.booking.routeDropoffDetail")}
                  disabled={!hasText(form.dropoff)}
                  onClick={() => handleLocateArea("dropoff")}
                  primary
                />
              </div>

              {form.bookingMethod === "distance" ? (
                <div className={`flex items-center gap-3 rounded-2xl border px-3 py-3 text-sm font-bold ${
                  routeEstimate ? "border-emerald-100 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600"
                }`}>
                  <FiRefreshCw className={routeLoading ? "animate-spin" : ""} size={17} />
                  <span>{routeMessage || t("urride.booking.routePlaceholder")}</span>
                </div>
              ) : (
                <KaiFilled on={kai.has("bookedHours")} labelled>
                <label className="block space-y-1">
                  <span className="text-xs font-black uppercase text-gray-500">{t("urride.booking.numberOfHours")}</span>
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={form.bookedHours}
                    onChange={(event) => updateForm({ bookedHours: event.target.value })}
                    className="h-12 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm font-black text-gray-950 outline-none focus:border-emerald-500"
                  />
                </label>
                </KaiFilled>
              )}

              {operatorOnTrip ? (
                <p role="note" data-testid="booking-operator-on-trip" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold leading-5 text-amber-900">
                  {t("tripReminders.booking.busyNotice")}
                </p>
              ) : null}
              <KaiFilled on={kai.has("pickupTime")} labelled>
              <PickupTimeFields
                pickupTime={form.pickupTime}
                scheduledAt={form.scheduledAt}
                allowNow={!operatorOnTrip}
                minScheduledAt={operatorOnTrip ? earliestLaterPickupInput() : ""}
                onChange={updateForm}
              />
              </KaiFilled>

                <KaiFilled on={kai.has("passengers")} labelled>
                <label className="block space-y-1">
                  <span className="text-xs font-black uppercase text-gray-500">{t("urride.booking.passengers")}</span>
                  <PassengerCountSelect value={form.passengers} max={maxPassengers} onChange={(value) => updateForm({ passengers: value })} />
                </label>
                </KaiFilled>
                <MultiSeatNotice variant="booking" seats={maxPassengers} />

              <KaiFilled on={kai.has("note")} labelled>
              <label className="block space-y-1">
                <span className="text-xs font-black uppercase text-gray-500">{t("urride.booking.tripNote")}</span>
                <textarea
                  value={form.note}
                  onChange={(event) => updateForm({ note: event.target.value })}
                  rows={4}
                  placeholder={t("urride.booking.tripNotePlaceholder")}
                  className="w-full resize-none rounded-xl border border-gray-200 bg-gray-50 px-3 py-3 text-sm font-semibold outline-none focus:border-emerald-500"
                />
              </label>
              </KaiFilled>

              <FrontPictureField
                value={form.frontPictureUrl}
                onChange={(value) => updateForm({ frontPictureUrl: value })}
                disabled={submitting}
              />
            </section>

            <section className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex items-start gap-3">
                <FiAlertTriangle className="mt-0.5 shrink-0 text-amber-700" size={20} />
                <div>
                  <p className="text-sm font-black text-amber-900">{t("urride.booking.paymentNotice")}</p>
                  <p className="mt-1 text-xs font-semibold leading-5 text-amber-800">
                    {t("urride.booking.paymentNoticeBody")}
                  </p>
                </div>
              </div>
            </section>
              </>
            )}
          </div>

          <footer className="kt-safe-panel-footer shrink-0 border-t border-gray-100 bg-white px-4 sm:px-5">
            <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
              {sendError ? (
                <p role="alert" data-testid="booking-send-error" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-bold leading-5 text-red-700">{translateUi(sendError)}</p>
              ) : (
              <p className={`text-xs font-semibold leading-5 ${sendBlockMessage ? "text-gray-500" : "text-emerald-700"}`}>
                {requirementMessage || fleetMessage || (isDelivery && isDirectedBooking
                  ? t("urrideDelivery.ready", { operator: selectedFleet?.operatorName || selectedFleet?.fleetName || t("urride.booking.selectedOperatorFallback") })
                  : isDirectedBooking
                  ? t("urride.booking.readyDirected", { mode: bookingMode === "delivery" ? t("urride.booking.modeNounDelivery") : t("urride.booking.modeNounRide"), operator: selectedFleet?.operatorName || selectedFleet?.fleetName || t("urride.booking.selectedOperatorFallback") })
                  : t("urride.booking.readyOpen", { mode: bookingMode === "delivery" ? t("urride.booking.modeNounDelivery") : t("urride.booking.modeNounRide") }))}
              </p>
              )}

              <StepButton
                onClick={sendBooking}
                busy={submitting}
                // The delivery button always answers: it says and shows what is missing.
                disabled={isDelivery ? routeLoading || Boolean(fleetMessage) : !canSendBooking}
                tone={isDelivery ? "parcel" : "primary"}
                icon={FiSend}
                label={isDelivery ? t("urrideDelivery.send") : t("urride.booking.saveNotify")}
                busyLabel={isDelivery ? t("urrideDelivery.sending") : t("urride.booking.saving")}
                data-testid="booking-send"
                className="h-12 px-5"
              />
            </div>
          </footer>
        </aside>

        {lateHourWarning}

        {showPassengerCaution ? (
          <TransportCautionSheet
            icon={FiAlertTriangle}
            eyebrow={isDelivery ? "" : t("urride.booking.cautionEyebrow")}
            title={isDelivery ? t("urrideDelivery.cautionTitle") : t("urride.booking.cautionTitle")}
            titleId="passenger-booking-caution-title"
            dontShowAgain={dontShowPassengerCaution}
            onDontShowAgainChange={setDontShowPassengerCaution}
            dontShowLabel={t("urride.booking.cautionDontShow")}
            confirmLabel={t("urride.booking.cautionAccept")}
            onConfirm={acceptPassengerCaution}
            requireScroll
          >
            {isDelivery ? <DeliveryCautionBody /> : <PassengerBookingCautionBody />}
          </TransportCautionSheet>
        ) : null}

        {areaPicker ? (
          <div className="fixed inset-0 z-[1200] bg-slate-950">
            <NearbyAreaScreen
              mode="businessLocationPicker"
              pickerStart={areaPicker.start}
              pickerLabels={getBookingPickerLabels(areaPicker.kind, bookingMode)}
              backLabel={t("urride.booking.pickerBack")}
              onBack={() => setAreaPicker(null)}
              onLocationPicked={acceptBookingLocation}
            />
          </div>
        ) : null}
      </div>
    </AppPortal>
  );
}

// Booking an operator who takes both: which of the two is it?
function ServiceSwitch({ value, onChange }) {
  return (
    <div className="mb-4 grid grid-cols-2 gap-2 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-sm" role="radiogroup" aria-label={t("urride.booking.service")} data-testid="booking-service-switch">
      {[
        { mode: "ride", icon: FiUser, label: t("urride.booking.headerRide"), on: "bg-emerald-600 text-white" },
        { mode: "delivery", icon: FiPackage, label: t("urrideDelivery.title"), on: "bg-amber-500 text-slate-950" },
      ].map((item) => (
        <button
          key={item.mode}
          type="button"
          role="radio"
          aria-checked={value === item.mode}
          onClick={() => onChange(item.mode)}
          className={`kt-pressable flex min-h-12 min-w-0 items-center justify-center gap-2 rounded-xl px-2 text-sm font-black ${value === item.mode ? item.on : "text-gray-600"}`}
        >
          {createElement(item.icon, { size: 17, "aria-hidden": true, className: "shrink-0" })}
          <span className="min-w-0 leading-5">{item.label}</span>
        </button>
      ))}
    </div>
  );
}

function LocateAreaButton({ icon, label, detail, disabled, onClick, primary = false }) {
  useUiLocale();
  const enabledClass = primary
    ? "border-emerald-200 bg-slate-950 text-white shadow-sm shadow-slate-200/70 hover:bg-slate-900"
    : "border-emerald-100 bg-emerald-50 text-emerald-800 hover:border-emerald-200 hover:bg-emerald-100";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`kt-touchable flex min-h-14 items-center gap-3 rounded-2xl border px-3 py-2 text-left transition ${
        disabled ? "border-gray-200 bg-gray-100 text-gray-400" : enabledClass
      }`}
    >
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${primary && !disabled ? "bg-white/10" : "bg-white"}`}>
        {createElement(icon, { size: 18 })}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-black">{translateUi(label)}</span>
        <span className={`block truncate text-xs font-bold ${primary && !disabled ? "text-white/70" : "text-current opacity-70"}`}>
          {translateUi(detail)}
        </span>
      </span>
    </button>
  );
}

function InfoLine({ icon, label, value }) {
  useUiLocale();
  return (
    <div className="flex min-w-0 items-center gap-2">
      {createElement(icon, { size: 15, className: "shrink-0 text-gray-500" })}
      <span className="min-w-0">
        <span className="mr-1 text-xs font-black uppercase text-gray-400">{translateUi(label)}:</span>
        <span className="break-words">{value || t("urride.booking.pending")}</span>
      </span>
    </div>
  );
}
