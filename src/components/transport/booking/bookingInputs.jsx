import { createElement, useEffect, useRef, useState } from "react";
import { FiMapPin, FiNavigation } from "react-icons/fi";

import DialCodeInput from "../../shared/DialCodeInput";
import {
  AddressAccuracyCaution,
  AddressAreaResolutionCard,
  AddressAreaStatusIcon,
  useAddressAccuracyCaution,
  useAddressAreaValidation,
} from "../../shared/AddressAreaValidation";
import SavedAddressSuggestions from "../../shared/savedAddresses/SavedAddressSuggestions";
import { searchLocations } from "../../../Backend/services/locationSearchService";
import { getBookingLocationInputValue } from "./bookingLocationPreferences";
import { t } from "../../../i18n";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";

// Pickup / drop-off field. Reaching it pops the passenger's saved places
// (about two at a time, the rest scroll); typing raises the same accuracy
// caution as every address field, and after "Enter manually" the map search
// suggestions take over.
// Shared by the ride form, the delivery form and the open-booking sheet.
export function AddressSuggestionInput({ icon, label, value, selectedPoint, center, savedPlaces = [], onChange, onSelect, onLocateMe, onDropPin, placeholder }) {
  useUiLocale();
  const [focused, setFocused] = useState(false);
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const inputRef = useRef(null);
  const validation = useAddressAreaValidation(value, { center, selectedPoint });
  const caution = useAddressAccuracyCaution(value, { gate: false, lockOnEdit: true });
  const locateMe = () => caution.act(onLocateMe);
  const dropPin = () => caution.act(onDropPin);

  useEffect(() => {
    if (!focused) return undefined;

    const text = String(value || "").trim();
    if (text.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return undefined;
    }

    let alive = true;
    const timer = window.setTimeout(async () => {
      try {
        setSearching(true);
        const results = await searchLocations(text, center, { limit: 6 });
        if (alive) setSuggestions(results || []);
      } catch {
        if (alive) setSuggestions([]);
      } finally {
        if (alive) setSearching(false);
      }
    }, 320);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [center, focused, value]);

  const typed = String(value || "").trim();
  const showingSavedPlace = savedPlaces.some((place) => getBookingLocationInputValue(place) === typed);
  const showSuggestions = focused && !caution.open && !showingSavedPlace && (searching || suggestions.length > 0 || typed.length >= 2);

  // A saved place carries its contact, so the caller can fill the name and
  // phone as well; search results only fill the address.
  function pickSavedPlace(place) {
    caution.act(() => onSelect(place, { saved: true }));
    setFocused(false);
    setSuggestions([]);
    inputRef.current?.blur();
  }

  return (
    <div className="min-w-0 space-y-1">
      <div className="relative">
        <label className="block min-w-0 space-y-1">
          <span className="inline-flex items-center gap-2 text-xs font-black uppercase text-gray-500">
            {translateUi(label)}
            <AddressAreaStatusIcon status={validation.status} />
          </span>
          <span className="relative block min-w-0">
            {createElement(icon, {
              size: 17,
              className: "absolute left-3 top-1/2 -translate-y-1/2 text-gray-400",
            })}
            <input
              ref={inputRef}
              value={value}
              onChange={caution.guardChange((event) => onChange(event.target.value))}
              {...caution.inputProps}
              onFocus={(event) => {
                caution.inputProps.onFocus(event);
                setFocused(true);
              }}
              onBlur={(event) => {
                caution.inputProps.onBlur(event);
                window.setTimeout(() => setFocused(false), 150);
              }}
              placeholder={translateUi(placeholder)}
              autoComplete="street-address"
              className="kt-address-entry-input h-12 w-full min-w-0 rounded-xl border border-gray-200 bg-gray-50 pl-10 pr-9 text-sm font-semibold outline-none focus:border-emerald-500"
            />
            <AddressAreaStatusIcon status={validation.status} className="absolute right-3 top-1/2 -translate-y-1/2" />
          </span>
        </label>

        <SavedAddressSuggestions
          open={focused && !caution.open}
          addresses={savedPlaces}
          query={value}
          icon={icon}
          onPick={pickSavedPlace}
          className="absolute inset-x-0 bottom-full z-30 mb-1"
        />

        <AddressAccuracyCaution
          cover
          open={caution.open}
          onLocateMe={locateMe}
          onDropPin={dropPin}
          onContinueWriting={() => {
            caution.dismiss();
            window.requestAnimationFrame(() => inputRef.current?.focus());
          }}
          title={t("addressBook.cautionTitle")}
          message={t("addressBook.cautionMessage")}
          details={t("urmall.biz.reg.accuracyDetails")}
          locateLabel={t("urride.booking.locateMe")}
          dropPinLabel={t("urride.booking.dropPin")}
          continueLabel={t("urmall.biz.reg.accuracyContinueWriting")}
          readMoreLabel={t("urmall.biz.reg.accuracyReadMore")}
          readLessLabel={t("urmall.biz.reg.accuracyReadLess")}
        />
      </div>

      {selectedPoint?.lat && selectedPoint?.lng ? (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700">
          {selectedPoint.country ? t("urride.booking.addressMatchedIn", { country: selectedPoint.country }) : t("urride.booking.addressMatched")}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-2">
        <button
          type="button"
          onClick={locateMe}
          className="kt-touchable inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-slate-950 px-3 text-xs font-black text-white hover:bg-slate-800"
        >
          <FiNavigation size={15} />
          {t("urride.booking.locateMe")}
        </button>
        <button
          type="button"
          onClick={dropPin}
          className="kt-touchable inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-black text-gray-700 hover:bg-gray-50"
        >
          <FiMapPin size={15} />
          {t("urride.booking.dropPin")}
        </button>
      </div>

      <AddressAreaResolutionCard
        validation={validation}
        onLocateMe={locateMe}
        onDropPin={dropPin}
      />

      {showSuggestions ? (
        <div className="max-h-56 overflow-y-auto rounded-2xl border border-gray-100 bg-white p-1 shadow-sm">
          {searching ? (
            <p className="px-3 py-3 text-xs font-black uppercase tracking-wide text-gray-400">{t("urride.booking.searchingAddresses")}</p>
          ) : suggestions.length ? (
            suggestions.map((place) => (
              <button
                key={place.id}
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  caution.act(() => onSelect(place));
                  setFocused(false);
                  setSuggestions([]);
                }}
                className="flex w-full min-w-0 gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-emerald-50"
              >
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                  {createElement(icon, { size: 16 })}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-black text-slate-950">{place.name}</span>
                  <span className="mt-0.5 block break-words text-xs font-bold leading-5 text-slate-500">
                    {[place.distance, place.address || place.fullAddress, place.country].filter(Boolean).join(" - ")}
                  </span>
                </span>
              </button>
            ))
          ) : (
            <p className="px-3 py-3 text-xs font-bold leading-5 text-gray-500">
              {t("urride.booking.noAddressMatch")}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function FormInput({ icon, label, value, onChange, placeholder, dialCountry }) {
  useUiLocale();
  // A phone field: the country code is fixed text and only the number is typed.
  const InputTag = dialCountry !== undefined ? DialCodeInput : "input";
  return (
    <label className="space-y-1">
      <span className="text-xs font-black uppercase text-gray-500">{translateUi(label)}</span>
      <span className="relative block">
        {createElement(icon, {
          size: 17,
          className: "absolute left-3 top-1/2 -translate-y-1/2 text-gray-400",
        })}
        <InputTag
          {...(dialCountry !== undefined ? { dialCountry } : {})}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={translateUi(placeholder)}
          className="h-12 w-full rounded-xl border border-gray-200 bg-gray-50 pl-10 pr-3 text-sm font-semibold outline-none focus:border-emerald-500"
        />
      </span>
    </label>
  );
}
