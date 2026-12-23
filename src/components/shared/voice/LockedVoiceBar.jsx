import { useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Pause, Play, X } from "lucide-react";

import { useI18n } from "../../../i18n";
import { openSharedExplorePost } from "../../../Backend/services/ai/aiEntityNavigation";
import Avatar from "../../Explore/shared/Avatar";
import { formatVoiceTime } from "./voiceNoteModel";
import { closeLockedVoice, lockedVoiceSnapshot, stopPostVoice, subscribePostVoice, toggleLockedVoice } from "./postVoicePlayer";

// The small player bar while a voice post is kept playing with its padlock:
// on every screen, above the bottom tabs, with pause and close. A tap on the
// name goes back to the post.
export default function LockedVoiceBar() {
  const { t } = useI18n();
  const voice = useSyncExternalStore(subscribePostVoice, lockedVoiceSnapshot);

  // Signed out: nothing keeps playing.
  useEffect(() => () => stopPostVoice(), []);

  if (!voice.locked || typeof document === "undefined") return null;

  const name = voice.post?.name || "";
  const progress = voice.duration ? Math.min(1, voice.current / voice.duration) : 0;

  return createPortal(
    <div
      className="pointer-events-none fixed left-3 z-[1195] flex max-w-[min(17rem,calc(100vw-6rem))]"
      style={{ bottom: "calc(max(0.75rem, var(--kt-safe-area-bottom, 0px)) + 5.25rem)" }}
    >
      <section
        aria-label={name ? t("spaceVoice.voicePostBy", { name }) : t("spaceVoice.voicePost")}
        className="kt-toast-expand-in pointer-events-auto relative flex min-w-0 items-center gap-1 overflow-hidden rounded-full border border-slate-200 bg-white p-1.5 shadow-xl"
      >
        <button
          type="button"
          onClick={() => openSharedExplorePost({ postId: voice.postId, tab: "UrFeed" })}
          className="kt-pressable flex min-w-0 items-center gap-2 rounded-full text-left"
        >
          <Avatar name={name} src={voice.post?.avatarUrl} size="sm" />
          <span className="min-w-0">
            <span className="block truncate text-xs font-black text-slate-950">{name || t("spaceVoice.voicePost")}</span>
            <span dir="ltr" className="block text-[11px] font-bold tabular-nums text-slate-500 rtl:text-right">
              {formatVoiceTime(voice.current)} / {formatVoiceTime(voice.duration)}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={toggleLockedVoice}
          aria-label={voice.playing ? t("voiceNotes.pause") : t("voiceNotes.play")}
          className="kt-pressable ms-1 grid h-10 w-10 flex-none place-items-center rounded-full bg-slate-950 text-white"
        >
          {voice.playing ? <Pause size={16} fill="currentColor" aria-hidden="true" /> : <Play size={16} fill="currentColor" className="translate-x-[1px]" aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={closeLockedVoice}
          aria-label={t("spaceVoice.closePlayer")}
          className="kt-pressable grid h-10 w-10 flex-none place-items-center rounded-full text-slate-600 hover:bg-slate-100"
        >
          <X size={18} aria-hidden="true" />
        </button>
        <span className="pointer-events-none absolute inset-x-5 bottom-0 h-0.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
          <span className="block h-full bg-sky-600" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      </section>
    </div>,
    document.body,
  );
}
