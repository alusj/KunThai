import AppBackTab from "../../../shared/AppBackTab";
import TopicChatBar from "./TopicChatBar";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Avatar from "../../shared/Avatar";
import {
  EXPLORE_MESSAGE_ACTIVITY_EVENT,
  fetchExploreMessageActivity,
  subscribeToExploreMessageActivity,
} from "../../../../Backend/services/explore/messageService";
import { canShowSeenFor, readExploreSettings } from "../../../../Backend/services/explore/preferencesService";
import { useKeyboardAwareConversation } from "../../../../Backend/hooks/useKeyboardAwareConversation";
import { useHideAiAssistant } from "../../../../Backend/services/ai/aiScreenContext";
import { useI18n } from "../../../../i18n";
import SpaceReplyAuthorButton from "../../shared/spaceReply/SpaceReplyAuthorButton";
import MessageBubble from "./MessageBubble";
import SwipeToReply from "../../../shared/messageActions/SwipeToReply";
import { messageReceiptState } from "../../../shared/messageActions/messageReceiptState.js";
import MessageComposer from "./MessageComposer";
import { t as i18nText } from "../../../../i18n/index";
import MessagePrivacyNotice from "../../../shared/MessagePrivacyNotice";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../../i18n/index.js";
import { PRESENCE_LABEL_KEYS, locationRequestAnswers } from "../../../../Backend/services/explore/messageInboxModels.js";
import { showToast } from "../../../../Backend/services/toastService";
import MessageActionMenu from "../../../shared/messageActions/MessageActionMenu";
import { copyMessageText, prepareImageForActions, readMenuAnchor, revealMessage, runImageAction, submitReport } from "../../../shared/messageActions/messageActionDom.js";
import { DeleteMessageDialog, ReportSheet } from "../../../shared/messageActions/MessageActionParts";
import { canStillEdit, messageActionKeys } from "../../../shared/messageActions/messageActionModel.js";
import UserVerificationBadge from "../../shared/verification/UserVerificationBadge";

// Scrolling this close to the top of a thread loads the page before it.
const LOAD_OLDER_THRESHOLD_PX = 80;

const TYPING_FRESH_MS = 12000;
const PRESENCE_FRESH_MS = 45000;
const PRESENCE_HEARTBEAT_MS = 25000;

function getOtherParticipant(conversation, currentUserId) {
  if (conversation?.counterpart) return conversation.counterpart;
  const otherId = conversation.participantIds?.find((id) => id !== currentUserId);
  return conversation.participants?.[otherId] || {};
}

function resolvePresenceLabel(peerActivity) {
  if (!peerActivity) return "";

  const settings = readExploreSettings().messages;
  const age = Date.now() - new Date(peerActivity.updatedAt || 0).getTime();
  if (!Number.isFinite(age) || age < 0) return "";

  if (age < TYPING_FRESH_MS && peerActivity.activity === "typing" && settings.showTypingStatus) {
    return "typing";
  }
  if (age < TYPING_FRESH_MS && peerActivity.activity === "recording" && settings.allowVoiceNotes) {
    return "recording";
  }
  if (age < PRESENCE_FRESH_MS && settings.showActiveStatus && ["active", "typing", "recording"].includes(peerActivity.activity)) {
    return "online";
  }
  return "";
}

function usePeerPresence(conversationId, peerUserId, onActivity) {
  const [presenceLabel, setPresenceLabel] = useState("");

  useEffect(() => {
    if (!conversationId) return undefined;
    return subscribeToExploreMessageActivity(conversationId);
  }, [conversationId]);

  // Let the other side know this user has the thread open. setActivity in
  // useExploreMessages already honors the "show active status" preference.
  useEffect(() => {
    if (!conversationId || !onActivity) return undefined;
    onActivity("active");
    const interval = window.setInterval(() => onActivity("active"), PRESENCE_HEARTBEAT_MS);
    return () => window.clearInterval(interval);
    // onActivity is recreated per render by the parent hook; conversation
    // identity is the meaningful trigger for the heartbeat lifecycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId || !peerUserId) {
      setPresenceLabel("");
      return undefined;
    }

    function refresh() {
      const match = fetchExploreMessageActivity().find(
        (item) => String(item.conversationId) === String(conversationId) && item.userId === peerUserId,
      );
      setPresenceLabel(resolvePresenceLabel(match));
    }

    refresh();
    window.addEventListener(EXPLORE_MESSAGE_ACTIVITY_EVENT, refresh);
    const interval = window.setInterval(refresh, 5000);
    return () => {
      window.removeEventListener(EXPLORE_MESSAGE_ACTIVITY_EVENT, refresh);
      window.clearInterval(interval);
    };
  }, [conversationId, peerUserId]);

  return presenceLabel;
}

export default function ConversationScreen({
  conversation,
  currentUserId,
  hasOlderMessages = false,
  loading = false,
  loadingOlderMessages = false,
  messages,
  onAction,
  onActivity,
  onBack,
  onLoadOlder,
  onSend,
  onViewProfile,
  replyingAs = "",
}) {
  // KAI is not offered in Explore messages.
  useHideAiAssistant();
  const { t } = useI18n();
  const user = getOtherParticipant(conversation, currentUserId);
  const peerIsSpace = user.accountType === "space" || Boolean(user.spaceId && !user.userId);
  // In a Space inbox every team reply is "ours"; elsewhere only my own.
  const isMine = (message) => (conversation?.spaceInbox
    ? message.senderId !== conversation.customerId
    : message.senderId === currentUserId);
  // Marks a reply someone else on the team sent. Who it was, the owner and
  // administrators see with the "!" on the message; the message itself never
  // carries the name (the customer receives it too).
  const teammateLabel = (message) => {
    if (!conversation?.spaceInbox || message.senderId === currentUserId || !isMine(message)) return "";
    return translateUi("Sent by your team");
  };
  const messagesRef = useRef(null);
  // Read receipts: mark the newest of my messages the other side has read.
  // "Seen" shows only when both this account and the other person share receipts.
  const peerUserId = user.userId;
  const [receiptsEnabled, setReceiptsEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    setReceiptsEnabled(false);
    canShowSeenFor(peerUserId).then((value) => { if (active) setReceiptsEnabled(value === true); }).catch(() => {});
    return () => { active = false; };
  }, [peerUserId]);
  const requestAnswers = useMemo(() => locationRequestAnswers(messages), [messages]);
  // My newest sent message carries the status word (Sent / Delivered / Seen);
  // the others show the ticks only. Seen needs read receipts on both sides.
  const lastOwnMessageId = [...messages].reverse().find((message) => isMine(message) && !message.pending)?.id || "";
  const receiptOf = (message) => (isMine(message)
    ? messageReceiptState({ pending: message.pending, deliveredAt: message.deliveredAt, seen: message.read, seenAllowed: receiptsEnabled })
    : "");
  const presenceState = usePeerPresence(conversation?.id, user.userId, onActivity);
  const presenceLabel = presenceState ? i18nText(`exploreMessagesFix.${PRESENCE_LABEL_KEYS[presenceState]}`) : "";
  const typingIndicator = presenceState === "typing" || presenceState === "recording";
  // Pin to the newest message only when the newest message changes, so
  // loading older pages above does not jump the thread to the bottom.
  const newestMessageKey = messages.length ? messages[messages.length - 1].id : "";
  const keyboard = useKeyboardAwareConversation({
    activeKey: conversation?.id || "",
    itemCount: newestMessageKey,
    threadRef: messagesRef,
  });
  const olderAnchorRef = useRef(null);
  // The long-press menu (one per thread), the delete choice, and the reply or
  // edit the composer is working on.
  const [menu, setMenu] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);
  const [composerContext, setComposerContext] = useState(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const otherName = user.displayName || user.username || "This user";

  useEffect(() => {
    setMenu(null);
    setDeleteTarget(null);
    setComposerContext(null);
  }, [conversation?.id]);

  function authorOf(senderId) {
    return senderId === currentUserId ? i18nText("messageActions.you") : otherName;
  }

  function snapshotOf(message) {
    return { senderId: message.senderId, body: message.body, type: message.type };
  }

  function hasMapPoint(message) {
    const metadata = message.metadata || {};
    if (message.type === "location_share" && metadata.live) return false;
    return (Number.isFinite(Number(metadata.lat ?? metadata.latitude)) && Number.isFinite(Number(metadata.lng ?? metadata.longitude)))
      || /\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)/.test(String(message.body || ""));
  }

  function openMenu(bubbleMessage, element) {
    const message = messages.find((item) => item.id === bubbleMessage.id) || bubbleMessage;
    const keys = messageActionKeys(
      { id: message.id, text: message.body, type: message.type, createdAt: message.createdAt, deletedAt: message.deletedAt, pending: message.pending },
      {
        // Edit and delete for everyone: only messages this account sent (not
        // a teammate's reply in a Space inbox).
        mine: message.senderId === currentUserId,
        canBlock: !peerIsSpace && !isMine(message),
        // Not a teammate's reply in a Space inbox.
        canReport: !isMine(message),
        hasMapPoint: hasMapPoint(message),
        hasImage: message.type === "image" && Boolean(message.mediaUrl),
      },
    );
    const placement = readMenuAnchor(element);
    if (!keys.length || !placement) return;
    const preview = {
      author: authorOf(message.senderId),
      text: message.body || (message.type === "image" ? i18nText("messageActions.photo") : ""),
      imageUrl: message.type === "image" ? element.querySelector("img")?.currentSrc || "" : "",
      photo: message.type === "image",
    };
    if (keys.includes("saveImage")) prepareImageForActions(message.mediaUrl);
    setMenu({ ...placement, element, keys, align: isMine(message) ? "end" : "start", message, preview });
  }

  async function runMenuAction(key) {
    const message = menu?.message;
    if (!message) return;
    if (key === "reply") {
      setComposerContext({ mode: "reply", message, author: authorOf(message.senderId), snapshot: snapshotOf(message) });
    } else if (key === "copy") {
      const copied = await copyMessageText(message.body);
      if (copied) showToast(i18nText("messageActions.copied"), "success");
    } else if (key === "edit") {
      setComposerContext({ mode: "edit", message, snapshot: snapshotOf(message) });
    } else if (key === "openArea") {
      onAction?.("openSharedLocation", { message, userId: user.userId });
    } else if (key === "delete") {
      setDeleteTarget(message);
    } else if (key === "deleteForMe") {
      onAction?.("deleteMessage", { message, userId: user.userId, forEveryone: false });
    } else if (key === "block") {
      onAction?.("blockUser", { message, userId: user.userId });
    } else if (key === "saveImage" || key === "copyImage") {
      runImageAction(key, message.mediaUrl);
    } else if (key === "report") {
      setReportTarget({ targetType: "explore_message", targetId: message.id });
    }
  }

  async function sendWithContext(payload) {
    const context = composerContext;
    if (context?.mode === "edit") {
      if (!canStillEdit(context.message)) {
        setComposerContext(null);
        return { ok: false, error: i18nText("messageActions.editExpired") };
      }
      const text = typeof payload === "string" ? payload : payload?.body;
      const result = await onAction?.("editMessage", { message: context.message, body: text });
      if (result?.ok !== false) setComposerContext(null);
      return result;
    }
    if (context?.mode === "reply") {
      const base = typeof payload === "string" ? { body: payload } : payload;
      const result = await onSend?.({ ...base, replyToId: context.message.id, replySnapshot: context.snapshot });
      if (result?.ok !== false) setComposerContext(null);
      return result;
    }
    return onSend?.(payload);
  }

  async function loadOlder() {
    const node = messagesRef.current;
    if (!node || !onLoadOlder || !hasOlderMessages || loadingOlderMessages) return;
    olderAnchorRef.current = { height: node.scrollHeight, top: node.scrollTop };
    await onLoadOlder();
  }

  function handleThreadScroll(event) {
    if (event.currentTarget.scrollTop < LOAD_OLDER_THRESHOLD_PX) loadOlder();
  }

  // Keep the reader's place after older messages are added above.
  useLayoutEffect(() => {
    const anchor = olderAnchorRef.current;
    const node = messagesRef.current;
    if (!anchor || !node) return;
    olderAnchorRef.current = null;
    node.scrollTop = node.scrollHeight - anchor.height + anchor.top;
  }, [messages.length]);

  function openPeerProfile() {
    if (!onViewProfile) return;
    if (peerIsSpace) {
      onViewProfile({
        ...user,
        identityType: "space",
        identityId: user.spaceId,
        actorType: "space",
        actorId: user.spaceId,
        spaceId: user.spaceId,
        userId: user.ownerUserId || "",
        ownerUserId: user.ownerUserId || "",
        accountType: "space",
      });
      return;
    }
    onViewProfile({
      userId: user.userId || "",
      displayName: user.displayName || "Profile",
      username: user.username || "",
      avatarUrl: user.avatarUrl || "",
      accountType: user.accountType || "personal",
    });
  }

  return (
    <section className="kt-conversation-screen flex min-w-0 flex-col bg-slate-50" data-back-swipe-scope>
      <div className="kt-chat-top bg-white">
      <div className="flex min-w-0 items-center gap-3 border-b border-slate-200 px-4 py-3">
        <AppBackTab onBack={onBack} label={i18nText("ui.literals.k0050d622ebf2")} historyKey="explore-conversation" transientLayer />
        <button
          type="button"
          onClick={openPeerProfile}
          className="kt-pressable relative flex-none rounded-full"
          aria-label={i18nText("ui.literals.ka7236c84a99b", { value0: user.displayName || i18nText("ui.literals.ka0fbee4e8361") })}
        >
          <Avatar name={user.displayName} src={user.avatarUrl} size="sm" />
          {presenceLabel ? (
            <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white bg-emerald-500" />
          ) : null}
        </button>
        <button type="button" onClick={openPeerProfile} className="kt-pressable min-w-0 rounded-lg text-left">
          <p className="flex max-w-full items-center gap-1.5 truncate text-left text-sm font-black text-slate-950">
            <span className="truncate">{user.displayName || i18nText("ui.literals.kff4fc0276e96")}</span>
            {!peerIsSpace && user.userId ? <UserVerificationBadge userId={user.userId} fallbackVerified={Boolean(user.verified)} size={15} /> : null}
            {peerIsSpace ? (
              <span className="flex-none rounded-full bg-sky-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-sky-700">{translateUi("Space")}</span>
            ) : null}
          </p>
          {presenceLabel ? (
            <p
              className={`block max-w-full truncate text-left text-xs font-black ${typingIndicator ? "text-emerald-600" : "text-emerald-500"}`}
              aria-live="polite"
            >
              {presenceLabel}
            </p>
          ) : (
            <p className="block max-w-full truncate text-left text-xs font-bold text-slate-500">
              @{user.username || i18nText("ui.literals.k12dea96fec20")}
            </p>
          )}
        </button>
      </div>

      <TopicChatBar conversation={conversation} />
      <MessagePrivacyNotice compact variant="explore" />
      {conversation?.spaceInbox && replyingAs ? (
        <p className="border-b border-sky-100 bg-sky-50 px-4 py-2 text-xs font-bold text-sky-800">
          {translateUi("Replying as {value0}. Your Space team shares this conversation.", { value0: replyingAs })}
        </p>
      ) : null}
      </div>

      <div ref={messagesRef} onScroll={handleThreadScroll} className="kt-message-thread space-y-3 px-4 py-4 kuntai-scrollbar-none">
        {hasOlderMessages ? (
          <button
            type="button"
            onClick={loadOlder}
            disabled={loadingOlderMessages}
            className="mx-auto block rounded-full bg-white px-4 py-1.5 text-xs font-black text-slate-600 shadow-sm disabled:opacity-60"
          >
            {loadingOlderMessages ? i18nText("exploreMessagesFix.loadingOlder") : i18nText("exploreMessagesFix.loadOlder")}
          </button>
        ) : null}
        {loading && !messages.length ? <ConversationMessagesSkeleton /> : null}
        {!loading && !messages.length ? (
          <div className="rounded-[24px] border border-dashed border-slate-300 bg-white p-6 text-center">
            <p className="text-sm font-black text-slate-950">{t("messages.startConversation")}</p>
            <p className="mt-1 text-sm text-slate-500">{t("messages.startConversationMsg")}</p>
          </div>
        ) : null}
        {messages.map((message) => (
          <SwipeToReply
            key={message.id}
            disabled={Boolean(message.pending || message.deletedAt)}
            onReply={() => setComposerContext({ mode: "reply", message, author: authorOf(message.senderId), snapshot: snapshotOf(message) })}
          >
          <MessageBubble
            message={translateUi(message)}
            mine={isMine(message)}
            receipt={receiptOf(message)}
            showReceiptLabel={message.id === lastOwnMessageId}
            selected={menu?.message?.id === message.id}
            senderLabel={teammateLabel(message)}
            replyAuthor={conversation?.spaceInbox && isMine(message) && !message.pending ? (
              <SpaceReplyAuthorButton
                currentUserId={currentUserId}
                id={message.id}
                kind="message"
                spaceId={conversation.spaceId}
                tone="dark"
                className="ms-1.5"
              />
            ) : null}
            otherUserName={otherName}
            quoteAuthor={message.replySnapshot ? authorOf(message.replySnapshot.senderId) : ""}
            onLongPress={openMenu}
            onOpenQuote={(replyToId) => revealMessage(messagesRef.current, replyToId)}
            onApproveLocationRequest={() => onAction?.("approveLocationRequest", { message, userId: user.userId })}
            onDeclineLocationRequest={() => onAction?.("declineLocationRequest", { message, userId: user.userId })}
            requestStatus={message.type === "location_request" ? requestAnswers[message.id] || "" : ""}
            onOpenSharedLocation={() => onAction?.("openSharedLocation", { message, userId: user.userId })}
          />
          </SwipeToReply>
        ))}
      </div>

      <MessageComposer
        conversationId={conversation.id}
        context={composerContext}
        focused={keyboard.focused}
        threadRef={messagesRef}
        onAction={onAction}
        onActivity={onActivity}
        onCancelContext={() => setComposerContext(null)}
        onInputBlur={keyboard.handleInputBlur}
        onInputFocus={keyboard.handleInputFocus}
        onInputPointerDown={keyboard.handleInputPointerDown}
        onSend={sendWithContext}
      />
      <MessageActionMenu
        state={menu}
        labels={{ openArea: t("messages.openAreaView"), block: t("messages.blockSender") }}
        onClose={closeMenu}
        onSelect={runMenuAction}
      />
      <DeleteMessageDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onChoose={(choice) => {
          const message = deleteTarget;
          setDeleteTarget(null);
          if (message) onAction?.("deleteMessage", { message, userId: user.userId, forEveryone: choice === "everyone" });
        }}
      />
      <ReportSheet
        open={Boolean(reportTarget)}
        onClose={() => setReportTarget(null)}
        onSubmit={async (answer) => {
          if (await submitReport(reportTarget, answer)) setReportTarget(null);
        }}
      />
    </section>
  );
}

function ConversationMessagesSkeleton() {
  useUiLocale();
  return (
    <div className="space-y-3" aria-label={i18nText("ui.literals.k22707c5d4fdd")} aria-busy="true">
      {["w-3/4", "ml-auto w-2/3", "w-4/5", "ml-auto w-1/2"].map((width, index) => (
        <div key={`${width}-${index}`} className={`${width} rounded-[20px] border border-slate-200 bg-white p-3`}>
          <div className="kt-startup-shimmer h-3 w-4/5 rounded-full" />
          <div className="kt-startup-shimmer mt-2 h-3 w-3/5 rounded-full" />
          <div className="kt-startup-shimmer mt-3 h-2 w-16 rounded-full" />
        </div>
      ))}
    </div>
  );
}
