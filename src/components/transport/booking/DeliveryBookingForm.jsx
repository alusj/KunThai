import { createElement } from "react";
import {
  FiAlertTriangle,
  FiBox,
  FiCheck,
  FiMapPin,
  FiNavigation,
  FiPackage,
  FiPhone,
  FiRefreshCw,
  FiShield,
  FiUser,
} from "react-icons/fi";

import { KaiFilled } from "../../ai/KaiFilled";
import Photo from "../../shared/Photo";
import FrontPictureField from "../../shared/frontPicture/FrontPictureField";
import { getSavedAddressContact } from "../../shared/savedAddresses/savedAddressModel";
import { haptics } from "../../../Backend/services/feedbackService";
import { getCountryPhoneHint } from "../../../data/globalCountryProfiles";
import { t, useI18n } from "../../../i18n";
import { uiText as translateUi } from "../../../i18n/index.js";
import { PARCEL_KINDS, PARCEL_SIZES } from "../../services/deliveryBooking";
import { AddressSuggestionInput, FormInput } from "./bookingInputs";
import { getBookingLocationInputValue, normalizeBookingLocationPoint } from "./bookingLocationPreferences";
import { PARCEL_KIND_ICONS, parcelKindLabel } from "./deliveryFormSupport";
import { useKunThaiPerson } from "./useKunThaiPerson";

function Label({ children }) {
  return <span className="block text-[13px] font-black text-gray-800">{children}</span>;
}

function Stop({ icon, title, field, children }) {
  return (
    <li className="pb-6 last:pb-0" data-delivery-field={field}>
      <span className="absolute start-0 top-0 grid h-[34px] w-[34px] place-items-center rounded-full bg-amber-500 text-slate-950">
        {createElement(icon, { size: 17, "aria-hidden": true })}
      </span>
      <h3 className="pt-1 text-lg font-black leading-7 text-gray-950">{title}</h3>
      <div className="mt-3 grid gap-4">{children}</div>
    </li>
  );
}

function Pick({ active, onClick, className = "", children, ...props }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={() => {
        haptics.light("transport");
        onClick();
      }}
      className={`kt-pressable rounded-2xl border text-start text-sm font-black ${
        active ? "border-amber-500 bg-amber-50 text-gray-950 ring-1 ring-amber-500" : "border-gray-200 bg-white text-gray-700"
      } ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

// "Me" or "Someone else", at both ends of the route.
function WhoPick({ question, other, onChoose }) {
  return (
    <div className="grid gap-2" role="radiogroup" aria-label={question}>
      <Label>{question}</Label>
      <div className="grid grid-cols-2 gap-2">
        <Pick active={!other} onClick={() => onChoose("me")} className="flex min-h-12 items-center justify-center px-3">{t("urrideDelivery.me")}</Pick>
        <Pick active={other} onClick={() => onChoose("other")} className="flex min-h-12 items-center justify-center px-3">{t("urrideDelivery.someoneElse")}</Pick>
      </div>
    </div>
  );
}

// Whose KunThai the number belongs to, whatever name it uses there: that
// account gets its own part of the delivery, with its own code.
function PersonFound({ phone, ownPhone, role }) {
  const { state, person } = useKunThaiPerson(phone, ownPhone);
  if (!state) return null;
  return (
    <p className={`mt-2 flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-xs font-bold leading-5 ${person ? "bg-emerald-50 text-emerald-800" : "bg-gray-50 text-gray-600"}`} data-testid={`delivery-person-${role}`} data-found={Boolean(person)}>
      {person ? (
        <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-emerald-600 text-sm font-black text-white" aria-hidden="true">
          {person.avatarUrl ? <Photo src={person.avatarUrl} alt="" className="h-full w-full object-cover" /> : person.displayName.slice(0, 1).toUpperCase()}
        </span>
      ) : null}
      <span className="min-w-0">
        {person
          ? t(role === "giver" ? "urrideDelivery.people.inAppGiver" : "urrideDelivery.people.inAppReceiver", { name: person.displayName })
          : t("urrideDelivery.people.notInApp")}
      </span>
    </p>
  );
}

/**
 * Send Delivery's own form: from you, the parcel, to the receiver. The route
 * is the layout, one line from the sender to the receiver. Used when a chosen
 * operator is booked and in the open booking.
 */
export default function DeliveryBookingForm({
  form,
  onChange,
  sender,
  kai,
  savedPlaces,
  searchCenter,
  session,
  routeLoading,
  routeMessage,
  hasRoute,
  carries = [],
  onPickLocation,
  pickupTime,
  fare = null,
  disabled = false,
}) {
  useI18n();
  const other = form.handover === "other";
  const toOther = form.receives !== "me";
  const kaiHas = (key) => Boolean(kai?.has(key));

  function chooseHandover(next) {
    if (next === form.handover) return;
    onChange(next === "other"
      ? { handover: "other", passengerName: "", phone: "" }
      : { handover: "me", passengerName: sender?.name || "", phone: sender?.phone || "" });
  }

  function chooseReceiver(next) {
    if (next === (toOther ? "other" : "me")) return;
    onChange(next === "other"
      ? { receives: "other", receiverName: "", receiverPhone: "" }
      // Without a saved number: the one just typed at the pickup, when that is
      // the sender too.
      : { receives: "me", receiverName: sender?.name || "", receiverPhone: sender?.phone || (other ? "" : form.phone) });
  }

  return (
    <div className="grid gap-4" data-testid="delivery-booking-form">
      <ol className="kt-parcel-route rounded-3xl border border-gray-200 bg-white p-4 shadow-sm">
        <Stop icon={FiUser} title={t("urrideDelivery.from")} field="sender">
          <div className="flex items-center gap-3 rounded-2xl bg-gray-50 p-3" data-testid="delivery-sender">
            <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full bg-amber-100 text-base font-black text-amber-900">
              {sender?.avatarUrl ? <Photo src={sender.avatarUrl} alt="" className="h-full w-full object-cover" /> : (sender?.name || "?").slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-base font-black text-gray-950">{sender?.name || t("urrideDelivery.account")}</span>
              <span className="mt-0.5 flex items-center gap-1.5 text-xs font-bold text-gray-600">
                {sender?.confirmed ? <FiShield size={13} className="shrink-0 text-emerald-600" aria-hidden="true" /> : null}
                {t(sender?.confirmed ? "urrideDelivery.accountConfirmed" : "urrideDelivery.account")}
              </span>
            </span>
          </div>

          <KaiFilled on={kaiHas("handover")} labelled>
            <WhoPick question={t("urrideDelivery.whoHands")} other={other} onChoose={chooseHandover} />
          </KaiFilled>

          {other || !sender?.name ? (
            <KaiFilled on={kaiHas("passengerName")} labelled>
              <FormInput
                icon={FiUser}
                label={t(other ? "urrideDelivery.handName" : "urrideDelivery.yourName")}
                value={form.passengerName}
                onChange={(value) => onChange({ passengerName: value })}
                placeholder=""
              />
            </KaiFilled>
          ) : null}
          <KaiFilled on={kaiHas("phone")} labelled>
            <FormInput
              icon={FiPhone}
              label={t(other ? "urrideDelivery.handPhone" : "urrideDelivery.yourPhone")}
              value={form.phone}
              dialCountry=""
              onChange={(value) => onChange({ phone: value })}
              placeholder={getCountryPhoneHint()}
            />
            {other ? <PersonFound phone={form.phone} ownPhone={sender?.phone} role="giver" /> : null}
          </KaiFilled>

          <div data-delivery-field="pickup">
            <KaiFilled on={kaiHas("pickup")} labelled>
              <AddressSuggestionInput
                key={`delivery-pickup-${session}`}
                icon={FiMapPin}
                savedPlaces={savedPlaces}
                label={t("urrideDelivery.pickupAt")}
                value={form.pickup}
                selectedPoint={form.pickupPoint}
                center={searchCenter || form.dropoffPoint}
                onChange={(value) => onChange({ pickup: value, pickupPoint: null })}
                onSelect={(place) => onChange({ pickup: getBookingLocationInputValue(place), pickupPoint: normalizeBookingLocationPoint(place) })}
                onLocateMe={() => onPickLocation("pickup", "current")}
                onDropPin={() => onPickLocation("pickup", "dropPin")}
                placeholder={t("urride.booking.pickupPlaceholder")}
              />
            </KaiFilled>
          </div>
        </Stop>

        <Stop icon={FiPackage} title={t("urrideDelivery.parcel")} field="parcel">
          <KaiFilled on={kaiHas("parcelKind")} labelled>
            <div className="grid gap-2" role="radiogroup" aria-label={t("urrideDelivery.what")}>
              <Label>{t("urrideDelivery.what")}</Label>
              <div className="flex flex-wrap gap-2">
                {PARCEL_KINDS.map((kind) => (
                  <Pick key={kind} active={form.parcelKind === kind} onClick={() => onChange({ parcelKind: kind })} className="inline-flex min-h-11 items-center gap-2 px-3">
                    {createElement(PARCEL_KIND_ICONS[kind], { size: 16, "aria-hidden": true, className: "shrink-0" })}
                    {parcelKindLabel(kind)}
                  </Pick>
                ))}
              </div>
              {carries.length ? (
                <p className="text-xs font-bold leading-5 text-gray-600">
                  {t("urrideDelivery.carries", { items: carries.map(parcelKindLabel).join(", ") })}
                </p>
              ) : null}
            </div>
          </KaiFilled>

          <KaiFilled on={kaiHas("packageDescription")} labelled>
            <FormInput
              icon={FiBox}
              label={t("urrideDelivery.describe")}
              value={form.packageDescription}
              onChange={(value) => onChange({ packageDescription: value })}
              placeholder={t("urrideDelivery.describePlaceholder")}
            />
          </KaiFilled>

          <KaiFilled on={kaiHas("parcelSize")} labelled>
            <div className="grid gap-2" role="radiogroup" aria-label={t("urrideDelivery.size")}>
              <Label>{t("urrideDelivery.size")}</Label>
              <div className="grid grid-cols-3 gap-2">
                {PARCEL_SIZES.map((size, index) => (
                  <Pick key={size} active={form.parcelSize === size} onClick={() => onChange({ parcelSize: size })} className="flex min-h-[104px] min-w-0 flex-col items-center justify-end gap-1 px-1.5 py-2.5 text-center">
                    <FiPackage size={18 + index * 9} aria-hidden="true" className="mb-0.5 text-amber-700" />
                    <span className="block">{t(`urrideDelivery.sizes.${size}`)}</span>
                    <span className="block text-[11px] font-bold leading-4 text-gray-500">{t(`urrideDelivery.sizes.${size}Hint`)}</span>
                  </Pick>
                ))}
              </div>
            </div>
          </KaiFilled>

          <KaiFilled on={kaiHas("fragile")} labelled>
            <CheckRow checked={form.fragile} onChange={(value) => onChange({ fragile: value })}>{t("urrideDelivery.fragile")}</CheckRow>
          </KaiFilled>
        </Stop>

        <Stop icon={FiNavigation} title={t("urrideDelivery.to")} field="receiver">
          <KaiFilled on={kaiHas("receives")} labelled>
            <WhoPick question={t("urrideDelivery.people.whoReceives")} other={toOther} onChoose={chooseReceiver} />
          </KaiFilled>
          {toOther || !sender?.name ? (
            <KaiFilled on={kaiHas("receiverName")} labelled>
              <FormInput
                icon={FiUser}
                label={t(toOther ? "urrideDelivery.receiverName" : "urrideDelivery.yourName")}
                value={form.receiverName}
                onChange={(value) => onChange({ receiverName: value })}
                placeholder=""
              />
            </KaiFilled>
          ) : null}
          <KaiFilled on={kaiHas("receiverPhone")} labelled>
            <FormInput
              icon={FiPhone}
              label={t(toOther ? "urrideDelivery.receiverPhone" : "urrideDelivery.yourPhone")}
              value={form.receiverPhone}
              dialCountry=""
              onChange={(value) => onChange({ receiverPhone: value })}
              placeholder={getCountryPhoneHint()}
            />
            <p className="mt-1.5 text-xs font-bold leading-5 text-gray-600">{t("urrideDelivery.receiverHint")}</p>
            {toOther ? <PersonFound phone={form.receiverPhone} ownPhone={sender?.phone} role="receiver" /> : null}
          </KaiFilled>
          <div data-delivery-field="dropoff">
            <KaiFilled on={kaiHas("dropoff")} labelled>
              <AddressSuggestionInput
                key={`delivery-dropoff-${session}`}
                icon={FiNavigation}
                savedPlaces={savedPlaces}
                label={t("urrideDelivery.deliverTo")}
                value={form.dropoff}
                selectedPoint={form.dropoffPoint}
                center={form.pickupPoint || searchCenter}
                onChange={(value) => onChange({ dropoff: value, dropoffPoint: null })}
                onSelect={(place, { saved = false } = {}) => {
                  // A saved place names who receives the parcel there.
                  const contact = saved ? getSavedAddressContact(place) : {};
                  onChange({
                    dropoff: getBookingLocationInputValue(place),
                    dropoffPoint: normalizeBookingLocationPoint(place),
                    ...(toOther && contact.name && !form.receiverName ? { receiverName: contact.name } : {}),
                    ...(toOther && contact.phone && !form.receiverPhone ? { receiverPhone: contact.phone } : {}),
                    ...(contact.frontPictureUrl ? { frontPictureUrl: contact.frontPictureUrl } : {}),
                  });
                }}
                onLocateMe={() => onPickLocation("dropoff", "current")}
                onDropPin={() => onPickLocation("dropoff", "dropPin")}
                placeholder={t("urride.booking.dropoffPlaceholder")}
              />
            </KaiFilled>
          </div>
          {routeLoading || hasRoute || routeMessage ? (
            <p className={`flex items-center gap-2 text-sm font-bold ${hasRoute ? "text-emerald-700" : "text-gray-600"}`}>
              <FiRefreshCw className={`shrink-0 ${routeLoading ? "animate-spin" : "hidden"}`} size={15} aria-hidden="true" />
              {translateUi(routeMessage)}
            </p>
          ) : null}
        </Stop>
      </ol>

      {fare}

      <section className="grid gap-4 rounded-3xl border border-gray-200 bg-white p-4 shadow-sm">
        <KaiFilled on={kaiHas("pickupTime")} labelled>{pickupTime}</KaiFilled>
        <KaiFilled on={kaiHas("note")} labelled>
          <label className="grid gap-1.5">
            <Label>{t("urrideDelivery.note")}</Label>
            <textarea
              value={form.note}
              onChange={(event) => onChange({ note: event.target.value })}
              rows={2}
              placeholder={t("urrideDelivery.notePlaceholder")}
              className="w-full resize-none rounded-xl border border-gray-200 bg-gray-50 px-3 py-3 text-sm font-semibold outline-none focus:border-amber-500"
            />
          </label>
        </KaiFilled>
        <FrontPictureField value={form.frontPictureUrl} onChange={(value) => onChange({ frontPictureUrl: value })} disabled={disabled} />
      </section>

      <section className="rounded-3xl border border-amber-200 bg-amber-50 p-4" data-testid="delivery-codes-explained">
        <h3 className="text-base font-black text-gray-950">{t("urrideDelivery.codesTitle")}</h3>
        <ol className="mt-3 grid gap-2.5">
          {["code1", "code2", "code3"].map((key, index) => (
            <li key={key} className="flex items-start gap-3 text-sm font-semibold leading-5 text-gray-800">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white text-xs font-black text-amber-900">{index + 1}</span>
              {t(`urrideDelivery.${key}`)}
            </li>
          ))}
        </ol>
      </section>

      <div data-delivery-field="confirm" className="rounded-3xl border border-gray-200 bg-white p-4 shadow-sm">
        <CheckRow checked={form.senderConfirmed} onChange={(value) => onChange({ senderConfirmed: value })} testId="delivery-sender-confirm">
          {t("urrideDelivery.confirm", { name: sender?.name || form.passengerName || t("urrideDelivery.account") })}
        </CheckRow>
      </div>

      <p className="flex items-start gap-2 px-1 text-xs font-semibold leading-5 text-gray-600">
        <FiAlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
        {t("urrideDelivery.payment")}
      </p>
    </div>
  );
}

function CheckRow({ checked, onChange, children, testId }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      data-testid={testId}
      onClick={() => {
        haptics.light("transport");
        onChange(!checked);
      }}
      className="kt-touchable flex w-full items-start gap-3 text-start text-sm font-bold leading-6 text-gray-800"
    >
      <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg border-2 ${checked ? "border-amber-500 bg-amber-500 text-slate-950" : "border-gray-300 bg-white text-transparent"}`}>
        <FiCheck size={15} strokeWidth={3} aria-hidden="true" />
      </span>
      <span className="min-w-0">{children}</span>
    </button>
  );
}
