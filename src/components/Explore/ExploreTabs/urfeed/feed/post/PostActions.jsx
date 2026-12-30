import { createElement } from "react";
import {
  HiOutlineChatBubbleOvalLeft,
  HiOutlineShare,
} from "react-icons/hi2";

import { useI18n } from "../../../../../../i18n";
import RollingCount from "../../../../../shared/RollingCount";
import { LikeGlyph } from "../../../../shared/LikeMotion";
import TopReactions from "../../../../shared/reactions/TopReactions";
import { useReactionHold } from "../../../../shared/reactions/useReactionHold";
import { reactionInfo, useMyReaction } from "../../../../../../Backend/services/explore/reactions";
import VoiceLockButton from "../../../../../shared/voice/VoiceLockButton";
import { voicePostCanLock } from "../../../../../shared/voice/postVoicePlayer";
import { postInteractionRules } from "../../../../../../Backend/services/explore/postControls";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../../i18n/index.js";

function ActionButton({ active, bind, glyph, icon, label, meta, onClick }) {
  useUiLocale();
  function handleClick(event) {
    event.preventDefault();
    event.stopPropagation();
    onClick?.(event);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      onPointerDown={(event) => event.stopPropagation()}
      {...bind}
      className={`kt-pressable flex h-12 min-w-0 flex-1 touch-manipulation items-center justify-center gap-1.5 rounded-2xl px-1 text-[13px] font-black sm:text-sm ${
        active ? "bg-sky-50 text-sky-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"
      }`}
    >
      {glyph ? <span className="flex text-lg" data-reaction-anchor="">{glyph}</span> : createElement(icon, { className: "text-lg" })}
      <span className="truncate">{translateUi(label)}</span>
      {meta !== undefined ? <RollingCount value={meta} className={`text-[11px] ${active ? "text-sky-600" : "text-slate-400"}`} /> : null}
    </button>
  );
}

export default function PostActions({ post, liked, isOwner = false, onLike, onComment, onShare, voiceShown = false }) {
  const { t } = useI18n();
  const reaction = useMyReaction(post.id, liked);
  const hold = useReactionHold({ current: reaction, onPick: onLike });
  // Advanced Post Controls: likes off removes the button; hidden counts show
  // only to the owner. The database enforces both.
  const rules = postInteractionRules(post, { isOwner, followsAuthor: true });
  const voiceLock = voiceShown && voicePostCanLock(post);
  // With the padlock, each button takes the room its words need.
  const columns = rules.canLike
    ? voiceLock ? "grid-cols-[auto_1fr_auto_auto] sm:grid-cols-[1fr_1fr_1fr_auto]" : "grid-cols-3"
    : voiceLock ? "grid-cols-[1fr_auto_auto] sm:grid-cols-[1fr_1fr_auto]" : "grid-cols-2";
  return (
    <div className={`relative grid select-none [-webkit-touch-callout:none] ${columns} ${voiceLock ? "gap-0.5 sm:gap-1" : "gap-1"} border-t border-slate-100 px-2 py-2`}>
      {rules.canLike && rules.showLikeCount ? <TopReactions counts={post.reactions} /> : null}
      {rules.canLike ? (
        <ActionButton
          active={liked}
          bind={hold.bind}
          glyph={<LikeGlyph liked={liked} reaction={reaction} />}
          label={t(reactionInfo(reaction).label)}
          meta={rules.showLikeCount ? post.likes_count ?? 0 : undefined}
          onClick={() => onLike?.()}
        />
      ) : null}
      {hold.fan}
      <ActionButton icon={HiOutlineChatBubbleOvalLeft} label={t("post.comments")} meta={rules.showCommentCount ? post.comments_count ?? 0 : undefined} onClick={onComment} />
      <ActionButton icon={HiOutlineShare} label={t("post.share")} onClick={onShare} />
      {voiceLock ? <VoiceLockButton post={post} /> : null}
    </div>
  );
}
