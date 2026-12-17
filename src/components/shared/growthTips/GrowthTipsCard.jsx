import { useId, useState } from "react";
import {
  Banknote,
  BellRing,
  Camera,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock3,
  FileText,
  Image as ImageIcon,
  Inbox,
  Lightbulb,
  MapPin,
  Megaphone,
  MessageCircle,
  Package,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Tag,
  TriangleAlert,
  UserRound,
  Users,
  Wifi,
} from "lucide-react";

import { t, useI18n } from "../../../i18n";

// "Get more buyers" / "Get more passengers": one dropdown card for the UrMall
// seller dashboard, the UrRide solo operator dashboard and Fleet HQ. It shows
// what Backend/services/growth/growthReasons.js returns: a headline, this
// week's reach for operators, and the possible reasons with a fix button or a
// green check. It never loads anything itself.

const REASON_ICONS = {
  verification: ShieldCheck,
  price: Tag,
  photos: ImageIcon,
  details: FileText,
  stock: Package,
  replies: MessageCircle,
  rating: Star,
  setup: Store,
  areaBuyers: Users,
  promotion: Megaphone,
  online: Wifi,
  fares: Banknote,
  requests: BellRing,
  vehiclePhotos: Camera,
  profile: UserRound,
  areaPassengers: MapPin,
  vehiclesIdle: Car,
  waitingRequests: Inbox,
};

const TONES = {
  alert: { icon: TriangleAlert, bubble: "bg-red-50 text-red-600", border: "border-red-200" },
  open: { icon: Lightbulb, bubble: "bg-amber-50 text-amber-600", border: "border-gray-200" },
  done: { icon: Sparkles, bubble: "bg-emerald-50 text-emerald-600", border: "border-gray-200" },
};

function reasonText(reason) {
  const vars = { ...reason.text.vars };
  if ("area" in vars && !vars.area) vars.area = t("growthTips.yourArea");
  return t(reason.text.key, vars);
}

function headline(kind, result) {
  const group = kind === "seller" ? "seller" : "operator";
  if (kind === "seller" && result.focus) {
    return {
      tone: "alert",
      title: t("growthTips.seller.seenTitle"),
      summary: t("growthTips.seller.seenSummary", { name: result.focus.name, views: result.focus.views }),
    };
  }
  if (kind !== "seller" && result.seenNotBooked) {
    return {
      tone: "alert",
      title: t("growthTips.operator.seenTitle"),
      summary: t(kind === "company" ? "growthTips.operator.companySeenSummary" : "growthTips.operator.seenSummary"),
    };
  }
  if (result.fixes > 0) {
    return {
      tone: "open",
      title: t(`growthTips.${group}.title`),
      summary: result.fixes === 1 ? t(`growthTips.${group}.openOne`) : t(`growthTips.${group}.openMany`, { n: result.fixes }),
    };
  }
  return { tone: "done", title: t(`growthTips.${group}.allSetTitle`), summary: t(`growthTips.${group}.allSetSummary`) };
}

function ReachStats({ reach }) {
  const items = [
    ["seen", reach.seen],
    ["opened", reach.opened],
    ["booked", reach.booked],
  ];
  return (
    <div className="mt-3 flex items-stretch gap-1.5" data-testid="growth-tips-reach">
      {items.map(([key, value], index) => (
        <div key={key} className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="min-w-0 flex-1 rounded-xl bg-gray-50 px-2 py-2 text-center">
            <p className="text-lg font-black leading-none text-gray-950">{value}</p>
            <p className="mt-1 text-[11px] font-bold leading-tight text-gray-500">{t(`growthTips.stats.${key}`)}</p>
          </div>
          {index < items.length - 1 ? <ChevronRight size={14} className="shrink-0 text-gray-300" aria-hidden="true" /> : null}
        </div>
      ))}
    </div>
  );
}

function ReasonRow({ reason, busy, canRun, onAction }) {
  const Icon = REASON_ICONS[reason.id] || Lightbulb;
  const fix = reason.state === "fix";
  const pending = reason.state === "pending";
  const bubble = fix ? "bg-amber-50 text-amber-600" : pending ? "bg-sky-50 text-sky-600" : "bg-emerald-50 text-emerald-600";
  const doneLabel = reason.id === "verification" ? t("growthTips.states.verified") : t("growthTips.states.good");
  return (
    <li className="flex items-center gap-3 border-t border-gray-100 py-3" data-reason={reason.id} data-state={reason.state}>
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${bubble}`}>
        <Icon size={17} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-black text-gray-950">{t(`growthTips.reasons.${reason.id}.title`)}</p>
        <p className="mt-0.5 text-xs font-semibold leading-snug text-gray-500">{reasonText(reason)}</p>
      </div>
      {fix ? (reason.action && canRun(reason.action.id) ? (
        <button
          type="button"
          onClick={() => onAction?.(reason.action, reason)}
          disabled={busy}
          aria-busy={busy || undefined}
          className="kt-touchable min-h-9 shrink-0 touch-manipulation rounded-full border border-gray-200 bg-white px-3 text-xs font-black text-gray-900 transition hover:bg-gray-50 disabled:cursor-wait disabled:opacity-60"
        >
          {t(`growthTips.actions.${reason.action.id}`)}
        </button>
      ) : null) : pending ? (
        <span className="flex shrink-0 items-center gap-1 text-xs font-black text-sky-700">
          <Clock3 size={14} aria-hidden="true" />
          {t("growthTips.states.underReview")}
        </span>
      ) : (
        <span className="flex shrink-0 items-center gap-1 text-xs font-black text-emerald-700">
          <CheckCircle2 size={14} aria-hidden="true" />
          {doneLabel}
        </span>
      )}
    </li>
  );
}

/**
 * kind: "seller" | "operator" | "company"
 * result: sellerGrowthReasons(...) or operatorGrowthReasons(...)
 * onAction(action, reason): runs the fix ({ id, productId? })
 * busyActionId: the action whose fix is running (its button waits)
 * canRun(actionId): false hides that button (a role that cannot do it)
 */
export default function GrowthTipsCard({ kind = "seller", result, onAction, busyActionId = "", canRun = () => true, defaultOpen, className = "" }) {
  useI18n();
  const bodyId = useId();
  const alerting = Boolean(result?.focus || result?.seenNotBooked);
  // An alert opens with its reasons showing; otherwise the card waits folded
  // (Seller Intelligence passes defaultOpen to show them at once).
  const [open, setOpen] = useState(defaultOpen ?? alerting);
  // Figures that arrive later and raise the alert open the card once.
  const [wasAlerting, setWasAlerting] = useState(alerting);
  if (alerting !== wasAlerting) {
    setWasAlerting(alerting);
    if (alerting) setOpen(true);
  }
  if (!result?.reasons?.length) return null;

  const head = headline(kind, result);
  const tone = TONES[head.tone];
  const HeadIcon = tone.icon;

  return (
    <section
      className={`rounded-2xl border bg-white p-4 shadow-sm ${tone.border} ${className}`}
      data-testid="growth-tips-card"
      data-kind={kind}
      data-tone={head.tone}
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="flex w-full touch-manipulation items-center gap-3 text-start"
      >
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${tone.bubble}`}>
          <HeadIcon size={19} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-black leading-snug text-gray-950">{head.title}</span>
          <span className="mt-0.5 block text-xs font-bold text-gray-500">{head.summary}</span>
        </span>
        <ChevronDown
          size={20}
          aria-hidden="true"
          className={`shrink-0 text-gray-500 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
        />
      </button>

      {kind !== "seller" && result.reach ? <ReachStats reach={result.reach} /> : null}

      {open ? (
        <div id={bodyId} className="mt-3">
          <ul>
            {result.reasons.map((reason) => (
              <ReasonRow
                key={reason.id}
                reason={reason}
                busy={Boolean(busyActionId) && busyActionId === reason.action?.id}
                canRun={canRun}
                onAction={onAction}
              />
            ))}
          </ul>
          <p className="border-t border-gray-100 pt-3 text-[11px] font-semibold text-gray-400">{t("growthTips.note")}</p>
        </div>
      ) : null}
    </section>
  );
}
