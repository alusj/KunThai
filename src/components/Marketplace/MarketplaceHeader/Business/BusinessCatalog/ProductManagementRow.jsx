import { createElement, useCallback, useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Eye,
  Lock,
  Megaphone,
  MoreHorizontal,
  Package,
  PauseCircle,
  Pencil,
  PlayCircle,
  RotateCcw,
  Share2,
  Trash2,
  Upload,
} from "lucide-react";

import { formatCurrency } from "../../../../../Backend/utils/formatCurrency";
import { resizedImageUrl } from "../../../../../Backend/lib/imageProxy";
import { useI18n, t } from "../../../../../i18n";
import AppPortal from "../../../../shared/AppPortal";
import ProductStatusBadge from "./ProductStatusBadge";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../i18n/index.js";
import Photo from "../../../../shared/Photo";
import { useBackToClose } from "../../../../../Backend/hooks/useBrowserBack";

const PRODUCT_MENU_ANIMATION_MS = 180;
const PRODUCT_MENU_WIDTH = 224;
const PRODUCT_MENU_GAP = 10;
const PRODUCT_MENU_MARGIN = 12;
const PRODUCT_MENU_ROW_HEIGHT = 48;
const PRODUCT_MENU_VERTICAL_PADDING = 12;

export default function ProductManagementRow({ product, onAction, onViewProduct, mode = "store", insightsLocked = false, canView = true, canEdit = true, canViewInsights = true }) {
  useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuClosing, setMenuClosing] = useState(false);
  const [menuPosition, setMenuPosition] = useState({ left: PRODUCT_MENU_MARGIN, top: PRODUCT_MENU_MARGIN, maxHeight: 320 });
  const menuRef = useRef(null);
  const menuButtonRef = useRef(null);
  const menuTimerRef = useRef(null);
  const needsRestock = product.status === "out-of-stock" || product.status === "low-stock";
  const isDraft = mode === "drafts" || product.status === "draft";
  const isCatalog = mode === "catalog";
  const primaryImage = product.mainImageUrl || product.imageUrls?.[0] || "";
  const detailSummary = [
    product.category,
    product.sku ? t("urmall.biz.cat.skuLabel", { sku: product.sku }) : "",
    product.deliveryAvailable ? t("urmall.browse.deliveryChip") : "",
    product.pickupAvailable ? t("urmall.browse.pickupChip") : "",
  ].filter(Boolean).join(" - ");
  const hiddenActionCount = (canView ? 0 : 1) + (canEdit ? 0 : 1) + (!isDraft && !canViewInsights ? 1 : 0);
  const menuActionCount = (isDraft
    ? 4
    : 5 + (isCatalog ? 1 : 0) + (needsRestock ? 1 : 0) + (!isCatalog ? 1 : 0)) - hiddenActionCount;

  const clearMenuTimer = useCallback(() => {
    if (menuTimerRef.current) {
      window.clearTimeout(menuTimerRef.current);
      menuTimerRef.current = null;
    }
  }, []);

  const closeMenu = useCallback((immediate = false) => {
    clearMenuTimer();
    if (immediate) {
      setMenuOpen(false);
      setMenuClosing(false);
      return;
    }

    setMenuOpen((wasOpen) => {
      if (wasOpen) {
        setMenuClosing(true);
        menuTimerRef.current = window.setTimeout(() => {
          setMenuOpen(false);
          setMenuClosing(false);
          menuTimerRef.current = null;
        }, PRODUCT_MENU_ANIMATION_MS);
      }
      return wasOpen;
    });
  }, [clearMenuTimer]);

  const updateMenuPosition = useCallback(() => {
    if (typeof window === "undefined") return;
    const buttonRect = menuButtonRef.current?.getBoundingClientRect();
    if (!buttonRect) return;

    const viewportWidth = window.innerWidth || PRODUCT_MENU_WIDTH;
    const viewportHeight = window.innerHeight || 480;
    const estimatedHeight = Math.min(
      viewportHeight - PRODUCT_MENU_MARGIN * 2,
      menuActionCount * PRODUCT_MENU_ROW_HEIGHT + PRODUCT_MENU_VERTICAL_PADDING,
    );
    const maxLeft = Math.max(PRODUCT_MENU_MARGIN, viewportWidth - PRODUCT_MENU_WIDTH - PRODUCT_MENU_MARGIN);
    const preferredLeft = buttonRect.right - PRODUCT_MENU_WIDTH;
    const left = Math.min(Math.max(PRODUCT_MENU_MARGIN, preferredLeft), maxLeft);
    const belowTop = buttonRect.bottom + PRODUCT_MENU_GAP;
    const aboveTop = buttonRect.top - estimatedHeight - PRODUCT_MENU_GAP;
    const belowSpace = viewportHeight - belowTop - PRODUCT_MENU_MARGIN;
    const aboveSpace = buttonRect.top - PRODUCT_MENU_MARGIN;
    const shouldOpenAbove = belowSpace < estimatedHeight && aboveSpace > belowSpace;
    const top = shouldOpenAbove
      ? Math.max(PRODUCT_MENU_MARGIN, aboveTop)
      : Math.min(belowTop, viewportHeight - estimatedHeight - PRODUCT_MENU_MARGIN);

    setMenuPosition({
      left,
      top: Math.max(PRODUCT_MENU_MARGIN, top),
      maxHeight: Math.max(180, viewportHeight - PRODUCT_MENU_MARGIN * 2),
    });
  }, [menuActionCount]);

  const toggleMenu = useCallback((event) => {
    event.stopPropagation();
    if (menuOpen && !menuClosing) closeMenu();
    else {
      clearMenuTimer();
      updateMenuPosition();
      setMenuClosing(false);
      setMenuOpen(true);
    }
  }, [clearMenuTimer, closeMenu, menuClosing, menuOpen, updateMenuPosition]);

  useEffect(() => {
    if (!menuOpen) return undefined;

    function handleKeyDown(event) {
      if (event.key === "Escape") closeMenu();
    }

    const frameId = window.requestAnimationFrame(updateMenuPosition);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [closeMenu, menuOpen, updateMenuPosition]);

  useBackToClose(menuOpen && !menuClosing, () => closeMenu(), "seller-product-menu");

  useEffect(() => () => clearMenuTimer(), [clearMenuTimer]);

  function openProduct() {
    onViewProduct?.(product);
  }

  function handleKeyDown(event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    openProduct();
  }

  function runAction(action) {
    closeMenu(true);
    if (action === "view-product") {
      onViewProduct?.(product);
      return;
    }
    onAction?.(product, action);
  }

  return (
    <article
      role={canView ? "button" : undefined}
      tabIndex={canView ? 0 : undefined}
      onClick={canView ? openProduct : undefined}
      onKeyDown={canView ? handleKeyDown : undefined}
      className={`group relative grid ${canView ? "cursor-pointer" : ""} grid-cols-[4.75rem_minmax(0,1fr)_auto] gap-3 border-t border-gray-100 px-4 py-4 text-left transition hover:bg-gray-50 sm:grid-cols-[5.75rem_minmax(0,1fr)_auto] sm:gap-4`}
    >
      <div className="h-[4.75rem] w-[4.75rem] overflow-hidden rounded-xl border border-gray-200 bg-gray-100 sm:h-[5.75rem] sm:w-[5.75rem]">
        {primaryImage ? (
          <Photo
            src={resizedImageUrl(primaryImage, { width: 192, quality: 70 })}
            alt={product.name}
            loading="lazy"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-gray-400">
            <Package size={24} />
          </div>
        )}
      </div>

      <div className="min-w-0 pr-1">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="min-w-0 truncate font-black text-gray-950">{product.name}</h4>
          <ProductStatusBadge status={product.status} />
        </div>
        <p className="mt-1 truncate text-sm font-semibold text-gray-500">{product.trend}</p>
        {detailSummary ? (
          <p className="mt-1 truncate text-xs font-bold text-gray-400">{detailSummary}</p>
        ) : null}

        <div className="mt-3 grid grid-cols-3 gap-2">
          <Metric label={t("urmall.biz.cat.price")} value={formatCurrency(product.price, product.currency || product.countryIso)} />
          <Metric label={t("urmall.biz.cat.stock")} value={product.stock} />
          <Metric label={t("urmall.biz.cat.sales")} value={product.sales} />
        </div>
      </div>

      <div className="relative flex justify-end">
        <button
          ref={menuButtonRef}
          type="button"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          aria-label={t("urmall.biz.cat.openActions", { name: product.name })}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={toggleMenu}
          className="kt-touchable flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 shadow-sm transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700"
        >
          <MoreHorizontal size={20} strokeWidth={2.8} />
        </button>

        {menuOpen || menuClosing ? (
          <AppPortal>
            <button
              type="button"
              aria-label={t("urmall.biz.cat.closeActions")}
              className="fixed inset-0 z-[1380] cursor-default bg-transparent"
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                closeMenu();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            />
            <div
              ref={menuRef}
              role="menu"
              className={`fixed z-[1390] w-56 overflow-y-auto rounded-2xl border border-gray-200 bg-white p-1.5 shadow-2xl shadow-slate-950/10 ${
                menuClosing ? "kt-live-actions-pop-out pointer-events-none" : "kt-live-actions-pop"
              }`}
              style={{
                left: `${menuPosition.left}px`,
                top: `${menuPosition.top}px`,
                maxHeight: `${menuPosition.maxHeight}px`,
              }}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              {isDraft ? (
                <>
                  {canView ? <MenuAction icon={Eye} label={t("urmall.biz.cat.viewDraft")} onClick={() => runAction("view-product")} /> : null}
                  {canEdit ? <MenuAction icon={Pencil} label={t("urmall.biz.cat.editListing")} onClick={() => runAction("edit-listing")} /> : null}
                  <MenuAction icon={Upload} label={t("urmall.biz.cat.publish")} onClick={() => runAction("publish")} />
                  <MenuAction icon={Trash2} label={t("urmall.biz.cat.delete")} tone="danger" onClick={() => runAction("delete")} />
                </>
              ) : (
                <>
                  {canView ? <MenuAction icon={Eye} label={t("urmall.biz.cat.viewProduct")} onClick={() => runAction("view-product")} /> : null}
                  {canViewInsights ? <MenuAction icon={BarChart3} label={t("urmall.biz.intel.insightsTab")} badge={insightsLocked ? "Pro" : null} onClick={() => runAction("insights")} /> : null}
                  {isCatalog ? (
                    <MenuAction icon={Share2} label={t("urmall.biz.cat.shareLink")} onClick={() => runAction("share")} />
                  ) : null}
                  {needsRestock ? (
                    <MenuAction icon={RotateCcw} label={t("urmall.biz.cat.restock")} onClick={() => runAction("restock")} />
                  ) : null}
                  {canEdit ? <MenuAction icon={Pencil} label={t("urmall.biz.cat.editListing")} onClick={() => runAction("edit-listing")} /> : null}
                  <MenuAction icon={Megaphone} label={t("urmall.biz.cat.promote")} onClick={() => runAction("promote")} />
                  <MenuAction
                    icon={product.status === "paused" ? PlayCircle : PauseCircle}
                    label={product.status === "paused" ? t("urmall.biz.cat.resume") : t("urmall.biz.cat.pause")}
                    onClick={() => runAction("pause")}
                  />
                  {!isCatalog ? (
                    <MenuAction icon={Trash2} label={t("urmall.biz.cat.delete")} tone="danger" onClick={() => runAction("delete")} />
                  ) : null}
                </>
              )}
            </div>
          </AppPortal>
        ) : null}
      </div>
    </article>
  );
}

function Metric({ label, value }) {
  useUiLocale();
  return (
    <div className="min-w-0 rounded-xl bg-gray-50 px-2.5 py-2">
      <p className="truncate text-[10px] font-black uppercase tracking-wide text-gray-400">{translateUi(label)}</p>
      <p className="mt-0.5 truncate text-sm font-black text-gray-950">{value}</p>
    </div>
  );
}

function MenuAction({ icon: Icon, label, onClick, tone = "default", badge = null }) {
  useUiLocale();
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={[
        "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-black transition",
        tone === "danger"
          ? "text-red-600 hover:bg-red-50 hover:text-red-700"
          : "text-gray-700 hover:bg-emerald-50 hover:text-emerald-700",
      ].join(" ")}
    >
      {createElement(Icon, { size: 17 })}
      <span className="truncate">{translateUi(label)}</span>
      {badge ? (
        <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wide text-emerald-700">
          {createElement(Lock, { size: 10, strokeWidth: 2.6 })}
          {badge}
        </span>
      ) : null}
    </button>
  );
}
