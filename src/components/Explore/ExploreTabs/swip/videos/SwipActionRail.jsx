import { useEffect, useState } from "react";
import {
  HiOutlineBookmark,
  HiOutlineChatBubbleOvalLeft,
  HiOutlineArrowsPointingOut,
  HiOutlineArrowsPointingIn,
} from "react-icons/hi2";
import { t as i18nText } from "../../../../../i18n/index";
import RollingCount from "../../../../shared/RollingCount";
import { LikeGlyph } from "../../../shared/LikeMotion";
import ReactionPeople from "../../../shared/reactions/ReactionPeople";
import { useReactionHold } from "../../../shared/reactions/useReactionHold";
import { shownReactions, shownSaves } from "../../../../../Backend/services/explore/postCounts";
import { useMyReaction } from "../../../../../Backend/services/explore/reactions";
import { postInteractionRules } from "../../../../../Backend/services/explore/postControls";
import { uiText as translateUi, useI18n, useI18n as useUiLocale } from "../../../../../i18n/index.js";

function RailButton({ active, activeClassName = "text-rose-200", bind, children, label, title, onClick, danger = false, emphasis = "tap" }) {
  useUiLocale();
  const [tapped, setTapped] = useState(false);

  useEffect(() => {
    if (!tapped) {
      return undefined;
    }

    const timer = window.setTimeout(() => setTapped(false), emphasis === "like" ? 260 : 150);
    return () => window.clearTimeout(timer);
  }, [emphasis, tapped]);

  function handleClick(event) {
    event.stopPropagation();
    setTapped(true);
    onClick?.(event);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      onPointerDown={(event) => event.stopPropagation()}
      {...bind}
      className={`kt-pressable group flex w-9 flex-col items-center gap-0.5 text-white xs:w-10 ${danger ? "text-rose-100" : ""}`}
      aria-label={title || String(label || i18nText("ui.literals.k4845338f6866"))}
      title={translateUi(title)}
    >
      <span
        data-reaction-anchor=""
        className={`flex h-8 w-8 items-center justify-center rounded-full text-[17px] transition xs:h-9 xs:w-9 xs:text-[18px] ${
          danger
            ? "text-rose-200 group-hover:text-rose-100"
            : active
              ? activeClassName
              : "text-white/92 group-hover:text-white"
        }`}
        style={{
          // The like thumb has its own pop; only the other buttons press in.
          transform: tapped && emphasis !== "like" ? "scale(0.94)" : "scale(1)",
          transition: "transform 140ms ease, background-color 160ms ease, color 160ms ease",
        }}
      >
        {children}
      </span>
      {label !== undefined && label !== "" ? (
        <span className="max-w-9 truncate text-[9px] font-black leading-none text-white/90 xs:max-w-10 xs:text-[10px]">
          {typeof label === "number" ? <RollingCount value={label} /> : translateUi(label)}
        </span>
      ) : null}
    </button>
  );
}

export default function SwipActionRail({
  currentUserId = "",
  fullscreen = false,
  isOwner = false,
  post,
  liked,
  saved,
  onComment,
  onFullscreen,
  onLike,
  onMore,
  onSave,
  onViewProfile,
  peopleOpen = false,
  onPeople,
}) {
  const { t } = useI18n();
  useUiLocale();
  const reaction = useMyReaction(post.id, liked);
  const hold = useReactionHold({ current: reaction, onPick: onLike });
  // Advanced Post Controls: likes off removes the button; hidden counts show
  // only to the owner. The database enforces both.
  const rules = postInteractionRules(post, { isOwner, followsAuthor: true });
  const { total, counts } = shownReactions(post, reaction);
  return (
    <div
      className="absolute select-none [-webkit-touch-callout:none] bottom-[calc(var(--kt-safe-area-bottom)+7rem)] right-[max(0.5rem,var(--kt-safe-area-right))] z-20 flex flex-col items-center gap-1 rounded-full border border-white/18 bg-black/30 px-1 py-1.5 xs:gap-1.5 xs:px-1.5 xs:py-2 sm:right-5"
      data-gesture-lock="swip-actions"
    >
      {rules.canLike ? (
        <RailButton active={liked} activeClassName="text-sky-400" bind={hold.bind} emphasis="like" label={rules.showLikeCount && !total ? 0 : ""} title={i18nText("ui.literals.kc7e02c95fe85")} onClick={() => onLike?.()}>
          <LikeGlyph liked={liked} reaction={reaction} />
        </RailButton>
      ) : null}
      {rules.canLike && rules.showLikeCount && total ? (
        // Its own button: the number opens who reacted, the icon likes.
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onPeople?.(true);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          className="kt-pressable relative -mt-1 px-2 text-[9px] font-black leading-none text-white/90 before:absolute before:-inset-x-1 before:-bottom-2 before:-top-1.5 before:content-[''] xs:-mt-1.5 xs:text-[10px]"
          aria-label={`${t("reactions.seeWho")}: ${total}`}
        >
          <RollingCount value={total} />
        </button>
      ) : null}
      {hold.fan}
      {peopleOpen ? (
        <ReactionPeople
          postId={post.id}
          counts={counts}
          total={total}
          mine={reaction}
          currentUserId={currentUserId}
          sideways
          onClose={() => onPeople?.(false)}
          onViewProfile={onViewProfile}
        />
      ) : null}
      <RailButton label={rules.showCommentCount ? post.comments_count ?? 0 : ""} title={i18nText("ui.literals.kfce06e20e5f7")} onClick={onComment}>
        <HiOutlineChatBubbleOvalLeft />
      </RailButton>
      <RailButton active={saved} label={shownSaves(post, saved)} title={saved ? i18nText("ui.literals.kc0ae8f6ea841") : i18nText("ui.literals.kefc007a393f6")} onClick={onSave}>
        <HiOutlineBookmark />
      </RailButton>
      <RailButton label="" title={fullscreen ? i18nText("ui.literals.k3d9afdaad40f") : i18nText("ui.literals.kd15f886d60b1")} onClick={onFullscreen}>
        {fullscreen ? <HiOutlineArrowsPointingIn /> : <HiOutlineArrowsPointingOut />}
      </RailButton>
      <RailButton label="" title={i18nText("ui.literals.kddc244fe9cf1")} onClick={onMore}>
        <span className="text-xl font-black leading-none xs:text-2xl">...</span>
      </RailButton>
    </div>
  );
}
