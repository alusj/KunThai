import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import supabase from "../../../../Backend/lib/supabaseClient";
import { requestExploreScreen } from "../../../../Backend/services/notificationBannerService";
import { invalidateIdentities } from "../../../../Backend/services/explore/verifiedIdentityService";
import { CELEBRATION_EVENT, CELEBRATION_TYPES, celebrationFirstName, verificationMomentKind } from "../../../../Backend/services/explore/verificationCelebration";
import { respondToVerificationInvitation } from "../../../../Backend/services/explore/exploreVerificationService";
import { useI18n } from "../../../../i18n";
import { rememberInvitation } from "../../../../Backend/services/explore/invitationSeen";
import InvitationDrop from "./InvitationDrop";
import { VerificationBadgeIcon } from "./VerificationBadge";

// Once-only verification cards on Explore:
// - the congratulations card after KunThai verifies an account directly (the
//   badge is already live: the card is a moment, never a step to accept);
// - the invitation to apply, which has no card: it drops out of the
//   notification button and leads to their profile, where they answer it
//   (ProfileVerificationButton plays it there when the profile is open).
// A card waits until Explore is on screen and the app is visible, then marks
// its notification as shown so it never appears again; the Notification
// Centre keeps the entry. Invitations respect "floating notifications off".

function markShown(id, extra = {}) {
  const now = new Date().toISOString();
  return supabase.from("platform_notifications").update({ displayed_at: now, seen_at: now, ...extra }).eq("id", id).then(() => {}, () => {});
}

// The row of the notification button, opening away from it; the top corner
// when the button is not on screen.
function dropPlace() {
  const rect = document.querySelector(".kt-explore-bell")?.getBoundingClientRect();
  const width = Math.min(320, window.innerWidth - 24);
  if (!rect || !rect.width || rect.bottom <= 0) return { top: "calc(var(--kt-safe-area-top) + 0.75rem)", insetInlineEnd: "0.75rem", width };
  const top = rect.top + (rect.height - 40) / 2;
  return document.documentElement.dir === "rtl"
    ? { top, left: Math.max(12, rect.left + (rect.width - 40) / 2), width }
    : { top, right: Math.max(12, window.innerWidth - rect.right + (rect.width - 40) / 2), width };
}

export default function VerificationCelebrationHost({ userId, currentPage }) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const [pending, setPending] = useState(null);
  const [card, setCard] = useState(null);
  const [drop, setDrop] = useState(null); // { category, style }
  const shownRef = useRef(new Set());
  const dialogRef = useRef(null);

  const floatingOffRef = useRef(false);

  // A card that arrived while the person was away; a congratulations card
  // comes before an invitation.
  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    supabase
      .from("user_notification_preferences")
      .select("floating_enabled")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => { floatingOffRef.current = data?.floating_enabled === false; }, () => {});
    supabase
      .from("platform_notifications")
      .select("id, user_id, notification_type, body, action_data, displayed_at, created_at")
      .eq("user_id", userId)
      .in("notification_type", CELEBRATION_TYPES)
      .is("displayed_at", null)
      .order("created_at", { ascending: false })
      .limit(5)
      .then(({ data }) => {
        const rows = data || [];
        const row = rows.find((item) => verificationMomentKind(item) === "celebration")
          || rows.find((item) => verificationMomentKind(item) === "invitation");
        if (active && row) setPending(row);
      }, () => {});
    return () => { active = false; };
  }, [userId]);

  // One that arrives now (NotificationBannerHost hands it over).
  useEffect(() => {
    function onCelebrate(event) {
      const row = event.detail;
      if (row?.user_id !== userId || !verificationMomentKind(row)) return;
      setPending((current) => (verificationMomentKind(current) === "celebration" && verificationMomentKind(row) !== "celebration" ? current : row));
    }
    window.addEventListener(CELEBRATION_EVENT, onCelebrate);
    return () => window.removeEventListener(CELEBRATION_EVENT, onCelebrate);
  }, [userId]);

  // Show at a calm moment: Explore on screen, app visible, after a pause.
  useEffect(() => {
    if (!pending || card || currentPage !== "explore" || shownRef.current.has(pending.id)) return undefined;
    let timer = null;
    function schedule() {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      timer = setTimeout(async () => {
        const row = pending;
        if (verificationMomentKind(row) === "invitation" && document.querySelector(".kt-explore-screen-panel")) {
          // Another screen covers Explore. On their own profile the header
          // plays it; anywhere else it waits for the notification button.
          if (!document.querySelector("[data-own-profile-header]")) { schedule(); return; }
          shownRef.current.add(row.id);
          setPending(null);
          markShown(row.id);
          return;
        }
        shownRef.current.add(row.id);
        setPending(null);
        if (verificationMomentKind(row) === "invitation") {
          if (floatingOffRef.current) return;
          // Recheck: the invitation may have been answered or cancelled since.
          const result = await respondToVerificationInvitation(row.action_data.invitationId, "presented").catch(() => null);
          markShown(row.id);
          if (result?.status !== "active") return;
          setDrop({
            id: row.action_data.invitationId,
            category: row.action_data.kind === "professional" ? row.action_data.suggestedSector || "business" : "standard",
            style: dropPlace(),
          });
          return;
        } else {
          invalidateIdentities([userId]);
          markShown(row.id);
        }
        setCard(row);
      }, 1200);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [card, currentPage, pending, userId]);

  useEffect(() => {
    if (!card) return undefined;
    dialogRef.current?.focus({ preventScroll: true });
    function onKey(event) { if (event.key === "Escape") setCard(null); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card]);

  const openTarget = useCallback(() => {
    if (!card) return;
    markShown(card.id, { status: "read", read_at: new Date().toISOString(), actioned_at: new Date().toISOString() });
    setCard(null);
    requestExploreScreen("Profile");
  }, [card]);

  if (typeof document === "undefined") return null;
  const name = card ? celebrationFirstName(card.body, card.action_data || {}) : "";

  if (drop) {
    return createPortal(
      <div className="fixed z-[1400] h-10" style={drop.style}>
        <InvitationDrop
          category={drop.category}
          onDone={() => setDrop(null)}
          onOpen={() => {
            // Seen here already: the profile goes straight to the buttons.
            rememberInvitation(drop.id, { played: true });
            setDrop(null);
            requestExploreScreen("Profile");
          }}
        />
      </div>,
      document.body,
    );
  }

  return createPortal(
    <AnimatePresence>
      {card ? (
        <motion.div
          key={card.id}
          className="fixed inset-0 z-[1400] flex items-end justify-center bg-slate-950/40 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-10 backdrop-blur-[2px] sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={(event) => { if (event.target === event.currentTarget) setCard(null); }}
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-labelledby="kt-celebration-title"
            data-verification-celebration
            ref={dialogRef}
            tabIndex={-1}
            className="relative w-full max-w-[380px] overflow-hidden rounded-[28px] bg-white outline-none px-6 pb-6 pt-8 text-center shadow-[0_30px_80px_rgba(15,23,42,0.30)] dark:bg-slate-900"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 40, scale: 0.96 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 260, damping: 26 }}
          >
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-sky-100/80 to-transparent dark:from-sky-500/15" />
            <div className="relative mx-auto grid h-24 w-24 place-items-center">
              {reduceMotion ? null : [0, 1].map((ring) => (
                <motion.span
                  key={ring}
                  aria-hidden="true"
                  className="absolute inset-2 rounded-full border-2 border-sky-400/60"
                  initial={{ scale: 0.7, opacity: 0 }}
                  animate={{ scale: [0.7, 1.35], opacity: [0.7, 0] }}
                  transition={{ duration: 1.4, delay: 0.45 + ring * 0.5, ease: "easeOut" }}
                />
              ))}
              <motion.span
                className="relative grid h-[76px] w-[76px] place-items-center rounded-full bg-white shadow-[0_10px_30px_rgba(29,155,240,0.35)] dark:bg-slate-800"
                initial={reduceMotion ? false : { scale: 0.4, rotate: -25, opacity: 0 }}
                animate={{ scale: 1, rotate: 0, opacity: 1 }}
                transition={{ type: "spring", stiffness: 220, damping: 14, delay: 0.15 }}
              >
                <VerificationBadgeIcon category="standard" size={56} title={t("exploreVerification.standard")} />
              </motion.span>
            </div>
            <p className="relative mt-4 text-[12px] font-black uppercase tracking-[0.16em] text-sky-700 dark:text-sky-300">{t("exploreVerification.celebrateEyebrow")}</p>
            <h2 id="kt-celebration-title" className="relative mt-1 text-[22px] font-black leading-7 text-slate-950 dark:text-white">{t("exploreVerification.celebrateTitle")}</h2>
            <p className="relative mt-4 text-[15px] font-semibold text-slate-800 dark:text-slate-100">
              {name ? t("exploreVerification.celebrateHello", { name }) : t("exploreVerification.celebrateHelloNoName")}
            </p>
            <p className="relative mt-1 text-[14px] font-medium leading-6 text-slate-600 dark:text-slate-300">{t("exploreVerification.celebrateBody")}</p>
            <p className="relative mt-3 text-[13px] font-medium text-slate-500 dark:text-slate-400">{t("exploreVerification.celebrateThanks")}</p>
            <div className="relative mt-6 flex flex-col gap-2">
              <button type="button" onClick={openTarget} className="kt-pressable h-12 rounded-2xl bg-[#2583EF] text-[15px] font-black text-white shadow-[0_8px_20px_rgba(37,131,239,0.35)] outline-none focus-visible:ring-2 focus-visible:ring-sky-300">
                {t("exploreVerification.celebrateViewProfile")}
              </button>
              <button type="button" onClick={() => setCard(null)} className="kt-pressable h-11 rounded-2xl text-[14px] font-bold text-slate-600 dark:text-slate-300">
                {t("exploreVerification.celebrateContinue")}
              </button>
            </div>
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
