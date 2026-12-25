// Service jobs, both sides: requests I sent, and jobs asked of me as a
// provider. Quote -> confirm -> done, then a review from the customer.
import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ClipboardList, MessageCircle, Star, X } from "lucide-react";

import { SERVICE_JOBS_CHANGED_EVENT, fetchMyServiceJobs, reviewServiceJob, serviceJobAction } from "../../../Backend/services/marketplace/peopleMarketService";
import { serviceJobActions } from "../../../Backend/services/marketplace/peopleMarketRules.js";
import { startPeopleChat } from "../../../Backend/services/marketplace/peopleChat";
import { savedSessionUserId } from "../../../Backend/services/notificationListCache";
import { NATIVE_PUSH_RECEIVED_EVENT } from "../../../Backend/services/nativePushLogic.js";
import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import MediaGalleryViewer from "../../shared/MediaGalleryViewer";
import { showToast } from "../../../Backend/services/toastService";
import { inlineErrorMessage, shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { Avatar, EmptyNote, FieldLabel, InlineError, LoadRetry, PeoplePanel, PeopleSheet, inputClass, primaryButtonClass, secondaryButtonClass, textareaClass } from "./peopleUi";
import Photo from "../../shared/Photo";

const STATUS_TONE = {
  requested: "bg-amber-50 text-amber-700",
  quoted: "bg-sky-50 text-sky-700",
  confirmed: "bg-emerald-50 text-emerald-700",
  done: "bg-gray-100 text-gray-700",
  cancelled: "bg-gray-100 text-gray-500",
  declined: "bg-gray-100 text-gray-500",
};

// The last list this session, so opening again shows it at once while a fresh
// copy loads. Only ever for the account it belongs to.
let lastJobs = null;
const rememberedJobs = () => (lastJobs?.userId && lastJobs.userId === savedSessionUserId() ? lastJobs : null);

export default function ServiceJobsScreen({ open, onClose, focusJobId = "" }) {
  useI18n();
  const [state, setState] = useState(() => rememberedJobs() || { userId: "", jobs: [] });
  const [loading, setLoading] = useState(() => !rememberedJobs());
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [side, setSide] = useState("sent");
  const [busyId, setBusyId] = useState("");
  const [quoting, setQuoting] = useState(null);
  const [quote, setQuote] = useState({ amount: "", note: "" });
  const [reviewing, setReviewing] = useState(null);
  const [review, setReview] = useState({ rating: 5, comment: "" });
  // The request's photos, opened full screen.
  const [gallery, setGallery] = useState({ images: [], index: -1 });

  const load = useCallback(async () => {
    try {
      setError("");
      setLoadFailed(false);
      const next = await fetchMyServiceJobs();
      lastJobs = next;
      setState(next);
      return next;
    } catch (err) {
      setError(inlineErrorMessage(err, t("urmallPeople.errors.load")));
      setLoadFailed(true);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    setLoading(!rememberedJobs());
    load().then((next) => {
      if (!next) return;
      const focus = focusJobId ? next.jobs.find((job) => job.id === focusJobId) : null;
      if (focus) setSide(focus.provider_id === next.userId ? "received" : "sent");
      else if (!next.jobs.some((job) => job.customer_id === next.userId) && next.jobs.some((job) => job.provider_id === next.userId)) setSide("received");
    });
    // Stay current while open: a job push (new request, quote, answer) or
    // coming back to KunThai reloads the list.
    const onPush = (event) => {
      const route = String(event?.detail?.route || "");
      if (event?.detail?.kind === "urmall_services" || route.startsWith("urmall:service-jobs")) load();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener(SERVICE_JOBS_CHANGED_EVENT, load);
    window.addEventListener(NATIVE_PUSH_RECEIVED_EVENT, onPush);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(SERVICE_JOBS_CHANGED_EVENT, load);
      window.removeEventListener(NATIVE_PUSH_RECEIVED_EVENT, onPush);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [focusJobId, load, open]);

  const sent = useMemo(() => state.jobs.filter((job) => job.customer_id === state.userId), [state]);
  const received = useMemo(() => state.jobs.filter((job) => job.provider_id === state.userId), [state]);
  const shown = side === "sent" ? sent : received;

  async function act(job, action, extra = {}) {
    setBusyId(job.id);
    try {
      await serviceJobAction(job.id, action, extra);
      showToast(
        action === "quote" ? t("urmallPeople.toast.quoteSent")
          : action === "confirm" ? t("urmallPeople.toast.jobConfirmed")
            : action === "done" ? t("urmallPeople.toast.jobDone")
              : action === "decline" ? t("urmallPeople.toast.declined")
                : t("urmallPeople.toast.cancelled"),
        "success",
      );
      await load();
      if (action === "done" && job.customer_id === state.userId) {
        setReview({ rating: 5, comment: "" });
        setReviewing(job);
      }
    } catch (err) {
      // Someone on the other side moved the job first: show where it is now.
      if (err?.reason === "jobState") load();
      showToast(err?.reason === "jobState" ? t("urmallPeople.toast.jobChanged") : shortErrorToast(err, t("urmallPeople.toast.notSaved")), "danger");
    } finally {
      setBusyId("");
    }
  }

  async function sendQuote() {
    const job = quoting;
    if (!job || quote.amount === "") return;
    setQuoting(null);
    await act(job, "quote", { amount: quote.amount, note: quote.note });
  }

  async function sendReview() {
    const job = reviewing;
    if (!job) return;
    try {
      await reviewServiceJob(job.id, review.rating, review.comment);
      setReviewing(null);
      showToast(t("urmallPeople.toast.reviewThanks"), "success");
      await load();
    } catch (err) {
      showToast(err?.reason === "reviewed" ? t("urmallPeople.toast.reviewed") : shortErrorToast(err, t("urmallPeople.toast.reviewFailed")), "danger");
    }
  }

  async function chat(job) {
    const iAmCustomer = job.customer_id === state.userId;
    const other = iAmCustomer ? job.provider : job.customer;
    try {
      // Opens the Services chat about this provider with the other side;
      // nothing is sent for them.
      await startPeopleChat({
        recipient: other,
        card: { kind: "service", id: job.provider_id, title: t(`urmallPeople.serviceCategories.${job.category}`) },
        withUserId: iAmCustomer ? "" : job.customer_id,
      });
      onClose?.();
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.chatFailed")), "danger");
    }
  }

  return (
    <PeoplePanel open={open} onClose={onClose} title={t("urmallPeople.jobs.title")} subtitle={t("urmallPeople.jobs.subtitle")} historyKey="urmall-service-jobs" zClass="z-[1280]">
      <div className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
        <div className="grid grid-cols-2 gap-1 rounded-[22px] border border-gray-200 bg-white p-1">
          {[["sent", sent.length], ["received", received.length]].map(([key, count]) => (
            <button
              key={key}
              type="button"
              aria-pressed={side === key}
              onClick={() => setSide(key)}
              className={`min-h-10 rounded-[18px] px-2 text-xs font-black transition ${side === key ? "bg-emerald-600 text-white" : "text-gray-600 hover:bg-gray-50"}`}
            >
              {t(`urmallPeople.jobs.side.${key}`)} {count ? <span className={side === key ? "text-white/80" : "text-gray-400"}>{count}</span> : null}
            </button>
          ))}
        </div>

        <InlineError message={error} />

        {loading ? (
          <div className="space-y-3">{[1, 2].map((key) => <div key={key} className="h-32 animate-pulse rounded-2xl bg-gray-200" />)}</div>
        ) : shown.length ? (
          <div className="space-y-3">
            {shown.map((job) => {
              const other = side === "sent" ? job.provider : job.customer;
              const actions = serviceJobActions(job, state.userId);
              return (
                <article key={job.id} className={`rounded-2xl border bg-white p-3 shadow-sm ${job.id === focusJobId ? "border-emerald-300" : "border-gray-200"}`}>
                  <div className="flex items-start gap-3">
                    <Avatar person={other} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-black text-gray-950">{other.name}</p>
                        <span className={`rounded-md px-2 py-0.5 text-[11px] font-black ${STATUS_TONE[job.status] || STATUS_TONE.done}`}>{t(`urmallPeople.jobs.status.${job.status}`)}</span>
                      </div>
                      <p className="text-[11px] font-black uppercase tracking-wide text-sky-700">{t(`urmallPeople.serviceCategories.${job.category}`)}</p>
                    </div>
                    <button type="button" onClick={() => chat(job)} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-700" aria-label={t("urmallPeople.provider.message")}>
                      <MessageCircle size={16} />
                    </button>
                  </div>
                  <p className="mt-2 whitespace-pre-line text-sm font-medium leading-5 text-gray-700">{job.description}</p>
                  {Array.isArray(job.photo_urls) && job.photo_urls.length ? (
                    <div className="mt-2 flex gap-2">
                      {job.photo_urls.map((url, index) => (
                        <button
                          key={url}
                          type="button"
                          onClick={() => setGallery({ images: job.photo_urls, index })}
                          aria-label={t("urmallPeople.jobs.openPhoto")}
                          className="h-16 w-16 overflow-hidden rounded-lg border border-gray-200 bg-gray-100"
                        >
                          <Photo src={resizedImageUrl(url, { width: 128, quality: 70 })} alt="" loading="lazy" className="h-full w-full object-cover" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {job.preferred_time || job.area_label ? (
                    <p className="mt-1 text-xs font-bold text-gray-500">{[job.preferred_time, job.area_label].filter(Boolean).join(" · ")}</p>
                  ) : null}
                  {job.quote_amount != null ? (
                    <p className="mt-2 rounded-lg bg-sky-50 px-3 py-2 text-sm font-black text-sky-900">
                      {t("urmallPeople.jobs.quoteLine", { amount: formatCurrency(job.quote_amount, job.currency || undefined) })}
                      {job.quote_note ? <span className="block text-xs font-semibold text-sky-800">{job.quote_note}</span> : null}
                    </p>
                  ) : null}
                  {actions.length ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {actions.includes("quote") ? (
                        <button type="button" disabled={busyId === job.id} onClick={() => { setQuote({ amount: job.quote_amount == null ? "" : String(job.quote_amount), note: job.quote_note || "" }); setQuoting(job); }} className="kt-pressable inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-black text-white disabled:opacity-50">
                          <ClipboardList size={14} /> {job.quote_amount != null ? t("urmallPeople.jobs.action.requote") : t("urmallPeople.jobs.action.quote")}
                        </button>
                      ) : null}
                      {actions.includes("confirm") ? (
                        <button type="button" disabled={busyId === job.id} onClick={() => act(job, "confirm")} className="kt-pressable inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-black text-white disabled:opacity-50">
                          <CheckCircle2 size={14} /> {t("urmallPeople.jobs.action.confirm")}
                        </button>
                      ) : null}
                      {actions.includes("done") ? (
                        <button type="button" disabled={busyId === job.id} onClick={() => act(job, "done")} className="kt-pressable inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-gray-950 px-3 text-xs font-black text-white disabled:opacity-50">
                          <CheckCircle2 size={14} /> {t("urmallPeople.jobs.action.done")}
                        </button>
                      ) : null}
                      {actions.includes("review") ? (
                        <button type="button" onClick={() => { setReview({ rating: 5, comment: "" }); setReviewing(job); }} className="kt-pressable inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-black text-white">
                          <Star size={14} /> {t("urmallPeople.jobs.action.review")}
                        </button>
                      ) : null}
                      {actions.includes("decline") ? (
                        <button type="button" disabled={busyId === job.id} onClick={() => act(job, "decline")} className="kt-pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-700 disabled:opacity-50">
                          <X size={14} /> {t("urmallPeople.jobs.action.decline")}
                        </button>
                      ) : null}
                      {actions.includes("cancel") ? (
                        <button type="button" disabled={busyId === job.id} onClick={() => act(job, "cancel")} className="kt-pressable inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-700 disabled:opacity-50">
                          <X size={14} /> {t("urmallPeople.jobs.action.cancel")}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : loadFailed ? (
          <LoadRetry onRetry={() => { setLoading(true); load(); }} />
        ) : (
          <EmptyNote title={t(`urmallPeople.jobs.empty.${side}`)} body={side === "sent" ? t("urmallPeople.jobs.emptySentBody") : t("urmallPeople.jobs.emptyReceivedBody")} />
        )}
      </div>

      <PeopleSheet open={Boolean(quoting)} onClose={() => setQuoting(null)} labelledBy="service-quote-title" eyebrow={t("urmallPeople.jobs.action.quote")} title={quoting ? quoting.customer.name : ""}>
        <div className="mt-4 space-y-3">
          <label className="block">
            <FieldLabel>{t("urmallPeople.jobs.quoteAmount")}</FieldLabel>
            <input value={quote.amount} inputMode="decimal" onChange={(event) => setQuote((current) => ({ ...current, amount: event.target.value.replace(/[^\d.]/g, "") }))} className={inputClass} />
          </label>
          <label className="block">
            <FieldLabel hint={t("urmallPeople.sell.optional")}>{t("urmallPeople.jobs.quoteNote")}</FieldLabel>
            <textarea rows={3} maxLength={400} value={quote.note} onChange={(event) => setQuote((current) => ({ ...current, note: event.target.value }))} placeholder={t("urmallPeople.jobs.quoteNotePlaceholder")} className={textareaClass} />
          </label>
          <button type="button" disabled={quote.amount === ""} onClick={sendQuote} className={`${primaryButtonClass} w-full`}>{t("urmallPeople.jobs.sendQuote")}</button>
        </div>
      </PeopleSheet>

      <PeopleSheet open={Boolean(reviewing)} onClose={() => setReviewing(null)} labelledBy="service-review-title" eyebrow={t("urmallPeople.jobs.action.review")} title={reviewing ? reviewing.provider.name : ""}>
        <div className="mt-4 space-y-3">
          <div className="flex justify-center gap-2">
            {[1, 2, 3, 4, 5].map((value) => (
              <button key={value} type="button" onClick={() => setReview((current) => ({ ...current, rating: value }))} aria-label={t("urmallPeople.jobs.stars", { count: value })} className={value <= review.rating ? "text-amber-500" : "text-gray-300"}>
                <Star size={32} fill="currentColor" />
              </button>
            ))}
          </div>
          <textarea rows={3} maxLength={600} value={review.comment} onChange={(event) => setReview((current) => ({ ...current, comment: event.target.value }))} placeholder={t("urmallPeople.jobs.reviewPlaceholder")} className={textareaClass} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setReviewing(null)} className={secondaryButtonClass}>{t("urmallPeople.jobs.later")}</button>
            <button type="button" onClick={sendReview} className={primaryButtonClass}>{t("urmallPeople.jobs.sendReview")}</button>
          </div>
        </div>
      </PeopleSheet>

      <MediaGalleryViewer
        activeIndex={gallery.index}
        images={gallery.images}
        onChange={(index) => setGallery((current) => ({ ...current, index }))}
        onClose={() => setGallery({ images: [], index: -1 })}
        backKey="urmall-service-job-photos"
        labels={{
          aria: t("urmallPeople.jobs.photos"),
          close: t("urride.fleetProfile.closeMedia"),
          counter: ({ index: position, total }) => t("urride.fleetProfile.imageCount", { index: position, total }),
          zoomPrompt: t("urride.fleetProfile.pinchToZoom"),
          previous: t("urride.fleetProfile.previousPhoto"),
          next: t("urride.fleetProfile.nextPhoto"),
        }}
      />
    </PeoplePanel>
  );
}
