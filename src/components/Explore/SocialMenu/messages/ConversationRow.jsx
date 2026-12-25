import { Store, Wrench } from "lucide-react";

import Avatar from "../../shared/Avatar";
import { t as i18nText } from "../../../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../i18n/index.js";
import { isTopicOwner, messagePreviewParts } from "../../../../Backend/services/explore/messageInboxModels.js";
import { topicTitle } from "../../../../Backend/services/explore/topicChatText.js";
import { resizedImageUrl } from "../../../../Backend/lib/imageProxy";
import UserVerificationBadge from "../../shared/verification/UserVerificationBadge";
import Photo from "../../../shared/Photo";

// A UrMall / Services chat shows the item's picture (or a service icon) with
// the person's photo on its corner, like a marketplace chat.
function TopicThumb({ conversation, user }) {
  const imageUrl = conversation.topic?.imageUrl || "";
  const Icon = conversation.topicKind === "service" ? Wrench : Store;
  return (
    <span className="relative block h-12 w-12">
      <span className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-2xl bg-emerald-50 text-emerald-700">
        {imageUrl ? (
          <Photo src={resizedImageUrl(imageUrl, { width: 160, quality: 70 })} alt="" className="h-full w-full object-cover" />
        ) : (
          <Icon size={20} aria-hidden="true" />
        )}
      </span>
      <span className="absolute -bottom-1 -right-1">
        <Avatar name={user.displayName} src={user.avatarUrl} size="xs" />
      </span>
    </span>
  );
}

function topicSideLabel(conversation, currentUserId) {
  const mine = isTopicOwner(conversation, currentUserId);
  if (conversation.topicKind === "service") return i18nText(mine ? "urmallPeople.inbox.customer" : "urmallPeople.inbox.provider");
  return i18nText(mine ? "urmallPeople.inbox.selling" : "urmallPeople.inbox.buying");
}

function getOtherParticipant(conversation, currentUserId) {
  if (conversation.counterpart) return conversation.counterpart;
  const otherId = conversation.participantIds?.find((id) => id !== currentUserId);
  return conversation.participants?.[otherId] || {};
}

// The last message in the viewer's language ("Photo", "Voice note", …).
function getConversationPreview(conversation, username) {
  const message = conversation.lastMessage;
  if (!message) return `@${username || "user"}`;
  const parts = messagePreviewParts(message);
  if (parts.text) return parts.text;
  return parts.key ? i18nText(`${parts.namespace || "exploreMessagesFix"}.${parts.key}`) : `@${username || "user"}`;
}

export default function ConversationRow({ conversation, currentUserId, onOpen, onRespond, request = false }) {
  useUiLocale();
  const user = getOtherParticipant(conversation, currentUserId);
  const topic = conversation.topicKind ? topicTitle(conversation) : "";

  return (
    <div className={`rounded-[24px] border shadow-sm transition ${
        conversation.unreadCount
          ? "border-sky-100 bg-sky-50/90 hover:bg-sky-100/80"
          : "border-slate-200 bg-white hover:bg-slate-50"
      }`}>
      <button type="button" onClick={() => onOpen(conversation)} className="flex w-full items-center gap-3 p-4 text-left" aria-label={i18nText("ui.literals.kee4a237f453a", { value0: user.displayName || i18nText("ui.literals.kff4fc0276e96") })}>
        <span className="flex-none">
          {topic ? <TopicThumb conversation={conversation} user={user} /> : <Avatar name={user.displayName} src={user.avatarUrl} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-black text-slate-950">
              {user.displayName || i18nText("ui.literals.kff4fc0276e96")}
              {topic ? <span className="font-bold text-slate-500"> · {topic}</span> : null}
            </span>
            {!topic && user.accountType !== "space" && user.userId ? (
              <UserVerificationBadge userId={user.userId} fallbackVerified={Boolean(user.verified)} size={14} className="-ml-1" />
            ) : null}
            {topic ? (
              <span className="flex-none rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-emerald-800">{topicSideLabel(conversation, currentUserId)}</span>
            ) : null}
            {user.accountType === "space" ? (
              <span className="flex-none rounded-full bg-sky-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-sky-700">{translateUi("Space")}</span>
            ) : null}
            {conversation.unreadCount ? (
              <span className="rounded-full bg-sky-600 px-2 py-0.5 text-[10px] font-black text-white">{conversation.unreadCount}</span>
            ) : null}
          </span>
          <span className="mt-1 block truncate text-sm font-semibold text-slate-500">
            {getConversationPreview(conversation, user.username)}
          </span>
        </span>
      </button>
      {request ? (
        <div className="flex gap-2 border-t border-slate-200 px-4 py-3">
          <button type="button" onClick={() => onRespond?.(conversation, true)} className="flex-1 rounded-2xl bg-sky-700 px-4 py-2.5 text-sm font-black text-white">
            {i18nText("ui.literals.kbb54db510a92")}
          </button>
          <button type="button" onClick={() => onRespond?.(conversation, false)} className="flex-1 rounded-2xl bg-slate-100 px-4 py-2.5 text-sm font-black text-slate-700">
            {i18nText("ui.literals.ke963907dac5c")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
