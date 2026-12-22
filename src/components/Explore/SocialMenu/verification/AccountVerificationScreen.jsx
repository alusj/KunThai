import { useCallback, useEffect, useRef, useState } from "react";
import { HiOutlineChevronRight } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";
import {
  fetchMyVerification,
  openVerificationAppeal,
  removeVerificationCredential,
  respondToDisplayCorrection,
  respondToVerificationInvitation,
  saveVerificationDraft,
  setPrimaryAffiliation,
  setProfessionalVisibility,
  withdrawVerification,
} from "../../../../Backend/services/explore/exploreVerificationService";
import { readCachedMyVerification, writeCachedMyVerification } from "../../../../Backend/services/explore/myVerificationCache";
import {
  OPEN_STATUSES,
  applicationStatusKey,
  credentialStatusKey,
  openApplication,
  sectorKey,
} from "../../../../Backend/services/explore/exploreVerificationModel";
import { VerificationBadgeIcon } from "../../shared/verification/VerificationBadge";
import VerificationApplicationForm from "./VerificationApplicationForm";

const HISTORY_KEYS = {
  application_submitted: "statusSubmitted",
  application_resubmitted: "statusResubmitted",
  application_approved: "statusApproved",
  application_rejected: "statusRejected",
  application_withdrawn: "statusWithdrawn",
  information_requested: "statusInfoRequested",
  direct_verification_granted: "badgeActive",
  credential_suspend: "badgeSuspended",
  credential_reinstate: "badgeActive",
  credential_reconfirmed: "badgeActive",
  credential_revoked: "badgeRevoked",
  credential_expired: "badgeExpired",
  credential_removed: "badgeRemoved",
  invitation_received: "invitations",
  appeal_opened: "appealOpen",
};

function formatDate(value, locale) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleDateString(locale || undefined, { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function Card({ title, children, action = null }) {
  return (
    <section className="rounded-[22px] border border-slate-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-black text-slate-950">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function AppealBox({ onSend, t }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="kt-pressable mt-2 text-xs font-black text-sky-700">
        {t("verificationApply.appeal")}
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      <textarea
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        maxLength={2000}
        placeholder={t("verificationApply.appealPrompt")}
        className="h-20 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-900 outline-none focus:border-sky-500"
      />
      {error ? <p role="alert" className="text-xs font-semibold text-rose-700">{error}</p> : null}
      <button
        type="button"
        disabled={busy || reason.trim().length < 10}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await onSend(reason.trim());
            setOpen(false);
          } catch (problem) {
            setError(inlineErrorMessage(problem, t("verificationApply.actionFailed")));
          } finally {
            setBusy(false);
          }
        }}
        className="kt-pressable h-10 rounded-xl bg-slate-950 px-4 text-sm font-black text-white disabled:opacity-50"
      >
        {t("verificationApply.appealSend")}
      </button>
    </div>
  );
}

export default function AccountVerificationScreen({ profileName = "", initialInvitationId = "" }) {
  const { t, locale } = useI18n();
  const v = (key, vars) => t(`verificationApply.${key}`, vars);
  // Last loaded copy first, so the status shows at once; load() refreshes it.
  const [overview, setOverview] = useState(() => readCachedMyVerification());
  const [loading, setLoading] = useState(() => !overview);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [form, setForm] = useState(null); // application being edited
  const [confirming, setConfirming] = useState("");
  const viewedRef = useRef(new Set());

  const load = useCallback(async () => {
    setError("");
    try {
      setOverview(await fetchMyVerification());
    } catch (problem) {
      setError(inlineErrorMessage(problem, v("loadFailed")));
    } finally {
      setLoading(false);
    }
    // `v` only reads the current locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Keep the saved copy in step with changes made on this screen.
  useEffect(() => {
    if (overview) writeCachedMyVerification(overview);
  }, [overview]);

  const invitations = (overview?.invitations || []).filter((item) => item.status === "active");

  // Record once per visit that an invitation was seen here.
  useEffect(() => {
    invitations.forEach((invitation) => {
      if (viewedRef.current.has(invitation.id)) return;
      viewedRef.current.add(invitation.id);
      respondToVerificationInvitation(invitation.id, "viewed").catch(() => null);
    });
  }, [invitations]);

  async function act(key, action) {
    if (busy) return;
    setBusy(key);
    setError("");
    try {
      const result = await action();
      if (result && result.settings) setOverview(result);
      else await load();
    } catch (problem) {
      setError(inlineErrorMessage(problem, v("actionFailed")));
    } finally {
      setBusy("");
      setConfirming("");
    }
  }

  async function startOrContinue(kind) {
    const existing = openApplication(overview?.applications || [], kind);
    if (existing) {
      setForm(existing);
      return;
    }
    await act(`start-${kind}`, async () => {
      const created = await saveVerificationDraft({ kind });
      setForm(created);
      return null;
    });
  }

  async function answerInvitation(invitation, response) {
    await act(`invite-${invitation.id}`, async () => {
      const result = await respondToVerificationInvitation(invitation.id, response);
      if (response === "accept" && result?.application) setForm(result.application);
      return null;
    });
  }

  useEffect(() => {
    if (!initialInvitationId || !overview) return;
    const target = document.querySelector(`[data-invitation="${initialInvitationId}"]`);
    target?.scrollIntoView({ block: "center" });
  }, [initialInvitationId, overview]);

  if (form) {
    return (
      <div className="mx-auto w-full max-w-2xl px-3 py-4 sm:px-5">
        <button type="button" onClick={() => { setForm(null); load(); }} className="kt-pressable mb-3 text-sm font-black text-sky-700">
          ← {v("back")}
        </button>
        <VerificationApplicationForm
          application={form}
          overview={overview}
          profileName={profileName}
          onChanged={(next) => setForm(next)}
          onDone={() => { setForm(null); load(); }}
        />
      </div>
    );
  }

  const settings = overview?.settings || {};
  const applications = overview?.applications || [];
  const credentials = overview?.credentials || [];
  const affiliations = overview?.affiliations || [];
  const appeals = overview?.appeals || [];
  const activeAffiliations = affiliations.filter((affiliation) =>
    credentials.some((credential) => credential.id === affiliation.credential_id && credential.status === "active"));
  const openAppealFor = (field, id) => appeals.some((appeal) => appeal[field] === id && appeal.status === "open");
  const standardOpen = openApplication(applications, "standard");
  const professionalOpen = openApplication(applications, "professional");
  const hasStandard = credentials.some((credential) => credential.kind === "standard" && ["active", "suspended"].includes(credential.status)
    && ["A2", "A3"].includes(credential.assurance_level));

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-3 py-4 sm:px-5" data-account-verification>
      <p className="text-sm font-medium leading-6 text-slate-600">{v("intro")}</p>

      {loading ? <p className="text-sm font-semibold text-slate-500">{t("exploreVerification.loading")}</p> : null}
      {error ? (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">
          {error}{" "}
          <button type="button" onClick={load} className="font-black underline">{v("retry")}</button>
        </div>
      ) : null}

      {overview ? (
        <>
          {invitations.length ? (
            <Card title={v("invitations")}>
              <div className="space-y-3">
                {invitations.map((invitation) => (
                  <div key={invitation.id} data-invitation={invitation.id} className="rounded-2xl border border-slate-200 p-3">
                    <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-slate-500">
                      <VerificationBadgeIcon category={invitation.suggestedSector || "standard"} size={14} /> KunThai
                    </p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">
                      {invitation.kind === "professional" ? v("invitationProfessional") : v("invitationStandard")}
                    </p>
                    {invitation.suggestedSector ? (
                      <p className="text-xs font-medium text-slate-500">{v("invitationSector", { sector: t(sectorKey(invitation.suggestedSector)) })}</p>
                    ) : null}
                    {invitation.message ? <p className="mt-1 text-sm font-medium italic text-slate-700">“{invitation.message}”</p> : null}
                    <p className="mt-1 text-xs font-medium text-slate-500">{v("invitationExpires", { date: formatDate(invitation.expiresAt, locale) })}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" disabled={Boolean(busy)} onClick={() => answerInvitation(invitation, "accept")} className="kt-pressable h-10 rounded-xl bg-slate-950 px-4 text-sm font-black text-white disabled:opacity-50">
                        {v("acceptInvitation")}
                      </button>
                      <button type="button" disabled={Boolean(busy)} onClick={() => answerInvitation(invitation, "later")} className="kt-pressable h-10 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 disabled:opacity-50">
                        {v("laterInvitation")}
                      </button>
                      <button type="button" disabled={Boolean(busy)} onClick={() => answerInvitation(invitation, "decline")} className="kt-pressable h-10 rounded-xl px-3 text-sm font-semibold text-slate-500 disabled:opacity-50">
                        {v("declineInvitation")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          <Card title={v("yourBadges")}>
            {credentials.length ? (
              <ul className="space-y-2">
                {credentials.map((credential) => {
                  const category = credential.kind === "professional" ? credential.sector : "standard";
                  return (
                    <li key={credential.id} className="rounded-2xl bg-slate-50 p-3">
                      <div className="flex items-center gap-2">
                        <VerificationBadgeIcon category={category} size={18} />
                        <span className="min-w-0 flex-1 text-sm font-black text-slate-950">
                          {t(category === "standard" ? "exploreVerification.standard" : `exploreVerification.${category}`)}
                        </span>
                        <span className="text-[11px] font-black text-slate-500">{t(credentialStatusKey(credential.status))}</span>
                      </div>
                      {credential.status === "active" && credential.expires_at ? (
                        <p className="mt-1 text-xs font-medium text-slate-500">{v("renewBy", { date: formatDate(credential.expires_at, locale) })}</p>
                      ) : null}
                      {credential.status_reason && credential.status !== "active" ? (
                        <p className="mt-1 text-xs font-medium text-slate-600">{credential.status_reason}</p>
                      ) : null}
                      {credential.status === "active" ? (
                        confirming === credential.id ? (
                          <div className="mt-2 space-y-2">
                            <p className="text-xs font-semibold text-slate-700">{v("removeBadgeConfirm")}</p>
                            <div className="flex gap-2">
                              <button type="button" disabled={Boolean(busy)} onClick={() => act(`remove-${credential.id}`, () => removeVerificationCredential(credential.id))} className="kt-pressable h-9 rounded-xl bg-rose-600 px-3 text-xs font-black text-white disabled:opacity-50">
                                {v("removeBadge")}
                              </button>
                              <button type="button" onClick={() => setConfirming("")} className="kt-pressable h-9 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700">
                                {v("back")}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button type="button" onClick={() => setConfirming(credential.id)} className="kt-pressable mt-2 text-xs font-black text-rose-700">
                            {v("removeBadge")}
                          </button>
                        )
                      ) : null}
                      {["suspended", "revoked"].includes(credential.status) ? (
                        openAppealFor("credential_id", credential.id)
                          ? <p className="mt-2 text-xs font-black text-sky-700">{v("appealOpen")}</p>
                          : <AppealBox t={t} onSend={(reason) => act(`appeal-${credential.id}`, () => openVerificationAppeal({ credentialId: credential.id, reason }))} />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm font-medium text-slate-500">{v("noBadge")}</p>
            )}
          </Card>

          {!settings.enabled && !standardOpen && !professionalOpen ? (
            <p className="rounded-2xl border border-slate-200 bg-white p-4 text-sm font-medium text-slate-600">{v("closed")}</p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            {[
              ["standard", v("standardTitle"), v("standardBody"), standardOpen, !hasStandard],
              ["professional", v("professionalTitle"), v("professionalBody"), professionalOpen, true],
            ].map(([kind, title, body, open, allowed]) => (allowed || open ? (
              <button
                key={kind}
                type="button"
                disabled={Boolean(busy) || (!settings.enabled && !open)}
                onClick={() => startOrContinue(kind)}
                className="kt-pressable flex items-start gap-3 rounded-[22px] border border-slate-200 bg-white p-4 text-left shadow-sm disabled:opacity-50"
              >
                <VerificationBadgeIcon category={kind === "standard" ? "standard" : "business"} size={24} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-black text-slate-950">{title}</span>
                  <span className="mt-1 block text-xs font-medium leading-5 text-slate-500">{body}</span>
                  <span className="mt-2 inline-flex items-center gap-1 text-xs font-black text-sky-700">
                    {open ? v("continueDraft") : v("apply")} <HiOutlineChevronRight />
                  </span>
                </span>
              </button>
            ) : null))}
          </div>

          {applications.length ? (
            <Card title={v("applications")}>
              <ul className="space-y-2">
                {applications.map((application) => (
                  <li key={application.id} className="rounded-2xl bg-slate-50 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-black text-slate-950">
                          {application.kind === "professional" ? v("professionalTitle") : v("standardTitle")}
                          {application.sector ? ` · ${t(sectorKey(application.sector))}` : ""}
                        </span>
                        <span className="block text-xs font-medium text-slate-500">{v("reference", { reference: application.reference })}</span>
                      </span>
                      <span className="flex-none rounded-full bg-white px-2.5 py-1 text-[11px] font-black text-slate-600">{t(applicationStatusKey(application.status))}</span>
                    </div>
                    {application.decision_reason && ["approved", "rejected"].includes(application.status) ? (
                      <p className="mt-1 text-xs font-medium text-slate-600">{application.decision_reason}</p>
                    ) : null}
                    {application.correction_status === "proposed" ? (
                      <div className="mt-2 rounded-xl border border-sky-200 bg-white p-3">
                        <p className="text-xs font-black text-slate-900">{v("correctionTitle")}</p>
                        <p className="mt-1 text-xs font-medium text-slate-600">{v("correctionBody")}</p>
                        <p className="mt-1 text-[11px] font-medium text-slate-700">{application.suggested_display_position}</p>
                        <p className="text-[10px] text-slate-500">{application.suggested_display_institution}</p>
                        <div className="mt-2 flex gap-2">
                          <button type="button" disabled={Boolean(busy)} onClick={() => act(`correct-${application.id}`, () => respondToDisplayCorrection(application.id, true))} className="kt-pressable h-9 rounded-xl bg-slate-950 px-3 text-xs font-black text-white disabled:opacity-50">
                            {v("acceptCorrection")}
                          </button>
                          <button type="button" disabled={Boolean(busy)} onClick={() => act(`correct-${application.id}`, () => respondToDisplayCorrection(application.id, false))} className="kt-pressable h-9 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 disabled:opacity-50">
                            {v("keepMine")}
                          </button>
                        </div>
                      </div>
                    ) : null}
                    <div className="mt-2 flex flex-wrap gap-3">
                      {["draft", "info_requested"].includes(application.status) ? (
                        <button type="button" onClick={() => setForm(application)} className="kt-pressable text-xs font-black text-sky-700">
                          {application.status === "info_requested" ? v("addInformation") : v("continueDraft")}
                        </button>
                      ) : null}
                      {OPEN_STATUSES.includes(application.status) ? (
                        confirming === application.id ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-slate-700">{v("withdrawConfirm")}</span>
                            <button type="button" disabled={Boolean(busy)} onClick={() => act(`withdraw-${application.id}`, () => withdrawVerification(application.id))} className="kt-pressable h-8 rounded-lg bg-rose-600 px-3 text-xs font-black text-white disabled:opacity-50">
                              {v("withdraw")}
                            </button>
                            <button type="button" onClick={() => setConfirming("")} className="kt-pressable h-8 rounded-lg border border-slate-200 px-3 text-xs font-semibold">{v("back")}</button>
                          </span>
                        ) : (
                          <button type="button" onClick={() => setConfirming(application.id)} className="kt-pressable text-xs font-black text-slate-500">
                            {v("withdraw")}
                          </button>
                        )
                      ) : null}
                    </div>
                    {application.status === "rejected" ? (
                      openAppealFor("application_id", application.id)
                        ? <p className="mt-2 text-xs font-black text-sky-700">{v("appealOpen")}</p>
                        : <AppealBox t={t} onSend={(reason) => act(`appeal-${application.id}`, () => openVerificationAppeal({ applicationId: application.id, reason }))} />
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {activeAffiliations.length ? (
            <Card title={v("professionalIdentity")}>
              <ul className="space-y-3">
                {activeAffiliations.map((affiliation) => (
                  <li key={affiliation.id} className="rounded-2xl bg-slate-50 p-3">
                    <div className="flex items-start gap-2">
                      <VerificationBadgeIcon category={affiliation.sector} size={18} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] font-medium leading-[14px] text-slate-700">{affiliation.display_position}</span>
                        <span className="block truncate text-[10px] leading-[13px] text-slate-500">{affiliation.display_institution}</span>
                        <span className="mt-1 block text-xs font-medium text-slate-500">{affiliation.official_position} · {affiliation.official_institution}</span>
                      </span>
                      {affiliation.is_primary ? (
                        <span className="flex-none rounded-full bg-white px-2 py-0.5 text-[10px] font-black text-slate-600">{v("primary")}</span>
                      ) : (
                        <button type="button" disabled={Boolean(busy)} onClick={() => act(`primary-${affiliation.id}`, () => setPrimaryAffiliation(affiliation.id))} className="kt-pressable flex-none text-xs font-black text-sky-700 disabled:opacity-50">
                          {v("makePrimary")}
                        </button>
                      )}
                    </div>
                    <label className="mt-3 flex items-center gap-2 text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={Boolean(affiliation.show_on_posts && affiliation.public_consent_at)}
                        disabled={Boolean(busy)}
                        onChange={(event) => act(`show-${affiliation.id}`, () => setProfessionalVisibility(affiliation.id, event.target.checked))}
                      />
                      {v("showOnPosts")}
                    </label>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {(overview.history || []).length ? (
            <Card title={v("history")}>
              <ul className="space-y-1.5">
                {overview.history.filter((item) => HISTORY_KEYS[item.event]).slice(0, 20).map((item, index) => (
                  <li key={`${item.createdAt}-${index}`} className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="min-w-0 font-semibold text-slate-700">
                      {v(HISTORY_KEYS[item.event])}{item.note ? ` — ${item.note}` : ""}
                    </span>
                    <span className="flex-none font-medium text-slate-400">{formatDate(item.createdAt, locale)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
