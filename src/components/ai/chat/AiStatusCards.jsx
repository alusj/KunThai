import { useState } from "react";
import { Check, MessageCircle } from "lucide-react";

import { cancelBuyerOrder, sendBuyerMarketplaceMessage } from "../../../Backend/services/marketplace/buyerMarketplaceService";
import { requestMarketplaceScreen } from "../../../Backend/services/notificationBannerService";
import { inlineErrorMessage } from "../../../Backend/services/friendlyErrorService";
import { formatCurrency } from "../../../Backend/utils/formatCurrency";
import { formatOrderTotal } from "../../../Backend/services/marketplace/cartCheckout";
import { statusCopy } from "../../../i18n/kaiStatusCards.js";
import { getLocale, t } from "../../../i18n";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import { orderStages, quoteStages, stageState, tripStages } from "./kaiStatusStages";
import "../kaiTheme.css";

// KAI — status cards for "where's my order / ride / quote?".
//
// Each card shows the record as the app loaded it: what it is, a line of
// stages up to where it has got, and the actions the app's own screens offer.
// Every action is the person's tap: KAI changes nothing.

const copy = (key, vars) => statusCopy(getLocale(), key, vars);

const goldButton = "kai-gold-button inline-flex h-11 flex-none items-center rounded-full px-4 text-sm font-bold transition disabled:opacity-50";
const outlineButton = "kai-outline-button inline-flex h-11 flex-none items-center rounded-full px-4 text-sm font-semibold transition disabled:opacity-50";

/** Where it has got to: gold up to now, a ring on now, hollow after. */
function StageLine({ progress }) {
  if (progress.stopped) return null;
  const now = progress.stages[Math.min(Math.max(progress.current, 0), progress.stages.length - 1)];
  return (
    <ol className="kai-track mt-3" aria-label={copy("progressLabel", { stage: copy(now) })}>
      {progress.stages.map((key, index) => {
        const state = stageState(progress, index);
        return (
          <li key={key} className={`kai-track-stop kai-track-${state}`} aria-current={state === "current" ? "step" : undefined}>
            <span className="kai-track-node" aria-hidden="true" />
            <span className="break-words px-0.5">{copy(key)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A card's head: what it is, one line under it, and its actions on the right. */
function CardHead({ title, line, children }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="min-w-0 flex-1">
        <h3 className="kai-ink truncate text-[15px] font-extrabold leading-5">{title}</h3>
        {line ? <p className="kai-muted truncate text-[13px] leading-[18px]">{line}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** Cancelled or declined: the status in words, no line of stages. */
function StoppedLine({ children }) {
  return <p className="kai-muted mt-2 text-[13px] font-semibold">{children}</p>;
}

const ORDER_STATUS = { pending: "orderPending", shipped: "orderShipped", completed: "orderCompleted", cancelled: "orderCancelled" };

function OrderStatusCard({ order, onOpened }) {
  useUiLocale();
  const [status, setStatus] = useState(order.status);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const total = order.totalAmount > 0 ? formatOrderTotal(order) : "";
  const progress = orderStages(status);
  const sellerName = order.sellerName || "";

  async function messageSeller() {
    setBusy("message");
    try {
      // The same message the Orders screen's "Message seller" sends.
      await sendBuyerMarketplaceMessage({
        seller: { id: order.businessId },
        product: order.product || (order.productId ? { id: order.productId, name: order.preview, businessId: order.businessId } : null),
        topic: order.preview || t("urmall.orders.orderTitle"),
        message: t("urmall.orders.orderHelpGreeting", { order: order.preview || order.id }),
        messageType: "order",
      });
      setNotice(t("urmall.seller.messageSent"));
    } catch (error) {
      setNotice(inlineErrorMessage(error, t("urmall.browse.messageFailed")));
    } finally {
      setBusy("");
    }
  }

  async function cancel() {
    setBusy("cancel");
    try {
      await cancelBuyerOrder(order.id);
      setStatus("cancelled");
      setNotice(t("urmall.orders.cancelled"));
    } catch (error) {
      setNotice(inlineErrorMessage(error, t("urmall.orders.cancelFailed")));
    } finally {
      setBusy("");
      setAsking(false);
    }
  }

  return (
    <article className="kai-card rounded-[20px] p-3.5" data-kai-status="order">
      <CardHead title={order.preview || t("urmall.orders.orderTitle")} line={[sellerName, total].filter(Boolean).join(", ")}>
        <button
          type="button"
          onClick={messageSeller}
          disabled={Boolean(busy)}
          aria-label={t("urmall.detail.messageSellerTitle")}
          title={t("urmall.detail.messageSellerTitle")}
          className="kai-outline-button grid h-11 w-11 flex-none place-items-center rounded-full transition disabled:opacity-50"
        >
          <MessageCircle size={18} />
        </button>
        <button
          type="button"
          onClick={() => {
            requestMarketplaceScreen("orders", { orderId: order.id });
            onOpened?.();
          }}
          aria-label={copy("openOrder")}
          className={outlineButton}
        >
          {copy("openOrderShort")}
        </button>
      </CardHead>
      {progress.stopped ? <StoppedLine>{copy(ORDER_STATUS.cancelled)}</StoppedLine> : <StageLine progress={progress} />}

      {asking ? (
        <div className="kai-mist mt-3 rounded-2xl p-3">
          <p className="kai-ink text-sm font-semibold">{copy("cancelAsk")}</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="button" onClick={cancel} disabled={Boolean(busy)} className="inline-flex h-11 items-center rounded-full bg-[#b42318] px-4 text-sm font-bold text-white transition disabled:opacity-50">
              {busy === "cancel" ? copy("cancelling") : copy("yesCancel")}
            </button>
            <button type="button" onClick={() => setAsking(false)} disabled={Boolean(busy)} className={outlineButton}>
              {copy("keepIt")}
            </button>
          </div>
        </div>
      ) : status === "pending" ? (
        <button type="button" onClick={() => setAsking(true)} disabled={Boolean(busy)} className="kai-muted mt-2 h-9 text-[13px] font-semibold underline-offset-2 hover:underline disabled:opacity-50">
          {t("urmall.orders.cancelOrderAction")}
        </button>
      ) : null}
      {notice ? (
        <p className="kai-muted mt-2 flex items-center gap-1.5 text-[13px] font-medium">
          <Check size={14} className="kai-gold-text flex-none" /> {notice}
        </p>
      ) : null}
    </article>
  );
}

function TripStatusCard({ trip, onOpened }) {
  useUiLocale();
  const stage = trip.stage ? translateUi(trip.stage) : "";
  const route = [trip.pickup, trip.destination].filter(Boolean).map((label) => translateUi(label)).join(" – ");
  const progress = tripStages(trip);
  return (
    <article className="kai-card rounded-[20px] p-3.5" data-kai-status="trip">
      <CardHead title={translateUi(trip.title || "")} line={stage || route}>
        <button
          type="button"
          onClick={() => {
            // UrRide's trip hub: tracking, call or message the operator, cancel.
            window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "transport", target: `urride:trip:${trip.id}` } }));
            onOpened?.();
          }}
          className={goldButton}
        >
          {copy("openTrip")}
        </button>
      </CardHead>
      {progress.stopped ? <StoppedLine>{translateUi(trip.status || "")}</StoppedLine> : <StageLine progress={progress} />}
    </article>
  );
}

function JobStatusCard({ job, onOpened }) {
  useUiLocale();
  const provider = job.provider?.name || "";
  const quote = job.quote_amount == null ? "" : formatCurrency(Number(job.quote_amount), job.currency || undefined);
  const progress = quoteStages(job.status);
  const line = quote
    ? copy("quoteValue", { amount: quote })
    : job.status === "requested"
      ? copy("quoteWaiting", { provider })
      : t(`urmallPeople.serviceCategories.${job.category}`);
  return (
    <article className="kai-card rounded-[20px] p-3.5" data-kai-status="quote">
      <CardHead title={provider || t(`urmallPeople.serviceCategories.${job.category}`)} line={line}>
        <button
          type="button"
          onClick={() => {
            // Service jobs: accepting a quote or cancelling is the person's tap there.
            requestMarketplaceScreen("service-jobs", { jobId: job.id });
            onOpened?.();
          }}
          className={job.status === "quoted" ? goldButton : outlineButton}
        >
          {job.status === "quoted" ? copy("reviewQuote") : copy("openRequest")}
        </button>
      </CardHead>
      {job.quote_note ? <p className="kai-muted mt-2 line-clamp-2 text-[13px]">“{job.quote_note}”</p> : null}
      {progress.stopped ? <StoppedLine>{t(`urmallPeople.jobs.status.${job.status}`)}</StoppedLine> : <StageLine progress={progress} />}
    </article>
  );
}

export default function AiStatusCards({ entities, onOpened }) {
  useUiLocale();
  const orders = entities?.statusOrders || [];
  const trips = entities?.statusTrips || [];
  const jobs = entities?.statusJobs || [];
  if (!orders.length && !trips.length && !jobs.length) return null;
  return (
    <div className="mt-3 space-y-2.5">
      {trips.map((trip) => (
        <TripStatusCard key={`st-${trip.id}`} trip={trip} onOpened={onOpened} />
      ))}
      {orders.map((order) => (
        <OrderStatusCard key={`so-${order.id}`} order={order} onOpened={onOpened} />
      ))}
      {jobs.map((job) => (
        <JobStatusCard key={`sj-${job.id}`} job={job} onOpened={onOpened} />
      ))}
    </div>
  );
}
