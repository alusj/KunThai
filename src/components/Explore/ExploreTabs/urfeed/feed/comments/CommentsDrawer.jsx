import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  HiCheck,
  HiOutlineArrowsUpDown,
  HiOutlineChatBubbleLeftRight,
  HiOutlineSparkles,
  HiOutlineXMark,
} from "react-icons/hi2";

import { useExploreComments } from "../../../../../../Backend/hooks/useExploreComments";
import {
  COMMENT_SORTS,
  readCommentSort,
  sortCommentThread,
  writeCommentSort,
} from "../../../../../../Backend/services/explore/commentSort";
import { useAiAvailability, useAiTask } from "../../../../../../Backend/hooks/useAiTask";
import {
  collectDiscussionComments,
  shouldOfferDiscussionSummary,
} from "../../../../../../Backend/services/ai/exploreAiModels";
import { getPostTitle } from "../../../../shared/advertUtils";
import DiscussionSummary from "./DiscussionSummary";
import { endGuestVisit, isGuestMode } from "../../../../../../Backend/services/guestModeService";
import { useI18n } from "../../../../../../i18n";
import ErrorState from "../../../../shared/ErrorState";
import CommentDrawerComposer from "./CommentDrawerComposer";
import CommentItem from "./CommentItem";
import useBodyScrollLock from "../../../../../shared/useBodyScrollLock";
import { postInteractionRules } from "../../../../../../Backend/services/explore/postControls";
import { checkOwnAccountDeactivated } from "../../../../../../Backend/services/accountLifecycleService";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../../../i18n/index.js";
import useCommentSheet, { SHEET_CLOSE_MS } from "./useCommentSheet";
import "./CommentsSheet.css";

const EXIT_MS = SHEET_CLOSE_MS;
// How much of the screen the sheet takes when it opens: Swip leaves the top
// of the video playing above it; UrFeed opens taller. Both pull up to full.
const PART_STOP = { swip: 0.6, feed: 0.82 };
// Whether the signed-in account is deactivated (shared, briefly cached).
const checkOwnDeactivation = checkOwnAccountDeactivated;
const SORT_LABEL_KEYS = { newest: "post.sortNewest", top: "post.sortTop", oldest: "post.sortOldest" };
const SORT_HINT_KEYS = { newest: "post.sortNewestHint", top: "post.sortTopHint", oldest: "post.sortOldestHint" };

export default function CommentsDrawer({ currentUserId, focusCommentId = "", onClose, onCountChange, onViewProfile, open, post }) {
  const { t, locale } = useI18n();
  const [replyingTo, setReplyingTo] = useState(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const aiAvailability = useAiAvailability();
  const summary = useAiTask({ surface: "explore", screen: "comments" });
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [sendPreview, setSendPreview] = useState(null);
  const [ownAccountDeactivated, setOwnAccountDeactivated] = useState(false);
  const [sortMode, setSortMode] = useState(readCommentSort);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const listRef = useRef(null);
  const sendPreviewTimerRef = useRef(null);
  const comments = useExploreComments(post?.id, currentUserId, post, open || rendered, focusCommentId);
  // Opened from an alert about one comment: scroll to it (a reply too) and mark
  // it for a moment, once, as soon as it has loaded.
  const pendingFocusRef = useRef("");
  const focusSourceRef = useRef("");
  if (focusSourceRef.current !== focusCommentId) {
    focusSourceRef.current = focusCommentId;
    pendingFocusRef.current = focusCommentId;
  }
  // The screen behind the comments stays still: swipes only scroll the
  // comment list itself (or nothing).
  useBodyScrollLock(Boolean(open || rendered));
  const isPostOwner = Boolean(currentUserId && post?.user_id === currentUserId);
  const commentRules = postInteractionRules(post || {}, { isOwner: isPostOwner, followsAuthor: true });
  const isSwip = Boolean(post?.video_url || String(post?.feed_scope || "").toLowerCase() === "swip");
  const sortedThread = useMemo(() => sortCommentThread(comments.thread, sortMode), [comments.thread, sortMode]);
  useEffect(
    () => () => {
      window.clearTimeout(sendPreviewTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!open || isGuestMode()) return undefined;
    let alive = true;
    checkOwnDeactivation().then((deactivated) => {
      if (alive) setOwnAccountDeactivated(deactivated);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return undefined;
    }

    if (!rendered) {
      return undefined;
    }

    setClosing(true);
    const timeoutId = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
      setReplyingTo(null);
      setSummaryOpen(false);
      setSortMenuOpen(false);
    }, EXIT_MS);

    return () => window.clearTimeout(timeoutId);
  }, [open, rendered]);

  useEffect(() => {
    if (!rendered || closing) return;
    const node = listRef.current;
    // Opened at one comment (an alert): that comment is what is shown.
    if (!node || pendingFocusRef.current) return;
    // New comments land at the bottom only in posted order; every other sort
    // shows the latest activity from the top.
    node.scrollTo({ top: sortMode === "oldest" ? node.scrollHeight : 0, behavior: "smooth" });
  }, [comments.comments.length, rendered, closing, sortMode]);

  useEffect(() => {
    const commentId = pendingFocusRef.current;
    if (!rendered || closing || !commentId) return undefined;
    if (!comments.comments.some((comment) => comment.id === commentId)) {
      // Still on its way, or deleted since: then the list is as usual.
      const giveUp = window.setTimeout(() => { pendingFocusRef.current = ""; }, 8000);
      return () => window.clearTimeout(giveUp);
    }
    // After the sheet has slid up, so the place it scrolls to is final.
    const timer = window.setTimeout(() => {
      const list = listRef.current;
      const target = list?.querySelector(`[data-comment-id="${CSS.escape(commentId)}"]`);
      if (!list || !target) return;
      const offset = target.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTo({ top: Math.max(0, list.scrollTop + offset - 24), behavior: "auto" });
      target.classList.add("kt-notification-post-focus");
      window.setTimeout(() => target.classList.remove("kt-notification-post-focus"), 2200);
      pendingFocusRef.current = "";
    }, 420);
    return () => window.clearTimeout(timer);
  }, [comments.comments, rendered, closing, focusCommentId]);

  const sheet = useCommentSheet({
    visible: rendered,
    closing,
    partFraction: isSwip ? PART_STOP.swip : PART_STOP.feed,
    sideways: isSwip,
    listRef,
    onRequestClose: () => onClose?.(),
  });

  if (!rendered) {
    return null;
  }

  function requestClose() {
    onClose?.();
  }

  function previewSend(payload) {
    const text = String(payload?.body || "").trim() || (payload?.audio_url ? t("explore.voiceComment") : "");
    if (!text) return;

    window.clearTimeout(sendPreviewTimerRef.current);
    const id = Date.now();
    setSendPreview({ id, text });
    sendPreviewTimerRef.current = window.setTimeout(() => {
      setSendPreview((current) => (current?.id === id ? null : current));
    }, 620);
  }

  async function addComment(payload) {
    onCountChange?.(1);
    const result = await comments.addComment(payload);
    if (result?.ok === false) {
      onCountChange?.(-1);
    }
    return result;
  }

  // Summaries are only offered on threads long enough to be worth it, and
  // only run when the person asks — never automatically on open.
  const canSummarize = aiAvailability.available && shouldOfferDiscussionSummary(comments.thread);

  function summarizeDiscussion() {
    setSummaryOpen(true);
    summary.run({
      task: "explore.discussion_summary",
      input: {
        post: { title: getPostTitle(post || {}), body: String(post?.body || "").slice(0, 800) },
        comments: collectDiscussionComments(comments.thread),
        language: locale,
      },
    });
    listRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeSummary() {
    summary.stop();
    setSummaryOpen(false);
  }

  function chooseSort(mode) {
    setSortMode(mode);
    writeCommentSort(mode);
    setSortMenuOpen(false);
  }

  function viewProfile(profile) {
    requestClose();
    onViewProfile?.(profile);
  }

  const responseCount = post?.comments_count || comments.comments.length || 0;

  return createPortal(
    <div
      className={`kt-csheet-shell fixed inset-0 z-[1000] flex h-dvh w-full min-w-0 items-end overscroll-none [contain:strict] ${
        isSwip ? "justify-end sm:items-stretch" : "justify-center"
      }`}
      // The lowered sheet reaches below the screen; focusing the comment box
      // must not scroll the screen up to show it (overflow: clip prevents it
      // where supported, this undoes it elsewhere).
      onScroll={(event) => {
        if (event.currentTarget.scrollTop) event.currentTarget.scrollTop = 0;
      }}
    >
      <button
        type="button"
        /* Clear backdrop: no blur and no dim, so the post or video stays fully
           visible behind the comments. It still closes the sheet on tap. */
        className="absolute inset-0 touch-none cursor-default bg-transparent"
        onClick={requestClose}
        aria-label={t("post.closeComments")}
      />
      <section
        ref={sheet.sheetRef}
        onFocusCapture={sheet.onFocusCapture}
        style={{ "--kt-sheet-rest": `${sheet.restOffset}px` }}
        className={`kt-csheet ${isSwip ? "kt-csheet--swip" : "kt-csheet--feed"} relative z-10 flex w-full min-w-0 flex-col overflow-hidden bg-white`}
      >
        <div className="kt-csheet__head border-b border-slate-100" {...sheet.headProps}>
          <span className="kt-csheet__grabber" aria-hidden="true" />
          <div className="flex min-w-0 items-center justify-between gap-3 px-4 pb-3 pt-1">
            <h3 className="min-w-0 truncate text-[17px] font-extrabold tracking-[-0.01em] text-slate-950">
              {t(responseCount === 1 ? "post.responseOne" : "post.responses", { count: responseCount })}
            </h3>
            <div className="flex flex-none items-center gap-1.5">
              {comments.thread.length ? (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setSortMenuOpen((current) => !current)}
                    className="kt-pressable kt-csheet__chip bg-slate-100 text-slate-700 hover:bg-slate-200"
                    aria-haspopup="menu"
                    aria-expanded={sortMenuOpen}
                    aria-label={t("post.sortComments")}
                  >
                    <HiOutlineArrowsUpDown className="text-sm" />
                    {t(SORT_LABEL_KEYS[sortMode])}
                  </button>
                  {sortMenuOpen ? (
                    <>
                      <button
                        type="button"
                        className="fixed inset-0 z-20 cursor-default"
                        onClick={() => setSortMenuOpen(false)}
                        aria-label={t("post.sortComments")}
                        tabIndex={-1}
                      />
                      <div
                        role="menu"
                        className="kt-toast-expand-in absolute right-0 top-10 z-30 w-64 overflow-hidden rounded-[20px] border border-slate-200 bg-white p-1.5 shadow-2xl"
                      >
                        {COMMENT_SORTS.map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            role="menuitemradio"
                            aria-checked={sortMode === mode}
                            onClick={() => chooseSort(mode)}
                            className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-slate-100 ${sortMode === mode ? "bg-slate-100" : ""}`}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-black text-slate-950">{t(SORT_LABEL_KEYS[mode])}</span>
                              <span className="block text-xs font-semibold text-slate-500">{t(SORT_HINT_KEYS[mode])}</span>
                            </span>
                            {sortMode === mode ? <HiCheck className="flex-none text-base text-sky-700" /> : null}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}
              <button
                type="button"
                onClick={requestClose}
                className="kt-pressable kt-csheet__close bg-slate-100 text-slate-700 hover:bg-slate-200"
                aria-label={t("post.closeComments")}
              >
                <HiOutlineXMark />
              </button>
            </div>
          </div>
        </div>

        <div ref={listRef} className="kt-csheet__list flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pt-4 kuntai-scrollbar-none">
          {/* The AI summary is offered at the top of the discussion it sums up. */}
          {canSummarize && !summaryOpen ? (
            <button
              type="button"
              onClick={summarizeDiscussion}
              disabled={summary.loading}
              className="kt-pressable flex w-full items-center gap-2 rounded-2xl bg-indigo-50 px-3.5 py-2.5 text-left text-sm font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"
            >
              <HiOutlineSparkles className="flex-none text-base" />
              <span className="min-w-0 truncate">{t("ai.explore.summarize")}</span>
            </button>
          ) : null}

          {summaryOpen ? <DiscussionSummary summary={summary} onClose={closeSummary} /> : null}

          {comments.error ? <ErrorState message={translateUi(comments.error)} onRetry={comments.reload} /> : null}

          {comments.loading && !comments.thread.length ? <CommentLoadingRows /> : null}

          {!comments.loading && !comments.thread.length ? (
            <div className="rounded-[24px] border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
              <HiOutlineChatBubbleLeftRight className="mx-auto text-3xl text-slate-400" />
              <p className="mt-3 text-sm font-black text-slate-950">{t("post.startConversation")}</p>
              <p className="mt-1 text-sm text-slate-500">{t("post.commentsAppearHere")}</p>
            </div>
          ) : null}

          {sortedThread.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              currentUserId={currentUserId}
              isLiked={(commentId) => comments.likedComments.has(commentId)}
              replies={comment.replies}
              isOwner={comments.isOwner(comment)}
              liked={comments.likedComments.has(comment.id)}
              onDelete={comments.removeComment}
              onLike={comments.toggleCommentLike}
              onViewProfile={viewProfile}
              onReply={setReplyingTo}
              onReport={comments.reportComment}
            />
          ))}
        </div>

        {/* The comment box stays on the screen's bottom edge at either stop. */}
        <div ref={sheet.dockRef} className="kt-csheet__dock bg-white">
          {sendPreview ? (
            <div key={sendPreview.id} className="kt-comment-send-flight pointer-events-none absolute bottom-[calc(100%+0.75rem)] left-4 right-4 z-20 flex justify-center">
              <span className="max-w-[82%] truncate rounded-2xl bg-slate-950 px-4 py-2 text-sm font-black text-white shadow-xl shadow-slate-950/20">
                {sendPreview.text}
              </span>
            </div>
          ) : null}

          {commentRules.commentsHiddenNotice ? (
            <p className="border-t border-slate-100 px-4 pt-3 text-center text-xs font-bold text-slate-500">
              {t(isPostOwner ? "postControls.hiddenCommentsOwnerNotice" : "postControls.hiddenCommentsViewerNotice")}
            </p>
          ) : null}
          {commentRules.commentBlock === "disabled" && !isGuestMode() ? (
            // The owner turned comments off (Advanced Post Controls); the
            // database refuses new ones anyway.
            <div className="border-t border-slate-100 px-4 py-4">
              <p className="rounded-[22px] border border-slate-200 bg-slate-50 p-4 text-center text-sm font-black text-slate-700">
                {t("postControls.commentsOffNotice")}
              </p>
            </div>
          ) : ownAccountDeactivated && !isGuestMode() ? (
            // Deactivated accounts keep their old comments but cannot add new ones.
            <div className="border-t border-slate-100 px-4 py-4">
              <div className="rounded-[22px] border border-amber-200 bg-amber-50 p-4 text-center">
                <p className="text-sm font-black text-slate-950">{t("post.deactivatedNoComment")}</p>
                <p className="mt-1 text-sm font-semibold leading-6 text-slate-600">{t("post.deactivatedNoCommentDesc")}</p>
              </div>
            </div>
          ) : isGuestMode() ? (
            <div className="border-t border-slate-100 px-4 py-4">
              <div className="rounded-[22px] border border-sky-200 bg-sky-50 p-4 text-center">
                <p className="text-sm font-black text-slate-950">{t("post.guestNoComment")}</p>
                <p className="mt-1 text-sm font-semibold leading-6 text-slate-600">
                  {t("post.guestNoCommentDesc")}
                </p>
                <button
                  type="button"
                  onClick={() => endGuestVisit()}
                  className="mt-3 h-11 w-full rounded-2xl bg-sky-700 text-sm font-black text-white transition hover:bg-sky-800"
                >
                  {t("post.createAccount")}
                </button>
              </div>
            </div>
          ) : (
            <>
            {commentRules.controls.commentsFollowersOnly && !isPostOwner ? (
              <p className="border-t border-slate-100 px-4 pt-3 text-center text-xs font-bold text-slate-500">{t("postControls.followersOnlyNotice")}</p>
            ) : null}
            <CommentDrawerComposer
              currentUserId={currentUserId}
              post={post}
              replyingTo={replyingTo}
              onCancelReply={() => setReplyingTo(null)}
              onSendPreview={previewSend}
              onSubmit={addComment}
              listRef={listRef}
            />
            </>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}

function CommentLoadingRows() {
  useUiLocale();
  return (
    <div className="space-y-4">
      {Array.from({ length: 4 }).map((_, index) => (
        <div key={index} className="flex gap-3 rounded-[22px] bg-slate-50 p-3">
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-slate-200" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3 w-36 animate-pulse rounded-full bg-slate-200" />
            <div className="h-3 w-full animate-pulse rounded-full bg-slate-100" />
            <div className="h-3 w-2/3 animate-pulse rounded-full bg-slate-100" />
          </div>
        </div>
      ))}
    </div>
  );
}
