import { lazy, Suspense, useState } from "react";
import { BadgeCheck, CalendarClock, Car, Clock3, Crosshair, LocateFixed, MapPin, Route } from "lucide-react";

import {
  cancelTripPicker,
  chooseTripOption,
  editTripAnswer,
  submitTripDateTime,
  submitTripPickedLocation,
  tripText,
  useTripBookingFlow,
} from "../../../Backend/services/ai/tripBookingFlow";
import { t, uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import { KaiCheckCard, KaiChoices, KaiThread } from "./KaiSession";

// KAI — the guided UrRide booking, shown inside the chat as a route of stops:
// each answered question, the one KAI is waiting on, and what is left. Options
// are buttons, and free answers are typed in the normal chat box.

const AiTripPinPicker = lazy(() => import("./AiTripPinPicker"));

function localDateTimeValue(date) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function OperatorCard({ fleet, carries = "" }) {
  useUiLocale();
  const online = fleet.activeStatus === "active";
  return (
    <div className="kai-card mt-3 flex items-center gap-3 rounded-2xl p-2.5">
      <span className="kai-row-icon grid h-10 w-10 flex-none place-items-center rounded-full">
        <Car size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1 truncate text-sm font-black text-slate-900">
          {fleet.operatorName || fleet.fleetName}
          {["verified", "recommended"].includes(fleet.verificationStatus) ? <BadgeCheck size={13} className="flex-none text-sky-600" /> : null}
        </span>
        <span className="block truncate text-[11px] font-semibold text-slate-500">
          {[fleet.operatorId, translateUi(fleet.displayType || fleet.fleetType || ""), fleet.plateNumber].filter(Boolean).join(" · ")}
        </span>
        {carries ? <span className="mt-0.5 block text-[11px] font-semibold leading-snug text-slate-500">{carries}</span> : null}
      </span>
      <span className={`flex-none rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${online ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"}`}>
        {online ? "●" : "○"}
      </span>
    </div>
  );
}

// The address a GPS fix or map pin resolved to, shown back for confirmation.
function LocationCard({ point }) {
  useUiLocale();
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  const hasCoordinates = Number.isFinite(lat) && Number.isFinite(lng);
  const accuracy = Number(point?.accuracy);
  return (
    <div className="kai-card mt-3 flex items-start gap-3 rounded-2xl p-3">
      <span className="kai-row-icon grid h-10 w-10 flex-none place-items-center rounded-full">
        <MapPin size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="kai-muted block text-[13px] font-medium">{point?.name || tripText("rowPickup")}</span>
        <span className="kai-ink mt-0.5 block break-words text-[15px] font-semibold leading-snug">{point?.address || "—"}</span>
        {hasCoordinates ? (
          <span className="kai-muted mt-1 flex items-center gap-1 text-xs">
            <Crosshair size={11} />
            {lat.toFixed(5)}, {lng.toFixed(5)}
            {Number.isFinite(accuracy) && accuracy > 0 ? ` · ±${Math.round(accuracy)} m` : ""}
          </span>
        ) : null}
      </span>
    </div>
  );
}

// Pickup → drop-off with the road distance and time UrRide's routing measured.
function RouteCard({ card }) {
  useUiLocale();
  return (
    <div className="kai-card mt-3 rounded-2xl p-3">
      <p className="kai-muted flex items-center gap-1.5 text-[13px] font-medium">
        <Route size={14} /> {tripText("routeTitle")}
      </p>
      <ol className="mt-2 space-y-2">
        <li className="flex items-start gap-2.5">
          <span className="mt-1.5 h-2.5 w-2.5 flex-none rounded-full border-2 border-[#0b3b31] bg-white" />
          <span className="kai-ink min-w-0 break-words text-sm font-semibold">{card.pickup}</span>
        </li>
        <li className="flex items-start gap-2.5">
          <span className="mt-1.5 h-2.5 w-2.5 flex-none rounded-full bg-[#a87a1e]" />
          <span className="kai-ink min-w-0 break-words text-sm font-semibold">{card.dropoff}</span>
        </li>
      </ol>
      <p className="kai-ink mt-3 flex flex-wrap gap-1.5 text-xs font-semibold">
        <span className="kai-mist inline-flex items-center gap-1 rounded-full px-2.5 py-1">
          <Route size={12} /> {card.distance}
        </span>
        <span className="kai-mist inline-flex items-center gap-1 rounded-full px-2.5 py-1">
          <Clock3 size={12} /> {tripText("minutesValue", { minutes: card.minutes })}
        </span>
      </p>
    </div>
  );
}

// Send Delivery: the pickup code and the drop-off code, before the person sends
// it. The numbers are the order they happen in.
function ParcelCodes() {
  useUiLocale();
  return (
    <div className="pb-2 pt-3" style={{ borderTop: "1px solid var(--kai-field)" }}>
      <p className="kai-ink text-sm font-bold">{t("urrideDelivery.codesTitle")}</p>
      <ol className="mt-2 grid gap-2">
        {["code1", "code3"].map((key, index) => (
          <li key={key} className="kai-ink flex items-start gap-2.5 text-[13px] font-medium leading-snug">
            <span className="kai-mist grid h-5 w-5 flex-none place-items-center rounded-full text-[11px] font-bold">{index + 1}</span>
            {t(`urrideDelivery.${key}`)}
          </li>
        ))}
      </ol>
    </div>
  );
}

function DateTimeQuestion() {
  useUiLocale();
  const [value, setValue] = useState(() => localDateTimeValue(new Date(Date.now() + 60 * 60 * 1000)));
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="datetime-local"
        value={value}
        min={localDateTimeValue(new Date())}
        onChange={(event) => setValue(event.target.value)}
        className="kai-field h-12 min-w-0 flex-1 rounded-2xl px-3.5 text-[15px] font-medium outline-none"
      />
      <button
        type="button"
        onClick={() => submitTripDateTime(value)}
        className="kai-gold-button inline-flex h-12 items-center gap-1.5 rounded-full px-4 text-[15px] font-semibold transition"
      >
        <CalendarClock size={16} /> {tripText("confirmTime")}
      </button>
    </div>
  );
}

// Where an answer puts the person: here, a pin on the map, a place found.
function optionIcon(option) {
  if (option.value === "__current") return LocateFixed;
  if (option.value === "__pin" || option.value === "pin") return Crosshair;
  if (option.place) return MapPin;
  return null;
}

export default function AiTripBookingFlow() {
  useUiLocale();
  const flow = useTripBookingFlow();
  if (!flow.transcript.length) return null;
  const question = flow.active && !flow.busy && !flow.picker ? flow.question : null;
  const checking = question?.step === "summary";
  // Only the summary that is still waiting for an answer can be changed.
  const liveSummaryId = checking ? [...flow.transcript].reverse().find((entry) => entry.card?.type === "summary")?.id : null;

  return (
    <div data-kai-trip-flow>
      <KaiThread
        transcript={flow.transcript}
        waiting={Boolean(question)}
        busy={flow.active ? flow.busy : ""}
        renderCard={(entry) => {
          const card = entry.card;
          if (card?.type === "operator") return <OperatorCard fleet={card.fleet} carries={card.carries} />;
          if (card?.type === "route") return <RouteCard card={card} />;
          if (card?.type === "location") return <LocationCard point={card.point} />;
          if (card?.type === "summary") {
            return (
              <KaiCheckCard
                title={tripText("summaryTitle")}
                rows={card.rows}
                editable={entry.id === liveSummaryId}
                onEdit={editTripAnswer}
                changeLabel={(row) => `${tripText("change")}: ${row}`}
              >
                {card.codes ? <ParcelCodes /> : null}
              </KaiCheckCard>
            );
          }
          return null;
        }}
      >
        {question ? (
          <div className="space-y-2">
            <KaiChoices
              options={question.options}
              final={checking}
              wrap={question.wrap}
              onChoose={chooseTripOption}
              isPrimary={(option) => Boolean(option.primary || ["review", "open", "operator"].includes(option.value))}
              iconFor={optionIcon}
            />
            {question.input?.type === "datetime" ? <DateTimeQuestion /> : null}
          </div>
        ) : null}
      </KaiThread>

      {flow.active && flow.picker ? (
        <Suspense fallback={null}>
          <AiTripPinPicker
            picker={flow.picker}
            mode={flow.data.mode === "delivery" ? "delivery" : "ride"}
            onPicked={submitTripPickedLocation}
            onClose={cancelTripPicker}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
