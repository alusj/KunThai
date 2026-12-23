import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { HiOutlineXMark } from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import { uiText as translateUi } from "../../../../i18n/index.js";
import { SPACE_ROLES } from "../../../../Backend/services/exploreService";
import {
  fetchSpaceReplyAuthor,
  managesSpace,
  subscribeManagedSpaces,
} from "../../../../Backend/services/explore/spaceReplyAuthorService";
import Avatar from "../Avatar";

// The small grey "!" on a Space's reply (chat and comments): the Space's owner
// and administrators tap it to see which teammate wrote it. Nobody else has it.
export default function SpaceReplyAuthorButton({ className = "", currentUserId = "", id, kind, spaceId, tone = "light" }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const allowed = useSyncExternalStore(subscribeManagedSpaces, () => managesSpace(spaceId));
  if (!allowed || !id) return null;

  return (
    <>
      <button
        type="button"
        // Inside a message bubble: a tap here is not a hold on the message.
        onPointerDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
        aria-label={t("spaceVoice.whoButton")}
        title={t("spaceVoice.whoButton")}
        // The mark is small; the area that takes the tap is not.
        className={`relative inline-grid h-4 w-4 flex-none place-items-center rounded-full align-middle text-[10px] font-black leading-none after:absolute after:-inset-3 after:content-[''] ${
          tone === "dark" ? "bg-white/20 text-white/80" : "bg-slate-200 text-slate-600"
        } ${className}`}
      >
        !
      </button>
      {open ? <SpaceReplyAuthorCard currentUserId={currentUserId} id={id} kind={kind} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function SpaceReplyAuthorCard({ currentUserId, id, kind, onClose }) {
  const { t, locale } = useI18n();
  const [state, setState] = useState({ status: "loading", author: null });

  const load = useCallback(async () => {
    setState({ status: "loading", author: null });
    try {
      const author = await fetchSpaceReplyAuthor(kind, id);
      setState({ status: author ? "ready" : "failed", author });
    } catch {
      setState({ status: "failed", author: null });
    }
  }, [id, kind]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const { author, status } = state;
  const mine = Boolean(author?.userId && author.userId === currentUserId);
  const role = SPACE_ROLES.find((item) => item.id === author?.role)?.label || author?.role || "";
  const sentAt = author?.sentAt
    ? new Date(author.sentAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })
    : "";

  return createPortal(
    // Taps in the card must not reach the message or comment it was opened from.
    <div
      className="fixed inset-0 z-[1450] grid place-items-center p-5"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
    >
      <button type="button" className="absolute inset-0 cursor-default bg-slate-950/40" onClick={onClose} aria-label={t("spaceVoice.close")} tabIndex={-1} />
      <section role="dialog" aria-modal="true" aria-label={t("spaceVoice.whoTitle")} className="kt-toast-expand-in relative w-full max-w-xs rounded-[26px] bg-white p-4 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-black text-slate-950">{t("spaceVoice.whoTitle")}</h3>
          <button type="button" onClick={onClose} aria-label={t("spaceVoice.close")} className="kt-pressable grid h-9 w-9 flex-none place-items-center rounded-full bg-slate-100 text-lg text-slate-700">
            <HiOutlineXMark />
          </button>
        </div>

        <div className="mt-3 flex min-h-[64px] items-center gap-3" aria-live="polite">
          {status === "loading" ? (
            <>
              <span className="h-14 w-14 flex-none animate-pulse rounded-full bg-slate-200" />
              <span className="min-w-0 flex-1 space-y-2">
                <span className="block h-3 w-28 animate-pulse rounded-full bg-slate-200" />
                <span className="block h-3 w-20 animate-pulse rounded-full bg-slate-100" />
              </span>
            </>
          ) : null}
          {status === "failed" ? (
            <div>
              <p className="text-sm font-semibold text-slate-600">{t("spaceVoice.whoFailed")}</p>
              <button type="button" onClick={load} className="kt-pressable mt-2 h-9 rounded-full bg-slate-100 px-3 text-xs font-black text-slate-800">
                {t("spaceVoice.whoRetry")}
              </button>
            </div>
          ) : null}
          {status === "ready" ? (
            <>
              <Avatar name={author.name} src={author.avatarUrl} size="lg" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-black text-slate-950">
                  {author.name || (author.username ? `@${author.username}` : translateUi("Profile"))}
                  {mine ? <span className="font-bold text-slate-500"> ({t("spaceVoice.whoYou")})</span> : null}
                </p>
                <p className="truncate text-sm font-bold text-sky-700">{role ? translateUi(role) : t("spaceVoice.whoFormer")}</p>
                {sentAt ? <p className="mt-0.5 text-xs font-semibold text-slate-500">{t("spaceVoice.whoSent", { time: sentAt })}</p> : null}
              </div>
            </>
          ) : null}
        </div>
        <p className="mt-3 text-xs font-semibold leading-5 text-slate-500">{t("spaceVoice.whoPrivate")}</p>
      </section>
    </div>,
    document.body,
  );
}
