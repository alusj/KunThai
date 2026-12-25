// The item or service a "From people" / Services chat or shared post is about.
// Tapping its photos opens them in KunThai's one photo viewer (swipe through
// them there); tapping its name or "Open in UrMall" opens the listing or the
// provider in UrMall at once (urmallCardPrefetch has it fetched already).
import { useEffect, useRef, useState } from "react";
import { ChevronRight, Store, Wrench } from "lucide-react";

import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { t } from "../../../i18n/index.js";
import MediaGalleryViewer from "../../shared/MediaGalleryViewer";
import { openUrMallCard, prefetchUrMallCard } from "./urmallCardPrefetch";
import Photo from "../../shared/Photo";

const PHOTO_COLUMNS = { 2: "grid-cols-2", 3: "grid-cols-3", 4: "grid-cols-4" };
const ROW_PHOTO = { width: 320, quality: 70 };
const THUMB_PHOTO = { width: 160, quality: 70 };

// The card's item or provider is fetched once the card is about to scroll
// into view, so a tap never waits for it.
function usePrefetchWhenNear(card) {
  const ref = useRef(null);
  const kind = card?.kind;
  const id = card?.id;
  useEffect(() => {
    const node = ref.current;
    if (!node || !id) return undefined;
    if (typeof IntersectionObserver === "undefined") {
      prefetchUrMallCard({ kind, id });
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      prefetchUrMallCard({ kind, id });
      observer.disconnect();
    }, { rootMargin: "200px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [id, kind]);
  return ref;
}

export default function UrMallChatCard({ card, mine = false, variant = "chat" }) {
  const rootRef = usePrefetchWhenNear(card);
  const [viewerIndex, setViewerIndex] = useState(-1);
  if (!card?.id) return null;
  const service = card.kind === "service";
  const Icon = service ? Wrench : Store;
  const post = variant === "post";
  // A shared post can carry up to 4 photos: a row of them above the card.
  const photos = post && Array.isArray(card.imageUrls) ? card.imageUrls.filter(Boolean).slice(0, 4) : [];
  const galleryPhotos = photos.length > 1 ? photos : [card.imageUrl].filter(Boolean);
  const viewerImages = galleryPhotos.map((url) => ({
    url,
    // The copy the card already shows, so the photo is on screen at once.
    previewUrl: resizedImageUrl(url, photos.length > 1 ? ROW_PHOTO : THUMB_PHOTO),
    label: card.title || "",
  }));

  function openPhoto(event, index) {
    event.stopPropagation();
    setViewerIndex(index);
  }

  function openInUrMall(event) {
    event.stopPropagation();
    openUrMallCard(card);
  }

  const viewer = (
    <MediaGalleryViewer
      activeIndex={viewerIndex}
      images={viewerImages}
      onChange={setViewerIndex}
      onClose={() => setViewerIndex(-1)}
      backKey={`urmall-card-photos-${card.id}`}
    />
  );

  const row = renderRow();
  if (photos.length < 2) {
    return (
      <div ref={rootRef}>
        {row}
        {viewer}
      </div>
    );
  }
  return (
    <div ref={rootRef} className="overflow-hidden rounded-2xl border border-emerald-100 bg-emerald-50/60">
      <div className={`grid ${PHOTO_COLUMNS[photos.length]} gap-1 p-1`}>
        {photos.map((url, index) => (
          <button
            key={url}
            type="button"
            onClick={(event) => openPhoto(event, index)}
            className="kt-pressable block overflow-hidden rounded-xl bg-white"
            aria-label={t("urmall.detail.showImageN", { index: index + 1 })}
          >
            <Photo
              src={resizedImageUrl(url, ROW_PHOTO)}
              alt=""
              loading="lazy"
              className="aspect-square w-full object-cover"
            />
          </button>
        ))}
      </div>
      {row}
      {viewer}
    </div>
  );

  function renderRow() {
    const thumbClass = `flex ${post ? "h-16 w-16" : "h-12 w-12"} shrink-0 items-center justify-center overflow-hidden rounded-xl ${mine ? "bg-white/10 text-white" : "bg-white text-emerald-700"}`;
    return (
      <div
        className={`flex w-full min-w-0 items-center gap-2.5 text-left ${
          post
            ? photos.length > 1
              ? "p-2.5"
              : "rounded-2xl border border-emerald-100 bg-emerald-50/60 p-2.5 transition hover:border-emerald-200"
            : `mb-2 rounded-2xl p-2 ${mine ? "bg-white/10" : "bg-white"}`
        }`}
      >
        {card.imageUrl && photos.length < 2 ? (
          // The one photo opens full screen; the rest of the row opens UrMall.
          <button
            type="button"
            onClick={(event) => openPhoto(event, 0)}
            className={`kt-pressable ${thumbClass}`}
            aria-label={t("urmall.detail.showImageN", { index: 1 })}
          >
            <Photo src={resizedImageUrl(card.imageUrl, THUMB_PHOTO)} alt="" className="h-full w-full object-cover" />
          </button>
        ) : (
          <button
            type="button"
            onClick={openInUrMall}
            onPointerDown={() => prefetchUrMallCard(card)}
            className={thumbClass}
            tabIndex={-1}
            aria-hidden="true"
          >
            {card.imageUrl ? <Photo src={resizedImageUrl(card.imageUrl, THUMB_PHOTO)} alt="" className="h-full w-full object-cover" /> : <Icon size={20} />}
          </button>
        )}
        <button
          type="button"
          onClick={openInUrMall}
          // A stale copy is fetched again from the first touch, not the lift.
          onPointerDown={() => prefetchUrMallCard(card)}
          className="kt-pressable flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span className="min-w-0 flex-1">
            <span className={`block text-[10px] font-black uppercase tracking-[0.14em] ${mine ? "text-white/60" : "text-emerald-700"}`}>
              {service ? t("urmallPeople.chat.cardService") : t("urmallPeople.chat.cardItem")}
            </span>
            <span className={`block truncate text-sm font-black ${post ? "text-slate-950" : ""}`}>{card.title}</span>
            {card.price != null && !service ? (
              <span className={`block text-xs font-black ${mine ? "text-white/80" : "text-gray-600"}`}>{formatCurrency(card.price, card.currency || undefined)}</span>
            ) : null}
          </span>
          {post ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-black text-emerald-700">
              {t("urmallPeople.chat.openInUrMall")}
              <ChevronRight size={14} />
            </span>
          ) : null}
        </button>
      </div>
    );
  }
}
