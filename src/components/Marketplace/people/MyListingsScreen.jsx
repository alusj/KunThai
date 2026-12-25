// The seller's own "From people" listings: Active, Waiting for an answer, Sold,
// Expired. Answers "Still for sale?", relists in one tap, edits and deletes.
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";

import {
  PEOPLE_LISTINGS_CHANGED_EVENT,
  answerPeopleListing,
  clearPeopleMediaQueue,
  deletePeopleListing,
  fetchMyPeopleListings,
  markPeopleListingSoldHere,
  relistPeopleListing,
} from "../../../Backend/services/marketplace/peopleMarketService";
import { PEOPLE_RULES, canAddListing, listingStage } from "../../../Backend/services/marketplace/peopleMarketRules.js";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { showToast } from "../../../Backend/services/toastService";
import { inlineErrorMessage, shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { EmptyNote, InlineError, LoadRetry, PeoplePanel, PeopleSheet, primaryButtonClass, secondaryButtonClass } from "./peopleUi";
import Photo from "../../shared/Photo";

const TABS = ["active", "awaiting", "sold", "expired"];

export default function MyListingsScreen({ open, onClose, onSellItem, onEditListing, focusListingId = "" }) {
  useI18n();
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [tab, setTab] = useState("active");
  const [busyId, setBusyId] = useState("");
  const [answering, setAnswering] = useState(null);
  const [soldAsk, setSoldAsk] = useState(null);
  const [deleting, setDeleting] = useState(null);

  const load = useCallback(async () => {
    try {
      setError("");
      setLoadFailed(false);
      const rows = await fetchMyPeopleListings();
      setListings(rows);
      return rows;
    } catch (err) {
      setError(inlineErrorMessage(err, t("urmallPeople.errors.load")));
      setLoadFailed(true);
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    setLoading(true);
    load().then((rows) => {
      // Opened from a "Still for sale?" notification: show that listing's list.
      const focus = focusListingId ? rows.find((row) => row.id === focusListingId) : null;
      const waiting = rows.some((row) => row.status === "awaiting_reply");
      if (focus) {
        const stage = listingStage(focus).list;
        setTab(TABS.includes(stage) ? stage : "active");
        if (focus.status === "awaiting_reply") setAnswering(focus);
      } else if (waiting) {
        setTab("awaiting");
      }
    });
    clearPeopleMediaQueue();
    const refresh = () => load();
    window.addEventListener(PEOPLE_LISTINGS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(PEOPLE_LISTINGS_CHANGED_EVENT, refresh);
  }, [focusListingId, load, open]);

  const grouped = useMemo(() => {
    const groups = { active: [], awaiting: [], sold: [], expired: [] };
    for (const listing of listings) {
      const stage = listingStage(listing).list;
      if (stage === "removed") groups.expired.push(listing);
      else if (groups[stage]) groups[stage].push(listing);
    }
    return groups;
  }, [listings]);

  async function run(listing, action) {
    setBusyId(listing.id);
    try {
      await action();
      await load();
    } catch (err) {
      showToast(err?.reason === "limit" ? t("urmallPeople.toast.limit", { count: PEOPLE_RULES.maxActive }) : shortErrorToast(err, t("urmallPeople.toast.notSaved")), "danger");
    } finally {
      setBusyId("");
    }
  }

  async function answer(listing, value) {
    setAnswering(null);
    await run(listing, async () => {
      await answerPeopleListing(listing.id, value);
      if (value === "available") {
        showToast(t("urmallPeople.mine.renewed", { days: PEOPLE_RULES.listingDays }), "success");
      } else {
        setSoldAsk(listing);
        setTab("sold");
      }
    });
  }

  async function answerSoldHere(value) {
    const listing = soldAsk;
    setSoldAsk(null);
    if (!listing) return;
    try {
      await markPeopleListingSoldHere(listing.id, value);
    } catch {
      // Optional question.
    }
    showToast(t("urmallPeople.toast.markedSold"), "success");
  }

  async function confirmDelete() {
    const listing = deleting;
    setDeleting(null);
    if (!listing) return;
    await run(listing, async () => {
      await deletePeopleListing(listing);
      showToast(t("urmallPeople.mine.deleted"), "success");
    });
  }

  const canAdd = canAddListing(listings);
  const shown = grouped[tab] || [];

  return (
    <PeoplePanel
      open={open}
      onClose={onClose}
      title={t("urmallPeople.mine.title")}
      subtitle={t("urmallPeople.mine.subtitle", { count: grouped.active.length + grouped.awaiting.length, max: PEOPLE_RULES.maxActive })}
      historyKey="urmall-people-mine"
      footer={(
        <button
          type="button"
          onClick={() => (canAdd ? onSellItem?.() : showToast(t("urmallPeople.toast.limit", { count: PEOPLE_RULES.maxActive }), "info"))}
          className={`${primaryButtonClass} w-full`}
        >
          <Plus size={17} /> {t("urmallPeople.choice.sellItem")}
        </button>
      )}
    >
      <div className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
        <div className="grid grid-cols-4 gap-1 rounded-[22px] border border-gray-200 bg-white p-1">
          {TABS.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-pressed={tab === key}
              className={`relative min-h-10 rounded-[18px] px-1 text-[11px] font-black leading-tight transition sm:text-xs ${
                tab === key ? "bg-emerald-600 text-white" : "text-gray-600 hover:bg-gray-50"
              }`}
            >
              {t(`urmallPeople.mine.tab.${key}`)}
              {grouped[key].length ? <span className={tab === key ? "text-white/80" : "text-gray-400"}> {grouped[key].length}</span> : null}
              {key === "awaiting" && grouped.awaiting.length ? <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-red-500" /> : null}
            </button>
          ))}
        </div>

        {tab === "awaiting" && grouped.awaiting.length ? (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold leading-6 text-amber-950">
            {t("urmallPeople.mine.awaitingNote", { days: PEOPLE_RULES.replyDays })}
          </p>
        ) : null}
        {tab === "expired" && grouped.expired.length ? (
          <p className="rounded-2xl border border-gray-200 bg-white px-4 py-3 text-sm font-semibold leading-6 text-gray-600">
            {t("urmallPeople.mine.expiredNote", { days: PEOPLE_RULES.keepExpiredDays })}
          </p>
        ) : null}

        <InlineError message={error} />

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((key) => <div key={key} className="h-28 animate-pulse rounded-2xl bg-gray-200" />)}
          </div>
        ) : shown.length ? (
          <div className="space-y-3">
            {shown.map((listing) => (
              <MyListingRow
                key={listing.id}
                listing={listing}
                busy={busyId === listing.id}
                onAnswer={() => setAnswering(listing)}
                onRelist={() => run(listing, async () => {
                  await relistPeopleListing(listing.id);
                  showToast(t("urmallPeople.toast.relisted"), "success");
                  setTab("active");
                })}
                onEdit={() => onEditListing?.(listing)}
                onDelete={() => setDeleting(listing)}
              />
            ))}
          </div>
        ) : loadFailed ? (
          <LoadRetry onRetry={() => { setLoading(true); load(); }} />
        ) : (
          <EmptyNote
            title={t(`urmallPeople.mine.empty.${tab}`)}
            body={tab === "active" ? t("urmallPeople.mine.emptyBody") : ""}
          />
        )}
      </div>

      <PeopleSheet
        open={Boolean(answering)}
        onClose={() => setAnswering(null)}
        labelledBy="people-answer-title"
        eyebrow={t("urmallPeople.mine.askEyebrow")}
        title={answering ? t("urmallPeople.mine.askTitle", { title: answering.title }) : ""}
      >
        <p className="mt-2 text-sm font-semibold leading-6 text-gray-600">{t("urmallPeople.mine.askBody", { days: PEOPLE_RULES.listingDays })}</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => answering && answer(answering, "sold")} className={secondaryButtonClass}>
            <CheckCircle2 size={17} /> {t("urmallPeople.mine.sold")}
          </button>
          <button type="button" onClick={() => answering && answer(answering, "available")} className={primaryButtonClass}>
            <RotateCcw size={17} /> {t("urmallPeople.mine.stillAvailable")}
          </button>
        </div>
      </PeopleSheet>

      <PeopleSheet
        open={Boolean(soldAsk)}
        onClose={() => setSoldAsk(null)}
        labelledBy="people-sold-here-title"
        eyebrow={t("urmallPeople.mine.soldEyebrow")}
        title={t("urmallPeople.mine.soldHereTitle")}
      >
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => answerSoldHere(false)} className={secondaryButtonClass}>{t("urmallPeople.mine.soldElsewhere")}</button>
          <button type="button" onClick={() => answerSoldHere(true)} className={primaryButtonClass}>{t("urmallPeople.mine.soldHereYes")}</button>
        </div>
      </PeopleSheet>

      <PeopleSheet
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        labelledBy="people-delete-title"
        eyebrow={t("urmallPeople.mine.deleteEyebrow")}
        title={deleting ? t("urmallPeople.mine.deleteTitle", { title: deleting.title }) : ""}
      >
        <p className="mt-2 text-sm font-semibold leading-6 text-gray-600">{t("urmallPeople.mine.deleteBody")}</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setDeleting(null)} className={secondaryButtonClass}>{t("urmallPeople.common.cancel")}</button>
          <button type="button" onClick={confirmDelete} className="kt-pressable inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-red-600 px-4 text-sm font-black text-white hover:bg-red-700">
            <Trash2 size={17} /> {t("urmallPeople.mine.delete")}
          </button>
        </div>
      </PeopleSheet>
    </PeoplePanel>
  );
}

function MyListingRow({ listing, busy, onAnswer, onRelist, onEdit, onDelete }) {
  const stage = listingStage(listing);
  const statusLine = stage.list === "active"
    ? t("urmallPeople.mine.daysLeft", { count: stage.daysLeft ?? 0 })
    : stage.list === "awaiting"
      ? t("urmallPeople.mine.answerWithin", { count: stage.daysLeft ?? 0 })
      : stage.list === "removed"
        ? t("urmallPeople.mine.removedLine", { reason: listing.removedReason || t("urmallPeople.mine.removedDefault") })
        : t("urmallPeople.mine.deletedIn", { count: stage.daysLeft ?? 0 });

  return (
    <article className={`rounded-2xl border bg-white p-3 shadow-sm ${stage.needsAnswer ? "border-amber-300" : "border-gray-200"}`}>
      <div className="flex gap-3">
        <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-gray-100">
          {listing.imageUrl ? <Photo src={resizedImageUrl(listing.imageUrl, { width: 200, quality: 70 })} alt="" className="h-full w-full object-cover" /> : null}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-sm font-black leading-5 text-gray-950">{listing.title}</h3>
          <p className="mt-0.5 text-base font-black text-gray-950">{formatCurrency(listing.price, listing.currency || undefined)}</p>
          <p className={`mt-0.5 flex items-center gap-1 text-xs font-bold ${stage.needsAnswer || stage.list === "removed" ? "text-amber-700" : "text-gray-500"}`}>
            {stage.needsAnswer || stage.list === "removed" ? <AlertTriangle size={13} /> : null}
            <span className="truncate">{statusLine}</span>
          </p>
          {stage.list === "active" ? (
            <p className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-gray-400"><Eye size={12} /> {t("urmallPeople.mine.views", { count: listing.views })}</p>
          ) : null}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {stage.needsAnswer ? (
          <button type="button" disabled={busy} onClick={onAnswer} className="kt-pressable inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-3 text-xs font-black text-white disabled:opacity-50">
            {t("urmallPeople.mine.answerNow")}
          </button>
        ) : null}
        {["sold", "expired"].includes(stage.list) ? (
          <button type="button" disabled={busy} onClick={onRelist} className="kt-pressable inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 text-xs font-black text-white disabled:opacity-50">
            <RotateCcw size={14} /> {t("urmallPeople.mine.relist")}
          </button>
        ) : null}
        {["active", "awaiting"].includes(stage.list) ? (
          <button type="button" disabled={busy} onClick={onEdit} className="kt-pressable inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-800 disabled:opacity-50">
            <Pencil size={14} /> {t("urmallPeople.mine.edit")}
          </button>
        ) : null}
        {stage.list === "active" ? (
          <button type="button" disabled={busy} onClick={onAnswer} className="kt-pressable inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-800 disabled:opacity-50">
            <CheckCircle2 size={14} /> {t("urmallPeople.mine.markSold")}
          </button>
        ) : null}
        <button type="button" disabled={busy} onClick={onDelete} className="kt-pressable inline-flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 bg-white text-red-600 disabled:opacity-50" aria-label={t("urmallPeople.mine.delete")}>
          <Trash2 size={15} />
        </button>
      </div>
    </article>
  );
}
