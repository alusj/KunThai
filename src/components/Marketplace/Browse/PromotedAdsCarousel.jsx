import { useCallback, useEffect, useMemo, useState } from "react";
import { Megaphone } from "lucide-react";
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
  promotedPrice,
} from "../../../Backend/services/marketplace/promotedCarouselLayout";
import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { useI18n } from "../../../i18n";
import { useSlideCarousel } from "../../shared/useSlideCarousel.js";
import Photo from "../../shared/Photo";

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

// Whole prices drop the ".00": there is little room on a photo.
function priceText(price) {
  return formatCurrency(price.amount, price.currency, Number.isInteger(price.amount) ? { maximumFractionDigits: 0 } : {});
}

// Advert slider for businesses that published with "Publish & promote".
// Shows the listing's cover photo with a megaphone (the promoted mark) and the
// price. Renders nothing when no seller has an active promoted listing.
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
  const { perSlide, slides } = useMemo(() => groupPromotedProducts(ads), [ads]);
  const { activeIndex, canSlide, gestureProps, trackStyle, viewportRef } = useSlideCarousel(slides.length);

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

  if (!ads.length) return null;

  return (
    <section
      aria-label={t("urmall.browse.promotedAria")}
      className="sticky top-[calc(var(--urmall-sticky-header-height,0px)+0.5rem)] z-20 overflow-hidden rounded-2xl border border-gray-200 bg-gray-100 shadow-lg shadow-slate-900/10 ring-1 ring-slate-300/70 transition-[top] duration-300 ease-out"
      {...gestureProps}
    >
      <div ref={viewportRef} className="relative aspect-[21/9] w-full sm:aspect-[3/1]">
        <div
          data-gesture-lock="promoted-products-carousel"
          className="flex h-full"
          style={trackStyle}
        >
          {slides.map((slide, slideIndex) => (
            <div key={slide.map((product) => product.id).join(":")} className="grid h-full w-full shrink-0 gap-1 px-0.5" style={{ gridTemplateColumns: `repeat(${perSlide}, minmax(0, 1fr))` }}>
              {slide.map((product) => {
                const amount = promotedPrice(product);
                const price = amount ? priceText(amount) : "";
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => onProductSelect?.(product)}
                    className="relative block h-full min-w-0 overflow-hidden rounded-xl bg-gray-950"
                    aria-label={[t("urmall.browse.openPromotedAria", { name: product.seller?.name || t("urmall.browse.sellerFallback") }), price].filter(Boolean).join(", ")}
                  >
                    <Photo
                      src={bannerPhotoUrl(product)}
                      alt=""
                      loading="eager"
                      fetchPriority={slideIndex === 0 ? "high" : "auto"}
                      draggable={false}
                      className="h-full w-full select-none object-cover"
                    />
                    {/* In a narrow slide the price drops under the icon instead of being cut. */}
                    <span className={`pointer-events-none absolute start-2 top-2 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-x-1.5 rounded-xl bg-black/60 font-black text-white ${perSlide > 1 ? "px-2 py-1 text-[11px]" : "px-2.5 py-1 text-sm"}`}>
                      <Megaphone size={perSlide > 1 ? 12 : 15} className="shrink-0" aria-hidden="true" />
                      {price ? <span className="whitespace-nowrap">{price}</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {canSlide ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center gap-1.5">
          {/* bg-[#fff], not bg-white: dark mode repaints bg-white dark blue. */}
          {slides.map((_, index) => (
            <span
              key={index}
              className={`h-1.5 rounded-full transition-all ${
                index === activeIndex ? "w-5 bg-[#fff]" : "w-1.5 bg-[#fff]/50"
              }`}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
