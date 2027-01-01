import { useEffect, useId, useRef, useState } from "react";
import { FiCheck, FiNavigation, FiX } from "react-icons/fi";

import { showToast } from "../../../Backend/services/toastService";
import { formatRoadDistance, formatWholeDistance } from "../../../Backend/utils/distanceUnits";
import { useI18n } from "../../../i18n";
import { LIVE_PACK_METERS, livePacks, suggestedPack } from "./liveRoutingModel";
import { RouteIcon } from "./LiveRouteParts";
import "./placeScan.css";

const PRIMARY = "kt-pressable h-12 w-full rounded-2xl bg-green-700 px-4 text-sm font-black text-white disabled:opacity-60";
const SECONDARY = "kt-pressable h-12 w-full rounded-2xl bg-slate-100 px-4 text-sm font-black text-slate-900 disabled:opacity-60";

/**
 * Live routing's cards, from the bottom of the map. `view`:
 *   "intro"   the first time: what it does, what it costs
 *   "manage"  the distance left, turn off, add more
 *   "add"     more distance for credits; `tripMeters` when a trip needs it
 */
export default function LiveRoutingSheet({ view, status, tripMeters = 0, onClose, onTurnOn, onTurnOff, onAdd, onBuy, onGetCredits, onNormalRoute }) {
  const titleId = useId();
  const cardRef = useRef(null);
  const [leaving, setLeaving] = useState(false);
  const timerRef = useRef(0);

  // The card takes the keyboard and the screen reader with it.
  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
  }, [view]);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  // It slides away first, so what comes next is seen on the map.
  function leave(next) {
    if (leaving) return;
    setLeaving(true);
    timerRef.current = window.setTimeout(next, 240);
  }
  const close = () => leave(onClose);

  const shared = { status, titleId, leave, close };
  return (
    <div className="absolute inset-0 z-[60]" data-direction-quiet>
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={close} className={`kt-live-veil absolute inset-0 h-full w-full bg-slate-950/45 ${leaving ? "is-leaving" : ""}`} />
      <section
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === "Escape") close();
        }}
        className={`kt-live-card ${leaving ? "is-leaving" : ""} absolute inset-x-0 bottom-0 max-h-[88%] overflow-y-auto overscroll-contain rounded-t-[1.75rem] bg-white px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 text-slate-950 shadow-[0_-12px_40px_rgba(15,23,42,0.3)] outline-none sm:inset-x-auto sm:bottom-6 sm:left-1/2 sm:ml-[-13rem] sm:w-[26rem] sm:rounded-[1.75rem] sm:pb-5`}
      >
        {view === "intro" ? <Intro {...shared} onClose={onClose} onTurnOn={onTurnOn} /> : null}
        {view === "manage" ? <Manage {...shared} onTurnOff={onTurnOff} onAdd={onAdd} /> : null}
        {view === "add" ? <AddDistance {...shared} tripMeters={tripMeters} onBuy={onBuy} onGetCredits={onGetCredits} onNormalRoute={onNormalRoute} /> : null}
      </section>
    </div>
  );
}

function Title({ id, children, onClose }) {
  const { t } = useI18n();
  return (
    <div className="flex items-start justify-between gap-3">
      <h2 id={id} className="pt-1.5 text-xl font-black leading-tight">{children}</h2>
      <button type="button" onClick={onClose} aria-label={t("liveRouting.close")} className="kt-pressable -mr-1 -mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-800">
        <FiX size={19} aria-hidden="true" />
      </button>
    </div>
  );
}

function Intro({ status, titleId, leave, close, onClose, onTurnOn }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const free = status.freeMeters > 0;

  async function turnOn() {
    setBusy(true);
    try {
      // Nothing left to use: the card that comes next says so.
      if (await onTurnOn()) leave(onClose);
    } catch {
      setBusy(false);
      showToast(t("liveRouting.failed"), "error", { title: t("liveRouting.failedTitle") });
    }
  }

  return (
    <>
      <Title id={titleId} onClose={close}>{t("liveRouting.intro.title")}</Title>
      <p className="mt-2 text-base font-black text-green-700">
        {free ? t("liveRouting.intro.free", { distance: formatWholeDistance(status.freeMeters) }) : t("liveRouting.intro.freeUsed")}
      </p>
      <ul className="mt-4 grid gap-3.5 text-sm font-semibold leading-snug text-slate-700">
        <Point icon={<RouteIcon size={18} />}>{t("liveRouting.intro.see")}</Point>
        <Point icon={<FiNavigation size={18} aria-hidden="true" />}>{t("liveRouting.intro.counts")}</Point>
        <Point icon={<FiCheck size={18} aria-hidden="true" />}>{t("liveRouting.intro.normal")}</Point>
      </ul>
      <p className="mt-4 rounded-2xl bg-amber-50 px-3.5 py-3 text-sm font-semibold leading-snug text-amber-900">{t("liveRouting.intro.careful")}</p>
      <div className="mt-5 grid gap-2">
        <button type="button" onClick={turnOn} disabled={busy} aria-busy={busy} className={PRIMARY}>
          {busy ? <span className="mx-auto block h-5 w-5 animate-spin rounded-full border-[2.5px] border-white/40 border-t-white" aria-hidden="true" /> : t("liveRouting.intro.turnOn")}
        </button>
        <button type="button" onClick={close} disabled={busy} className={SECONDARY}>{t("liveRouting.intro.notNow")}</button>
      </div>
    </>
  );
}

function Point({ icon, children }) {
  return (
    <li className="flex items-start gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-green-50 text-green-700">{icon}</span>
      <span className="pt-1.5">{children}</span>
    </li>
  );
}

function Manage({ status, titleId, leave, close, onTurnOff, onAdd }) {
  const { t } = useI18n();
  const empty = !(status.metersLeft > 0);
  return (
    <>
      <Title id={titleId} onClose={close}>
        {empty ? t("liveRouting.manage.emptyTitle") : t("liveRouting.manage.title", { distance: formatWholeDistance(status.metersLeft) })}
      </Title>
      <p className="mt-2 text-sm font-semibold leading-snug text-slate-600">{empty ? t("liveRouting.manage.emptyBody") : t("liveRouting.manage.body")}</p>
      <div className="mt-5 grid gap-2">
        {status.buying ? <button type="button" onClick={onAdd} className={PRIMARY}>{t("liveRouting.manage.add")}</button> : null}
        {empty ? null : <button type="button" onClick={() => leave(onTurnOff)} className={SECONDARY}>{t("liveRouting.manage.turnOff")}</button>}
        {empty && !status.buying ? <button type="button" onClick={close} className={SECONDARY}>{t("liveRouting.manage.close")}</button> : null}
      </div>
    </>
  );
}

function AddDistance({ status, titleId, tripMeters, leave, close, onBuy, onGetCredits, onNormalRoute }) {
  const { t } = useI18n();
  const packs = livePacks(status);
  const [meters, setMeters] = useState(() => suggestedPack(status, tripMeters)?.meters || LIVE_PACK_METERS[0]);
  const [busy, setBusy] = useState(false);
  // One id for each choice: trying the same one again never takes credits twice.
  const requestsRef = useRef({});
  const chosen = packs.find((pack) => pack.meters === meters) || packs[0];
  const left = formatWholeDistance(status.metersLeft);
  const missing = chosen ? chosen.credits - status.credits : 0;

  async function use() {
    setBusy(true);
    requestsRef.current[meters] ||= crypto.randomUUID();
    try {
      await onBuy(meters, requestsRef.current[meters]);
      showToast(t("liveRouting.add.done", { distance: formatWholeDistance(meters) }), "success");
      close();
    } catch {
      setBusy(false);
      showToast(t("liveRouting.add.failed"), "error", { title: t("liveRouting.add.failedTitle") });
    }
  }

  return (
    <>
      <Title id={titleId} onClose={close}>{t("liveRouting.add.title")}</Title>
      <p className="mt-2 text-sm font-semibold leading-snug text-slate-700">
        {tripMeters > 0 ? t("liveRouting.add.trip", { trip: formatRoadDistance(tripMeters, undefined, { decimals: 0 }), left }) : t("liveRouting.add.left", { left })}
      </p>
      <p className="mt-0.5 text-sm font-semibold text-slate-600">{t("liveRouting.add.credits", { credits: status.credits })}</p>
      <div role="radiogroup" aria-labelledby={titleId} className="mt-4 grid grid-cols-3 gap-2">
        {packs.map((pack) => {
          const picked = pack.meters === meters;
          return (
            <button
              key={pack.meters}
              type="button"
              role="radio"
              aria-checked={picked}
              disabled={busy}
              onClick={() => setMeters(pack.meters)}
              className={`kt-pressable min-h-[4.5rem] rounded-2xl border-2 px-2 py-3 text-center ${picked ? "border-green-700 bg-green-50" : "border-slate-200 bg-white"}`}
            >
              <span className="block text-base font-black tabular-nums">{formatWholeDistance(pack.meters)}</span>
              <span className="mt-0.5 block text-xs font-bold text-slate-600">{t("liveRouting.add.pack", { credits: pack.credits })}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-sm font-semibold leading-snug text-slate-600">{t("liveRouting.add.note")}</p>
      {missing > 0 ? <p role="status" className="mt-3 text-sm font-black text-red-700">{t("liveRouting.add.short", { credits: missing })}</p> : null}
      <div className="mt-5 grid gap-2">
        {missing > 0 ? (
          <button type="button" onClick={() => leave(onGetCredits)} className={PRIMARY}>{t("liveRouting.add.getCredits")}</button>
        ) : (
          <button type="button" onClick={use} disabled={busy || !chosen} aria-busy={busy} className={PRIMARY}>
            {busy ? <span className="mx-auto block h-5 w-5 animate-spin rounded-full border-[2.5px] border-white/40 border-t-white" aria-hidden="true" /> : t("liveRouting.add.use", { credits: chosen?.credits })}
          </button>
        )}
        <button type="button" onClick={tripMeters > 0 ? () => leave(onNormalRoute) : close} disabled={busy} className={SECONDARY}>
          {tripMeters > 0 ? t("liveRouting.add.normalRoute") : t("liveRouting.intro.notNow")}
        </button>
      </div>
    </>
  );
}
