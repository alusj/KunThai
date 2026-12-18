import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchPromotedMarketplaceProducts,
  readCachedPromotedMarketplaceProducts,
} from "../../../Backend/services/marketplace/buyerMarketplaceService";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { keepPhotosAhead, warmPhotosAhead } from "../../../Backend/lib/imageMemory";
import { SMALL_COPY_WIDTH } from "../../../Backend/lib/smallImageCopyModel.js";
import {
  groupPromotedProducts,
  PROMOTED_CAROUSEL_FETCH_LIMIT,
} from "../../../Backend/services/marketplace/promotedCarouselLayout";
import { useI18n } from "../../../i18n";

const SLIDE_INTERVAL_MS = 4500;
// Distance (px) a finger must travel before a gesture counts as a swipe rather
// than a tap on a product.
const SWIPE_THRESHOLD_PX = 40;
// A slide feels intentional, not instant. Long easing curve on release.
const SLIDE_TRANSITION = "transform 620ms cubic-bezier(0.22, 1, 0.36, 1)";
// Every slide shows the photo's small copy (640 px wide; about 1.8 times the
// banner's width on a phone), the same file the product's card in the grid
// below uses. A one-per-slide banner used to ask for 960 px, wider than the
// small copy, so it downloaded each full original (about 650 KB on average,
// against about 75 KB).
const BANNER_PHOTO_WIDTH = SMALL_COPY_WIDTH;
// Slides whose photos stay in memory (imageMemory.js); later slides are only
// fetched into the phone's cache.
const SLIDES_KEPT = 2;

function bannerPhotoUrl(product) {
  return resizedImageUrl(product.imageUrl, { width: BANNER_PHOTO_WIDTH });
}

// Advert slider for businesses that published with "Publish & promote".
// Shows only the listing cover image; renders nothing when no seller has an
// active promoted listing.
//
// Adaptive layout rules:
//   - Up to 8 promoted listings -> one full sponsored product per slide.
//   - 9-17 promoted listings    -> two sponsored products per slide.
//   - 18+ promoted listings     -> three sponsored products per slide.
// (promotedCarouselLayout.js; the count is what reaches this shopper's area.)
// The card floats (sticky) so it stays visible while the header and the rest of
// the catalog scroll behind it, and manual swipes are contained here so they
// never bubble up to the app-level page swipe (Explore / UrRide).
export default function PromotedAdsCarousel({ onProductSelect }) {
  const { t } = useI18n();
  const [ads, setAds] = useState(() => (
    readCachedPromotedMarketplaceProducts(PROMOTED_CAROUSEL_FETCH_LIMIT).filter((product) => product.imageUrl)
  ));
  const [activeIndex, setActiveIndex] = useState(0);
  const [dragPx, setDragPx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [paused, setPaused] = useState(false);
  const dragRef = useRef({ startX: 0, dx: 0, active: false, moved: false });
  const viewportRef = useRef(null);

  const { perSlide, slides } = useMemo(() => groupPromotedProducts(ads), [ads]);
  const maxIndex = Math.max(0, slides.length - 1);
  const canSlide = maxIndex > 0;

  const loadAds = useCallback(async (force = false) => {
    try {
      const products = await fetchPromotedMarketplaceProducts(PROMOTED_CAROUSEL_FETCH_LIMIT, { force });
      setAds(products.filter((product) => product.imageUrl));
    } catch {
      // Keep the last known sponsored cards on weak/offline connections.
      setAds((current) => current.length
        ? current
        : readCachedPromotedMarketplaceProducts(PROMOTED_CAROUSEL_FETCH_LIMIT, { allowStale: true }).filter((product) => product.imageUrl));
    }
  }, []);

  useEffect(() => {
    loadAds();
    const handleProductsUpdated = () => loadAds(true);
    window.addEventListener("marketplace-products-updated", handleProductsUpdated);
    return () => window.removeEventListener("marketplace-products-updated", handleProductsUpdated);
  }, [loadAds]);

  useEffect(() => {
    // Every slide's photo is fetched now: lazy-loading later slides made
    // valid sponsored products appear several seconds late. The first slides
    // stay in memory; the rest are fetched once per session into the phone's
    // cache. Nothing is decoded ahead any more: decoding every banner photo
    // on each visit held them all in memory as full pictures at once.
    const urls = ads.map((product) => product.imageUrl);
    keepPhotosAhead(urls, BANNER_PHOTO_WIDTH, { limit: perSlide * SLIDES_KEPT, priority: "high" });
    warmPhotosAhead(urls, BANNER_PHOTO_WIDTH);
  }, [ads, perSlide]);

  useEffect(() => {
    setActiveIndex((current) => Math.min(current, maxIndex));
  }, [maxIndex]);

  useEffect(() => {
    if (!canSlide || paused) return undefined;
    const timer = window.setInterval(() => {
      setActiveIndex((current) => (current >= maxIndex ? 0 : current + 1));
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [canSlide, maxIndex, paused]);

  if (!ads.length) return null;

  function goTo(index) {
    setActiveIndex(Math.min(Math.max(index, 0), maxIndex));
  }

  // Keep the whole gesture on the carousel: stopping propagation prevents the
  // app shell from reading it as a page swipe to Explore / UrRide.
  function handleTouchStart(event) {
    event.stopPropagation();
    if (!canSlide) return;
    dragRef.current = { startX: event.touches[0].clientX, dx: 0, active: true, moved: false };
    setDragging(true);
    setPaused(true);
  }

  function handleTouchMove(event) {
    if (!dragRef.current.active) return;
    event.stopPropagation();
    const dx = event.touches[0].clientX - dragRef.current.startX;
    dragRef.current.dx = dx;
    if (Math.abs(dx) > 6) dragRef.current.moved = true;
    setDragPx(dx);
  }

  function handleTouchEnd(event) {
    if (!dragRef.current.active) return;
    event.stopPropagation();
    const { dx } = dragRef.current;
    dragRef.current.active = false;
    setDragging(false);
    setDragPx(0);
    setPaused(false);
    if (dx <= -SWIPE_THRESHOLD_PX) goTo(activeIndex + 1);
    else if (dx >= SWIPE_THRESHOLD_PX) goTo(activeIndex - 1);
  }

  function handleProductClick(product) {
    // Ignore the click that ends a swipe so a drag never opens a product.
    if (dragRef.current.moved) return;
    onProductSelect?.(product);
  }

  const baseShiftPercent = activeIndex * 100;

  return (
    <section
      aria-label={t("urmall.browse.promotedAria")}
      className="sticky top-[calc(var(--urmall-sticky-header-height,0px)+0.5rem)] z-20 overflow-hidden rounded-2xl border border-gray-200 bg-gray-100 shadow-lg shadow-slate-900/10 ring-1 ring-slate-300/70 transition-[top] duration-300 ease-out"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      <div ref={viewportRef} className="relative aspect-[21/9] w-full sm:aspect-[3/1]">
        <div
          data-gesture-lock="promoted-products-carousel"
          className="flex h-full"
          style={{
            transform: `translate3d(calc(-${baseShiftPercent}% + ${dragPx}px), 0, 0)`,
            transition: dragging ? "none" : SLIDE_TRANSITION,
            touchAction: "pan-y",
          }}
        >
          {slides.map((slide, slideIndex) => (
            <div key={slide.map((product) => product.id).join(":")} className="grid h-full w-full shrink-0 gap-1 px-0.5" style={{ gridTemplateColumns: `repeat(${perSlide}, minmax(0, 1fr))` }}>
              {slide.map((product) => {
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => handleProductClick(product)}
                    className="relative block h-full min-w-0 overflow-hidden rounded-xl bg-gray-950"
                    aria-label={t("urmall.browse.openPromotedAria", { name: product.seller?.name || t("urmall.browse.sellerFallback") })}
                  >
                    <img
                      src={bannerPhotoUrl(product)}
                      alt=""
                      loading="eager"
                      fetchPriority={slideIndex === 0 ? "high" : "auto"}
                      decoding="async"
                      draggable={false}
                      className="h-full w-full select-none object-cover"
                    />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/45 px-2.5 py-1 text-[10px] font-black uppercase tracking-wide text-white backdrop-blur-sm">
        {t("urmall.browse.sponsored")}
      </span>

      {canSlide ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1.5">
          {Array.from({ length: maxIndex + 1 }).map((_, index) => (
            <span
              key={index}
              className={`h-1.5 rounded-full transition-all ${
                index === activeIndex ? "w-5 bg-white" : "w-1.5 bg-white/50"
              }`}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
