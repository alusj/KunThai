// A "From people" item, as a buyer sees it. Same layout as a UrMall product
// detail, but chat only: no cart, no order, no store reviews.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Flag, MapPin, MessageCircle, ShieldCheck, Tag, UserRound } from "lucide-react";

import {
  fetchSellerPeopleListings,
  recordPeopleListingView,
  reportPeopleListing,
} from "../../../Backend/services/marketplace/peopleMarketService";
import { startPeopleChat } from "../../../Backend/services/marketplace/peopleChat";
import { guardGuestAction } from "../../../Backend/services/guestModeService";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { showToast } from "../../../Backend/services/toastService";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
import AppBackTab from "../../shared/AppBackTab";
import MediaGalleryViewer from "../../shared/MediaGalleryViewer";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { Avatar, ChoiceChips, FieldLabel, PeopleSheet, primaryButtonClass, secondaryButtonClass, textareaClass } from "./peopleUi";
import PeopleListingCard from "./PeopleListingCard";
import Photo from "../../shared/Photo";

const REPORT_REASONS = ["scam", "prohibited", "wrong_info", "offensive", "other"];

export default function PeopleListingDetail({ listing, onClose, onOpenListing, currentUserId = "", onManage }) {
  useI18n();
  const [closing, setClosing] = useState(false);
  const [imageIndex, setImageIndex] = useState(0);
  // The photo open full screen (-1: none), in KunThai's one photo viewer.
  const [viewerIndex, setViewerIndex] = useState(-1);
  const [messageOpen, setMessageOpen] = useState(false);
  const [messageText, setMessageText] = useState("");
  const [sending, setSending] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportDetails, setReportDetails] = useState("");
  const [more, setMore] = useState([]);
  const open = Boolean(listing);
  const mine = Boolean(listing && currentUserId && listing.sellerId === currentUserId);
  useBodyScrollLock(open);

  useEffect(() => {
    if (!listing?.id) return undefined;
    setImageIndex(0);
    setClosing(false);
    setMessageText(t("urmallPeople.chat.defaultItem", { title: listing.title }));
    if (!mine) recordPeopleListingView(listing.id);
    let alive = true;
    fetchSellerPeopleListings(listing.sellerId, { excludeId: listing.id }).then((rows) => {
      if (alive) setMore(rows.slice(0, 6).map((row) => ({ ...row, seller: listing.seller })));
    });
    return () => {
      alive = false;
    };
  }, [listing?.id, listing?.sellerId, listing?.seller, listing?.title, mine]);

  if (!open) return null;

  function close() {
    setClosing(true);
    window.setTimeout(() => onClose?.(), 220);
  }

  async function sendMessage() {
    if (guardGuestAction("message", "seller")) return;
    setSending(true);
    try {
      await startPeopleChat({
        recipient: listing.seller,
        card: { kind: "item", id: listing.id, title: listing.title, price: listing.price, currency: listing.currency, imageUrl: listing.imageUrl },
        text: messageText,
        // The chat opens first; the message is sent from inside it.
        onSendError: (err) => showToast(shortErrorToast(err, t("urmallPeople.toast.chatFailed")), "danger"),
      });
      setMessageOpen(false);
      onClose?.();
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.chatFailed")), "danger");
    } finally {
      setSending(false);
    }
  }

  async function sendReport() {
    if (guardGuestAction("report", "listing")) return;
    if (!reportReason) return;
    try {
      await reportPeopleListing(listing.id, reportReason, reportDetails);
      setReportOpen(false);
      setReportReason("");
      setReportDetails("");
      showToast(t("urmallPeople.toast.reported"), "success");
    } catch (err) {
      showToast(shortErrorToast(err, t("urmallPeople.toast.reportFailed")), "danger");
    }
  }

  const images = listing.imageUrls?.length ? listing.imageUrls : [listing.imageUrl].filter(Boolean);
  const activeImage = images[imageIndex] || images[0];

  return createPortal(
    <>
      <div className={`fixed inset-0 z-[55] bg-black/40 ${closing ? "kt-detail-backdrop-exit" : ""}`} onClick={close} />
      {/* data-gesture-layer: a left-edge swipe here goes back like the back button and never switches UrMall to Explore. */}
      <aside className={`${closing ? "kt-detail-zoom-exit" : "kt-detail-zoom-enter"} kt-urmall-screen-panel fixed inset-0 z-[999] flex w-screen flex-col bg-white`} data-back-swipe-scope data-gesture-layer="active">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-gray-200 px-4">
          <AppBackTab onBack={close} label={t("urmall.detail.backToListings")} historyKey="urmall-people-detail" transientLayer />
          <div className="min-w-0">
            <p className="truncate text-sm font-black uppercase text-teal-700">{t(`urmallPeople.categories.${listing.category}`)}</p>
            <h2 className="truncate text-lg font-black text-gray-950">{listing.title}</h2>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 pb-32 sm:p-5 sm:pb-28">
          <div className="grid w-full gap-4 md:grid-cols-[0.9fr_1.1fr]">
            <div className="space-y-1.5">
              {activeImage ? (
                <button
                  type="button"
                  onClick={() => setViewerIndex(Math.max(0, images.indexOf(activeImage)))}
                  className="block w-full overflow-hidden rounded-lg"
                  aria-label={t("urmall.detail.showImageN", { index: imageIndex + 1 })}
                >
                  <Photo src={resizedImageUrl(activeImage, { width: 800, quality: 75 })} alt={listing.title} className="aspect-square w-full rounded-lg bg-gray-100 object-cover" />
                </button>
              ) : (
                <div className="flex aspect-square items-center justify-center rounded-lg bg-gray-100 text-sm font-black text-gray-400">{t("urmall.detail.productImage")}</div>
              )}
              {images.length > 1 ? (
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {images.map((image, index) => (
                    <button
                      key={`${image}-${index}`}
                      type="button"
                      onClick={() => setImageIndex(index)}
                      className={`h-16 w-16 shrink-0 overflow-hidden rounded-lg border bg-gray-100 ${index === imageIndex ? "border-emerald-600" : "border-transparent"}`}
                      aria-label={t("urmall.detail.showImageN", { index: index + 1 })}
                    >
                      <Photo src={resizedImageUrl(image, { width: 160, quality: 70 })} alt="" loading="lazy" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <section className="space-y-3">
              <div>
                <p className="text-3xl font-black text-gray-950">{formatCurrency(listing.price, listing.currency || undefined)}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs font-black">
                  <span className="rounded-md bg-gray-100 px-2.5 py-1 text-gray-700">{t(`urmallPeople.conditions.${listing.condition}`)}</span>
                  {listing.negotiable ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1 text-emerald-700"><Tag size={12} /> {t("urmallPeople.card.negotiable")}</span>
                  ) : null}
                  {listing.status === "awaiting_reply" ? (
                    <span className="rounded-md bg-amber-50 px-2.5 py-1 text-amber-700">{t("urmallPeople.detail.checking")}</span>
                  ) : null}
                </div>
              </div>

              <article className="rounded-lg border border-gray-200 p-3">
                <div className="flex items-start gap-3">
                  <Avatar person={listing.seller} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 truncate font-black text-gray-950">{listing.seller?.name}</p>
                      <span className="inline-flex items-center gap-1 rounded-md bg-teal-50 px-2 py-0.5 text-[11px] font-black text-teal-700">
                        <UserRound size={12} /> {t("urmallPeople.card.personalSeller")}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.detail.personalSellerHint")}</p>
                  </div>
                </div>
              </article>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-gray-100 p-2.5">
                  <p className="text-xs font-black uppercase text-gray-500">{t("urmallPeople.detail.handover")}</p>
                  <p className="mt-0.5 text-sm font-black text-gray-950">{t("urmallPeople.detail.handoverValue")}</p>
                </div>
                <div className="rounded-lg bg-gray-100 p-2.5">
                  <p className="flex items-center gap-1 text-xs font-black uppercase text-gray-500"><MapPin size={13} /> {t("urmall.detail.location")}</p>
                  <p className="mt-0.5 truncate text-sm font-black text-gray-950">{listing.locationLabel || "—"}</p>
                </div>
              </div>

              <div>
                <h3 className="font-black text-gray-950">{t("urmall.detail.description")}</h3>
                <p className="mt-1.5 whitespace-pre-line text-sm font-medium leading-5 text-gray-600">
                  {listing.description || t("urmall.detail.noDescription")}
                </p>
              </div>

              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                <p className="flex items-center gap-2 text-sm font-black text-blue-950"><ShieldCheck size={16} className="text-blue-700" /> {t("urmallPeople.detail.safetyTitle")}</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs font-semibold leading-5 text-blue-950">
                  <li>{t("urmallPeople.detail.safety1")}</li>
                  <li>{t("urmallPeople.detail.safety2")}</li>
                  <li>{t("urmallPeople.detail.safety3")}</li>
                </ul>
              </div>

              {!mine ? (
                <button type="button" onClick={() => setReportOpen(true)} className="inline-flex items-center gap-1.5 text-xs font-black text-gray-500 hover:text-red-600">
                  <Flag size={13} /> {t("urmallPeople.detail.report")}
                </button>
              ) : null}
            </section>
          </div>

          {more.length ? (
            <section className="mt-5 rounded-2xl border border-teal-100 bg-teal-50/40 p-3 sm:p-4">
              <h3 className="mb-3 text-lg font-black text-gray-950">{t("urmallPeople.detail.moreFromSeller", { name: listing.seller?.name || "" })}</h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {more.map((item) => <PeopleListingCard key={item.id} listing={item} onClick={() => onOpenListing?.(item)} />)}
              </div>
            </section>
          ) : null}
        </div>

        <footer className="fixed inset-x-0 bottom-0 z-10 border-t border-gray-200 bg-white/95 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-[0_-12px_28px_rgba(15,23,42,0.08)] backdrop-blur">
          {mine ? (
            <button type="button" onClick={() => { onClose?.(); onManage?.(listing); }} className={`${secondaryButtonClass} w-full`}>
              {t("urmallPeople.detail.manage")}
            </button>
          ) : (
            <button type="button" onClick={() => { if (!guardGuestAction("message", "seller")) setMessageOpen(true); }} className={`${primaryButtonClass} w-full`}>
              <MessageCircle size={17} /> {t("urmall.detail.messageSeller")}
            </button>
          )}
        </footer>
        <MediaGalleryViewer
          activeIndex={viewerIndex}
          images={images.map((image, index) => ({
            url: image,
            // The photo on the page is drawn at 800 px: shown at once.
            previewUrl: index === imageIndex ? resizedImageUrl(image, { width: 800, quality: 75 }) : "",
            label: listing.title,
          }))}
          onChange={(index) => {
            setViewerIndex(index);
            setImageIndex(index);
          }}
          onClose={() => setViewerIndex(-1)}
          backKey="urmall-people-listing-photos"
        />
      </aside>

      <PeopleSheet open={messageOpen} onClose={() => setMessageOpen(false)} labelledBy="people-message-title" eyebrow={t("urmallPeople.card.personalSeller")} title={listing.seller?.name || ""}>
        <textarea rows={4} value={messageText} maxLength={1000} onChange={(event) => setMessageText(event.target.value)} className={`${textareaClass} mt-4`} />
        <p className="mt-2 text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.detail.chatNote")}</p>
        <button type="button" disabled={sending || !messageText.trim()} onClick={sendMessage} className={`${primaryButtonClass} mt-3 w-full`}>
          <MessageCircle size={17} /> {sending ? t("urmallPeople.common.sending") : t("urmallPeople.common.send")}
        </button>
      </PeopleSheet>

      <PeopleSheet open={reportOpen} onClose={() => setReportOpen(false)} labelledBy="people-report-title" eyebrow={t("urmallPeople.detail.report")} title={listing.title}>
        <div className="mt-4 space-y-3">
          <FieldLabel>{t("urmallPeople.detail.reportWhy")}</FieldLabel>
          <ChoiceChips options={REPORT_REASONS.map((value) => ({ value, label: t(`urmallPeople.reportReasons.${value}`) }))} value={reportReason} onChange={setReportReason} />
          <textarea rows={3} value={reportDetails} maxLength={500} onChange={(event) => setReportDetails(event.target.value)} placeholder={t("urmallPeople.detail.reportDetails")} className={textareaClass} />
          <button type="button" disabled={!reportReason} onClick={sendReport} className="kt-pressable inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-4 text-sm font-black text-white disabled:opacity-50">
            <Flag size={16} /> {t("urmallPeople.detail.sendReport")}
          </button>
        </div>
      </PeopleSheet>
    </>,
    document.body,
  );
}
