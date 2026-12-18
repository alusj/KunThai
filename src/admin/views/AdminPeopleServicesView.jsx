// Admin: Service providers waiting for the ID check, and "From people"
// listings (reported first). Same look as the other admin views. What a staff
// member can do follows their role: marketplace.verify for ID checks,
// marketplace.moderate for takedowns; the database checks the same rights.
import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, ChevronDown, ExternalLink, FileText, Flag, LoaderCircle, RefreshCw, ShieldCheck, Star, Trash2, Wrench, X } from "lucide-react";

import {
  adminFetchPeopleListings,
  adminFetchServiceProviders,
  adminKeepPeopleListing,
  adminOpenServiceDocument,
  adminRemovePeopleListing,
  adminRemoveServiceReview,
  adminReviewServiceProvider,
  fetchServiceReviews,
} from "../../Backend/services/marketplace/peopleMarketService";
import { canAccess, formatDateTime } from "../adminConfig";
import { parseHashQuery } from "../operationsConfig";
import { formatCurrency } from "../../Backend/utils/formatCurrency";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { t, useI18n } from "../../i18n/index.js";

const PROVIDER_FILTERS = ["pending_review", "live", "rejected", "paused", "all"];
const LISTING_FILTERS = ["reported", "live", "removed", "all"];

// A dashboard tile opens the page on a section and filter (#/urmall-people?section=…&status=…).
function initialView() {
  const query = parseHashQuery(typeof window === "undefined" ? "" : window.location.hash);
  const section = query.section === "listings" ? "listings" : "providers";
  const status = typeof query.status === "string" ? query.status : "";
  return {
    section,
    providerFilter: section === "providers" && PROVIDER_FILTERS.includes(status) ? status : "pending_review",
    listingFilter: section === "listings" && LISTING_FILTERS.includes(status) ? status : "reported",
  };
}

function Tabs({ value, onChange, options }) {
  return (
    <div className="inline-flex rounded-lg border border-zinc-200 bg-white p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`h-9 rounded-md px-3 text-sm font-black ${value === option.value ? "bg-zinc-950 text-white" : "text-zinc-600 hover:bg-zinc-50"}`}
        >
          {option.label}
          {option.count > 0 ? (
            <span className={`ml-1.5 inline-flex min-w-5 justify-center rounded-full px-1.5 py-0.5 text-[10px] font-black ${value === option.value ? "bg-white text-zinc-950" : "bg-violet-600 text-white"}`}>{option.count}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

// One review; staff who moderate can take it off with a reason (logged).
function ReviewRow({ review, canModerate, onRemoved }) {
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    if (reason.trim().length < 5) {
      setError(t("urmallPeople.admin.noteNeeded"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await adminRemoveServiceReview(review.id, reason.trim());
      onRemoved?.(review.id);
    } catch (err) {
      setError(inlineErrorMessage(err));
      setBusy(false);
    }
  }

  function cancel() {
    setRemoving(false);
    setReason("");
    setError("");
  }

  return (
    <li className="rounded-lg bg-zinc-50 px-3 py-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold text-zinc-500">
            <span className="font-black text-amber-600">{review.rating}/5</span>
            {" · "}<span className="font-black text-zinc-800">{review.customer.name}</span>
            {" · "}{formatDateTime(review.created_at)}
          </p>
          {review.comment ? <p className="mt-1 whitespace-pre-line break-words text-sm font-medium text-zinc-700">{review.comment}</p> : null}
        </div>
        {canModerate && !removing ? (
          <button type="button" onClick={() => setRemoving(true)} className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-xs font-black text-rose-700">
            <Trash2 size={13} /> {t("urmallPeople.admin.remove")}
          </button>
        ) : null}
      </div>
      {removing ? (
        <div className="mt-2 space-y-2">
          <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("urmallPeople.admin.reviewReason")} className="h-10 w-full min-w-0 rounded-lg border border-zinc-300 px-3 text-sm font-medium outline-none focus:border-emerald-600" />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" disabled={busy} onClick={cancel} className="h-9 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-black text-zinc-700 disabled:opacity-50">
              {t("urmallPeople.common.cancel")}
            </button>
            <button type="button" disabled={busy} onClick={remove} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-sm font-black text-white disabled:opacity-50">
              {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Trash2 size={14} />} {t("urmallPeople.admin.remove")}
            </button>
          </div>
        </div>
      ) : null}
      {error ? <p className="mt-1 text-sm font-bold text-red-600">{error}</p> : null}
    </li>
  );
}

// A provider's reviews, loaded only when staff open them.
function ProviderReviews({ provider, canModerate, onChanged }) {
  const [open, setOpen] = useState(false);
  const [reviews, setReviews] = useState(null);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && reviews === null) fetchServiceReviews(provider.userId, 50).then(setReviews);
  }

  function removed(id) {
    setReviews((current) => (current || []).filter((item) => item.id !== id));
    onChanged?.();
  }

  return (
    <div className="mt-3 rounded-lg border border-zinc-200">
      <button type="button" onClick={toggle} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-sm font-black text-zinc-800">
        <span className="inline-flex items-center gap-1.5">
          <Star size={14} className="text-amber-500" fill="currentColor" />
          {t("urmallPeople.provider.reviews")} · {provider.ratingAvg.toFixed(1)} ({provider.ratingCount})
        </span>
        <ChevronDown size={16} className={`shrink-0 text-zinc-500 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open ? (
        <div className="border-t border-zinc-200 p-2">
          {reviews === null ? (
            <p className="flex items-center gap-2 px-1 py-1 text-sm font-bold text-zinc-500"><LoaderCircle size={14} className="animate-spin" /> {t("urmallPeople.admin.loading")}</p>
          ) : reviews.length ? (
            <ul className="space-y-1.5">
              {reviews.map((review) => <ReviewRow key={review.id} review={review} canModerate={canModerate} onRemoved={removed} />)}
            </ul>
          ) : (
            <p className="px-1 py-1 text-sm font-bold text-zinc-500">{t("urmallPeople.admin.empty")}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ProviderCard({ provider, canVerify, canModerate, onDone, onReviewChanged }) {
  const [note, setNote] = useState("");
  const [certified, setCertified] = useState(() => {
    const withCertificate = new Set(provider.documents.filter((doc) => doc.kind === "certificate" && doc.status !== "rejected").map((doc) => doc.category_key));
    return provider.categories.filter((key) => provider.certifiedCategories.includes(key) || withCertificate.has(key));
  });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function openDoc(doc) {
    try {
      const url = await adminOpenServiceDocument(doc);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(inlineErrorMessage(err));
    }
  }

  async function decide(decision) {
    if (decision === "reject" && note.trim().length < 5) {
      setError(t("urmallPeople.admin.noteNeeded"));
      return;
    }
    setBusy(decision);
    setError("");
    try {
      await adminReviewServiceProvider(provider.userId, decision, { note: note.trim(), certified });
      onDone?.();
    } catch (err) {
      setError(inlineErrorMessage(err));
    } finally {
      setBusy("");
    }
  }

  const pending = provider.status === "pending_review";
  return (
    <article className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-black text-zinc-950">{provider.person.name}</p>
          <p className="text-xs font-bold text-zinc-500">
            {provider.person.username ? `@${provider.person.username} · ` : ""}
            {provider.areaLabel || "—"} · {provider.countryIso || "—"}
          </p>
        </div>
        <span className="rounded-md bg-zinc-100 px-2 py-1 text-xs font-black text-zinc-700">{t(`urmallPeople.service.status.${provider.status}`)}</span>
      </div>
      <p className="mt-2 text-xs font-black uppercase tracking-wide text-sky-700">
        {provider.categories.map((key) => t(`urmallPeople.serviceCategories.${key}`)).join(" · ")}
      </p>
      {provider.bio ? <p className="mt-2 whitespace-pre-line text-sm font-medium leading-6 text-zinc-700">{provider.bio}</p> : null}

      <div className={canVerify ? "mt-3 space-y-1.5" : "hidden"}>
        {provider.documents.length ? provider.documents.map((doc) => (
          <div key={doc.id} className="flex items-center gap-2 rounded-lg bg-zinc-50 px-3 py-2 text-sm font-semibold text-zinc-700">
            <FileText size={15} className="shrink-0 text-zinc-500" />
            <span className="min-w-0 flex-1 truncate">
              {doc.kind === "id" ? t("urmallPeople.admin.idDocument") : t("urmallPeople.admin.certificateFor", { trade: t(`urmallPeople.serviceCategories.${doc.category_key}`) })}
              {" · "}{t(`urmallPeople.service.docStatus.${doc.status}`)} · {formatDateTime(doc.created_at)}
            </span>
            <button type="button" onClick={() => openDoc(doc)} className="inline-flex h-8 items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 text-xs font-black text-zinc-800">
              <ExternalLink size={13} /> {t("urmallPeople.admin.open")}
            </button>
          </div>
        )) : <p className="text-sm font-bold text-amber-700">{t("urmallPeople.admin.noDocuments")}</p>}
      </div>

      {provider.ratingCount > 0 ? <ProviderReviews provider={provider} canModerate={canModerate} onChanged={onReviewChanged} /> : null}

      {canVerify && (pending || provider.status === "live") ? (
        <>
          <div className="mt-3">
            <p className="text-xs font-black uppercase text-zinc-500">{t("urmallPeople.admin.certified")}</p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {provider.categories.map((key) => (
                <label key={key} className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-1 text-xs font-bold text-zinc-700">
                  <input
                    type="checkbox"
                    checked={certified.includes(key)}
                    onChange={(event) => setCertified((current) => (event.target.checked ? [...current, key] : current.filter((item) => item !== key)))}
                    className="h-3.5 w-3.5 accent-emerald-600"
                  />
                  {t(`urmallPeople.serviceCategories.${key}`)}
                </label>
              ))}
            </div>
          </div>
          <textarea
            rows={2}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("urmallPeople.admin.notePlaceholder")}
            className="mt-3 w-full resize-none rounded-lg border border-zinc-300 p-3 text-sm font-medium outline-none focus:border-emerald-600"
          />
          {error ? <p className="mt-2 text-sm font-bold text-red-600">{error}</p> : null}
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button type="button" disabled={Boolean(busy)} onClick={() => decide("reject")} className="inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-300 px-4 text-sm font-black text-zinc-700 disabled:opacity-50">
              {busy === "reject" ? <LoaderCircle size={15} className="animate-spin" /> : <X size={15} />} {t("urmallPeople.admin.reject")}
            </button>
            <button type="button" disabled={Boolean(busy)} onClick={() => decide("approve")} className="inline-flex h-10 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-black text-white disabled:opacity-50">
              {busy === "approve" ? <LoaderCircle size={15} className="animate-spin" /> : <BadgeCheck size={15} />} {pending ? t("urmallPeople.admin.approve") : t("urmallPeople.admin.saveCertified")}
            </button>
          </div>
        </>
      ) : error ? <p className="mt-2 text-sm font-bold text-red-600">{error}</p> : null}
    </article>
  );
}

function ListingCard({ listing, canModerate, onDone }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const removable = canModerate && ["active", "awaiting_reply"].includes(listing.status);

  async function act(action) {
    if (action === "remove" && reason.trim().length < 5) {
      setError(t("urmallPeople.admin.noteNeeded"));
      return;
    }
    setBusy(action);
    setError("");
    try {
      if (action === "remove") await adminRemovePeopleListing(listing.id, reason.trim());
      else await adminKeepPeopleListing(listing.id, reason.trim());
      onDone?.();
    } catch (err) {
      setError(inlineErrorMessage(err));
    } finally {
      setBusy("");
    }
  }

  return (
    <article className="flex gap-3 rounded-xl border border-zinc-200 bg-white p-3 shadow-sm">
      {listing.imageUrl ? <img src={listing.imageUrl} alt="" className="h-24 w-24 shrink-0 rounded-lg bg-zinc-100 object-cover" /> : <div className="h-24 w-24 shrink-0 rounded-lg bg-zinc-100" />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-black text-zinc-950">{listing.title}</p>
            <p className="text-xs font-bold text-zinc-500">
              {formatCurrency(listing.price, listing.currency || undefined)} · {listing.seller.name} · {listing.locationLabel || "—"} · {formatDateTime(listing.publishedAt)}
            </p>
          </div>
          <span className="rounded-md bg-zinc-100 px-2 py-1 text-xs font-black text-zinc-700">{t(`urmallPeople.admin.listingStatus.${listing.status}`)}</span>
        </div>
        {listing.description ? <p className="mt-1 line-clamp-3 text-sm font-medium text-zinc-600">{listing.description}</p> : null}
        {listing.reports.length ? (
          <ul className="mt-2 space-y-1">
            {listing.reports.map((report, index) => (
              <li key={`${report.created_at}-${index}`} className="flex items-start gap-1.5 text-xs font-bold text-rose-700">
                <Flag size={12} className="mt-0.5 shrink-0" />
                <span>{t(`urmallPeople.reportReasons.${report.reason}`)}{report.details ? `: ${report.details}` : ""}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {listing.removedReason ? <p className="mt-2 text-xs font-bold text-zinc-500">{t("urmallPeople.mine.removedLine", { reason: listing.removedReason })}</p> : null}
        {removable ? (
          <div className="mt-2 space-y-2">
            <input value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t("urmallPeople.admin.removeReason")} className="h-10 w-full min-w-0 rounded-lg border border-zinc-300 px-3 text-sm font-medium outline-none focus:border-emerald-600" />
            <div className="flex flex-wrap justify-end gap-2">
              {listing.reports.length ? (
                <button type="button" disabled={Boolean(busy)} onClick={() => act("keep")} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-black text-zinc-700 disabled:opacity-50">
                  {busy === "keep" ? <LoaderCircle size={15} className="animate-spin" /> : <ShieldCheck size={15} />} {t("urmallPeople.admin.keep")}
                </button>
              ) : null}
              <button type="button" disabled={Boolean(busy)} onClick={() => act("remove")} className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-sm font-black text-white disabled:opacity-50">
                {busy === "remove" ? <LoaderCircle size={15} className="animate-spin" /> : <Trash2 size={15} />} {t("urmallPeople.admin.remove")}
              </button>
            </div>
          </div>
        ) : null}
        {error ? <p className="mt-2 text-sm font-bold text-red-600">{error}</p> : null}
      </div>
    </article>
  );
}

export default function AdminPeopleServicesView({ access, counts, onReloadCounts }) {
  useI18n();
  const [initial] = useState(initialView);
  const [section, setSection] = useState(initial.section);
  const [providerFilter, setProviderFilter] = useState(initial.providerFilter);
  const [listingFilter, setListingFilter] = useState(initial.listingFilter);
  const canVerify = canAccess(access, "marketplace.verify", "marketplace");
  const canModerate = canAccess(access, "marketplace.moderate", "marketplace");
  const roleNote = section === "providers" ? (canVerify ? "" : t("urmallPeople.admin.verifyOnly")) : (canModerate ? "" : t("urmallPeople.admin.moderateOnly"));
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // quiet: refresh in place (cards stay open), used after a review is removed.
  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoading(true);
    setError("");
    try {
      const next = section === "providers"
        ? await adminFetchServiceProviders(providerFilter)
        : await adminFetchPeopleListings({ status: listingFilter === "reported" ? "live" : listingFilter, reportedOnly: listingFilter === "reported" });
      setRows(next);
      onReloadCounts?.();
    } catch (err) {
      if (!quiet) setRows([]);
      setError(inlineErrorMessage(err));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [listingFilter, onReloadCounts, providerFilter, section]);
  const refreshQuietly = useCallback(() => load({ quiet: true }), [load]);

  useEffect(() => {
    load();
  }, [load]);

  // Providers and listings are different rows: never draw one as the other.
  function changeSection(next) {
    if (next === section) return;
    setRows([]);
    setLoading(true);
    setSection(next);
  }

  return (
    <div>
      <header className="mb-6">
        <p className="text-xs font-black uppercase text-emerald-700">UrMall</p>
        <h1 className="mt-1 text-2xl font-black text-zinc-950 sm:text-3xl">{t("urmallPeople.admin.title")}</h1>
        <p className="mt-2 max-w-3xl text-sm font-medium leading-6 text-zinc-600">{t("urmallPeople.admin.body")}</p>
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs
          value={section}
          onChange={changeSection}
          options={[
            { value: "providers", label: t("urmallPeople.admin.providers"), count: counts?.providersWaiting },
            { value: "listings", label: t("urmallPeople.admin.listings"), count: counts?.reportedListings },
          ]}
        />
        {section === "providers" ? (
          <select value={providerFilter} onChange={(event) => setProviderFilter(event.target.value)} className="h-10 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-bold">
            {PROVIDER_FILTERS.map((value) => <option key={value} value={value}>{value === "all" ? t("urmallPeople.admin.all") : t(`urmallPeople.service.status.${value}`)}</option>)}
          </select>
        ) : (
          <select value={listingFilter} onChange={(event) => setListingFilter(event.target.value)} className="h-10 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-bold">
            {LISTING_FILTERS.map((value) => <option key={value} value={value}>{t(`urmallPeople.admin.listingFilter.${value}`)}</option>)}
          </select>
        )}
        <button type="button" onClick={() => load()} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-black text-zinc-700">
          <RefreshCw size={15} /> {t("urmallPeople.admin.refresh")}
        </button>
      </div>

      {roleNote ? <p className="mb-4 rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-sm font-bold text-zinc-600">{roleNote}</p> : null}
      {error ? <p className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p> : null}

      {loading ? (
        <div className="flex items-center gap-2 text-sm font-bold text-zinc-500"><LoaderCircle size={16} className="animate-spin" /> {t("urmallPeople.admin.loading")}</div>
      ) : rows.length ? (
        <div className="grid gap-3 xl:grid-cols-2">
          {section === "providers"
            ? rows.map((provider) => <ProviderCard key={provider.userId} provider={provider} canVerify={canVerify} canModerate={canModerate} onDone={load} onReviewChanged={refreshQuietly} />)
            : rows.map((listing) => <ListingCard key={listing.id} listing={listing} canModerate={canModerate} onDone={load} />)}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-zinc-300 bg-white p-8 text-center">
          {section === "providers" ? <Wrench className="mx-auto text-zinc-400" size={24} /> : <ShieldCheck className="mx-auto text-zinc-400" size={24} />}
          <p className="mt-2 text-sm font-black text-zinc-700">{t("urmallPeople.admin.empty")}</p>
        </div>
      )}
    </div>
  );
}
