import { useRef, useState } from "react";
import { HiOutlineMicrophone, HiOutlinePaperAirplane, HiOutlineXMark, HiStop } from "react-icons/hi2";

import { MentionHashtagSuggestions } from "../../../../shared/MentionHashtagAutocomplete";
import { useMentionHashtagAutocomplete } from "../../../../../../Backend/hooks/useMentionHashtagAutocomplete";
import { endRecordingSilence, silenceVideosForRecording } from "../../../../shared/singleMediaPlayback";
import VoiceNotePlayer from "../../../../../shared/voice/VoiceNotePlayer";
import GrowingMessageField from "../../../../../shared/GrowingMessageField";
import { useVoiceRecorder } from "../../../../../shared/voice/useVoiceRecorder";

// Ducking key for the mic, shared by every comment composer instance.
const RECORDING_DUCK_KEY = "comment-voice-recording";
import { useI18n, t as translate } from "../../../../../../i18n";
import ExploreAiButton from "../../../../shared/ExploreAiButton";
import { getPostTitle } from "../../../../shared/advertUtils";
import { EXPLORE_COMMENT_ACTIONS } from "../../../../../../Backend/services/ai/aiActionCatalog";
import { LiveRecordingStrip } from "../../../../../shared/recording/LiveRecording";

function getReplyName(comment) {
  const authorName = String(comment?.author_name || comment?.authorProfile?.displayName || "").trim();
  const username = String(comment?.author_username || comment?.authorProfile?.username || "").trim();

  if (authorName && authorName.toLowerCase() !== "profile") return authorName;
  if (username && username.toLowerCase() !== "user") return username;
  return translate("post.thisComment");
}

export default function CommentDrawerComposer({ currentUserId, onSubmit, onSendPreview, post, replyingTo, onCancelReply, listRef = null }) {
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const [audioPreview, setAudioPreview] = useState("");
  const [recordError, setRecordError] = useState("");
  const [pendingSignature, setPendingSignature] = useState("");
  const inputRef = useRef(null);
  const autocomplete = useMentionHashtagAutocomplete({ value, onValueChange: setValue, inputRef });

  const voice = useVoiceRecorder({
    module: "explore",
    // Record the voice louder.
    boost: true,
    onRecorded: ({ dataUrl }) => setAudioPreview(dataUrl),
    onError: (message, _error, reason) => setRecordError(
      reason === "blocked" ? translate("ui.literals.k616aa6d808cc") : reason === "unsupported" ? translate("ui.literals.k703ac149a63c") : message,
    ),
    // The video behind the drawer goes silent before the microphone opens: the
    // mic hears only the voice, and the picture runs on.
    onSilence: (on) => (on ? silenceVideosForRecording(RECORDING_DUCK_KEY) : endRecordingSilence(RECORDING_DUCK_KEY)),
  });
  const isRecording = voice.recording;

  function toggleRecording() {
    if (!isRecording) {
      setRecordError("");
      setAudioPreview("");
    }
    voice.toggle();
  }

  // KAI only fills this input. Sending stays the person's own tap.
  function buildAiRequest() {
    const draft = value;
    const replyTarget = replyingTo;
    return {
      screen: replyTarget ? "comment reply" : "post comments",
      title: replyTarget ? t("ai.explore.replyTitle") : t("ai.explore.commentTitle"),
      sourceLabel: t("ai.explore.yourDraft"),
      text: draft,
      actions: EXPLORE_COMMENT_ACTIONS,
      // An empty box goes straight to suggestions; a draft waits for a choice.
      task: draft.trim() ? "" : "explore.reply_suggest",
      hidePrompts: true,
      buildInput: (task) =>
        task === "explore.reply_suggest"
          ? {
              post: { title: getPostTitle(post || {}), body: String(post?.body || "") },
              comment: String(replyTarget?.body || ""),
              draft,
              role: currentUserId && post?.user_id === currentUserId ? "author" : "viewer",
            }
          : {},
      onInsert: (text) => {
        setValue(String(text || ""));
        window.setTimeout(() => inputRef.current?.focus(), 0);
      },
    };
  }

  function handleSubmit(event) {
    event.preventDefault();
    const body = value.trim();

    if (!body && !audioPreview) {
      return;
    }

    const signature = [replyingTo?.id || "", body, audioPreview || ""].join("|");
    if (pendingSignature === signature) {
      return;
    }

    const payload = {
      body,
      audio_url: audioPreview,
      parent_comment_id: replyingTo?.id || null,
    };

    setPendingSignature(signature);
    onSendPreview?.(payload);
    const submitPromise = onSubmit?.(payload);
    setValue("");
    setAudioPreview("");
    onCancelReply?.();
    Promise.resolve(submitPromise).finally(() => setPendingSignature((current) => (current === signature ? "" : current)));
  }

  return (
    <form onSubmit={handleSubmit} className="kt-comment-composer kuntai-safe-bottom border-t border-slate-200 bg-white p-3">
      {replyingTo ? (
        <div className="kt-comment-reply-chip mb-2 flex min-w-0 items-center justify-between gap-2 rounded-2xl bg-sky-50 px-3 py-2 text-xs font-bold text-sky-700">
          <span className="truncate">{t("post.replyingTo", { name: getReplyName(replyingTo) })}</span>
          <button type="button" onClick={onCancelReply} className="kt-pressable flex-none rounded-lg" aria-label={t("post.cancelReply")}>
            <HiOutlineXMark />
          </button>
        </div>
      ) : null}

      {audioPreview ? (
        <div className="mb-2 flex items-center gap-2 rounded-2xl bg-slate-50 px-3 py-2">
          <VoiceNotePlayer src={audioPreview} seed={audioPreview.slice(-64)} fluid className="min-w-0 flex-1" />
          <button type="button" onClick={() => setAudioPreview("")} className="text-slate-500" aria-label={t("post.removeVoiceComment")}>
            <HiOutlineXMark />
          </button>
        </div>
      ) : null}

      {recordError ? <p className="mb-2 rounded-2xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">{recordError}</p> : null}

      {/* Buttons sit at the bottom of the row as the comment box grows. */}
      <div className="kt-comment-composer-row relative flex min-w-0 items-end gap-2">
        <MentionHashtagSuggestions
          trigger={autocomplete.trigger}
          results={autocomplete.results}
          loading={autocomplete.loading}
          onSelect={autocomplete.selectSuggestion}
        />
        {isRecording ? (
          <LiveRecordingStrip
            stream={voice.stream}
            seconds={voice.seconds}
            starting={voice.starting}
            label={t("explore.recordingVoice")}
            onCancel={voice.discard}
            cancelLabel={t("post.removeVoiceComment")}
          />
        ) : (
        <GrowingMessageField
          ref={inputRef}
          value={value}
          followRef={listRef}
          onChange={autocomplete.handleInputChange}
          onBlur={() => window.setTimeout(autocomplete.closeSuggestions, 150)}
          placeholder={t("post.commentPlaceholder")}
          className="min-h-11 rounded-2xl bg-slate-100 px-4 py-[11px] text-sm font-semibold leading-5 text-slate-900 outline-none transition-colors duration-150 focus:bg-slate-50 focus:ring-2 focus:ring-sky-100"
        />
        )}
        {isRecording ? null : <ExploreAiButton variant="icon" getRequest={buildAiRequest} label={t("ai.explore.commentAiLabel")} />}
        <button
          type="button"
          onClick={toggleRecording}
          className={`kt-pressable flex h-11 w-11 flex-none items-center justify-center rounded-2xl text-lg ${isRecording ? "kt-rec-button" : "bg-slate-100 text-slate-600"}`}
          aria-label={isRecording ? t("explore.stopRecording") : t("explore.recordVoiceComment")}
        >
          {isRecording ? <HiStop /> : <HiOutlineMicrophone />}
        </button>
        <button
          type="submit"
          disabled={isRecording || voice.saving || (!value.trim() && !audioPreview) || pendingSignature === [replyingTo?.id || "", value.trim(), audioPreview || ""].join("|")}
          className="kt-pressable flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-950 text-white shadow-sm shadow-slate-950/10 disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none"
          aria-label={t("post.sendComment")}
        >
          <HiOutlinePaperAirplane />
        </button>
      </div>
    </form>
  );
}
