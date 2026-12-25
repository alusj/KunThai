import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";

import supabase from "../../../../Backend/lib/supabaseClient";
import { savedSessionUserId } from "../../../../Backend/services/notificationListCache";
import { lazyWithRetry } from "../../../../Backend/utils/lazyWithRetry";
import { useI18n } from "../../../../i18n";
import { BADGE_COLORS, PROFESSIONAL_SECTORS, assuranceKey, badgeLabelKey, localCountryName } from "../../../../Backend/services/explore/verifiedIdentityModel";
import BadgeRemovalStatus from "./BadgeRemovalStatus";
import IdentityEmblem from "./IdentityEmblem";

const BadgeRemovalForm = lazyWithRetry(() => import("./BadgeRemovalForm"));

// One badge shape for every category; colour tells them apart, and the
// accessible label names the category so colour is never the only cue.
// Colours are inline so the dark-mode remapping of Tailwind classes leaves
// them alone. Tapping opens a small card with the public facts; on the
// person's own badge it is also where they ask for it to be removed.

const LOBES = Array.from({ length: 12 }, (_, index) => {
  const angle = (index / 12) * Math.PI * 2;
  return { cx: 12 + Math.cos(angle) * 8.6, cy: 12 + Math.sin(angle) * 8.6 };
});

export function VerificationBadgeIcon({ category, size = 14, title = "" }) {
  const color = BADGE_COLORS[category] || BADGE_COLORS.standard;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
      className="flex-none"
      style={{ display: "inline-block", verticalAlign: "middle" }}
    >
      <g fill={color}>
        <circle cx="12" cy="12" r="9" />
        {LOBES.map((lobe) => (
          <circle key={`${lobe.cx}-${lobe.cy}`} cx={lobe.cx} cy={lobe.cy} r="2.7" />
        ))}
      </g>
      <path d="M7.6 12.4l3 3 5.9-6.3" fill="none" stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const EXPLANATIONS = { government: "explainGovernment", business: "explainBusiness", private: "explainPrivate", ngo: "explainNgo" };
const CARD_WIDTH = 300;
const GAP = 8;

function formatDate(value, locale) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleDateString(locale || undefined, { day: "numeric", month: "short", year: "numeric" });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function Fact({ label, value }) {
  if (!value) return null;
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-slate-100 py-1.5 first:border-t-0">
      <span className="flex-none text-[11px] font-medium text-slate-500">{label}</span>
      <span className="min-w-0 text-right text-[12px] font-semibold leading-4 text-slate-900">{value}</span>
    </div>
  );
}

export default function VerificationBadge({ category, userId = "", size = 14, interactive = true, className = "" }) {
  const { t, locale } = useI18n();
  const buttonRef = useRef(null);
  const cardRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const [card, setCard] = useState(null);
  const [state, setState] = useState("idle");
  // null until they ask for it, then { open, credentialId }.
  const [removal, setRemoval] = useState(null);

  const close = useCallback(() => setOpen(false), []);
  const label = t(badgeLabelKey(category) || "exploreVerification.standard");

  const measure = useCallback(() => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(CARD_WIDTH, window.innerWidth - 24);
    const left = Math.min(Math.max(12, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - 12);
    const height = cardRef.current?.offsetHeight || 240;
    const below = rect.bottom + GAP + height <= window.innerHeight - 12 || rect.top - GAP - height < 12;
    // With no room on either side it covers the badge rather than run off the screen.
    const lowest = Math.max(12, window.innerHeight - 12 - height);
    setPlace({ left, width, top: below ? Math.min(rect.bottom + GAP, lowest) : rect.top - GAP - height, below });
  }, []);

  useLayoutEffect(() => {
    if (open) measure();
  }, [open, measure, card, state]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => {
      if (cardRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return;
      close();
    };
    const onKey = (event) => {
      if (event.key === "Escape") close();
    };
    const onScroll = (event) => {
      if (!cardRef.current?.contains(event.target)) close();
    };
    // The card grows when the owner's part of it arrives.
    const observer = typeof ResizeObserver === "undefined" || !cardRef.current ? null : new ResizeObserver(measure);
    observer?.observe(cardRef.current);
    document.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      observer?.disconnect();
      document.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, close, measure]);

  useEffect(() => {
    if (!open || !userId) return undefined;
    let active = true;
    setState("loading");
    supabase
      .rpc("explore_verification_badge_card", { p_user_id: userId })
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data?.verified) {
          setState("error");
          return;
        }
        setCard(data);
        setState("ready");
      })
      .catch(() => active && setState("error"));
    return () => {
      active = false;
    };
  }, [open, userId]);

  if (!BADGE_COLORS[category]) return null;

  if (!interactive) {
    return (
      <span className={`inline-flex flex-none ${className}`}>
        <VerificationBadgeIcon category={category} size={size} title={label} />
      </span>
    );
  }

  function toggle(event) {
    // The badge sits inside headers that open a profile on tap.
    event.preventDefault();
    event.stopPropagation();
    setOpen((current) => !current);
  }

  const shownCategory = card?.category || category;
  const professional = PROFESSIONAL_SECTORS.includes(shownCategory);
  // "KunThai checked that …", with the full title and workplace.
  const explanation = professional && card?.officialPosition && card?.officialInstitution
    ? t(`verificationSectors.${EXPLANATIONS[shownCategory]}`, { position: card.officialPosition, institution: card.officialInstitution })
    : "";
  const assurance = card ? t(assuranceKey(card.assuranceLevel) || "exploreVerification.assuranceA1") : "";

  return (
    <>
      {/* A span, not a button: the badge often sits inside a header button. */}
      <span
        ref={buttonRef}
        role="button"
        tabIndex={0}
        onClick={toggle}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") toggle(event);
        }}
        onPointerDown={(event) => event.stopPropagation()}
        aria-label={label}
        aria-expanded={open}
        data-verification-badge={category}
        className={`kt-pressable inline-flex flex-none cursor-pointer items-center justify-center rounded-full align-middle ${className}`}
        style={{ width: size + 4, height: size + 4, margin: -2 }}
      >
        <VerificationBadgeIcon category={category} size={size} />
      </span>
      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              {open ? (
                <motion.div
                  ref={cardRef}
                  key="verification-card"
                  role="dialog"
                  aria-label={label}
                  data-verification-card={shownCategory}
                  onClick={(event) => event.stopPropagation()}
                  className="fixed z-[2147483100] max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white text-left shadow-2xl shadow-slate-950/20"
                  style={{ left: place?.left ?? 12, top: place?.top ?? 12, width: place?.width ?? CARD_WIDTH, visibility: place ? "visible" : "hidden" }}
                  initial={{ opacity: 0, y: place?.below === false ? 6 : -6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.12 } }}
                  transition={{ type: "spring", stiffness: 420, damping: 32 }}
                >
                  <div className="h-1" style={{ background: BADGE_COLORS[shownCategory] || BADGE_COLORS.standard }} />
                  <div className="p-4">
                    <div className="flex items-start gap-3">
                      <VerificationBadgeIcon category={shownCategory} size={28} />
                      <div className="min-w-0 flex-1">
                        <p className="text-[14px] font-semibold leading-5 text-slate-950">
                          {professional ? t("exploreVerification.cardProfessionalTitle") : t("exploreVerification.cardStandardTitle")}
                        </p>
                        <p className="text-[11px] font-medium leading-4 text-slate-500">{t(badgeLabelKey(shownCategory))}</p>
                      </div>
                      <button
                        type="button"
                        onClick={close}
                        aria-label={t("exploreVerification.close")}
                        className="kt-pressable -mr-1 -mt-1 grid h-8 w-8 flex-none place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X size={16} />
                      </button>
                    </div>

                    {state === "loading" ? (
                      <p className="mt-3 text-[12px] font-medium text-slate-500">{t("exploreVerification.loading")}</p>
                    ) : null}
                    {state === "error" ? (
                      <p className="mt-3 text-[12px] font-medium text-slate-500">{t("exploreVerification.unavailable")}</p>
                    ) : null}
                    {state === "ready" && card ? (
                      <>
                        {explanation ? (
                          <div className="mt-3 flex items-start gap-3" data-verification-explanation>
                            <IdentityEmblem identity={{ category: shownCategory, countryIso: card.countryIso, emblemPath: card.emblemPath }} size={52} institution={card.officialInstitution} className="mt-0.5" />
                            <p className="min-w-0 break-words text-[13px] font-semibold leading-5 text-slate-900">{explanation}</p>
                          </div>
                        ) : null}
                        <p className={explanation ? "mt-2 text-[12px] font-medium leading-[18px] text-slate-600" : "mt-3 text-[13px] font-medium leading-5 text-slate-700"}>{assurance}</p>
                        <div className="mt-2">
                          {professional ? (
                            <>
                              <Fact label={t("exploreVerification.profession")} value={card.profession} />
                              <Fact label={t("exploreVerification.country")} value={localCountryName(card.countryIso, locale)} />
                            </>
                          ) : null}
                          <Fact label={t("exploreVerification.status")} value={t("exploreVerification.statusActive")} />
                          <Fact label={t("exploreVerification.verifiedSince")} value={formatDate(card.verifiedSince, locale)} />
                          {professional ? (
                            <Fact label={t("exploreVerification.lastReviewed")} value={formatDate(card.lastReviewedAt, locale)} />
                          ) : null}
                          <Fact label={t("exploreVerification.kunthaiId")} value={card.publicUserId} />
                        </div>
                        <p className="mt-3 text-[11px] font-medium leading-4 text-slate-400">{t("exploreVerification.disclaimer")}</p>
                        {userId === savedSessionUserId() ? (
                          <BadgeRemovalStatus
                            category={shownCategory}
                            className="mt-3"
                            onAsk={(credentialId) => {
                              close();
                              setRemoval({ open: true, credentialId });
                            }}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
      {removal ? (
        <Suspense fallback={null}>
          <BadgeRemovalForm open={removal.open} category={shownCategory} credentialId={removal.credentialId} onClose={() => setRemoval((current) => ({ ...current, open: false }))} />
        </Suspense>
      ) : null}
    </>
  );
}
