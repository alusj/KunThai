import { useEffect, useId, useRef, useState } from "react";
import { FiCheck, FiInfo, FiX } from "react-icons/fi";

import { setSharesRoadSpeeds, sharesRoadSpeeds } from "../../../Backend/services/roadTrafficService";
import { useI18n } from "../../../i18n";
import { ROAD_REPORT_COLORS, roadReportIconSvg } from "./roadReportIcons";
import { ROAD_REPORT_KINDS, minutesSince } from "./roadReportsModel";
import "./placeScan.css";
import "./roadReports.css";

export function RoadReportIcon({ kind, size = 20 }) {
  // Our own drawings (roadReportIcons.js), shared with the map's pins.
  return <span className="grid place-items-center" aria-hidden="true" dangerouslySetInnerHTML={{ __html: roadReportIconSvg(kind, size) }} />;
}

// The button beside SOS.
export function RoadReportButton({ onPress }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onPress}
      data-direction="area-report"
      className="kt-road-button kt-pressable flex h-12 w-12 items-center justify-center rounded-full bg-white shadow-xl"
      aria-label={t("roadReports.button")}
    >
      <RoadReportIcon kind="cone" size={23} />
    </button>
  );
}

/** Three things to tap, and the switch for this phone's own part. */
export function RoadReportSheet({ onSend, onClose }) {
  const { t } = useI18n();
  const titleId = useId();
  const shareId = useId();
  const cardRef = useRef(null);
  const [leaving, setLeaving] = useState(false);
  const [shares, setShares] = useState(sharesRoadSpeeds);
  const timerRef = useRef(0);

  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
    return () => window.clearTimeout(timerRef.current);
  }, []);

  function leave() {
    if (leaving) return;
    setLeaving(true);
    timerRef.current = window.setTimeout(onClose, 240);
  }

  return (
    <div className="absolute inset-0 z-[60]" data-direction-quiet>
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={leave} className={`kt-live-veil absolute inset-0 h-full w-full bg-slate-950/45 ${leaving ? "is-leaving" : ""}`} />
      <section
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") leave();
        }}
        className={`kt-live-card ${leaving ? "is-leaving" : ""} absolute inset-x-0 bottom-0 max-h-[88%] overflow-y-auto overscroll-contain rounded-t-[1.75rem] bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 text-slate-950 shadow-[0_-12px_40px_rgba(15,23,42,0.3)] outline-none sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:ml-[-13rem] sm:w-[26rem] sm:rounded-[1.75rem] sm:pb-5`}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="pt-1.5 text-xl font-black leading-tight">{t("roadReports.title")}</h2>
          <button type="button" onClick={leave} aria-label={t("roadReports.close")} className="kt-pressable -mr-1 -mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-800">
            <FiX size={19} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-5 grid grid-cols-3 gap-2">
          {ROAD_REPORT_KINDS.map((kind) => (
            <button
              key={kind}
              type="button"
              disabled={leaving}
              onClick={() => {
                onSend(kind);
                leave();
              }}
              className="kt-pressable flex min-h-[7.5rem] flex-col items-center gap-2.5 rounded-3xl px-1 pb-2 pt-3 text-center text-[15px] font-black leading-tight"
            >
              <span className="grid h-[4.25rem] w-[4.25rem] shrink-0 place-items-center rounded-full text-white" style={{ background: ROAD_REPORT_COLORS[kind] }}>
                <RoadReportIcon kind={kind} size={34} />
              </span>
              {t(`roadReports.kinds.${kind}`)}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm font-semibold leading-snug text-slate-600">{t("roadReports.body")}</p>
        <div className="mt-4 flex items-center justify-between gap-4 border-t border-slate-200 pt-4">
          <div id={shareId} className="min-w-0">
            <p className="text-sm font-black">{t("roadReports.share.title")}</p>
            <p className="mt-0.5 text-sm font-semibold leading-snug text-slate-600">{t("roadReports.share.body")}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={shares}
            aria-labelledby={shareId}
            onClick={() => {
              setSharesRoadSpeeds(!shares);
              setShares(!shares);
            }}
            className="kt-road-switch"
          >
            <span />
          </button>
        </div>
      </section>
    </div>
  );
}

// How long each card stays; "about" stays until it is closed.
const STAYS_MS = { ask: 15_000, sent: 8_000, thanks: 3_500, removed: 3_500, signIn: 7_000, limit: 7_000, place: 7_000, failed: 7_000 };

function cardWords(card, t) {
  switch (card.type) {
    case "sending":
      return { kind: card.kind, title: t("roadReports.sending") };
    case "sent":
      return { kind: card.kind, title: t("roadReports.sent"), body: t(card.joined ? "roadReports.joined" : "roadReports.sentBody") };
    case "thanks":
      return { look: "good", title: t("roadReports.thanks") };
    case "removed":
      return { look: "good", title: t("roadReports.removed") };
    case "signIn":
    case "limit":
    case "place":
    case "failed":
      return { look: "note", title: t(`roadReports.${card.type}`), body: t(`roadReports.${card.type}Body`) };
    default:
      return null;
  }
}

/**
 * The one card about reports, under the header: the question as the person
 * passes a report, what a pin says when it is tapped, and the answer to what
 * they sent themselves.
 */
export function RoadReportCard({ card, onAnswer, onClose }) {
  const { t } = useI18n();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const key = card?.key;
  const stays = STAYS_MS[card?.type];
  useEffect(() => {
    if (!key || !stays) return undefined;
    const timer = window.setTimeout(() => closeRef.current?.(), stays);
    return () => window.clearTimeout(timer);
  }, [key, stays]);

  return (
    <div role="status" aria-live="polite" className="contents">
      {card ? (
        <section key={key} className="kt-area-drop pointer-events-auto absolute inset-x-3 top-[7.25rem] z-40 rounded-3xl bg-white p-3.5 text-slate-950 shadow-xl sm:left-5 sm:right-auto sm:w-[26rem]">
          {card.type === "ask" || card.type === "about"
            ? <AboutReport card={card} onAnswer={onAnswer} onClose={onClose} />
            : <SmallCard words={cardWords(card, t)} busy={card.type === "sending"} onUndo={card.type === "sent" && !card.joined ? () => onAnswer({ ...card.report, mine: true }, false) : null} onClose={onClose} />}
        </section>
      ) : null}
    </div>
  );
}

function CardHead({ icon, color, title, body, onClose }) {
  const { t } = useI18n();
  return (
    <div className="flex items-start gap-3">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white" style={{ background: color }}>{icon}</span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-base font-black leading-snug">{title}</p>
        {body ? <p className="mt-0.5 text-sm font-semibold leading-snug text-slate-600">{body}</p> : null}
      </div>
      <button type="button" onClick={onClose} aria-label={t("roadReports.close")} className="kt-pressable -my-0.5 -mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-700">
        <FiX size={19} aria-hidden="true" />
      </button>
    </div>
  );
}

const ANSWER = "kt-pressable h-12 rounded-2xl px-4 text-base font-black";

function AboutReport({ card, onAnswer, onClose }) {
  const { t } = useI18n();
  const { report } = card;
  const minutes = minutesSince(report.seenAt);
  const ago = minutes >= 1 ? t("roadReports.ago", { minutes }) : t("roadReports.justNow");
  const who = report.mine ? t("roadReports.mine") : report.confirmed ? t("roadReports.confirmed") : t("roadReports.onePerson");
  const asks = card.type === "ask" || card.canAnswer;
  return (
    <>
      <CardHead
        icon={<RoadReportIcon kind={report.kind} size={22} />}
        color={ROAD_REPORT_COLORS[report.kind]}
        title={asks ? t(`roadReports.ask.${report.kind}`) : t(`roadReports.kinds.${report.kind}`)}
        body={<><span className="block">{ago}</span><span className="block">{who}</span></>}
        onClose={onClose}
      />
      {asks ? (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => onAnswer(report, true)} className={`${ANSWER} bg-green-700 text-white`}>{t("roadReports.yes")}</button>
          <button type="button" onClick={() => onAnswer(report, false)} className={`${ANSWER} bg-slate-100 text-slate-900`}>{t("roadReports.no")}</button>
        </div>
      ) : null}
      {report.mine ? <button type="button" onClick={() => onAnswer(report, false)} className={`${ANSWER} mt-3 w-full bg-slate-100 text-slate-900`}>{t("roadReports.remove")}</button> : null}
    </>
  );
}

function SmallCard({ words, busy, onUndo, onClose }) {
  const { t } = useI18n();
  if (!words) return null;
  let icon = words.look === "good" ? <FiCheck size={20} aria-hidden="true" /> : <FiInfo size={20} aria-hidden="true" />;
  if (words.kind) icon = <RoadReportIcon kind={words.kind} size={22} />;
  if (busy) icon = <span className="h-5 w-5 animate-spin rounded-full border-[2.5px] border-white/40 border-t-white" aria-hidden="true" />;
  const color = words.kind ? ROAD_REPORT_COLORS[words.kind] : words.look === "good" ? "#15803d" : "#4b5b52";
  return (
    <>
      <CardHead icon={icon} color={color} title={words.title} body={words.body} onClose={onClose} />
      {onUndo ? <button type="button" onClick={onUndo} className={`${ANSWER} mt-3 w-full bg-slate-100 text-slate-900`}>{t("roadReports.undo")}</button> : null}
    </>
  );
}
