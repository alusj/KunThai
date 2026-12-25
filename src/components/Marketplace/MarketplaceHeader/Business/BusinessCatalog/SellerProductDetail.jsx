import { createElement, useMemo, useState } from "react";
import {
  Boxes,
  CalendarDays,
  DollarSign,
  Eye,
  Image as ImageIcon,
  MapPin,
  Package,
  Pencil,
  ShoppingBag,
  Tag,
  Truck,
} from "lucide-react";

import { formatCurrency } from "../../../../../Backend/utils/formatCurrency";
import { resizedImageUrl } from "../../../../../Backend/lib/imageProxy";
import { useI18n, t } from "../../../../../i18n";
import AppBackTab from "../../../../shared/AppBackTab";
import AiAssistButton from "../../../../ai/AiAssistButton";
import { productFactsForAi } from "../../../../../Backend/services/ai/urmallAiModels";
import ProductStatusBadge from "./ProductStatusBadge";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../i18n/index.js";
import ClipVideo from "../../../../shared/ClipVideo";
import Photo from "../../../../shared/Photo";

function uniqueImages(product = {}) {
  return Array.from(new Set([product.mainImageUrl, ...(product.imageUrls || [])].filter(Boolean)));
}

function getSpecRows(product = {}) {
  const details = product.details || {};
  return [
    ["specBrand", product.brand],
    ["specModel", product.model],
    ["specCondition", product.condition],
    ["specSku", product.sku],
    ["specSize", details.size],
    ["specColor", details.color],
    ["specMaterial", details.material],
    ["specWeight", details.weight],
    ["specDimensions", details.dimensions],
    ["specWarranty", details.warranty],
    ["specVariants", details.variants],
    ["specSpecifications", details.specifications],
  ].filter(([, value]) => String(value || "").trim());
}

function formatProductDate(value) {
  if (!value) return t("urmall.biz.cat.notPublished");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return t("urmall.biz.cat.notPublished");
  return date.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

export default function SellerProductDetail({ product, onBack, onEdit }) {
  useI18n();
  const images = useMemo(() => uniqueImages(product), [product]);
  const specs = useMemo(() => getSpecRows(product), [product]);
  const [activeImage, setActiveImage] = useState(0);
  const displayImage = images[activeImage] || images[0] || "";
  const displayPrice = product?.discountPrice || product?.price || 0;
  const hasDiscount = product?.discountPrice && Number(product.discountPrice) < Number(product.price || 0);
  const tierPricing = Array.isArray(product?.tierPricing)
    ? product.tierPricing
    : Array.isArray(product?.details?.tierPricing)
      ? product.details.tierPricing
      : [];
  const visibleTierPricing = tierPricing.filter((tier) => Number(tier.price) > 0);

  if (!product) {
    return (
      <div className="min-h-screen bg-gray-50">
        <header className="sticky top-0 z-30 border-b border-gray-100 bg-white px-3 py-3 shadow-sm sm:px-4">
          <div className="flex items-center gap-3">
            <AppBackTab onBack={onBack} label={t("urmall.biz.reg.backToDashboard")} historyKey="seller-product-detail" useHistoryLayer={false} />
            <div>
              <p className="text-xs font-black uppercase text-emerald-700">{t("urmall.biz.cat.productKicker")}</p>
              <h1 className="text-lg font-black text-gray-950">{t("urmall.biz.cat.productUnavailable")}</h1>
            </div>
          </div>
        </header>
        <main className="px-4 py-5">
          <div className="rounded-2xl border border-gray-200 bg-white p-6 text-sm font-bold text-gray-500">
            {t("urmall.biz.cat.productLoadFail")}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="sticky top-0 z-30 border-b border-gray-100 bg-white px-3 py-3 shadow-sm sm:px-4">
        <div className="flex w-full items-center gap-3">
          <AppBackTab
            onBack={onBack}
            label={t("urmall.biz.reg.backToDashboard")}
            historyKey="seller-product-detail"
            className="rounded-full border border-gray-200 bg-white hover:bg-gray-50"
            useHistoryLayer={false}
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-black uppercase text-emerald-700">{t("urmall.biz.cat.productDetail")}</p>
            <h1 className="truncate text-lg font-black text-gray-950">{product.name}</h1>
            <p className="truncate text-xs font-semibold text-gray-500">{product.category || t("urmall.biz.cat.catalogItem")}</p>
          </div>
          <AiAssistButton
            size="md"
            label={t("ai.seller.marketingCopy")}
            getRequest={() => ({
              surface: "urmall",
              screen: "seller product detail",
              title: t("ai.seller.promoteTitle"),
              sourceLabel: t("urmall.biz.cat.productDetail"),
              text: product.description || "",
              hidePrompts: true,
              task: "urmall.marketing_copy",
              actions: ["urmall.marketing_copy", "urmall.listing_quality", "text.translate"],
              buildInput: () => ({ listing: productFactsForAi(product, { detail: true }) }),
            })}
          />
          <button
            type="button"
            onClick={() => onEdit?.(product)}
            className="kt-pressable hidden h-11 items-center gap-2 rounded-xl bg-gray-950 px-4 text-sm font-black text-white shadow-lg shadow-gray-950/15 transition hover:bg-gray-800 sm:flex"
          >
            <Pencil size={17} />
            {t("urmall.biz.reg.edit")}
          </button>
        </div>
      </header>

      <main className="w-full px-4 py-5 pb-8 sm:px-6 lg:px-8">
        <div className="grid gap-5 xl:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)]">
          <section className="space-y-3">
            <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
              {displayImage ? (
                <Photo src={resizedImageUrl(displayImage, { width: 800, quality: 75 })} alt={product.name} className="aspect-square w-full object-cover" />
              ) : (
                <div className="flex aspect-square w-full items-center justify-center bg-gray-100 text-gray-400">
                  <ImageIcon size={44} />
                </div>
              )}
            </div>

            {images.length > 1 ? (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {images.map((image, index) => (
                  <button
                    key={`${image}-${index}`}
                    type="button"
                    onClick={() => setActiveImage(index)}
                    className={`h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 bg-gray-100 transition ${
                      activeImage === index ? "border-emerald-600" : "border-transparent opacity-75"
                    }`}
                    aria-label={t("urmall.biz.cat.showImage", { n: index + 1 })}
                  >
                    <Photo src={resizedImageUrl(image, { width: 160, quality: 70 })} alt="" loading="lazy" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            ) : null}

            {product.videoUrl ? (
              <div className="overflow-hidden rounded-2xl border border-gray-200 bg-gray-950 shadow-sm">
                <ClipVideo src={product.videoUrl} controls playsInline preload="metadata" className="aspect-video w-full bg-gray-950 object-contain" />
              </div>
            ) : null}
          </section>

          <section className="space-y-4">
            <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <ProductStatusBadge status={product.status} />
                    <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-black capitalize text-gray-700">
                      {product.condition || t("urmall.biz.cat.conditionNotSet")}
                    </span>
                  </div>
                  <h2 className="mt-3 text-2xl font-black leading-tight text-gray-950 sm:text-3xl">{product.name}</h2>
                  <p className="mt-2 text-sm font-semibold leading-6 text-gray-600">
                    {product.description || t("urmall.biz.cat.noDescription")}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-end gap-2">
                <p className="text-3xl font-black text-gray-950">{formatCurrency(displayPrice)}</p>
                {hasDiscount ? (
                  <p className="pb-1 text-sm font-bold text-gray-400 line-through">{formatCurrency(product.price)}</p>
                ) : null}
              </div>

              <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <DetailMetric icon={Boxes} label={t("urmall.biz.cat.stock")} value={product.stock ?? 0} />
                <DetailMetric icon={ShoppingBag} label={t("urmall.biz.cat.sales")} value={product.sales ?? 0} />
                <DetailMetric icon={Eye} label={t("urmall.biz.cat.views")} value={product.views ?? 0} />
                <DetailMetric icon={DollarSign} label={t("urmall.biz.cat.revenue")} value={formatCurrency(product.revenue || 0)} />
              </div>
            </div>

            {visibleTierPricing.length ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
                <h3 className="text-lg font-black text-gray-950">{t("urmall.biz.cat.quantityPricing")}</h3>
                <div className="mt-3 grid gap-2">
                  {visibleTierPricing.map((tier, index) => (
                    <div key={`tier-${index}`} className="flex items-center justify-between gap-3 rounded-xl bg-gray-50 px-3 py-2">
                      <p className="text-sm font-black text-gray-950">
                        {t("urmall.biz.cat.tierItems", { min: tier.minQty || 1, max: tier.maxQty || "+" })}
                      </p>
                      <p className="text-sm font-black text-emerald-700">{formatCurrency(tier.price)}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="grid gap-3 lg:grid-cols-2">
              <InfoPanel icon={Tag} label={t("urmall.biz.cat.category")} value={product.category || t("urmall.biz.cat.notSet")} />
              <InfoPanel icon={Package} label={t("urmall.biz.cat.sku")} value={product.sku || t("urmall.biz.cat.notSet")} />
              <InfoPanel icon={Truck} label={t("urmall.biz.cat.delivery")} value={product.deliveryAvailable ? product.deliveryTime || t("urmall.biz.cat.available") : t("urmall.biz.cat.pickupOnly")} />
              <InfoPanel icon={MapPin} label={t("urmall.biz.cat.location")} value={product.location || t("urmall.biz.cat.notSet")} />
              <InfoPanel icon={CalendarDays} label={t("urmall.biz.cat.published")} value={formatProductDate(product.publishedAt)} />
              <InfoPanel icon={Boxes} label={t("urmall.biz.cat.lowStockAlert")} value={product.lowStockAlert ?? t("urmall.biz.cat.notSet")} />
            </div>

            {specs.length ? (
              <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5">
                <h3 className="text-lg font-black text-gray-950">{t("urmall.biz.cat.productDetails")}</h3>
                <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                  {specs.map(([labelKey, value]) => (
                    <div key={labelKey} className="rounded-xl bg-gray-50 px-3 py-2">
                      <dt className="text-[11px] font-black uppercase tracking-wide text-gray-400">{t(`urmall.biz.cat.${labelKey}`)}</dt>
                      <dd className="mt-1 break-words text-sm font-black text-gray-950">{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => onEdit?.(product)}
              className="kt-pressable flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gray-950 px-4 text-sm font-black text-white shadow-lg shadow-gray-950/15 transition hover:bg-gray-800 sm:hidden"
            >
              <Pencil size={17} />
              {t("urmall.biz.cat.editListing")}
            </button>
          </section>
        </div>
      </main>
    </div>
  );
}

function DetailMetric({ icon: Icon, label, value }) {
  useUiLocale();
  return (
    <div className="rounded-xl bg-gray-50 p-3">
      <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wide text-gray-400">
        {createElement(Icon, { size: 14 })}
        {translateUi(label)}
      </p>
      <p className="mt-1 truncate text-base font-black text-gray-950">{value}</p>
    </div>
  );
}

function InfoPanel({ icon: Icon, label, value }) {
  useUiLocale();
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
      <p className="flex items-center gap-2 text-xs font-black uppercase tracking-wide text-gray-400">
        {createElement(Icon, { size: 15 })}
        {translateUi(label)}
      </p>
      <p className="mt-2 break-words text-sm font-black text-gray-950">{value}</p>
    </div>
  );
}
