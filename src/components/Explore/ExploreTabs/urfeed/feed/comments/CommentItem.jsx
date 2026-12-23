import { useState } from "react";
import {
  HiOutlineChatBubbleLeftRight,
  HiOutlineFlag,
  HiOutlineHandThumbUp,
  HiOutlineLanguage,
  HiOutlineTrash,
} from "react-icons/hi2";

import { formatRelativeTime } from "../../../../../../Backend/services/exploreService";
import { useAiTranslation } from "../../../../../../Backend/hooks/useAiTranslation";
import { isTranslatableText } from "../../../../../../Backend/services/ai/exploreAiModels";
import { useI18n, t as translate } from "../../../../../../i18n";
import Avatar from "../../../../shared/Avatar";
import IdentityHeader from "../../../../shared/verification/IdentityHeader";
import LinkifiedText from "../../../../shared/LinkifiedText";
import SpaceReplyAuthorButton from "../../../../shared/spaceReply/SpaceReplyAuthorButton";
import { commentSpaceId } from "../../../../../../Backend/services/explore/spaceReplyAuthorModel";
import { VoiceNoteWithSpeed } from "../../../../../shared/voice/VoiceNotePlayer";
import { uiText as translateUi } from "../../../../../../i18n/index.js";

function isPlaceholderName(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return !normalized || normalized === "profile";
}

function getAuthorName(comment) {
  const authorProfile = comment.authorProfile || {};
  const displayName = authorProfile.displayName || comment.author_name || "";
  const username = authorProfile.username || comment.author_username || "";

  if (!isPlaceholderName(displayName)) return displayName;
  if (username && username.toLowerCase() !== "user") return username;
  return comment.user_id ? `${translate("post.userFallback")} ${String(comment.user_id).slice(0, 4)}` : translate("post.userFallback");
}

function getAuthorUsername(comment) {
  const authorProfile = comment.authorProfile || {};
  return authorProfile.username || comment.author_username || "user";
}

export default function CommentItem({
  comment,
  currentUserId,
  isLiked,
  isOwner,
  liked,
  onDelete,
  onLike,
  onViewProfile,
  onReply,
  onReport,
  replies = [],
}) {
  const { t } = useI18n();
  const authorName = getAuthorName(comment);
  const authorUsername = getAuthorUsername(comment);
  const [deleting, setDeleting] = useState(false);
  const translation = useAiTranslation(comment.body, { screen: "comments" });
  // Only offered for someone else's words: people don't need their own
  // comment translated back to them.
  const canTranslate = translation.available && !comment.pending && !isOwner && isTranslatableText(comment.body);

  function deleteWithWipe() {
    if (deleting) return;
    // Let the wipe animation play before the comment leaves the thread.
    setDeleting(true);
    window.setTimeout(() => onDelete(comment.id), 360);
  }

  function viewCommentProfile(event) {
    event?.preventDefault?.();
    event?.stopPropagation?.();
    const authorProfile = comment.authorProfile || {};
    onViewProfile?.({
      userId: authorProfile.userId || comment.user_id || "",
      displayName: authorName,
      username: authorUsername,
      avatarUrl: authorProfile.avatarUrl || comment.author_avatar_url || "",
      accountType: authorProfile.accountType || "personal",
    });
  }

  return (
    <div className={`space-y-2 ${comment.pending ? "kt-comment-item-pending" : ""} ${deleting ? "kt-post-wipe-out" : ""}`}>
      <div className="flex min-w-0 gap-3">
        <button type="button" onClick={viewCommentProfile} className="kt-pressable flex-none self-start rounded-full" aria-label={t("post.viewProfileAria", { name: authorName })}>
          <Avatar name={authorName} src={comment.author_avatar_url} size="sm" />
        </button>
        <div data-comment-id={comment.id} className="min-w-0 flex-1 rounded-[20px] bg-slate-50 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <button type="button" onClick={viewCommentProfile} className="kt-pressable block max-w-full rounded-lg text-left">
                {/* Comments made as a Space keep the Space's own identity. */}
                <IdentityHeader
                  variant="comment"
                  userId={comment.actor_type === "space" || comment.space_id ? "" : comment.user_id}
                  name={authorName}
                  username={authorUsername}
                  meta={comment.pending ? t("post.sending") : formatRelativeTime(comment.created_at)}
                />
              </button>
            </div>
            {comment.pending ? null : (
              <SpaceReplyAuthorButton currentUserId={currentUserId} id={comment.id} kind="comment" spaceId={commentSpaceId(comment)} className="mt-1" />
            )}
          </div>

          {comment.body ? (
            <p className="kuntai-break mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">
              <LinkifiedText text={translation.showing ? translation.translated : comment.body} />
            </p>
          ) : null}
          {translation.showing ? (
            <p className="mt-1 text-[11px] font-bold text-indigo-600">{t("ai.explore.translatedByAi")}</p>
          ) : null}
          {translation.requested && translation.error ? (
            <p className="mt-1 text-[11px] font-bold text-rose-600" role="alert">
              {translateUi(translation.error.message)}{" "}
              {translation.error.retryable ? (
                <button type="button" onClick={translation.retry} className="underline">
                  {t("ai.retry")}
                </button>
              ) : null}
            </p>
          ) : null}
          {comment.audio_url ? (
            <VoiceNoteWithSpeed
              src={comment.audio_url}
              seed={comment.id}
              durationHint={Number(comment.audio_duration_seconds) || 0}
              fluid
              className="mt-3 rounded-2xl bg-slate-50 p-2"
              speedClassName="end-2 top-2"
            />
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs font-black text-slate-500">
            <button type="button" disabled={comment.pending} onClick={() => onLike(comment.id)} className={`kt-pressable inline-flex items-center gap-1 rounded-lg disabled:opacity-60 ${liked ? "text-sky-700" : ""}`}>
              <HiOutlineHandThumbUp />
              {comment.likes_count || 0}
            </button>
            <button type="button" disabled={comment.pending} onClick={() => onReply(comment)} className="kt-pressable inline-flex items-center gap-1 rounded-lg disabled:opacity-60">
              <HiOutlineChatBubbleLeftRight />
              {t("post.reply")}
            </button>
            {canTranslate ? (
              <button
                type="button"
                onClick={translation.showing ? translation.showOriginal : translation.translate}
                disabled={translation.loading}
                className="kt-pressable inline-flex items-center gap-1 rounded-lg text-indigo-600 disabled:opacity-60"
              >
                <HiOutlineLanguage />
                {translation.loading
                  ? t("ai.explore.translating")
                  : translation.showing
                    ? t("ai.explore.seeOriginal")
                    : t("ai.explore.translate")}
              </button>
            ) : null}
            {comment.pending ? (
              <span className="inline-flex items-center gap-1 text-sky-700">{t("post.posting")}</span>
            ) : isOwner ? (
              <button type="button" onClick={deleteWithWipe} className="kt-pressable inline-flex items-center gap-1 rounded-lg text-rose-600">
                <HiOutlineTrash />
                {t("post.delete")}
              </button>
            ) : (
              <button type="button" onClick={() => onReport(comment.id)} className="kt-pressable inline-flex items-center gap-1 rounded-lg text-rose-600">
                <HiOutlineFlag />
                {t("post.report")}
              </button>
            )}
          </div>
        </div>
      </div>

      {replies.length ? (
        <div className="ml-9 space-y-2 border-l border-slate-200 pl-3">
          {replies.map((reply) => (
            <CommentItem
              key={reply.id}
              comment={reply}
              currentUserId={currentUserId}
              isLiked={isLiked}
              isOwner={Boolean(currentUserId && reply.user_id === currentUserId)}
              liked={isLiked ? isLiked(reply.id) : liked}
              onDelete={() => onDelete(reply.id)}
              onLike={() => onLike(reply.id)}
              onViewProfile={onViewProfile}
              onReply={() => onReply(reply)}
              onReport={() => onReport(reply.id)}
              replies={reply.replies}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
