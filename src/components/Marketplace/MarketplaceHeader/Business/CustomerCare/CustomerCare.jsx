import { forgetSellerChatRead, showSellerChatRead, showSellerMessageRow, useSellerCustomerCare } from "../../../../../Backend/hooks/useSellerCustomerCare";
import { showSellerBadgeRead } from "../../../../../Backend/hooks/useSellerHeader";
import { LiveRecordingStrip } from "../../../../shared/recording/LiveRecording";
import { useVoiceRecorder } from "../../../../shared/voice/useVoiceRecorder";
import { VoiceNoteDraft } from "../../../../shared/voice/VoiceNotePlayer";
import VoiceRecordButton from "../../../../shared/voice/VoiceRecordButton";
import RecentConversations from "./RecentConversations";
import { useEffect, useMemo, useRef, useState } from "react";
import AiAssistButton from "../../../../ai/AiAssistButton";
import { fetchBuyerProductForAssistant } from "../../../../../Backend/services/marketplace/buyerMarketplaceService";
import { productFactsForAi } from "../../../../../Backend/services/ai/urmallAiModels";
import { Check, ImagePlus, Send, X } from "lucide-react";
import {
  markSellerConversationRead,
  sendSellerMarketplaceMessage,
  subscribeSellerMarketplaceMessages,
} from "../../../../../Backend/services/marketplace/sellerCustomerCareService";
import { optimizeImageFile } from "../../../../../Backend/services/marketplace/imageOptimization";
import { inlineErrorMessage } from "../../../../../Backend/services/friendlyErrorService";
import { useI18n, t } from "../../../../../i18n";
import AppBackTab from "../../../../shared/AppBackTab";
import MessagePrivacyNotice from "../../../../shared/MessagePrivacyNotice";
import { useKeyboardAwareConversation } from "../../../../../Backend/hooks/useKeyboardAwareConversation";
import { useAiScreen } from "../../../../../Backend/services/ai/aiScreenContext";
import { t as i18nText } from "../../../../../i18n/index";
import AppPortal from "../../../../shared/AppPortal";
import { NAV_TRANSITION_MS } from "../../../../shared/navigationMotion";
import { useMarketplaceMessageActions } from "../../../../../Backend/hooks/useMarketplaceMessageActions";
import { ComposerContextBar } from "../../../../shared/messageActions/MessageActionParts";
import MarketplaceChatMessages from "../../../MarketplaceChatMessages";
import { addDeliveredMessage } from "../../../../../Backend/services/marketplace/marketplaceLiveMessages";
import { useAppReturn } from "../../../../../Backend/hooks/useAppReturn";
import { useBrowserBack } from "../../../../../Backend/hooks/useBrowserBack";
import useUnsentReply from "../../../../../Backend/hooks/useUnsentReply";

const CONVERSATION_TRANSITION_MS = NAV_TRANSITION_MS;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(t("urmall.biz.care.readFileFail")));
    reader.readAsDataURL(file);
  });
}

export default function CustomerCare({ onBack, initialChat = null } = {}) {
  useI18n();
  const { conversations, loading, reload } = useSellerCustomerCare();
  // A tapped message notification opens that buyer's chat straight away
  // (only for the store open on this dashboard; another store's chat is
  // found in its own Messages).
  const initialChatHandledRef = useRef(false);
  useEffect(() => {
    if (initialChatHandledRef.current || !initialChat?.buyerId || !conversations.length) return;
    const conversation = conversations.find((item) => item.id === initialChat.buyerId
      && (!initialChat.businessId || !item.businessId || item.businessId === initialChat.businessId));
    if (!conversation) return;
    initialChatHandledRef.current = true;
    openConversation(conversation, { slide: false });
    // openConversation only uses state setters and this conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversations, initialChat]);

  const [activeId, setActiveId] = useState("");
  const [closingConversation, setClosingConversation] = useState(null);
  const [conversationAction, setConversationAction] = useState("idle");
  const [reply, setReply] = useState("");
  const [attachment, setAttachment] = useState(null);
  // Voice notes: the same recorder and player as Explore messages.
  const voice = useVoiceRecorder({
    module: "marketplace",
    onRecorded: ({ dataUrl, seconds }) => {
      setAttachment({ kind: "audio", dataUrl, seconds });
      setSendError("");
    },
    onError: (message) => setSendError(message),
  });
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  // Optimistic copies of just-sent messages, keyed by conversation id, so a
  // reply shows in the thread immediately without waiting for a reload.
  const [echoes, setEchoes] = useState([]);
  const transitionTimerRef = useRef(null);
  const fileInputRef = useRef(null);
  const replyInputRef = useRef(null);
  const threadScrollRef = useRef(null);
  const threadEndRef = useRef(null);
  const standalone = Boolean(onBack);

  const activeConversation = useMemo(
    () => (activeId ? conversations.find((conversation) => conversation.id === activeId) || null : null),
    [activeId, conversations],
  );
  // Back leaves an open chat for the list first.
  useBrowserBack(Boolean(activeConversation), closeConversation, "seller-message-conversation", { transient: true });
  useUnsentReply(
    activeConversation?.businessId ? `urmall:business-messages:${activeConversation.businessId}:${activeConversation.buyerId || activeConversation.id}` : "",
    setReply,
  );
  const visibleConversation = activeConversation || closingConversation;
  const activeConversationRef = useRef(null);
  activeConversationRef.current = activeConversation;

  const threadMessages = useMemo(() => {
    if (!visibleConversation) return [];
    const serverMessages = visibleConversation.messages || [];
    const serverIds = new Set(serverMessages.map((message) => message.id));
    const pending = echoes
      .filter((echo) => echo.conversationId === visibleConversation.id && !serverIds.has(echo.message.id))
      .map((echo) => echo.message);
    return [...serverMessages, ...pending].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  }, [echoes, visibleConversation]);
  const chat = useMarketplaceMessageActions({
    myRole: "seller",
    otherName: visibleConversation?.buyerName || t("urmall.biz.stats.buyer"),
    threadKey: visibleConversation?.id || "",
    onChanged: () => reload?.(),
  });
  const chatContextKey = chat.context ? `${chat.context.mode}:${chat.context.message.id}` : "";
  useEffect(() => {
    if (!chatContextKey) return;
    if (chat.context.mode === "edit") {
      setReply(chat.context.message.text || "");
      setAttachment(null);
    }
    replyInputRef.current?.focus();
    // chatContextKey names the message being replied to or edited.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatContextKey]);
  const keyboard = useKeyboardAwareConversation({
    activeKey: visibleConversation?.id || "",
    itemCount: threadMessages.length,
    threadRef: threadScrollRef,
  });

  // KAI sees the open customer conversation and can suggest replies in the
  // seller's voice; one is sent only when the person presses Send on it.
  useAiScreen(() => (activeConversation
    ? {
        id: "urmall-seller-customer-chat",
        title: i18nText("ui.literals.kc68c850fef94", { value0: activeConversation.buyerName || "a customer" }),
        describe: () => [
          `The person is the seller, replying to a customer in their UrMall workspace.`,
          activeConversation.productName ? `The conversation is about the product "${activeConversation.productName}".` : "",
          activeConversation.topic ? `Topic: ${activeConversation.topic}.` : "",
        ].filter(Boolean).join(" "),
        messaging: {
          thread: () => ({
            with: activeConversation.buyerName || "the customer",
            messages: threadMessages.map((item) => ({
              from: item.from === "seller" ? "me" : "them",
              text: item.text || (item.mediaUrl ? "[image]" : ""),
            })),
          }),
          send: (text) => deliverReply(text, null, { fromAssistant: true }),
          setDraft: (text) => setReply(text),
        },
      }
    : {
        id: "urmall-seller-customer-care",
        title: i18nText("ui.literals.k6d0e9ee148e5"),
        describe: () => `The person is the seller looking at their customer conversations (${conversations.length} in total). They can open one to reply.`,
      }));

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  // Coming back to KunThai reconnects the live feed and reads the list again.
  const [liveEpoch, setLiveEpoch] = useState(0);
  useAppReturn(() => {
    setLiveEpoch((current) => current + 1);
    reload?.();
  });

  useEffect(() => {
    let unsubscribe = null;
    let active = true;

    subscribeSellerMarketplaceMessages((row) => {
      // One thread per buyer: the buyer's message shows at once in it and on
      // the list; one quiet read confirms it.
      if (row?.buyer_id) setEchoes((current) => addDeliveredMessage(current, row.buyer_id, row, "seller"));
      showSellerMessageRow(row, "INSERT");
      // That buyer's chat is open: they see "Seen" now, not on the next visit.
      const open = activeConversationRef.current;
      if (open && row?.buyer_id && (open.buyerId === row.buyer_id || open.id === row.buyer_id) && (row.sender_role || "buyer") === "buyer") {
        readConversation(open);
      }
    }, {
      // Edits and deletes for everyone from the buyer, and the receipts on
      // the store's own replies (Delivered, Seen).
      onUpdate: (row) => showSellerMessageRow(row, "UPDATE"),
    })
      .then((cleanup) => {
        if (active) {
          unsubscribe = cleanup;
        } else {
          cleanup?.();
        }
      })
      .catch(() => {
        // Realtime is an enhancement; window events still refresh the list.
      });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [liveEpoch]);

  // Read on this phone at once (the list, the badge), then on the server.
  // Always asked of the server, which only touches still-unread rows: the list
  // on screen can be older than the notification that opened this chat.
  function readConversation(conversation) {
    showSellerChatRead(conversation.id);
    showSellerBadgeRead(conversation.buyerId);
    markSellerConversationRead(conversation).catch(() => forgetSellerChatRead(conversation.id));
  }

  function clearTransitionTimer() {
    if (transitionTimerRef.current) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  }

  function closeConversation() {
    if (!activeConversation) return;

    clearTransitionTimer();
    setClosingConversation(activeConversation);
    setActiveId("");
    setConversationAction("pop");
    transitionTimerRef.current = window.setTimeout(() => {
      setClosingConversation(null);
      setConversationAction("idle");
      transitionTimerRef.current = null;
    }, CONVERSATION_TRANSITION_MS);
  }

  function renderListHeader() {
    if (!standalone) return null;

    return (
      <header className="kt-header-glass flex min-h-16 shrink-0 items-center gap-3 px-3 py-2 sm:px-4">
        <AppBackTab
          onBack={onBack}
          label={t("urmall.biz.reg.backToDashboard")}
          historyKey="marketplace-seller-messages"
          useHistoryLayer={false}
        />
        <div className="min-w-0">
          <p className="text-xs font-black uppercase text-emerald-700">{t("urmall.biz.dash.messages")}</p>
          <h1 className="truncate text-lg font-black text-gray-950">{t("urmall.biz.care.buyerMessages")}</h1>
          <p className="truncate text-xs font-bold text-gray-500">{t("urmall.biz.care.listSubtitle")}</p>
        </div>
      </header>
    );
  }

  if (loading) {
    return (
      <section className={standalone ? "flex h-full flex-col bg-gray-50" : "rounded-xl border border-gray-200 bg-white p-5 shadow-sm"} aria-busy="true">
        {renderListHeader()}
        <div className={standalone ? "min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8" : ""}>
          <div className={standalone ? "rounded-xl border border-gray-200 bg-white p-5 shadow-sm" : ""}>
            <div className="h-5 w-44 animate-pulse rounded bg-gray-200" />
            <div className="mt-4 space-y-3">
              {[0, 1, 2].map((item) => (
                <div key={item} className="h-16 animate-pulse rounded-lg bg-gray-100" />
              ))}
            </div>
          </div>
        </div>
      </section>
    );
  }

  async function handleImageSelected(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!file.type?.startsWith("image/")) {
      setSendError(t("urmall.biz.care.selectImage"));
      return;
    }

    try {
      const dataUrl = await readFileAsDataUrl(await optimizeImageFile(file, "message"));
      setAttachment({ dataUrl, name: file.name || t("urmall.biz.care.selectedPhoto") });
      setSendError("");
    } catch (err) {
      setSendError(inlineErrorMessage(err, t("urmall.biz.care.prepareFail")));
    }
  }

  async function sendReply(event) {
    event.preventDefault();
    const text = reply.trim();
    if (chat.editing) {
      if (!text) return;
      setReply("");
      await chat.submitEdit(text);
      return;
    }
    if ((!text && !attachment) || !activeConversation || sending) return;
    await deliverReply(text, attachment, { replyTo: chat.replyFields() });
  }

  // The one way a reply is sent — from the reply box, or from a KAI suggestion
  // the person pressed Send on (fromAssistant: the reply box is left as it is,
  // and a failure is reported back to KAI's card).
  async function deliverReply(text, pendingAttachment, { fromAssistant = false, replyTo = {} } = {}) {
    const conversation = activeConversation;
    if ((!text && !pendingAttachment) || !conversation) {
      if (fromAssistant) throw new Error(t("urmall.biz.care.sendFail"));
      return;
    }
    if (sending && fromAssistant) throw new Error(t("urmall.biz.care.sendFail"));
    const tempId = `pending-${Date.now()}`;
    const optimisticMessage = {
      id: tempId,
      from: "seller",
      text,
      mediaUrl: pendingAttachment?.dataUrl || "",
      mediaType: pendingAttachment ? (pendingAttachment.kind === "audio" ? "audio" : "image") : "text",
      createdAt: new Date().toISOString(),
      pending: true,
      replyToId: replyTo.replyToId || "",
      replySnapshot: replyTo.replySnapshot || null,
    };

    setEchoes((current) => [...current, { conversationId: conversation.id, message: optimisticMessage }]);
    if (!fromAssistant) {
      setReply("");
      setAttachment(null);
    }
    setSendError("");
    setSending(true);

    try {
      const savedMessage = await sendSellerMarketplaceMessage(conversation, text, {
        mediaUrl: pendingAttachment?.dataUrl || "",
        mediaType: pendingAttachment?.kind === "audio" ? "audio" : "image",
        replyToId: replyTo.replyToId || "",
      });
      if (replyTo.replyToId) chat.cancelContext();
      setEchoes((current) =>
        current.map((echo) => (echo.message.id === tempId ? { ...echo, message: savedMessage } : echo)),
      );
    } catch (err) {
      setEchoes((current) => current.filter((echo) => echo.message.id !== tempId));
      if (fromAssistant) throw err;
      setReply(text);
      setAttachment(pendingAttachment);
      setSendError(inlineErrorMessage(err, t("urmall.biz.care.sendFail")));
    } finally {
      setSending(false);
    }
  }


  function openConversation(conversation, { slide = true } = {}) {
    clearTransitionTimer();
    setSendError("");
    setClosingConversation(null);
    setConversationAction(slide ? "push" : "idle");
    setActiveId(conversation.id);
    transitionTimerRef.current = window.setTimeout(() => {
      setConversationAction("idle");
      transitionTimerRef.current = null;
    }, CONVERSATION_TRANSITION_MS);

    readConversation(conversation);
  }

  // Replies KAI drafts go into the reply box; the seller still presses
  // Send. The product is looked up from UrMall so drafts can cite real details.
  function buildReplyAiRequest(conversation) {
    const messages = threadMessages
      .filter((message) => !message.pending && message.text)
      .map((message) => ({ from: message.from === "seller" ? "seller" : "buyer", text: message.text }));
    const draft = reply;
    return {
      surface: "urmall",
      screen: "seller customer conversation",
      title: t("ai.seller.careTitle"),
      sourceLabel: t("ai.seller.yourReply"),
      text: draft,
      hidePrompts: true,
      hideAsk: true,
      task: draft.trim() ? "" : "urmall.customer_reply",
      actions: ["urmall.customer_reply", "urmall.conversation_summary", "text.improve", "text.translate"],
      buildInput: async (task) => {
        if (task !== "urmall.customer_reply" && task !== "urmall.conversation_summary") return {};
        const product = task === "urmall.customer_reply" && conversation.productId
          ? await fetchBuyerProductForAssistant(conversation.productId).catch(() => null)
          : null;
        return { messages, draft, ...(product ? { listing: productFactsForAi(product, { detail: true }) } : {}) };
      },
      onInsert: (text) => setReply(String(text || "")),
    };
  }

  function renderConversation(conversation) {
    if (!conversation) return null;

    const panelClass = conversationAction === "push"
      ? "kt-explore-stack-enter"
      : conversationAction === "pop"
        ? "kt-explore-stack-leave-right"
        : "translate-x-0";
    const canSend = Boolean(reply.trim() || attachment) && !sending && !voice.recording && !voice.saving;

    return (
      <section className={`kt-conversation-screen absolute inset-0 z-10 flex flex-col bg-gray-50 ${panelClass}`} data-back-swipe-scope>
        <div className="kt-chat-top bg-white">
        <header className="kt-header-glass flex min-h-16 shrink-0 items-center gap-3 px-3 py-2 sm:px-4">
          <AppBackTab
            onBack={closeConversation}
            label={t("urmall.biz.care.backToMessages")}
            historyKey="marketplace-seller-message-conversation"
            useHistoryLayer={false}
          />
          <div className="min-w-0">
            <p className="text-xs font-black uppercase text-emerald-700">
              {conversation.productName ? t("urmall.biz.care.productMessage") : t("urmall.biz.care.urmallMessage")}
            </p>
            <h3 className="truncate text-lg font-black text-gray-950">{conversation.buyerName || t("urmall.biz.stats.buyer")}</h3>
            <p className="truncate text-xs font-bold text-gray-500">{conversation.topic || conversation.preview}</p>
          </div>
        </header>

        <MessagePrivacyNotice compact variant="urmall" />
        </div>

        <div ref={threadScrollRef} className="kt-message-thread space-y-3 px-4 py-4 sm:px-6 lg:px-8">
          <MarketplaceChatMessages
            messages={chat.visible(threadMessages)}
            myRole="seller"
            chat={chat}
            threadRef={threadScrollRef}
            attachmentAlt={t("urmall.biz.care.msgAttachment")}
            sendingLabel={t("urmall.biz.care.sendingMsg")}
          />
          <div ref={threadEndRef} />
        </div>

        {sendError && <p className="mx-4 shrink-0 rounded-lg bg-red-50 p-3 text-sm font-bold text-red-700 sm:mx-6 lg:mx-8">{sendError}</p>}

        <form
          onSubmit={sendReply}
          className="kt-message-composer border-t border-gray-200 bg-white px-3 pt-3 shadow-[0_-10px_30px_rgba(15,23,42,0.05)]"
          data-focused={keyboard.focused ? "true" : "false"}
        >
          <ComposerContextBar
            context={chat.context}
            accent="emerald"
            onCancel={() => {
              if (chat.editing) setReply("");
              chat.cancelContext();
            }}
          />
          {attachment?.kind === "audio" ? (
            <VoiceNoteDraft
              className="mb-2"
              dataUrl={attachment.dataUrl}
              seconds={attachment.seconds}
              onRemove={() => setAttachment(null)}
              removeLabel={t("urmall.biz.care.removeAttachment")}
            />
          ) : attachment ? (
            <div className="mb-2 flex items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 p-2">
              <img src={attachment.dataUrl} alt={t("urmall.biz.care.selectedAttachment")} className="h-12 w-12 rounded-lg object-cover" />
              <p className="min-w-0 flex-1 truncate text-sm font-black text-gray-950">{t("urmall.biz.care.photoReady")}</p>
              <button
                type="button"
                onClick={() => setAttachment(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-gray-500"
                aria-label={t("urmall.biz.care.removeAttachment")}
              >
                <X size={16} />
              </button>
            </div>
          ) : null}
          <div className="kt-message-composer-row flex w-full gap-2">
            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageSelected} />
            {chat.editing ? null : (
              <>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500 hover:bg-gray-200"
                  aria-label={t("urmall.biz.care.attachImage")}
                >
                  <ImagePlus size={18} />
                </button>
                <AiAssistButton size="icon" getRequest={() => buildReplyAiRequest(conversation)} label={t("ai.seller.draftReply")} />
              </>
            )}
            {voice.recording ? (
              <LiveRecordingStrip
                stream={voice.stream}
                seconds={voice.seconds}
                starting={voice.starting}
                label={t("voiceNotes.recording")}
                onCancel={() => voice.discard()}
                cancelLabel={t("voiceNotes.discard")}
              />
            ) : (
              <input
                ref={replyInputRef}
                value={reply}
                onChange={(event) => setReply(event.target.value)}
                onPointerDown={keyboard.handleInputPointerDown}
                onFocus={keyboard.handleInputFocus}
                onBlur={keyboard.handleInputBlur}
                placeholder={t("urmall.biz.care.replyPlaceholder")}
                enterKeyHint="send"
                autoComplete="off"
                className="min-w-0 flex-1 rounded-2xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm font-semibold outline-none transition focus:border-emerald-400 focus:bg-white focus:ring-4 focus:ring-emerald-100"
              />
            )}
            {voice.supported && !chat.editing ? (
              <VoiceRecordButton
                recording={voice.recording}
                disabled={sending}
                onClick={() => {
                  if (!voice.recording) setAttachment(null);
                  voice.toggle();
                }}
              />
            ) : null}
            <button
              type="submit"
              disabled={!canSend}
              aria-label={chat.editing ? i18nText("messageActions.save") : t("urmall.biz.care.reply")}
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-emerald-600 px-3 text-sm sm:px-4 font-black text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {chat.editing ? <Check size={16} /> : <Send size={16} />}
              <span className="hidden sm:inline">{chat.editing ? i18nText("messageActions.save") : t("urmall.biz.care.reply")}</span>
            </button>
          </div>
        </form>
      </section>
    );
  }

  const content = (
    <>
      <section
        aria-hidden={Boolean(visibleConversation)}
        inert={visibleConversation ? "true" : undefined}
        className={`absolute inset-0 ${standalone ? "flex flex-col" : "overflow-y-auto"}`}
      >
        {renderListHeader()}
        <div className={standalone ? "min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-8" : ""}>
          <div className="mb-4"><MessagePrivacyNotice variant="urmall" /></div>
          <RecentConversations conversations={conversations} onOpen={openConversation} activeId={activeConversation?.id} />
        </div>
      </section>
      {renderConversation(visibleConversation)}
    </>
  );

  // Only the full-screen conversation (dashboard card, not the Messages
  // screen) is portaled. Portaling the whole screen moved it out of the
  // seller's Messages panel and left that panel blank.
  if (visibleConversation && !standalone) {
    return (
      <AppPortal>
        <section className="kt-mobile-screen kt-safe-screen fixed inset-0 z-[1300] overflow-hidden overscroll-none bg-gray-50">
          {content}
        </section>
      </AppPortal>
    );
  }

  return (
    <section className={`relative overflow-hidden overscroll-none bg-gray-50 ${standalone ? "h-full" : "min-h-[calc(100dvh-9rem)]"}`}>
      {content}
    </section>
  );
}
