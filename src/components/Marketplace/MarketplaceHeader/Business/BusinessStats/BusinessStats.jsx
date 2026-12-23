import {
  CheckCircle2,
  Copy,
  MapPin,
  MoreHorizontal,
  Phone,
  Share2,
  ShoppingBag,
  StickyNote,
  Trash2,
  Truck,
  User,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { useSellerSales } from "../../../../../Backend/hooks/useSellerSales";
import { deleteSellerOrder, updateSellerOrderStatus } from "../../../../../Backend/services/marketplace/sellerSalesService";
import { formatCurrency } from "../../../../../Backend/utils/formatCurrency";
import { formatOrderFulfillment, parseOrderDeliveryDetails } from "../../../../../Backend/utils/orderDeliveryDetails";
import FrontPictureView from "../../../../shared/frontPicture/FrontPictureView";
import { FRONT_PICTURE_KINDS } from "../../../../../Backend/services/frontPictureService";
import { useI18n, t } from "../../../../../i18n";
import { useBackSwipe } from "../../../../../Backend/hooks/useBackSwipe";
import { useBrowserBack } from "../../../../../Backend/hooks/useBrowserBack";
import BestSalesWindowCard from "./BestSalesWindowCard";
import OrderStatusGrid from "./OrderStatusGrid";
import RevenueMetrics from "./RevenueMetrics";
import SalesMetricCard from "./SalesMetricCard";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../i18n/index.js";
import { inlineErrorMessage } from "../../../../../Backend/services/friendlyErrorService";
import AppPortal from "../../../../shared/AppPortal";
import { buildPlaceShareUrl } from "../../../../../Backend/services/profileShareService";
import { showToast } from "../../../../../Backend/services/toastService";
import SellerLoadError from "../SellerLoadError";

function orderStatusTone(status) {
  if (status === "completed") return "bg-emerald-50 text-emerald-700";
  if (status === "cancelled") return "bg-red-50 text-red-700";
  if (status === "shipped") return "bg-blue-50 text-blue-700";
  if (status === "refunded") return "bg-rose-50 text-rose-700";
  return "bg-amber-50 text-amber-700";
}

function formatOrderDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

// An order is shown in the currency it was placed in, not the device's.
function formatOrderAmount(order) {
  return formatCurrency(order.totalAmount, order.currency || order.countryIso);
}

function getOrderAddress(order) {
  const details = parseOrderDeliveryDetails(order.deliveryLocation);
  return details.address || details.raw;
}

function orderPoint(order) {
  const placed = order.deliveryLatitude !== null && order.deliveryLatitude !== undefined
    && order.deliveryLongitude !== null && order.deliveryLongitude !== undefined;
  return placed ? { lat: Number(order.deliveryLatitude), lng: Number(order.deliveryLongitude) } : { lat: null, lng: null };
}

// "Share address": a link anyone can open, in KunThai or on the website, that
// opens Area View at the delivery address and routes there (a rider outside
// KunThai included). "Copy address": the address text.
async function shareOrderAddress(order) {
  const address = getOrderAddress(order);
  const url = buildPlaceShareUrl({ ...orderPoint(order), label: address });
  if (!url) {
    showToast(t("liveSharing.noAddressToast"), "warning");
    return;
  }
  const text = t("liveSharing.shareAddressText", { address: address || t("liveSharing.sharedAddress") });
  try {
    if (typeof navigator !== "undefined" && navigator.share) {
      await navigator.share({ title: t("liveSharing.shareAddressTitle"), text, url });
      return;
    }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    showToast(t("liveSharing.linkCopied"), "success");
  } catch (error) {
    if (error?.name !== "AbortError") showToast(t("liveSharing.shareFailed"), "warning");
  }
}

async function copyOrderAddress(order) {
  const address = getOrderAddress(order);
  if (!address) {
    showToast(t("liveSharing.noAddressToast"), "warning");
    return;
  }
  try {
    await navigator.clipboard.writeText(address);
    showToast(t("liveSharing.addressCopied"), "success");
  } catch {
    showToast(t("liveSharing.shareFailed"), "warning");
  }
}

// canDeleteOrders: only the shop's owner may delete an order (the database
// enforces it); an admin who handles orders does not see the button.
export default function BusinessStats({ initialView = "revenue", canDeleteOrders = true }) {
  useI18n();
  const { revenue, orders, averageOrderValue, bestSalesWindow, recentOrders, currency, loading, error, retry } = useSellerSales();
  const [activeView, setActiveView] = useState(initialView);
  // Optimistic overlay on the fetched orders: status patches by id plus
  // tombstones for deletes, so an emptied list never falls back to stale rows.
  const [orderStatusPatches, setOrderStatusPatches] = useState({});
  const [deletedOrderIds, setDeletedOrderIds] = useState(() => new Set());
  const [feedback, setFeedback] = useState("");

  if (!loading && (error || !revenue || !orders || !bestSalesWindow)) {
    return <SellerLoadError onRetry={retry} />;
  }

  if (loading || !revenue || !orders || !bestSalesWindow) {
    return (
      <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm" aria-busy="true">
        <div className="h-5 w-40 animate-pulse rounded bg-gray-200" />
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((item) => (
            <div key={item} className="h-24 animate-pulse rounded-lg bg-gray-100" />
          ))}
        </div>
      </section>
    );
  }

  const visibleOrders = recentOrders
    .filter((order) => !deletedOrderIds.has(order.id))
    .map((order) => (orderStatusPatches[order.id] ? { ...order, status: orderStatusPatches[order.id] } : order));

  async function changeOrderStatus(order, status) {
    try {
      await updateSellerOrderStatus(order.id, status, order.status);
      setOrderStatusPatches((current) => ({ ...current, [order.id]: status }));
      setFeedback(t("urmall.biz.stats.orderUpdated"));
    } catch (err) {
      setFeedback(inlineErrorMessage(err, t("urmall.biz.stats.orderUpdateFailed")));
    }
  }

  async function removeOrder(order) {
    if (!window.confirm(t("sellerGuard.deleteOrderConfirm"))) return;
    try {
      await deleteSellerOrder(order.id);
      setDeletedOrderIds((current) => {
        const next = new Set(current);
        next.add(order.id);
        return next;
      });
      setFeedback(t("urmall.biz.stats.orderDeleted"));
    } catch (err) {
      setFeedback(inlineErrorMessage(err, t("urmall.biz.stats.orderDeleteFailed")));
    }
  }

  function locateOrder(order) {
    const address = getOrderAddress(order);
    const hasCoordinates =
      order.deliveryLatitude !== null &&
      order.deliveryLatitude !== undefined &&
      order.deliveryLongitude !== null &&
      order.deliveryLongitude !== undefined;

    if (!hasCoordinates && !address) {
      setFeedback(t("urmall.biz.stats.noAddress"));
      return;
    }

    // The seller screen stays open under the map, so Back returns straight to it.
    window.dispatchEvent(
      new CustomEvent("kuntai-open-area-view", {
        detail: {
          autoRoute: true,
          returnTo: "marketplace-seller-orders",
          destination: {
            type: "order",
            id: order.id,
            name: `${order.buyerName || t("urmall.biz.stats.buyer")} - ${order.preview || t("urmall.biz.stats.urmallOrder")}`,
            address,
            searchQuery: address,
            ...(hasCoordinates ? { lat: Number(order.deliveryLatitude), lng: Number(order.deliveryLongitude) } : {}),
          },
        },
      }),
    );
  }

  return (
    <section className="space-y-4">
      <div>
        <h3 className="text-xl font-black text-gray-950">{t("urmall.biz.stats.salesOrders")}</h3>
        <p className="mt-1 text-sm font-medium text-gray-500">
          {t("urmall.biz.stats.salesOrdersDesc")}
        </p>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-2 shadow-sm">
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            { id: "revenue", label: t("urmall.biz.stats.tabRevenue") },
            { id: "orders", label: t("urmall.biz.stats.tabOrderStatus") },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`rounded-lg px-4 py-3 text-sm font-black transition ${
                activeView === item.id
                  ? "bg-gray-900 text-white"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-950"
              }`}
            >
              {translateUi(item.label)}
            </button>
          ))}
        </div>
      </div>

      <div key={activeView} className="kt-seller-detail-swap space-y-4">
        {activeView === "revenue" ? (
          <>
            <RevenueMetrics revenue={revenue} currency={currency} />

            <div className="grid gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
              <SalesMetricCard
                icon={ShoppingBag}
                label={t("urmall.biz.stats.avgOrderValue")}
                value={formatCurrency(averageOrderValue, currency)}
                helper={t("urmall.biz.stats.avgOrderValueHelper")}
              />
              <BestSalesWindowCard window={bestSalesWindow} />
            </div>
          </>
        ) : null}

        {feedback ? <p className="rounded-lg bg-emerald-50 p-3 text-sm font-bold text-emerald-700">{translateUi(feedback)}</p> : null}

        {activeView === "orders" ? (
          <div className="space-y-4">
            <OrderStatusGrid orders={orders} />
            <SellerOrderQueue
              orders={visibleOrders}
              onStatusChange={changeOrderStatus}
              onDelete={canDeleteOrders ? removeOrder : undefined}
              onLocate={locateOrder}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function SellerOrderActionMenu({ order, canDelete, onAction, onClose }) {
  useUiLocale();
  // Seller moves: pending -> shipped / completed / cancelled, shipped ->
  // completed / cancelled. Completed, cancelled and refunded orders are final
  // (the database enforces the same), and only a cancelled order can be deleted.
  const open = order.status === "pending" || order.status === "shipped";
  const actions = [
    order.status === "pending"
      ? { id: "shipped", label: t("urmall.biz.stats.markShipped"), icon: Truck, className: "text-blue-700 hover:bg-blue-50" }
      : null,
    open
      ? { id: "completed", label: t("urmall.biz.stats.complete"), icon: CheckCircle2, className: "text-emerald-700 hover:bg-emerald-50" }
      : null,
    open
      ? { id: "cancelled", label: t("urmall.biz.stats.cancel"), icon: XCircle, className: "text-amber-700 hover:bg-amber-50" }
      : null,
    { id: "locate", label: t("urmall.biz.stats.locateAddress"), icon: MapPin, className: "text-gray-700 hover:bg-gray-50" },
    { id: "shareAddress", label: t("liveSharing.shareAddress"), icon: Share2, className: "text-gray-700 hover:bg-gray-50" },
    { id: "copyAddress", label: t("liveSharing.copyAddress"), icon: Copy, className: "text-gray-700 hover:bg-gray-50" },
    canDelete && order.status === "cancelled"
      ? { id: "delete", label: t("urmall.biz.stats.delete"), icon: Trash2, className: "text-red-600 hover:bg-red-50" }
      : null,
  ].filter(Boolean);

  return (
    <>
      <button
        type="button"
        aria-label={t("urmall.biz.stats.closeOrderActions")}
        onClick={onClose}
        className="fixed inset-0 z-20 cursor-default bg-transparent"
      />
      <div className="absolute right-3 top-12 z-30 w-[min(13rem,calc(100vw-3rem))] rounded-2xl border border-gray-200 bg-white p-1.5 shadow-xl">
        {actions.map((action) => {
          const Icon = action.icon;
          return (
            <button
              key={action.id}
              type="button"
              onClick={() => onAction(action.id)}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-black ${action.className}`}
            >
              <Icon size={16} />
              {translateUi(action.label)}
            </button>
          );
        })}
      </div>
    </>
  );
}

function SellerOrderDetailSheet({ order, onClose, onStatusChange, onDelete, onLocate }) {
  useUiLocale();
  const details = parseOrderDeliveryDetails(order.deliveryLocation);
  const fulfillment = formatOrderFulfillment(details);
  const address = details.address || details.raw;
  const rows = [
    { icon: User, label: t("urmall.biz.stats.buyer"), value: order.buyerName || t("urmall.biz.stats.buyer") },
    { icon: Phone, label: t("urmall.biz.stats.phone"), value: details.phone || details.contact || t("urmall.biz.stats.notProvided") },
    { icon: Truck, label: t("urmall.biz.stats.fulfillment"), value: fulfillment || t("urmall.biz.stats.notSpecified") },
    {
      icon: MapPin,
      label: details.addressLabel ? t("urmall.biz.stats.addressLabelSuffix", { label: details.addressLabel }) : t("urmall.biz.stats.deliveryAddress"),
      value: address || t("urmall.biz.stats.noAddressAdded"),
    },
    details.note ? { icon: StickyNote, label: t("urmall.biz.stats.note"), value: details.note } : null,
    details.paymentPreference ? { icon: StickyNote, label: t("urmall.biz.stats.paymentPreference"), value: details.paymentPreference } : null,
  ].filter(Boolean);
  const canUpdate = order.status === "pending" || order.status === "shipped";

  return (
    <AppPortal><div className="fixed inset-0 z-[1250] flex items-end justify-center sm:items-center">
      <button
        type="button"
        aria-label={t("urmall.biz.stats.closeOrderDetails")}
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/40 backdrop-blur-sm"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={t("urmall.biz.stats.orderDetailsFor", { preview: order.preview || t("urmall.biz.stats.urmallOrder") })}
        className="kt-modal-enter relative max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-wide text-emerald-700">{t("urmall.biz.stats.orderDetails")}</p>
            <h4 className="mt-1 truncate text-lg font-black text-gray-950">{order.preview || t("urmall.biz.stats.urmallOrder")}</h4>
            <p className="mt-1 text-xs font-bold text-gray-500">
              {t(order.itemCount === 1 ? "urmall.biz.stats.itemsOne" : "urmall.biz.stats.itemsMany", { count: order.itemCount })} | {formatOrderDate(order.createdAt)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
            aria-label={t("urmall.biz.stats.closeOrderDetails")}
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-gray-50 p-3">
          <span className={`rounded-lg px-2.5 py-1 text-xs font-black capitalize ${orderStatusTone(order.status)}`}>
            {translateUi(order.status)}
          </span>
          <p className="text-xl font-black text-gray-950">{formatOrderAmount(order)}</p>
        </div>

        <div className="mt-4 space-y-2">
          {rows.map((row) => {
            const Icon = row.icon;
            return (
              <div key={row.label} className="flex items-start gap-3 rounded-2xl border border-gray-100 bg-white p-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gray-100 text-gray-700">
                  <Icon size={16} />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-black uppercase text-gray-500">{translateUi(row.label)}</p>
                  <p className="mt-0.5 break-words text-sm font-bold text-gray-950">{row.value}</p>
                </div>
              </div>
            );
          })}
          {/* The buyer's optional front picture of the delivery address. */}
          <FrontPictureView sources={[{ kind: FRONT_PICTURE_KINDS.order, id: order.id }]} />
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onLocate(order)}
            className="col-span-2 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gray-950 text-sm font-black text-white hover:bg-gray-800"
          >
            <MapPin size={16} />
            {t("urmall.biz.stats.locateAddress")}
          </button>
          <button
            type="button"
            onClick={() => shareOrderAddress(order)}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white text-sm font-black text-gray-800 hover:bg-gray-50"
          >
            <Share2 size={16} />
            {t("liveSharing.shareAddress")}
          </button>
          <button
            type="button"
            onClick={() => copyOrderAddress(order)}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white text-sm font-black text-gray-800 hover:bg-gray-50"
          >
            <Copy size={16} />
            {t("liveSharing.copyAddress")}
          </button>
          {canUpdate && order.status !== "shipped" ? (
            <button
              type="button"
              onClick={() => onStatusChange(order, "shipped")}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-blue-50 text-sm font-black text-blue-700 hover:bg-blue-100"
            >
              <Truck size={16} />
              {t("urmall.biz.stats.markShipped")}
            </button>
          ) : null}
          {canUpdate ? (
            <button
              type="button"
              onClick={() => onStatusChange(order, "completed")}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-emerald-600 text-sm font-black text-white hover:bg-emerald-700"
            >
              <CheckCircle2 size={16} />
              {t("urmall.biz.stats.complete")}
            </button>
          ) : null}
          {canUpdate ? (
            <button
              type="button"
              onClick={() => onStatusChange(order, "cancelled")}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-amber-50 text-sm font-black text-amber-700 hover:bg-amber-100"
            >
              <XCircle size={16} />
              {t("urmall.biz.stats.cancel")}
            </button>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              onClick={() => onDelete(order)}
              className={`inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-red-50 text-sm font-black text-red-600 hover:bg-red-100 ${canUpdate ? "" : "col-span-2"}`}
            >
              <Trash2 size={16} />
              {t("urmall.biz.stats.delete")}
            </button>
          ) : null}
        </div>
      </section>
    </div></AppPortal>
  );
}

function SellerOrderQueue({ orders = [], onStatusChange, onDelete, onLocate }) {
  useUiLocale();
  const [openMenuId, setOpenMenuId] = useState("");
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const selectedOrder = orders.find((order) => order.id === selectedOrderId) || null;
  const closeSelectedOrder = useCallback(() => setSelectedOrderId(""), []);
  const requestCloseSelectedOrder = useBrowserBack(Boolean(selectedOrder), closeSelectedOrder, "seller-order-detail");
  const orderDetailSwipeRef = useBackSwipe(Boolean(selectedOrder), requestCloseSelectedOrder, { minDistance: 58, maxVerticalDrift: 92 });

  // A deleted or updated order list can leave the sheet pointing at nothing.
  useEffect(() => {
    if (selectedOrderId && !orders.some((order) => order.id === selectedOrderId)) {
      setSelectedOrderId("");
    }
  }, [orders, selectedOrderId]);

  if (!orders.length) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-5 text-center shadow-sm">
        <p className="font-black text-gray-950">{t("urmall.biz.stats.noOrders")}</p>
        <p className="mt-1 text-sm font-semibold text-gray-500">{t("urmall.biz.stats.noOrdersDesc")}</p>
      </div>
    );
  }

  function runMenuAction(order, actionId) {
    setOpenMenuId("");
    if (actionId === "delete") {
      onDelete?.(order);
      return;
    }
    if (actionId === "locate") {
      onLocate?.(order);
      return;
    }
    if (actionId === "shareAddress") {
      shareOrderAddress(order);
      return;
    }
    if (actionId === "copyAddress") {
      copyOrderAddress(order);
      return;
    }
    onStatusChange?.(order, actionId);
  }

  return (
    <section ref={orderDetailSwipeRef} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-lg font-black text-gray-950">{t("urmall.biz.stats.orderQueue")}</h4>
          <p className="mt-1 text-sm font-semibold text-gray-500">{t("urmall.biz.stats.orderQueueDesc")}</p>
        </div>
      </div>
      <div className="mt-4 space-y-3">
        {orders.map((order) => {
          const details = parseOrderDeliveryDetails(order.deliveryLocation);
          const address = details.address || details.raw;
          const fulfillment = formatOrderFulfillment(details);

          return (
            <article key={order.id} className="relative rounded-lg border border-gray-200 p-3">
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedOrderId(order.id)}
                  className="min-w-0 flex-1 rounded-lg text-left transition hover:bg-gray-50"
                >
                  <p className="font-black text-gray-950">{order.preview}</p>
                  <p className="mt-1 text-xs font-bold text-gray-500">
                    {order.buyerName} | {t(order.itemCount === 1 ? "urmall.biz.stats.itemsOne" : "urmall.biz.stats.itemsMany", { count: order.itemCount })}
                    {fulfillment ? ` | ${fulfillment}` : ""}
                  </p>
                  {address ? (
                    <p className="mt-2 flex items-start gap-1.5 text-xs font-semibold text-gray-600">
                      <MapPin size={14} className="mt-0.5 shrink-0 text-emerald-700" />
                      <span className="line-clamp-2">{address}</span>
                    </p>
                  ) : null}
                  {details.phone ? (
                    <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-gray-500">
                      <Phone size={13} className="shrink-0" />
                      {details.phone}
                    </p>
                  ) : null}
                </button>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <button
                    type="button"
                    onClick={() => setOpenMenuId((current) => (current === order.id ? "" : order.id))}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-700 transition hover:bg-gray-50"
                    aria-label={t("urmall.biz.stats.actionsForOrder", { name: order.preview || order.id })}
                    aria-expanded={openMenuId === order.id}
                    aria-haspopup="menu"
                  >
                    <MoreHorizontal size={18} />
                  </button>
                  <p className="text-base font-black text-gray-950">{formatOrderAmount(order)}</p>
                  <p className={`rounded-lg px-2.5 py-1 text-xs font-black capitalize ${orderStatusTone(order.status)}`}>
                    {translateUi(order.status)}
                  </p>
                </div>
              </div>

              {openMenuId === order.id ? (
                <SellerOrderActionMenu
                  order={order}
                  canDelete={Boolean(onDelete)}
                  onAction={(actionId) => runMenuAction(order, actionId)}
                  onClose={() => setOpenMenuId("")}
                />
              ) : null}
            </article>
          );
        })}
      </div>

      {selectedOrder ? (
        <SellerOrderDetailSheet
          order={selectedOrder}
          onClose={requestCloseSelectedOrder}
          onStatusChange={(order, status) => onStatusChange?.(order, status)}
          onDelete={onDelete ? (order) => {
            setSelectedOrderId("");
            onDelete(order);
          } : undefined}
          onLocate={(order) => {
            setSelectedOrderId("");
            onLocate?.(order);
          }}
        />
      ) : null}
    </section>
  );
}
