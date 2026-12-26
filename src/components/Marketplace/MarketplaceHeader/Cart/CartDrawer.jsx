// CartDrawer.jsx
// Slide-in drawer showing cart items

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, LoaderCircle, MapPin, PackageCheck, Truck } from "lucide-react";
import AppPortal from "../../../shared/AppPortal";
import AppBackTab from "../../../shared/AppBackTab";
import useBodyScrollLock from "../../../shared/useBodyScrollLock";
import { useBackToClose } from "../../../../Backend/hooks/useBrowserBack";
import { cartTotals, formatOrderTotal } from "../../../../Backend/services/marketplace/cartCheckout";
import { fetchBuyerDeliveryAddresses } from "../../../../Backend/services/marketplace/buyerMarketplaceService";
import { useI18n, t } from "../../../../i18n";
import {
  BUYER_ADDRESS_SELECTED_EVENT,
  findPreferredBuyerAddress,
  getBuyerAddressKey,
  mergeRemoteBuyerAddresses,
  readBuyerAddressList,
  writeBuyerAddressList,
  writeBuyerAddressPreference,
} from "../../shared/buyerAddressPreferences";
import CartItem from "./CartItem";
import useOrderCautionGate from "../../shared/useOrderCautionGate";
import { orderCautionKindsForCart } from "../../shared/orderCaution";
import { uiText as translateUi } from "../../../../i18n/index.js";
import { inlineErrorMessage } from "../../../../Backend/services/friendlyErrorService";

const BUYER_PAYMENT_KEY = "marketplace-buyer-payment";

function readSavedAddresses() {
  return readBuyerAddressList();
}

function readPaymentPreference() {
  try {
    return localStorage.getItem(BUYER_PAYMENT_KEY) || "";
  } catch {
    return "";
  }
}

function getAddressText(address = {}) {
  return address.street || address.address || address.detectedAddress || "";
}

function getAddressLabel(address = {}) {
  return address.category === "Other" ? address.customCategory || "Other" : address.category || address.type || t("urmall.cart.addressFallback");
}

export default function CartDrawer({
  open,
  onClose,
  items,
  loading,
  error,
  onUpdateQty,
  onRemoveItem,
  onViewProduct,
  onCheckout,
}) {
  useI18n();
  useBackToClose(open, onClose, "urmall-cart");
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [checkoutStatus, setCheckoutStatus] = useState("");
  const [checkoutError, setCheckoutError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [deliveryMode, setDeliveryMode] = useState("delivery");
  const [savedAddresses, setSavedAddresses] = useState(readSavedAddresses);
  const [selectedAddressId, setSelectedAddressId] = useState("");
  const [paymentPreference, setPaymentPreference] = useState(readPaymentPreference);
  // The order caution card for each kind of business in the cart (a shop, a
  // supplier) comes before checkout creates any order.
  const { requestCaution, cautionElement } = useOrderCautionGate();
  const totals = cartTotals(items);
  const amounts = totals.map(({ currency, amount }) => (
    <span key={currency} dir="auto" className="block break-words">
      {totals.length > 1 && currency ? `${currency} · ` : ""}
      {formatOrderTotal({ currency, totalAmount: amount })}
    </span>
  ));
  const itemCount = items.reduce((sum, item) => sum + item.qty, 0);
  const selectedAddress = savedAddresses.find((address) => String(address.id) === String(selectedAddressId));
  const checkoutReady = deliveryMode === "pickup" || Boolean(getAddressText(selectedAddress) || deliveryLocation.trim());

  useEffect(() => {
    if (!open) return;

    setPaymentPreference(readPaymentPreference());
    const localAddresses = readSavedAddresses();
    const preferredLocalAddress = findPreferredBuyerAddress(localAddresses);
    setSavedAddresses(localAddresses);
    setSelectedAddressId(preferredLocalAddress?.id || "");

    fetchBuyerDeliveryAddresses()
      .then((addresses) => {
        const visibleAddresses = mergeRemoteBuyerAddresses(addresses);
        const preferredAddress = findPreferredBuyerAddress(visibleAddresses);
        setSavedAddresses(visibleAddresses);
        setSelectedAddressId((current) => visibleAddresses.some((address) => String(address.id) === String(current))
          ? current
          : preferredAddress?.id || "");
        writeBuyerAddressList(visibleAddresses);
      })
      .catch(() => null);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function handleAddressSelected(event) {
      const nextAddress = event.detail?.address || null;
      const addresses = readBuyerAddressList();
      setSavedAddresses(addresses);
      const selected = nextAddress
        ? addresses.find((address) => getBuyerAddressKey(address) === getBuyerAddressKey(nextAddress))
        : null;
      setSelectedAddressId(selected?.id || "");
    }

    window.addEventListener(BUYER_ADDRESS_SELECTED_EVENT, handleAddressSelected);
    return () => window.removeEventListener(BUYER_ADDRESS_SELECTED_EVENT, handleAddressSelected);
  }, [open]);

  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return undefined;
    function handleKeyDown(event) {
      if (event.key === "Escape") onClose?.();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, open]);

  function handleCheckout() {
    if (submittingRef.current) return;
    setCheckoutStatus("");
    setCheckoutError("");
    if (!checkoutReady) {
      setCheckoutError(t("urmall.cart.chooseAddress"));
      return;
    }
    requestCaution(orderCautionKindsForCart(items), runCheckout);
  }

  async function runCheckout() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const addressText = getAddressText(selectedAddress);
      const checkoutNote = [
        `Fulfillment: ${deliveryMode}`,
        deliveryMode === "delivery" && addressText ? `${getAddressLabel(selectedAddress)} address: ${addressText}` : "",
        deliveryMode === "delivery" && selectedAddress?.phone ? `Phone: ${selectedAddress.phone}` : "",
        deliveryLocation.trim() ? `Note: ${deliveryLocation.trim()}` : "",
        paymentPreference ? `Payment preference: ${paymentPreference}` : "",
      ].filter(Boolean).join(" | ");
      const checkoutCoordinates = deliveryMode === "delivery" ? selectedAddress?.coordinates || null : null;
      const orders = await onCheckout(checkoutNote, { coordinates: checkoutCoordinates, reviewed: items });
      setCheckoutStatus(t(orders.length === 1 ? "urmall.cart.ordersCreatedOne" : "urmall.cart.ordersCreatedOther", { count: orders.length }));
      setDeliveryLocation("");
    } catch (err) {
      setCheckoutError(inlineErrorMessage(err, t("urmall.cart.checkoutFailed")));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <AppPortal>
      <div
        aria-hidden={!open}
        inert={open ? undefined : "true"}
        className={`kt-urmall-screen-panel fixed inset-0 z-[1200] flex h-dvh w-screen transform flex-col bg-white shadow-2xl ${
          open ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="kt-header-glass flex h-16 items-center gap-3 px-3 sm:px-4">
          <AppBackTab onBack={onClose} label={t("urmall.shell.backToUrMall")} historyKey="urmall-cart" useHistoryLayer={false} />
          <div className="min-w-0">
            <h3 className="text-lg font-black text-gray-950">{t("urmall.cart.checkoutCart")}</h3>
            <p className="text-xs font-bold text-gray-500">
              {t("urmall.cart.itemsFromProducts", {
                items: t(itemCount === 1 ? "urmall.cart.itemLabelOne" : "urmall.cart.itemLabelOther", { count: itemCount }),
                products: t(items.length === 1 ? "urmall.cart.productLabelOne" : "urmall.cart.productLabelOther", { count: items.length }),
              })}
            </p>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" inert={submitting ? "true" : undefined}>
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-gray-100 p-1">
            <button
              type="button"
              onClick={() => setDeliveryMode("delivery")}
              className={`kt-touchable inline-flex h-10 items-center justify-center gap-2 rounded-lg text-xs font-black ${
                deliveryMode === "delivery" ? "bg-white text-emerald-700 shadow-sm" : "text-gray-600"
              }`}
            >
              <Truck size={15} />
              {t("urmall.browse.deliveryChip")}
            </button>
            <button
              type="button"
              onClick={() => setDeliveryMode("pickup")}
              className={`kt-touchable inline-flex h-10 items-center justify-center gap-2 rounded-lg text-xs font-black ${
                deliveryMode === "pickup" ? "bg-white text-emerald-700 shadow-sm" : "text-gray-600"
              }`}
            >
              <PackageCheck size={15} />
              {t("urmall.browse.pickupChip")}
            </button>
          </div>

          {deliveryMode === "delivery" && savedAddresses.length ? (
            <div className="space-y-2">
              <p className="text-xs font-black uppercase text-gray-500">{t("urmall.detail.savedAddresses")}</p>
              {savedAddresses.slice(0, 3).map((address) => {
                const selected = String(selectedAddressId) === String(address.id);
                return (
                  <button
                    key={address.id || `${address.category}-${getAddressText(address)}`}
                    type="button"
                    onClick={() => {
                      setSelectedAddressId(address.id);
                      writeBuyerAddressPreference(address);
                    }}
                    className={`kt-touchable flex w-full items-start gap-2 rounded-xl border p-3 text-left ${
                      selected ? "border-emerald-300 bg-emerald-50" : "border-gray-200 bg-white"
                    }`}
                  >
                    {selected ? <CheckCircle2 className="mt-0.5 text-emerald-700" size={16} /> : <MapPin className="mt-0.5 text-gray-400" size={16} />}
                    <span className="min-w-0">
                      <span className="block text-sm font-black text-gray-950">{t("urmall.detail.addressLabel", { label: getAddressLabel(address) })}</span>
                      <span className="mt-1 line-clamp-2 text-xs font-semibold leading-5 text-gray-500">{getAddressText(address)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {items.length ? (
            items.map((item) => (
              <CartItem
                key={item.id}
                item={item}
                onUpdateQty={onUpdateQty}
                onRemoveItem={onRemoveItem}
                onViewProduct={onViewProduct}
              />
            ))
          ) : !loading ? (
            <p className="mt-10 text-center font-bold text-gray-500">{t("urmall.cart.cartEmpty")}</p>
          ) : null}

          {error && <p className="rounded-lg bg-red-50 p-3 text-sm font-bold text-red-700">{translateUi(error)}</p>}
        </div>

        <div className="max-h-[55%] shrink-0 space-y-3 overflow-y-auto border-t p-4">
          <input
            value={deliveryLocation}
            disabled={submitting}
            onChange={(event) => setDeliveryLocation(event.target.value)}
            placeholder={deliveryMode === "pickup" ? t("urmall.cart.pickupNotePlaceholder") : t("urmall.cart.deliveryNotePlaceholder")}
            className="h-11 w-full rounded-lg border border-gray-200 px-3 text-sm font-semibold outline-none focus:border-emerald-500"
          />
          <div className="rounded-lg bg-gray-50 p-3">
            <div className="flex items-center justify-between text-sm">
              <span className="font-bold text-gray-500">{t("urmall.cart.itemsLabel")}</span>
              <span className="font-black text-gray-950">{itemCount}</span>
            </div>
            <div className="mt-2 flex items-center justify-between text-sm">
              <span className="font-bold text-gray-500">{t("urmall.cart.paymentLabel")}</span>
              <span className="max-w-[11rem] truncate font-black text-gray-950">{paymentPreference || t("urmall.cart.confirmWithSeller")}</span>
            </div>
            {totals.length === 1 && <div className="mt-2 flex items-center justify-between gap-3 text-sm">
              <span className="font-bold text-gray-500">{t("urmall.cart.subtotal")}</span>
              <span className="min-w-0 text-end text-xl font-black text-gray-950">{amounts}</span>
            </div>}
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="font-bold text-gray-500">{t("urmall.cart.total")}</span>
            <span className="min-w-0 text-end text-xl font-black text-gray-950">{amounts.length ? amounts : "0"}</span>
          </div>
          {checkoutError && (
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm font-bold text-red-700">{checkoutError}</p>
          )}
          {checkoutStatus && (
            <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-bold text-emerald-700">{checkoutStatus}</p>
          )}
          <button
            type="button"
            onClick={handleCheckout}
            disabled={!items.length || loading || submitting || !checkoutReady}
            aria-busy={submitting}
            className="kt-touchable w-full rounded-xl bg-emerald-600 py-3 text-sm font-black text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting && <LoaderCircle size={16} className="me-2 inline-block animate-spin" />}
            {t("urmall.cart.reviewCreateOrder")}
          </button>
        </div>
      </div>
      {cautionElement}
    </AppPortal>
  );
}
