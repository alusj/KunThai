import {
  HiOutlineMapPin,
  HiOutlineNoSymbol,
  HiOutlineShieldCheck,
} from "react-icons/hi2";

import { useI18n } from "../../../../i18n";
import MessageImage from "../../../shared/MessageImage";
import VoiceNotePlayer from "../../../shared/voice/VoiceNotePlayer";
import { t as i18nText } from "../../../../i18n/index";
import { useMessageMediaUrl } from "../../../../Backend/hooks/useMessageMediaUrl";
import { locationMessageParts } from "../../../../Backend/services/explore/messageInboxModels.js";
import { showToast } from "../../../../Backend/services/toastService";
import { shortErrorToast } from "../../../../Backend/services/friendlyErrorService";
import LiveLocationMessage from "../../../shared/liveLocation/LiveLocationMessage";
import { useMessageLongPress } from "../../../shared/messageActions/useMessageLongPress";
import { DeletedMessageBody, MessageReplyQuote } from "../../../shared/messageActions/MessageActionParts";
import MessageStatus from "../../../shared/messageActions/MessageStatus";
import UrMallChatCard from "../../../Marketplace/people/UrMallChatCard";

// Location messages carry a text key so they read in the viewer's language.
function locationText(message) {
  const parts = locationMessageParts(message);
  return parts ? i18nText(`${parts.namespace || "exploreMessagesFix"}.${parts.key}`, parts.vars) : message.body || "";
}

// One message in an Explore thread. Holding it opens the thread's action menu
// (ConversationScreen owns the menu, so only one is ever open).
export default function MessageBubble({
  mine,
  message,
  onApproveLocationRequest,
  onDeclineLocationRequest,
  onLongPress,
  onOpenQuote,
  onOpenSharedLocation,
  otherUserName,
  quoteAuthor = "",
  // My message's status ("sent" / "delivered" / "seen"); the word shows on
  // the newest of mine only.
  receipt = "",
  showReceiptLabel = false,
  selected = false,
  // Space inbox: one of "our" replies that a teammate sent.
  senderLabel = "",
  // Space inbox: the "!" that names the teammate (owner and administrators).
  replyAuthor = null,
  // A Space is not a person: its threads offer no "block sender".
  // "approved" or "declined" once a location request has been answered.
  requestStatus = "",
}) {
  const { t } = useI18n();
  const otherName = otherUserName || t("messages.thisUser");
  const press = useMessageLongPress((element) => onLongPress?.(message, element), { disabled: !onLongPress || message.pending });
  const storedMediaUrl = message.mediaUrl || message.media_url || "";
  const media = useMessageMediaUrl(storedMediaUrl);
  const mediaUrl = media.url;
  const mediaType = message.type || message.media_type || "text";
  const metadata = message.metadata || {};
  const actor = metadata.actor || {};
  const actorName = actor.actorType === "space" ? actor.actorName || "" : "";
  const bodyLocationMatch = String(message.body || "").match(/\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)/);
  const hasSharedMapPoint = (
    Number.isFinite(Number(metadata.lat ?? metadata.latitude)) &&
    Number.isFinite(Number(metadata.lng ?? metadata.longitude))
  ) || Boolean(bodyLocationMatch);
  const bubbleClass = `kuntai-break max-w-[82%] rounded-[22px] px-4 py-3 text-sm font-semibold leading-6 sm:max-w-[78%] ${
    mine ? "rounded-br-md bg-slate-950 text-white" : "rounded-bl-md bg-slate-100 text-slate-800"
  }`;
  const timeOnly = message.pending ? t("messages.sending") : new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const editedLabel = message.editedAt && !message.deletedAt ? ` · ${i18nText("messageActions.edited")}` : "";
  const timeLabel = `${timeOnly}${editedLabel}`;
  const timeLine = (
    <p className={`mt-1 text-[10px] font-bold ${mine ? "text-white/55" : "text-slate-400"}`}>
      {timeLabel}
      {mine && receipt && !message.pending ? <MessageStatus state={receipt} showLabel={showReceiptLabel} tone="dark" /> : null}
      {replyAuthor}
    </p>
  );
  const pressProps = {
    ...press.handlers,
    "data-message-id": message.id,
    "data-pressing": press.pressing ? "true" : undefined,
    "data-selected": selected ? "true" : undefined,
  };
  const quote = message.replySnapshot && !message.deletedAt ? (
    <MessageReplyQuote
      snapshot={message.replySnapshot}
      author={quoteAuthor}
      tone={mine ? "dark" : "light"}
      onOpen={() => onOpenQuote?.(message.replyToId)}
    />
  ) : null;

  function stop(event) {
    event.stopPropagation();
  }

  async function runMessageAction(event, action) {
    stop(event);
    try {
      const result = await action?.(message);
      // Cancelled confirmations and actions that already explained their
      // failure stay quiet.
      if (result?.ok === false && !result.cancelled && !result.notified) {
        showToast(i18nText("exploreMessagesFix.actionFailedToast"), "danger");
      }
    } catch (error) {
      showToast(shortErrorToast(error, i18nText("exploreMessagesFix.actionFailedToast")), "danger");
    }
  }

  if (message.deletedAt) {
    return (
      <div className={`flex min-w-0 ${mine ? "justify-end" : "justify-start"}`}>
        <div className={`${bubbleClass} kt-message-pressable relative`} {...pressProps}>
          {mine && senderLabel ? (
            <p className="mb-1 text-[10px] font-black uppercase tracking-[0.14em] text-white/60">{senderLabel}</p>
          ) : null}
          <DeletedMessageBody tone={mine ? "dark" : "light"} />
          {timeLine}
        </div>
      </div>
    );
  }

  if (mediaType === "location_request") {
    return (
      <div className={`flex min-w-0 ${mine ? "justify-end" : "justify-start"}`}>
        <div className={`${bubbleClass} kt-message-pressable relative`} {...pressProps}>
          {quote}
          <div className="flex items-start gap-3">
            <span className={`mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-2xl ${mine ? "bg-white/10 text-white" : "bg-emerald-50 text-emerald-700"}`}>
              <HiOutlineMapPin />
            </span>
            <div className="min-w-0">
              <p className="font-black">{mine ? t("messages.locationRequestSent") : t("messages.locationRequested")}</p>
              <p className={mine ? "text-white/80" : "text-slate-600"}>
                {locationText(message) || t("messages.requestingLocation", { name: otherName })}
              </p>
            </div>
          </div>
          {requestStatus ? (
            <p className={`mt-2 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-black ${
              requestStatus === "approved"
                ? mine ? "bg-white/15 text-white" : "bg-emerald-50 text-emerald-700"
                : mine ? "bg-white/15 text-white/85" : "bg-slate-100 text-slate-600"
            }`}>
              {requestStatus === "approved" ? <HiOutlineShieldCheck /> : <HiOutlineNoSymbol />}
              {i18nText(`locationRequestReply.${requestStatus}`)}
            </p>
          ) : null}
          {!mine && !requestStatus ? (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={(event) => runMessageAction(event, onApproveLocationRequest)}
                className="flex h-10 items-center justify-center gap-1.5 rounded-2xl bg-emerald-600 px-3 text-xs font-black text-white"
              >
                <HiOutlineShieldCheck />
                {t("messages.approve")}
              </button>
              <button
                type="button"
                onClick={(event) => runMessageAction(event, onDeclineLocationRequest)}
                className="flex h-10 items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3 text-xs font-black text-slate-700"
              >
                <HiOutlineNoSymbol />
                {i18nText("locationRequestReply.decline")}
              </button>
            </div>
          ) : null}
          {timeLine}
        </div>
      </div>
    );
  }

  if (mediaType === "location_share" && metadata.live && metadata.shareId) {
    return (
      <div className={`flex min-w-0 ${mine ? "justify-end" : "justify-start"}`}>
        <div className={`${bubbleClass} kt-message-pressable relative`} {...pressProps}>
          <LiveLocationMessage
            mine={mine}
            shareId={metadata.shareId}
            expiresAt={metadata.expiresAt}
            name={mine ? "" : metadata.sharerName || otherName}
          />
          {timeLine}
        </div>
      </div>
    );
  }

  if (mediaType === "location_share") {
    return (
      <div className={`flex min-w-0 ${mine ? "justify-end" : "justify-start"}`}>
        <div className={`${bubbleClass} kt-message-pressable relative`} {...pressProps}>
          {quote}
          <div className="flex items-start gap-3">
            <span className={`mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-2xl ${mine ? "bg-white/10 text-white" : "bg-sky-50 text-sky-700"}`}>
              <HiOutlineMapPin />
            </span>
            <div className="min-w-0">
              <p className="font-black">{mine ? t("messages.locationSharing") : t("messages.locationUpdate")}</p>
              <p className={mine ? "text-white/80" : "text-slate-600"}>{locationText(message) || t("messages.locationBeingShared")}</p>
            </div>
          </div>
          {hasSharedMapPoint ? (
            <button
              type="button"
              onClick={(event) => runMessageAction(event, onOpenSharedLocation)}
              className={`mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-2xl px-3 text-xs font-black ${
                mine ? "bg-white text-slate-950" : "bg-sky-600 text-white"
              }`}
            >
              <HiOutlineMapPin />
              {t("messages.openAreaView")}
            </button>
          ) : null}
          {timeLine}
        </div>
      </div>
    );
  }

  return (
    <div className={`flex min-w-0 ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`${bubbleClass} kt-message-pressable relative`} {...pressProps}>
        {quote}
        {metadata.urmallCard ? <UrMallChatCard card={metadata.urmallCard} mine={mine} /> : null}
        {mediaType === "image" && mediaUrl ? (
          <MessageImage mediaUrl={mediaUrl} alt={t("messages.photo")} pending={message.pending} className="mb-2" />
        ) : null}
        {["image", "video"].includes(mediaType) && media.loading ? (
          <span className="mb-2 block h-36 w-full animate-pulse rounded-2xl bg-slate-200/70" aria-hidden="true" />
        ) : null}
        {media.failed ? (
          <p className={`mb-2 text-xs font-bold ${mine ? "text-white/60" : "text-slate-400"}`}>{i18nText("exploreMessagesFix.mediaUnavailable")}</p>
        ) : null}
        {mediaType === "video" && mediaUrl ? (
          <video controls playsInline preload="metadata" src={mediaUrl} className="mb-2 max-h-72 w-full rounded-2xl bg-black" onClick={stop} />
        ) : null}
        {!mine && actorName ? (
          <p className="mb-1 text-[10px] font-black uppercase tracking-[0.14em] text-sky-700">{actorName}</p>
        ) : null}
        {mine && senderLabel ? (
          <p className="mb-1 text-[10px] font-black uppercase tracking-[0.14em] text-white/60">{senderLabel}</p>
        ) : null}
        {mediaType === "audio" && !media.failed ? (
          <VoiceNotePlayer
            src={mediaUrl}
            seed={message.id}
            durationHint={Number(metadata.durationSeconds) || 0}
            loading={media.loading || message.pending}
            tone={mine ? "dark" : "light"}
            className={message.body ? "mb-2" : ""}
          />
        ) : null}
        {message.body ? <p className="whitespace-pre-wrap">{metadata.textKey === "locationDeclined" ? locationText(message) : message.body}</p> : mediaType === "audio" ? null : mediaType === "image" ? <p>{t("messages.photo")}</p> : mediaType === "video" ? <p>{i18nText("exploreMessagesFix.previewVideo")}</p> : null}
        {timeLine}
      </div>
    </div>
  );
}
