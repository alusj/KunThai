import { useState } from "react";
import {
  HiOutlineChatBubbleOvalLeft,
  HiOutlineShare,
} from "react-icons/hi2";

import { useI18n } from "../../../../../../i18n";
import RollingCount from "../../../../../shared/RollingCount";
import { LikeGlyph } from "../../../../shared/LikeMotion";
import ReactionPeople from "../../../../shared/reactions/ReactionPeople";
import TopReactions from "../../../../shared/reactions/TopReactions";
import { useReactionHold } from "../../../../shared/reactions/useReactionHold";
import { shownReactions } from "../../../../../../Backend/services/explore/postCounts";
import { reactionInfo, useMyReaction } from "../../../../../../Backend/services/explore/reactions";
import VoiceLockButton from "../../../../../shared/voice/VoiceLockButton";
import { voicePostCanLock } from "../../../../../shared/voice/postVoicePlayer";
import { postInteractionRules } from "../../../../../../Backend/services/explore/postControls";

const BUTTON = "kt-pressable flex h-12 min-w-11 touch-manipulation items-center rounded-2xl text-[13px] font-extrabold tabular-nums";
const QUIET = "justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-950";

function press(onClick) {
  return {
    type: "button",
    onClick(event) {
      event.preventDefault();
      event.stopPropagation();
      onClick?.(event);
    },
    onPointerDown: (event) => event.stopPropagation(),
  };
}

// A picture and its number; the words are for screen readers only.
export default function PostActions({ post, currentUserId = "", liked, isOwner = false, onLike, onComment, onShare, onViewProfile, voiceShown = false }) {
  const { t } = useI18n();
  const [peopleOpen, setPeopleOpen] = useState(false);
  const reaction = useMyReaction(post.id, liked);
  const hold = useReactionHold({ current: reaction, onPick: onLike });
  // Advanced Post Controls: likes off removes the button; hidden counts show
  // only to the owner. The database enforces both.
  const rules = postInteractionRules(post, { isOwner, followsAuthor: true });
  const voiceLock = voiceShown && voicePostCanLock(post);
  const { total, counts } = shownReactions(post, reaction);
  const comments = post.comments_count ?? 0;
  const columns = rules.canLike
    ? voiceLock ? "grid-cols-[1fr_1fr_1fr_auto]" : "grid-cols-3"
    : voiceLock ? "grid-cols-[1fr_1fr_auto]" : "grid-cols-2";
  return (
    <div className={`relative grid select-none [-webkit-touch-callout:none] ${columns} gap-1 border-t border-slate-100 px-2 py-2`}>
      {rules.canLike && rules.showLikeCount ? <TopReactions counts={counts} mine={reaction} onOpen={() => setPeopleOpen(true)} /> : null}
      {rules.canLike ? (
        <div className={`flex min-w-0 items-center justify-center rounded-2xl ${liked ? "bg-sky-50 text-sky-700" : "text-slate-600"}`}>
          <button
            {...press(() => onLike?.())}
            {...hold.bind}
            className={`${BUTTON} ${rules.showLikeCount ? "flex-1 justify-end ps-3 pe-1" : "w-full justify-center"}`}
            aria-pressed={liked}
            aria-label={t(reactionInfo(reaction).label)}
          >
            <span className="flex text-[22px]" data-reaction-anchor=""><LikeGlyph liked={liked} reaction={reaction} /></span>
          </button>
          {rules.showLikeCount ? (
            <button
              {...press(total ? () => setPeopleOpen(true) : () => onLike?.())}
              className={`${BUTTON} flex-1 justify-start pe-3 ps-1`}
              aria-label={total ? `${t("reactions.seeWho")}: ${total}` : t("post.like")}
            >
              <RollingCount value={total} />
            </button>
          ) : null}
        </div>
      ) : null}
      {hold.fan}
      <button {...press(onComment)} className={`${BUTTON} ${QUIET} gap-2`} aria-label={rules.showCommentCount ? `${t("post.comments")}: ${comments}` : t("post.comments")}>
        <HiOutlineChatBubbleOvalLeft className="text-[22px]" />
        {rules.showCommentCount ? <RollingCount value={comments} /> : null}
      </button>
      <button {...press(onShare)} className={`${BUTTON} ${QUIET}`} aria-label={t("post.share")}>
        <HiOutlineShare className="text-[21px]" />
      </button>
      {voiceLock ? <VoiceLockButton post={post} /> : null}
      {peopleOpen ? (
        <ReactionPeople
          postId={post.id}
          counts={counts}
          total={total}
          mine={reaction}
          currentUserId={currentUserId}
          onClose={() => setPeopleOpen(false)}
          onViewProfile={onViewProfile}
        />
      ) : null}
    </div>
  );
}
