import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { FiArrowLeft, FiCamera, FiCheck, FiPackage, FiX } from "react-icons/fi";

import { useBackSwipeRegistration } from "../../../Backend/hooks/useBackSwipe";
import { useBrowserBack } from "../../../Backend/hooks/useBrowserBack";
import { useEarlyUploads } from "../../../Backend/hooks/useEarlyUploads";
import { startTransportUpload } from "../../services/transportPublicMediaService";
import { haptics } from "../../../Backend/services/feedbackService";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import { t, useI18n } from "../../../i18n";
import AppPortal from "../../shared/AppPortal";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
import {
  CARRY_WAYS,
  deliverySetupDraft,
  deliverySetupGap,
  deliverySetupPatch,
  deliveryVehicle,
  LOAD_STEPS,
  SETUP_ITEMS,
} from "../../services/deliverySetup";
import { PARCEL_KIND_ICONS, parcelKindLabel } from "../booking/deliveryFormSupport";
import useOperatorDocumentsOnFile from "../registration/useOperatorDocumentsOnFile";
import StepButton from "../shared/StepButton";

/**
 * Asked once, when a rider starts taking parcels: switching over from rides,
 * or adding deliveries to them. Where parcels go on this vehicle (with a photo
 * when there is a box or closed space), what they carry, how heavy.
 *
 * `askJobs`: also ask whether they keep taking passengers. `onSave(result)`
 * gets { patch, photo, keepRides } and saves it all; if it throws, the reason
 * shows here and nothing is lost.
 */
export default function DeliverySetupSheet({ open, fleetType, answers, maxLoad, askJobs = false, editing = false, onClose, onSave }) {
  useI18n();
  useBodyScrollLock(open);
  const requestBack = useBrowserBack(open, onClose, "urride-delivery-setup", { transient: true, swipe: "own" });
  const swipeRef = useBackSwipeRegistration(open, requestBack);
  const vehicle = deliveryVehicle(fleetType);
  const [draft, setDraft] = useState(() => deliverySetupDraft({ answers, fleetType, maxLoad }));
  const [keepRides, setKeepRides] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showGap, setShowGap] = useState(false);
  const bodyRef = useRef(null);
  const photoInputRef = useRef(null);
  const documents = useOperatorDocumentsOnFile(open ? "delivery-setup" : "");
  const photoOnFile = Boolean(documents.byRequirement?.delivery_storage_photo);
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : ""), [photo]);
  useEffect(() => () => {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
  }, [photoUrl]);
  // Sent as soon as it is picked, so Save has little left to wait for.
  useEarlyUploads([[open ? photo : null, (file) => startTransportUpload(file, { label: "delivery_storage_photo" })]]);

  useEffect(() => {
    if (!open) return;
    setDraft(deliverySetupDraft({ answers, fleetType, maxLoad }));
    setKeepRides(null);
    setPhoto(null);
    setError("");
    setShowGap(false);
    // Read once, when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const jobsMissing = askJobs && keepRides === null;
  const gap = jobsMissing ? "jobs" : deliverySetupGap(draft, { hasPhoto: Boolean(photo) || photoOnFile });

  function update(patch) {
    setError("");
    setShowGap(false);
    setDraft((current) => ({ ...current, ...patch }));
  }

  function toggleItem(item) {
    update({ items: draft.items.includes(item) ? draft.items.filter((entry) => entry !== item) : [...draft.items, item] });
  }

  async function save() {
    if (gap) {
      setShowGap(true);
      haptics.doubleShake("transport");
      bodyRef.current?.querySelector(`[data-setup-field="${gap}"]`)?.scrollIntoView({
        block: "center",
        behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth",
      });
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave({ patch: deliverySetupPatch(draft, { answers, fleetType }), photo, keepRides });
    } catch (saveError) {
      setError(inlineErrorMessage(saveError, t("urrideDelivery.setup.saveError")));
    } finally {
      setSaving(false);
    }
  }

  const missing = (field) => showGap && gap === field;

  return (
    <AppPortal>
      <div className="fixed inset-0 z-[1200] flex justify-end">
        <button type="button" aria-label={t("urrideParcel.notNow")} onClick={requestBack} className="kt-backdrop absolute inset-0" />
        <aside
          ref={swipeRef}
          data-back-swipe-scope
          data-swipe-follow
          data-gesture-layer="active"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delivery-setup-title"
          data-testid="delivery-setup-sheet"
          className="kt-panel-enter relative flex h-full w-full max-w-2xl flex-col overflow-hidden bg-gray-50 shadow-2xl"
        >
          <header className="kt-header-glass kt-safe-panel-header flex shrink-0 items-center gap-3 px-4 sm:px-5">
            <button type="button" onClick={requestBack} aria-label={t("urrideParcel.notNow")} className="kt-touchable flex h-10 w-10 flex-none items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700">
              <FiArrowLeft size={20} aria-hidden="true" className="rtl:rotate-180" />
            </button>
            <h2 id="delivery-setup-title" className="min-w-0 truncate text-xl font-black text-gray-950">{t(editing ? "urrideDelivery.setup.editTitle" : "urrideDelivery.setup.title")}</h2>
          </header>

          <div ref={bodyRef} className="kt-panel-scroll min-h-0 flex-1 px-4 pb-24 pt-4 sm:px-5">
            {editing ? null : <p className="mb-5 text-sm font-semibold leading-6 text-gray-700">{t("urrideDelivery.setup.intro")}</p>}
            <div className="grid gap-6">
              {askJobs ? (
                <Question field="jobs" title={t("urrideDelivery.setup.jobs")} missing={missing("jobs")}>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Choice active={keepRides === true} onClick={() => { setShowGap(false); setKeepRides(true); }}>{t("urrideDelivery.setup.jobsBoth")}</Choice>
                    <Choice active={keepRides === false} onClick={() => { setShowGap(false); setKeepRides(false); }}>{t("urrideDelivery.setup.jobsDelivery")}</Choice>
                  </div>
                </Question>
              ) : null}

              <Question field="storage" title={t(`urrideDelivery.setup.storage.${vehicle}`)} missing={missing("storage")}>
                <div className="grid grid-cols-2 gap-2">
                  <Choice active={draft.storage === "yes"} onClick={() => update({ storage: "yes" })}>{t("urrideDelivery.setup.yes")}</Choice>
                  <Choice active={draft.storage === "no"} onClick={() => update({ storage: "no" })}>{t("urrideDelivery.setup.no")}</Choice>
                </div>
              </Question>

              {draft.storage === "yes" ? (
                <Question field="photo" title={t(`urrideDelivery.setup.photo.${vehicle}`)} hint={t("urrideDelivery.setup.photoHint")} missing={missing("photo")}>
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="kt-pressable flex w-full items-center gap-4 rounded-2xl border border-dashed border-amber-500 bg-white p-3 text-start"
                    data-testid="delivery-setup-photo"
                  >
                    <span className="grid h-20 w-24 shrink-0 place-items-center overflow-hidden rounded-xl bg-amber-50 text-amber-800">
                      {photoUrl ? <img src={photoUrl} alt="" className="h-full w-full object-cover" /> : photoOnFile ? <FiCheck size={26} aria-hidden="true" /> : <FiCamera size={26} aria-hidden="true" />}
                    </span>
                    <span className="min-w-0 text-sm font-black text-gray-950">
                      {photo ? t("urrideDelivery.setup.photoChange") : photoOnFile ? t("urrideDelivery.setup.photoOnFile") : t("urrideDelivery.setup.photoAdd")}
                    </span>
                  </button>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) {
                        setShowGap(false);
                        setPhoto(file);
                      }
                    }}
                  />
                </Question>
              ) : null}

              {draft.storage === "no" ? (
                <Question field="carry" title={t("urrideDelivery.setup.carry")} missing={missing("carry")}>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {CARRY_WAYS[vehicle].map((way) => (
                      <Choice key={way} active={draft.carry === way} onClick={() => update({ carry: way })}>{t(`urrideDelivery.setup.ways.${way}`)}</Choice>
                    ))}
                  </div>
                </Question>
              ) : null}

              <Question field="items" title={t("urrideDelivery.setup.items")} hint={t("urrideDelivery.setup.itemsHint")} missing={missing("items")}>
                <div className="flex flex-wrap gap-2">
                  {SETUP_ITEMS.map((item) => {
                    const on = draft.items.includes(item);
                    return (
                      <button
                        key={item}
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        onClick={() => { haptics.light("transport"); toggleItem(item); }}
                        className={`kt-pressable inline-flex min-h-11 items-center gap-2 rounded-2xl border px-3 text-sm font-black ${on ? "border-amber-500 bg-amber-50 text-gray-950 ring-1 ring-amber-500" : "border-gray-200 bg-white text-gray-700"}`}
                      >
                        {createElement(on ? FiCheck : PARCEL_KIND_ICONS[item], { size: 16, "aria-hidden": true, className: "shrink-0" })}
                        {parcelKindLabel(item)}
                      </button>
                    );
                  })}
                </div>
                <label className="mt-3 block">
                  <span className="block text-[13px] font-black text-gray-800">{t("urrideDelivery.setup.itemsOther")}</span>
                  <input
                    value={draft.itemsOther}
                    maxLength={80}
                    onChange={(event) => update({ itemsOther: event.target.value })}
                    placeholder={t("urrideDelivery.setup.itemsOtherPlaceholder")}
                    className="mt-1.5 h-12 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm font-semibold outline-none focus:border-amber-500"
                  />
                </label>
              </Question>

              <Question field="load" title={t("urrideDelivery.setup.load")} missing={missing("load")}>
                <div className="grid grid-cols-4 gap-2">
                  {LOAD_STEPS[vehicle].map((kg) => (
                    <Choice key={kg} active={draft.maxLoad === kg} onClick={() => update({ maxLoad: kg })} className="px-1 text-center">{`${kg} kg`}</Choice>
                  ))}
                </div>
              </Question>

              <div data-setup-field="agree" className={`rounded-2xl border bg-white p-4 ${missing("agree") ? "border-red-400" : "border-gray-200"}`}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={draft.agreed}
                  onClick={() => { haptics.light("transport"); update({ agreed: !draft.agreed }); }}
                  className="kt-touchable flex w-full items-start gap-3 text-start text-sm font-bold leading-6 text-gray-800"
                >
                  <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg border-2 ${draft.agreed ? "border-amber-500 bg-amber-500 text-slate-950" : "border-gray-300 bg-white text-transparent"}`}>
                    <FiCheck size={15} strokeWidth={3} aria-hidden="true" />
                  </span>
                  <span className="min-w-0">{t("urrideDelivery.setup.agree")}</span>
                </button>
              </div>
            </div>
          </div>

          <footer className="kt-safe-panel-footer shrink-0 border-t border-gray-100 bg-white px-4 sm:px-5">
            {error ? (
              <p role="alert" className="mb-2 flex items-start gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
                <FiX size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                {error}
              </p>
            ) : showGap && gap ? (
              <p role="alert" className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900">{t(`urrideDelivery.setup.need.${gap}`)}</p>
            ) : null}
            <StepButton
              onClick={save}
              busy={saving}
              tone="parcel"
              icon={editing ? FiCheck : FiPackage}
              label={t(editing ? "urrideDelivery.setup.saveEdit" : "urrideDelivery.setup.save")}
              busyLabel={t("urrideDelivery.doing.saving")}
              data-testid="delivery-setup-save"
              className="h-12"
            />
          </footer>
        </aside>
      </div>
    </AppPortal>
  );
}

function Question({ field, title, hint = "", missing = false, children }) {
  return (
    <section data-setup-field={field} aria-label={title}>
      <h3 className={`text-base font-black leading-6 ${missing ? "text-red-700" : "text-gray-950"}`}>{title}</h3>
      {hint ? <p className="mt-0.5 text-xs font-semibold leading-5 text-gray-600">{hint}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Choice({ active, onClick, className = "", children }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      onClick={() => {
        haptics.light("transport");
        onClick();
      }}
      className={`kt-pressable min-h-12 rounded-2xl border px-3 py-2 text-sm font-black ${
        active ? "border-amber-500 bg-amber-50 text-gray-950 ring-1 ring-amber-500" : "border-gray-200 bg-white text-gray-700"
      } ${className}`}
    >
      {children}
    </button>
  );
}
