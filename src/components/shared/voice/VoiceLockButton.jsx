import { useSyncExternalStore } from "react";
import { HiLockClosed, HiOutlineLockOpen } from "react-icons/hi2";

import { useI18n } from "../../../i18n";
import { haptics } from "../../../Backend/services/feedbackService";
import { postVoiceSnapshot, subscribePostVoice, togglePostVoiceLock, voicePostOf } from "./postVoicePlayer";

// The padlock next to Share: closed, the voice post keeps playing while the
// person scrolls or uses the rest of KunThai.
export default function VoiceLockButton({ post }) {
  const { t } = useI18n();
  const locked = useSyncExternalStore(subscribePostVoice, () => postVoiceSnapshot(String(post.id)).locked);
  const label = t(locked ? "spaceVoice.unlock" : "spaceVoice.lock");
  return (
    <button
      type="button"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        haptics.light("explore");
        togglePostVoiceLock(voicePostOf(post));
      }}
      onPointerDown={(event) => event.stopPropagation()}
      aria-pressed={locked}
      aria-label={label}
      title={label}
      className={`kt-pressable grid h-12 w-10 touch-manipulation place-items-center rounded-2xl text-lg ${
        locked ? "bg-sky-50 text-sky-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"
      }`}
    >
      {locked ? <HiLockClosed /> : <HiOutlineLockOpen />}
    </button>
  );
}
