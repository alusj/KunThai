import { useEffect, useMemo, useRef, useState } from "react";
import { FiAlertTriangle, FiCheck, FiClock, FiInfo, FiTrendingUp, FiX } from "react-icons/fi";

import { formatRoadDistance, formatWholeDistance } from "../../../Backend/utils/distanceUnits";
import { useI18n } from "../../../i18n";
import { RoadReportIcon } from "./RoadReportParts";
import { ROAD_REPORT_COLORS } from "./roadReportIcons";
import { TRAFFIC_COLORS, trafficRuns } from "./trafficFlightPlan";
import "./trafficFlight.css";

// A road from one place to another.
export function RouteIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="6" cy="19" r="3" />
      <path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" />
      <circle cx="18" cy="5" r="3" />
    </svg>
  );
}

// Live routing's button in the Nearby Area header: green with the distance
// left while it is on.
export function LiveRoutingButton({ on, metersLeft = 0, turnedOn = 0, onPress }) {
  const { t } = useI18n();
  const left = formatWholeDistance(metersLeft);
  // One ring as it turns on, not each time the map opens.
  const [justOn, setJustOn] = useState(false);
  const countRef = useRef(turnedOn);
  useEffect(() => {
    if (countRef.current === turnedOn) return undefined;
    countRef.current = turnedOn;
    setJustOn(true);
    const timer = window.setTimeout(() => setJustOn(false), 700);
    return () => window.clearTimeout(timer);
  }, [turnedOn]);

  return (
    <button
      type="button"
      onClick={onPress}
      data-direction="area-live"
      data-just-on={justOn || undefined}
      aria-pressed={on}
      aria-label={on ? t("liveRouting.button.on", { distance: left }) : t("liveRouting.button.off")}
      className={`kt-live-button ${on ? "bg-green-700 text-white" : "bg-white/95 text-slate-900"}`}
    >
      <RouteIcon size={19} />
      <span>{on ? left : t("liveRouting.button.label")}</span>
    </button>
  );
}

// What is left of the trip as one coloured bar, from the person to the
// destination. `leftMeters` is the distance still to go.
export function TrafficStrip({ route, leftMeters = Infinity, labels = true, className = "" }) {
  const { t } = useI18n();
  const whole = useMemo(() => trafficRuns(route), [route]);
  const end = whole[whole.length - 1]?.toMeters || 0;
  const done = Math.max(0, end - leftMeters);
  const runs = whole.filter((run) => run.toMeters > done).map((run) => ({ ...run, fromMeters: Math.max(done, run.fromMeters) }));
  if (!runs.length) return null;
  return (
    <div className={className}>
      <div className="kt-traffic-strip" role="img" aria-label={t("liveRouting.strip")}>
        {runs.map((run) => (
          <span key={run.to} style={{ flex: run.toMeters - run.fromMeters, background: TRAFFIC_COLORS[run.level] }} />
        ))}
      </div>
      {labels ? (
        <p className="mt-1.5 flex justify-between gap-3 text-xs font-bold text-slate-600">
          <span>{t("liveRouting.you")}</span>
          <span>{t("liveRouting.destination")}</span>
        </p>
      ) : null}
    </div>
  );
}

// What the colours on the road mean. `own`: KunThai's own traffic
// (ownTraffic.js), so it says where it comes from.
export function TrafficKey({ own = false }) {
  const { t } = useI18n();
  const words = {
    clear: t("liveRouting.key.clear"),
    slow: t("liveRouting.key.slow"),
    heavy: t("liveRouting.key.heavy"),
    unknown: t("liveRouting.key.unknown"),
  };
  return (
    <>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs font-bold text-slate-600">
        {Object.entries(words).map(([level, word]) => (
          <li key={level} className="flex items-center gap-2">
            <span className="h-1.5 w-6 rounded-full" style={{ background: TRAFFIC_COLORS[level] }} aria-hidden="true" />
            {word}
          </li>
        ))}
      </ul>
      {own ? <p className="mt-2 text-xs font-semibold leading-snug text-slate-600">{t("roadReports.source")}</p> : null}
    </>
  );
}

const MESSAGE_LOOK = {
  heavy: { icon: FiAlertTriangle, color: "#b91c1c" },
  slow: { icon: FiClock, color: "#a16207" },
  good: { icon: FiCheck, color: "#15803d" },
  faster: { icon: FiTrendingUp, color: "#15803d" },
  note: { icon: FiInfo, color: "#4b5b52" },
};

// The words for one message. `message`: { kind, aheadMeters, addsMinutes,
// quickest, minutes, meters } (liveRouteMessages.js and NearbyAreaMap).
function messageWords(message, t) {
  const minutes = message.addsMinutes || message.minutes || 0;
  const distance = formatRoadDistance(message.aheadMeters);
  const here = !(message.aheadMeters >= 150);
  switch (message.kind) {
    case "heavy": {
      let body = message.quickest ? t("liveRouting.message.quickest") : "";
      if (minutes) body = message.quickest ? t("liveRouting.message.addsQuickest", { minutes }) : t("liveRouting.message.adds", { minutes });
      return { look: "heavy", title: here ? t("liveRouting.message.heavyHere") : t("liveRouting.message.heavy", { distance }), body };
    }
    case "slow":
      return {
        look: "slow",
        title: here ? t("liveRouting.message.slowHere") : t("liveRouting.message.slow", { distance }),
        body: minutes ? t("liveRouting.message.moving", { minutes }) : t("liveRouting.message.movingShort"),
      };
    case "clear":
      return { look: "good", title: t("liveRouting.message.clear"), body: t("liveRouting.message.clearBody") };
    case "partly":
      return { look: "good", title: t("liveRouting.message.partly"), body: t("liveRouting.message.partlyBody") };
    case "none":
      return { look: "note", title: t("liveRouting.message.none"), body: t("liveRouting.message.noneBody") };
    case "faster":
      return minutes
        ? { look: "faster", title: t("liveRouting.message.faster"), body: t("liveRouting.message.fasterBody", { minutes }) }
        : { look: "faster", title: t("liveRouting.message.better"), body: t("liveRouting.message.betterBody") };
    case "reported":
      return {
        report: message.report,
        title: t(`roadReports.ahead.${message.report}`, { distance: formatRoadDistance(Math.max(50, Math.round(message.aheadMeters / 50) * 50)) }),
        body: t("roadReports.ahead.body"),
      };
    case "ready":
      return { look: "good", title: t("liveRouting.message.ready"), body: t("liveRouting.message.readyBody") };
    case "short":
      return { look: "note", title: t("liveRouting.message.short", { distance: formatWholeDistance(message.meters) }), body: t("liveRouting.message.shortBody") };
    case "usedUp":
      return { look: "note", title: t("liveRouting.message.usedUp"), body: t("liveRouting.message.usedUpBody") };
    case "resting":
      return { look: "note", title: t("liveRouting.message.resting"), body: t("liveRouting.message.restingBody") };
    case "paused":
      return { look: "note", title: t("liveRouting.message.paused"), body: t("liveRouting.message.pausedBody") };
    default:
      return null;
  }
}

// A message about the road, under the header. It leaves by itself.
const MESSAGE_MS = 9000;

export function LiveRouteMessage({ message, onClose }) {
  const { t } = useI18n();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const key = message?.key;
  useEffect(() => {
    if (!key) return undefined;
    const timer = window.setTimeout(() => closeRef.current?.(), MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [key]);

  const words = message ? messageWords(message, t) : null;
  return (
    <div role="status" aria-live="polite" className="contents">
      {words ? (
        <section
          key={key}
          className="kt-area-drop pointer-events-auto absolute inset-x-3 top-[7.25rem] z-40 flex items-start gap-3 rounded-3xl bg-white p-3.5 text-slate-950 shadow-xl sm:left-5 sm:right-auto sm:w-[26rem]"
        >
          <MessageIcon look={words.look} report={words.report} />
          <div className="min-w-0 flex-1 pt-0.5">
            <p className="text-base font-black leading-snug">{words.title}</p>
            {words.body ? <p className="mt-0.5 text-sm font-semibold leading-snug text-slate-600">{words.body}</p> : null}
          </div>
          <button type="button" onClick={onClose} aria-label={t("liveRouting.close")} className="kt-pressable -my-0.5 -mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-700">
            <FiX size={19} aria-hidden="true" />
          </button>
        </section>
      ) : null}
    </div>
  );
}

function MessageIcon({ look, report }) {
  if (report) {
    return (
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white" style={{ background: ROAD_REPORT_COLORS[report] }}>
        <RoadReportIcon kind={report} size={22} />
      </span>
    );
  }
  const { icon: Icon, color } = MESSAGE_LOOK[look];
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white" style={{ background: color }}>
      <Icon size={20} aria-hidden="true" />
    </span>
  );
}
