import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useI18n } from "../../../i18n";
import VoiceNotePlayer, { VoiceNoteFace, VoiceSpeedButton } from "./VoiceNotePlayer";
import { voiceWaveform } from "./voiceNoteModel";
import {
  postVoiceRate,
  postVoiceSnapshot,
  postVoiceUnplayable,
  seekPostVoice,
  setPostVoiceRate,
  subscribePostVoice,
  togglePostVoice,
  voicePostOf,
  watchVoicePost,
} from "./postVoicePlayer";

// The voice card of a post: it starts by itself when it is properly on screen
// (Settings > Video > autoplay) and stops when it is scrolled away, unless its
// padlock is on. See postVoicePlayer.js.
export default function PostVoiceNote({ autoplay = false, post, preload = "metadata" }) {
  const { t } = useI18n();
  const cardRef = useRef(null);
  const { id, src, seconds, name, avatarUrl } = voicePostOf(post);
  const voicePost = useMemo(() => ({ id, src, seconds, name, avatarUrl }), [avatarUrl, id, name, seconds, src]);
  const voice = useSyncExternalStore(subscribePostVoice, () => postVoiceSnapshot(id));
  const [rate, setRate] = useState(() => postVoiceRate(id));
  const [seekedTo, setSeekedTo] = useState(0);
  const bars = useMemo(() => voiceWaveform(id, 30), [id]);
  // Old recordings some phones cannot play this way keep their own player.
  const ownPlayer = postVoiceUnplayable(id, src);

  useEffect(() => {
    if (ownPlayer) return undefined;
    return watchVoicePost(cardRef.current, voicePost, { autoplay });
  }, [autoplay, ownPlayer, voicePost]);

  function changeRate(next) {
    setRate(next);
    setPostVoiceRate(id, next);
  }

  return (
    <div ref={cardRef} className="rounded-[20px] border border-slate-200 bg-slate-50 p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-900">{t("post.voiceNote")}</p>
        <VoiceSpeedButton rate={rate} onChange={changeRate} />
      </div>
      {ownPlayer ? (
        <VoiceNotePlayer src={src} seed={id} durationHint={seconds} preload={preload} rate={rate} fluid />
      ) : (
        <VoiceNoteFace
          bars={bars}
          busy={!src}
          current={voice.postId ? voice.current : seekedTo}
          duration={voice.duration || seconds}
          fluid
          onSeek={(target) => { if (!seekPostVoice(voicePost, target)) setSeekedTo(target); }}
          onToggle={(event) => {
            event?.stopPropagation();
            setSeekedTo(0);
            togglePostVoice(voicePost);
          }}
          playing={voice.playing}
        />
      )}
    </div>
  );
}
