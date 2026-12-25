import { useEffect, useId, useState } from "react";
import { Check, CircleCheckBig, LoaderCircle, LockKeyhole } from "lucide-react";

import {
  REMOVAL_DETAILS_MAX,
  REMOVAL_REASONS,
  fetchMyBadgeRemovals,
  removalDetailsReady,
  removalFormReady,
  requestBadgeRemoval,
} from "../../../../Backend/services/explore/badgeRemovalService";
import { badgeLabelKey } from "../../../../Backend/services/explore/verifiedIdentityModel";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";
import { useBrowserBack } from "../../../../Backend/hooks/useBrowserBack";
import { useI18n } from "../../../../i18n";
import CenteredModal from "../../../shared/CenteredModal";
import { VerificationBadgeIcon } from "./VerificationBadge";

const EMPTY = { reason: "", details: "", understood: false };

function Choice({ checked, children, name, onChange }) {
  return (
    <label className={`kt-pressable flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border px-3 py-2 text-sm font-bold ${checked ? "border-sky-500 bg-sky-50 text-sky-900" : "border-slate-200 bg-white text-slate-700"}`}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="sr-only" />
      <span aria-hidden="true" className={`grid h-5 w-5 flex-none place-items-center rounded-full border-2 ${checked ? "border-sky-600 bg-sky-600 text-white" : "border-slate-300"}`}>
        {checked ? <Check size={12} strokeWidth={4} /> : null}
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-2 text-start">{children}</span>
    </label>
  );
}

// "Request badge removal": which badge (only with more than one), why, a few
// words, and that they know what it means. An officer answers; until then the
// badge stays.
export default function BadgeRemovalForm({ category = "", credentialId = "", onClose, open }) {
  const { t } = useI18n();
  const id = useId();
  const [badges, setBadges] = useState(null);
  const [chosen, setChosen] = useState(credentialId);
  const [form, setForm] = useState(EMPTY);
  const [state, setState] = useState("form"); // form | sending | sent
  const [error, setError] = useState("");
  const close = () => { if (state !== "sending") onClose?.(); };
  useBrowserBack(open, close, "badge-removal", { transient: true });

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setForm(EMPTY);
    setState("form");
    setError("");
    fetchMyBadgeRemovals().then((list) => {
      if (!active) return;
      const free = list.filter((badge) => badge.request?.status !== "pending");
      setBadges(free);
      if (!free.length) setError(t("exploreVerification.unavailable"));
      // The badge that was tapped, else the one people see.
      setChosen((free.find((badge) => badge.credentialId === credentialId) || free.find((badge) => badge.category === category) || free[0])?.credentialId || "");
    }).catch((problem) => {
      if (active) setError(inlineErrorMessage(problem, t("badgeRemoval.failed")));
    });
    return () => { active = false; };
    // `t` only reads the current locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, credentialId, category]);

  const change = (field, value) => { setError(""); setForm((current) => ({ ...current, [field]: value })); };
  const short = Boolean(form.details.trim()) && !removalDetailsReady(form.details);
  const ready = removalFormReady({ ...form, credentialId: chosen });

  async function send(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!ready || state === "sending") return;
    setState("sending");
    setError("");
    try {
      await requestBadgeRemoval({ credentialId: chosen, reason: form.reason, details: form.details });
      setState("sent");
    } catch (problem) {
      setError(inlineErrorMessage(problem, t("badgeRemoval.failed")));
      setState("form");
    }
  }

  return (
    // A badge sits inside headers that open a profile on tap. React carries a
    // tap in here up to them, although this is drawn on the page itself.
    <span className="contents" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}>
      <CenteredModal open={open} onClose={close} dismissOnBackdrop={false} labelledBy={`${id}-title`} quick>
        {state === "sent" ? (
          <div className="text-center" data-badge-removal="sent">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-700"><CircleCheckBig size={28} /></span>
            <h2 id={`${id}-title`} role="status" className="mt-4 text-lg font-black leading-6 text-slate-950">{t("badgeRemoval.sentTitle")}</h2>
            <p className="mt-2 text-sm font-medium leading-6 text-slate-600">{t("badgeRemoval.sentBody")}</p>
            <button type="button" onClick={onClose} className="kt-pressable mt-5 min-h-12 w-full rounded-2xl bg-slate-950 px-4 py-2 text-sm font-black text-white">{t("badgeRemoval.done")}</button>
          </div>
        ) : (
          <form onSubmit={send} data-badge-removal="form">
            <h2 id={`${id}-title`} className="text-lg font-black leading-6 text-slate-950">{t("badgeRemoval.title")}</h2>
            <p className="mt-2 text-sm font-medium leading-5 text-slate-600">{t("badgeRemoval.intro")}</p>

            {badges && badges.length > 1 ? (
              <fieldset className="mt-4 min-w-0">
                <legend className="text-sm font-black text-slate-950">{t("badgeRemoval.which")}</legend>
                <div className="mt-2 grid gap-2">
                  {badges.map((badge) => (
                    <Choice key={badge.credentialId} name={`${id}-badge`} checked={chosen === badge.credentialId} onChange={() => setChosen(badge.credentialId)}>
                      <VerificationBadgeIcon category={badge.category} size={18} />
                      {t(badgeLabelKey(badge.category) || "exploreVerification.standard")}
                    </Choice>
                  ))}
                </div>
              </fieldset>
            ) : null}

            <fieldset className="mt-4 min-w-0">
              <legend className="text-sm font-black text-slate-950">{t("badgeRemoval.why")}</legend>
              <div className="mt-2 grid gap-2">
                {REMOVAL_REASONS.map((reason) => (
                  <Choice key={reason} name={`${id}-reason`} checked={form.reason === reason} onChange={() => change("reason", reason)}>{t(`badgeRemoval.${reason}`)}</Choice>
                ))}
              </div>
            </fieldset>

            <label htmlFor={`${id}-more`} className="mt-4 block text-sm font-black text-slate-950">{t("badgeRemoval.more")}</label>
            <textarea
              id={`${id}-more`}
              value={form.details}
              onChange={(event) => change("details", event.target.value)}
              rows={3}
              maxLength={REMOVAL_DETAILS_MAX}
              placeholder={t("badgeRemoval.moreExample")}
              className="mt-2 w-full resize-none rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-base leading-6 text-slate-900 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
            />
            <p className={`mt-1 flex justify-between gap-3 text-xs font-semibold ${short ? "text-amber-700" : "text-slate-500"}`}>
              <span>{t("badgeRemoval.moreShort")}</span>
              <span className="tabular-nums">{form.details.length}/{REMOVAL_DETAILS_MAX}</span>
            </p>

            <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-2xl bg-slate-50 p-3 text-sm font-semibold leading-5 text-slate-700">
              <input type="checkbox" checked={form.understood} onChange={(event) => change("understood", event.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-sky-700" />
              <span className="min-w-0">{t("badgeRemoval.understand")}</span>
            </label>
            <p className="mt-3 flex items-start gap-2 text-xs font-semibold leading-5 text-slate-500"><LockKeyhole size={14} className="mt-0.5 flex-none" /> {t("badgeRemoval.officersOnly")}</p>

            {error ? <p role="alert" className="mt-3 text-sm font-bold text-rose-700">{error}</p> : null}
            <div className="mt-4 space-y-2">
              <button type="submit" disabled={!ready || state === "sending"} className="kt-pressable flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-rose-600 px-4 py-2 text-sm font-black text-white disabled:opacity-50">
                {state === "sending" ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" /> : null}
                {t("badgeRemoval.send")}
              </button>
              <button type="button" onClick={close} disabled={state === "sending"} className="kt-pressable min-h-12 w-full rounded-2xl bg-slate-100 px-4 py-2 text-sm font-black text-slate-800">{t("badgeRemoval.keep")}</button>
            </div>
          </form>
        )}
      </CenteredModal>
    </span>
  );
}
