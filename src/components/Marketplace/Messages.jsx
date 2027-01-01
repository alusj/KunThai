import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ImagePlus, MessageCircle, Send, X } from "lucide-react";
import AiAssistButton from "../ai/AiAssistButton";
import { productFactsForAi } from "../../Backend/services/ai/urmallAiModels";
import {
  announceBuyerMessages,
  fetchBuyerMessages,
  fetchBuyerProductForAssistant,
  markBuyerMarketplaceConversationRead,
  readCachedBuyerMessages,
  sendBuyerMarketplaceMessage,
  subscribeBuyerMarketplaceMessages,
} from "../../Backend/services/marketplace/buyerMarketplaceService";
import { formatMessageTime } from "../../Backend/utils/formatMessageTime";
import { LiveRecordingStrip } from "../shared/recording/LiveRecording";
import { useVoiceRecorder } from "../shared/voice/useVoiceRecorder";
import { VoiceNoteDraft } from "../shared/voice/VoiceNotePlayer";
import VoiceRecordButton from "../shared/voice/VoiceRecordButton";
import { optimizeImageFile } from "../../Backend/services/marketplace/imageOptimization";
import { inlineErrorMessage } from "../../Backend/services/friendlyErrorService";
import { useI18n, t } from "../../i18n";
import AppBackTab from "../shared/AppBackTab";
import MessagePrivacyNotice from "../shared/MessagePrivacyNotice";
import { useKeyboardAwareConversation } from "../../Backend/hooks/useKeyboardAwareConversation";
import { useAiScreen } from "../../Backend/services/ai/aiScreenContext";
import { t as i18nText } from "../../i18n/index";
import { uiText as translateUi, useI18n as useUiLocale } from "../../i18n/index.js";
import { NAV_TRANSITION_MS } from "../shared/navigationMotion";
import { invalidateCache } from "../../Backend/lib/queryCache";
import { useMarketplaceMessageActions } from "../../Backend/hooks/useMarketplaceMessageActions";
import { ComposerContextBar } from "../shared/messageActions/MessageActionParts";
import MarketplaceChatMessages from "./MarketplaceChatMessages";
import { addDeliveredMessage, conversationsWithReads, conversationsWithRow } from "../../Backend/services/marketplace/marketplaceLiveMessages";
import { useAppReturn } from "../../Backend/hooks/useAppReturn";
import useUnsentReply from "../../Backend/hooks/useUnsentReply";
import GrowingMessageField from "../shared/GrowingMessageField";
import { useBrowserBack } from "../../Backend/hooks/useBrowserBack";

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error(t("urmall.messages.fileReadFailed")));
    reader.readAsDataURL(file);
  });
}

export default function Messages({ active = true, initialConversationId = "", onBack, onInitialConversationHandled, onProductOpen }) {
  useI18n();
  // The list saved on this phone shows at once; a fresh copy replaces it.
  const [messages, setMessages] = useState(readCachedBuyerMessages);
  const [activeId, setActiveId] = useState("");
  const activeIdRef = useRef("");
  activeIdRef.current = activeId;
  const [closingMessage, setClosingMessage] = useState(null);
  const [screenAction, setScreenAction] = useState("idle");
  const [draft, setDraft] = useState("");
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
  const [loading, setLoading] = useState(() => !messages.length);
  const [error, setError] = useState("");
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  // Optimistic copies of just-sent messages so they render before the reload.
  const [echoes, setEchoes] = useState([]);
  const transitionTimerRef = useRef(null);
  const fileInputRef = useRef(null);
  const draftInputRef = useRef(null);
  const threadScrollRef = useRef(null);
  const threadEndRef = useRef(null);

  const activeMessage = useMemo(
    () => (activeId ? messages.find((message) => message.id === activeId) || null : null),
    [activeId, messages],
  );
  useUnsentReply(activeMessage?.businessId ? `urmall:messages:${activeMessage.businessId}` : "", setDraft);
  const visibleMessage = activeMessage || closingMessage;
  // Back leaves an open chat for the list, then the list for UrMall. Both
  // here, in this order: this screen stays built while it is closed.
  useBrowserBack(active, onBack, "urmall-messages", { transient: true });
  useBrowserBack(Boolean(active && activeMessage), closeConversation, "urmall-message-conversation", { transient: true });
  const unreadCount = messages.filter((message) => message.unread).length;

  const threadMessages = useMemo(() => {
    if (!visibleMessage) return [];
    const serverMessages = visibleMessage.messages || [];
    const serverIds = new Set(serverMessages.map((item) => item.id));
    const pending = echoes
      .filter((echo) => echo.conversationId === visibleMessage.id && !serverIds.has(echo.message.id))
      .map((echo) => echo.message);
    return [...serverMessages, ...pending].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  }, [echoes, visibleMessage]);
  const chat = useMarketplaceMessageActions({
    myRole: "buyer",
    otherName: visibleMessage?.sellerName || "",
    threadKey: visibleMessage?.id || "",
    onChanged: () => loadMessages({ silent: true }),
  });
  const chatContextKey = chat.context ? `${chat.context.mode}:${chat.context.message.id}` : "";
  useEffect(() => {
    if (!chatContextKey) return;
    if (chat.context.mode === "edit") {
      setDraft(chat.context.message.text || "");
      setAttachment(null);
    }
    draftInputRef.current?.focus();
    // chatContextKey names the message being replied to or edited.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatContextKey]);
  const keyboard = useKeyboardAwareConversation({
    activeKey: visibleMessage?.id || "",
    itemCount: threadMessages.length,
    threadRef: threadScrollRef,
  });

  const serverLoadedRef = useRef(false);
  // Counts the changes shown here first (a message, an opened chat): an answer
  // from the server that started before the newest one is older than the
  // screen and is left out. readAtRef: chat id -> the newest message read.
  const changesRef = useRef(0);
  const readAtRef = useRef(new Map());
  const confirmTimerRef = useRef(0);

  // What is on screen has already changed; one quiet read confirms a burst.
  function confirmSoon() {
    window.clearTimeout(confirmTimerRef.current);
    confirmTimerRef.current = window.setTimeout(() => loadMessages({ silent: true }), 900);
  }
  useEffect(() => () => window.clearTimeout(confirmTimerRef.current), []);

  // A message that arrived, was sent, edited, deleted or read: its chat shows
  // it at once and moves to the top of the list.
  function showRow(row, type) {
    changesRef.current += 1;
    setMessages((current) => conversationsWithRow(current, row, {
      type,
      myRole: "buyer",
      timeKey: "createdAt",
      labels: { deleted: t("messageActions.deleted"), voiceNote: t("voiceNotes.voiceNote") },
      matches: (conversation, message) => conversation.businessId === message.business_id,
    }));
    confirmSoon();
  }

  // Read on this phone at once (the list, the badge), then on the server.
  // Always asked of the server, which only touches still-unread rows: the
  // saved list can be older than the notification that opened this chat.
  function readConversation(conversation) {
    changesRef.current += 1;
    readAtRef.current.set(conversation.id, Math.max(0, ...(conversation.messages || []).map((message) => new Date(message.createdAt).getTime() || 0)));
    setMessages((current) => conversationsWithReads(current, readAtRef.current, "buyer"));
    announceBuyerMessages({ readBusinessId: conversation.businessId });
    markBuyerMarketplaceConversationRead(conversation)
      .catch(() => readAtRef.current.delete(conversation.id))
      .finally(confirmSoon);
  }

  async function loadMessages({ silent = false } = {}) {
    if (!silent) setLoading(true);
    setError("");

    try {
      const startedAfter = changesRef.current;
      const answer = await fetchBuyerMessages();
      serverLoadedRef.current = true;
      if (startedAfter !== changesRef.current) {
        confirmSoon();
        return;
      }
      const rows = conversationsWithReads(answer, readAtRef.current, "buyer");
      setMessages(rows);
      setActiveId((current) => (rows.some((row) => row.id === current) ? current : current ? "" : current));
    } catch (err) {
      serverLoadedRef.current = true;
      if (!silent) setError(inlineErrorMessage(err, t("urmall.messages.loadFailed")));
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    // With the saved list on screen, refresh quietly (no skeleton).
    loadMessages({ silent: messages.length > 0 });
    // Runs once on open; later refreshes come from realtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Coming back to KunThai reconnects the live feed and reads the list again.
  const [liveEpoch, setLiveEpoch] = useState(0);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  useAppReturn(() => {
    setLiveEpoch((current) => current + 1);
    // Live updates that would have cleared the 15 s query cache were missed
    // while the app was away, so the reload must not get the old copy back.
    invalidateCache("buyer-messages");
    loadMessages({ silent: true });
  });

  useEffect(() => {
    let unsubscribe = null;
    let active = true;

    subscribeBuyerMarketplaceMessages((row) => {
      // The seller's message shows at once in the chat and on the list; a
      // store not on the list yet comes with the quiet reload.
      const conversation = messagesRef.current.find((item) => item.businessId === row?.business_id);
      if (conversation) setEchoes((current) => addDeliveredMessage(current, conversation.id, row, "buyer"));
      showRow(row, "INSERT");
      // Its chat is open: the store sees "Seen" now, not on the next visit.
      if (conversation && conversation.id === activeIdRef.current && row?.sender_role === "seller") {
        readConversation({ ...conversation, messages: [...(conversation.messages || []), { id: row.id, from: "seller", createdAt: row.created_at }] });
      }
    }, {
      // Edits and deletes for everyone from the seller, and the receipts on
      // my own messages (Delivered, Seen).
      onUpdate: (row) => showRow(row, "UPDATE"),
    })
      .then((cleanup) => {
        if (active) {
          unsubscribe = cleanup;
        } else {
          cleanup?.();
        }
      })
      .catch(() => {
        // Realtime is an enhancement; the screen still loads on demand.
      });

    // My own message, sent here or from a product page.
    const onSent = (event) => {
      if (event.detail?.row?.sender_role === "buyer") showRow(event.detail.row, "INSERT");
    };
    window.addEventListener("marketplace-message-sent", onSent);

    return () => {
      active = false;
      window.removeEventListener("marketplace-message-sent", onSent);
      unsubscribe?.();
    };
    // Resubscribes when KunThai comes back (liveEpoch); what it calls only
    // uses state setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveEpoch]);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!initialConversationId || loading) return;
    // A notification names the store; the in-app list names the chat.
    const conversation = messages.find((message) => message.id === initialConversationId)
      || messages.find((message) => message.businessId === initialConversationId);
    if (conversation) {
      clearTransitionTimer();
      setClosingMessage(null);
      setSendError("");
      // Messages is already sliding in: the chat is shown in place, not
      // slid in a second time.
      setScreenAction("idle");
      setActiveId(conversation.id);
      readConversation(conversation);
    } else if (!serverLoadedRef.current) {
      // The saved list may not have this chat yet: wait for the server's.
      return;
    }
    onInitialConversationHandled?.();
    // readConversation only uses state setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialConversationId, loading, messages, onInitialConversationHandled]);

  function clearTransitionTimer() {
    if (transitionTimerRef.current) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  }

  async function openConversation(messageId) {
    clearTransitionTimer();
    setClosingMessage(null);
    setSendError("");
    setScreenAction("push");
    setActiveId(messageId);
    const conversation = messages.find((message) => message.id === messageId);
    if (conversation) readConversation(conversation);
    transitionTimerRef.current = window.setTimeout(() => {
      setScreenAction("idle");
      transitionTimerRef.current = null;
    }, NAV_TRANSITION_MS);
  }

  function closeConversation() {
    if (!activeMessage) return;

    clearTransitionTimer();
    setClosingMessage(activeMessage);
    setScreenAction("pop");
    setActiveId("");
    transitionTimerRef.current = window.setTimeout(() => {
      setClosingMessage(null);
      setScreenAction("idle");
      transitionTimerRef.current = null;
    }, NAV_TRANSITION_MS);
  }

  async function handleImageSelected(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!file.type?.startsWith("image/")) {
      setSendError(t("urmall.messages.selectImageFile"));
      return;
    }

    try {
      const dataUrl = await readFileAsDataUrl(await optimizeImageFile(file, "message"));
      setAttachment({ dataUrl, name: file.name || "Selected photo" });
      setSendError("");
    } catch (err) {
      setSendError(inlineErrorMessage(err, t("urmall.messages.imagePrepFailed")));
    }
  }

  async function sendReply(event) {
    event.preventDefault();
    const text = draft.trim();
    if (chat.editing) {
      if (!text) return;
      setDraft("");
      await chat.submitEdit(text);
      return;
    }
    if ((!text && !attachment) || !activeMessage || sending) return;
    await deliverReply(text, attachment, { reply: chat.replyFields() });
  }

  // The one way a reply is sent — from the reply box, or from a KAI suggestion
  // the person pressed Send on (fromAssistant: the reply box is left as it is,
  // and a failure is reported back to KAI's card).
  async function deliverReply(text, pendingAttachment, { fromAssistant = false, reply = {} } = {}) {
    const conversation = activeMessage;
    if ((!text && !pendingAttachment) || !conversation) {
      if (fromAssistant) throw new Error(t("urmall.messages.sendFailed"));
      return;
    }
    if (sending && fromAssistant) throw new Error(t("urmall.messages.sendFailed"));
    const tempId = `pending-${Date.now()}`;
    const optimisticMessage = {
      id: tempId,
      from: "buyer",
      text,
      mediaUrl: pendingAttachment?.dataUrl || "",
      mediaType: pendingAttachment ? (pendingAttachment.kind === "audio" ? "audio" : "image") : "text",
      createdAt: new Date().toISOString(),
      pending: true,
      replyToId: reply.replyToId || "",
      replySnapshot: reply.replySnapshot || null,
    };

    setEchoes((current) => [...current, { conversationId: conversation.id, message: optimisticMessage }]);
    if (!fromAssistant) {
      setDraft("");
      setAttachment(null);
    }
    setSendError("");
    setSending(true);

    try {
      const savedMessage = await sendBuyerMarketplaceMessage({
        seller: { id: conversation.businessId },
        product: conversation.productId
          ? { id: conversation.productId, name: conversation.productName, businessId: conversation.businessId }
          : null,
        topic: conversation.topic,
        message: text,
        messageType: conversation.type,
        mediaUrl: pendingAttachment?.dataUrl || "",
        mediaType: pendingAttachment?.kind === "audio" ? "audio" : "image",
        replyToId: reply.replyToId || "",
      });
      if (reply.replyToId) chat.cancelContext();
      setEchoes((current) =>
        current.map((echo) => (echo.message.id === tempId ? { ...echo, message: savedMessage } : echo)),
      );
    } catch (err) {
      setEchoes((current) => current.filter((echo) => echo.message.id !== tempId));
      if (fromAssistant) throw err;
      setDraft(text);
      setAttachment(pendingAttachment);
      setSendError(inlineErrorMessage(err, t("urmall.messages.sendFailed")));
    } finally {
      setSending(false);
    }
  }

  // KAI sees the open conversation and can suggest replies; one is sent only
  // when the person presses Send on it.
  useAiScreen(() => (activeMessage
    ? {
        id: "urmall-buyer-chat",
        title: i18nText("ui.literals.k50c89f0f04aa", { value0: activeMessage.sellerName || "a seller" }),
        describe: () => [
          `The person is a shopper chatting with the UrMall business "${activeMessage.sellerName || "seller"}" about "${activeMessage.topic || "an enquiry"}".`,
          activeMessage.productName ? `Product: ${activeMessage.productName}.` : "",
        ].filter(Boolean).join(" "),
        messaging: {
          thread: () => ({
            with: activeMessage.sellerName || "the seller",
            messages: threadMessages.map((item) => ({
              from: item.from === "buyer" ? "me" : "them",
              text: item.text || (item.mediaUrl ? "[image]" : ""),
            })),
          }),
          send: (text) => deliverReply(text, null, { fromAssistant: true }),
          setDraft: (text) => setDraft(text),
        },
      }
    : {
        id: "urmall-buyer-messages",
        title: i18nText("ui.literals.kf2ad33ecd417"),
        describe: () => `The person is viewing their UrMall conversations: ${messages.length} in total, ${unreadCount} unread. They can open one to reply.`,
      }));

  // KAI drafts messages the buyer could send; one lands in the reply box and
  // is only sent when the buyer presses Send. The product is looked up from
  // UrMall so drafts use real details.
  function buildBuyerAiRequest(conversation) {
    const messages = threadMessages
      .filter((item) => !item.pending && item.text)
      .map((item) => ({ from: item.from === "buyer" ? "buyer" : "seller", text: item.text }));
    return {
      surface: "urmall",
      screen: "buyer conversation with a business",
      title: t("ai.seller.buyerChatTitle"),
      sourceLabel: t("ai.seller.buyerMessage"),
      text: draft,
      hidePrompts: true,
      hideAsk: true,
      task: draft.trim() ? "" : "urmall.buyer_reply",
      actions: ["urmall.buyer_reply", "text.improve", "text.translate"],
      buildInput: async (task) => {
        if (task !== "urmall.buyer_reply") return {};
        const product = conversation.productId
          ? await fetchBuyerProductForAssistant(conversation.productId).catch(() => null)
          : null;
        return { messages, draft, ...(product ? { listing: productFactsForAi(product, { detail: true }) } : {}) };
      },
      onInsert: (text) => setDraft(String(text || "")),
    };
  }

  function renderProductLink(message) {
    if (!message.productName || message.productName === message.topic) return null;

    return (
      <>
        {" - "}
        <button
          type="button"
          onClick={() =>
            onProductOpen?.({
              id: message.productId,
              businessId: message.businessId,
              name: message.productName,
            })
          }
          className="font-black text-emerald-700 hover:text-emerald-800 hover:underline"
        >
          {message.productName}
        </button>
      </>
    );
  }

  function renderListScreen() {
    return (
      <section
        aria-hidden={Boolean(visibleMessage)}
        inert={visibleMessage ? "true" : undefined}
        className="absolute inset-0 flex flex-col bg-gray-50"
        data-back-swipe-scope
      >
        <header className="kt-header-glass flex h-16 shrink-0 items-center gap-3 px-3 sm:px-4">
          <AppBackTab onBack={onBack} label={t("urmall.shell.backToUrMall")} historyKey="urmall-messages" useHistoryLayer={false} />
          <div className="min-w-0">
            <p className="text-xs font-black uppercase text-emerald-700">UrMall</p>
            <h1 className="truncate text-lg font-black text-gray-950">{t("urmall.shell.messagesTitle")}</h1>
            <p className="truncate text-xs font-bold text-gray-500">{t("urmall.shell.messagesSubtitle")}</p>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 lg:px-8">
          <div className="w-full">
            <div className="mb-4"><MessagePrivacyNotice variant="urmall" /></div>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-lg font-black text-gray-950">{t("urmall.messages.conversations")}</h2>
              {unreadCount ? <span className="rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-black text-white">{unreadCount}</span> : null}
            </div>

            {error && <p className="rounded-lg bg-red-50 p-3 text-sm font-bold text-red-700">{translateUi(error)}</p>}

            {loading ? <MarketplaceMessagesSkeleton /> : null}

            {!loading && !error && !messages.length ? (
              <div className="mt-8 rounded-lg border border-gray-200 bg-white p-8 text-center shadow-sm">
                <MessageCircle className="mx-auto text-gray-400" size={36} />
                <p className="mt-3 font-black text-gray-950">{t("urmall.messages.noMessages")}</p>
                <p className="mt-1 text-sm font-medium text-gray-500">{t("urmall.messages.noMessagesHint")}</p>
              </div>
            ) : null}

            <div className="space-y-2">
              {messages.map((message) => (
                <button
                  key={message.id}
                  type="button"
                  onClick={() => openConversation(message.id)}
                  className={`kt-touchable w-full rounded-2xl border p-4 text-left shadow-sm transition ${
                    message.unread
                      ? "border-emerald-200 bg-emerald-50/90 hover:bg-emerald-100/80"
                      : "border-gray-200 bg-white hover:bg-gray-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="min-w-0 truncate text-base font-black text-gray-950">
                      {message.sellerName}
                    </p>
                    <span className="shrink-0 text-xs font-bold text-gray-400">{formatMessageTime(message.createdAt)}</span>
                  </div>
                  <p className="mt-1 truncate text-sm font-bold text-gray-500">{message.topic}</p>
                  <p className="mt-1 line-clamp-2 text-sm font-medium leading-6 text-gray-500">{message.preview}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>
    );
  }

  function renderConversationScreen(message) {
    if (!message) return null;

    const panelClass = screenAction === "push"
      ? "kt-explore-stack-enter"
      : screenAction === "pop"
        ? "kt-explore-stack-leave-right"
        : "translate-x-0";
    const canSend = Boolean(draft.trim() || attachment) && !sending && !voice.recording && !voice.saving;

    return (
      <section className={`kt-conversation-screen absolute inset-0 z-10 flex flex-col bg-gray-50 ${panelClass}`} data-back-swipe-scope>
        <div className="kt-chat-top bg-white">
        <header className="kt-header-glass flex h-16 shrink-0 items-center gap-3 px-3 sm:px-4">
          <AppBackTab
            onBack={closeConversation}
            label={t("urmall.messages.backToMessages")}
            historyKey="urmall-message-conversation"
            useHistoryLayer={false}
          />
          <div className="min-w-0">
            <p className="truncate text-xs font-black uppercase text-emerald-700">{t("urmall.shell.messagesTitle")}</p>
            <h2 className="truncate text-lg font-black text-gray-950">{message.sellerName}</h2>
            <p className="truncate text-xs font-bold text-gray-500">
              {message.topic}
              {renderProductLink(message)}
            </p>
          </div>
        </header>

        <MessagePrivacyNotice compact variant="urmall" />
        </div>

        <div ref={threadScrollRef} className="kt-message-thread px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex min-h-full w-full flex-col gap-3">
            <MarketplaceChatMessages
              messages={chat.visible(threadMessages)}
              myRole="buyer"
              chat={chat}
              threadRef={threadScrollRef}
              attachmentAlt={t("urmall.messages.attachmentAlt")}
              sendingLabel={t("urmall.detail.sending")}
            />
            <div ref={threadEndRef} />
          </div>
        </div>

        {sendError ? <p className="mx-4 shrink-0 rounded-lg bg-red-50 p-3 text-sm font-bold text-red-700 sm:mx-6 lg:mx-8">{sendError}</p> : null}

        <form
          onSubmit={sendReply}
          className="kt-message-composer border-t border-gray-200 bg-white px-3 pt-3 shadow-[0_-10px_30px_rgba(15,23,42,0.05)]"
          data-focused={keyboard.focused ? "true" : "false"}
        >
          <ComposerContextBar
            context={chat.context}
            accent="emerald"
            onCancel={() => {
              if (chat.editing) setDraft("");
              chat.cancelContext();
            }}
          />
          {attachment?.kind === "audio" ? (
            <VoiceNoteDraft
              className="mb-2"
              dataUrl={attachment.dataUrl}
              seconds={attachment.seconds}
              onRemove={() => setAttachment(null)}
              removeLabel={t("urmall.messages.removeAttachment")}
            />
          ) : attachment ? (
            <div className="mb-2 flex items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 p-2">
              <img src={attachment.dataUrl} alt={t("urmall.messages.selectedAttachmentAlt")} className="h-12 w-12 rounded-lg object-cover" />
              <p className="min-w-0 flex-1 truncate text-sm font-black text-gray-950">{t("urmall.messages.photoReady")}</p>
              <button
                type="button"
                onClick={() => setAttachment(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-gray-500"
                aria-label={t("urmall.messages.removeAttachment")}
              >
                <X size={16} />
              </button>
            </div>
          ) : null}
          <div className="kt-message-composer-row flex w-full items-end gap-2">
            <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageSelected} />
            {chat.editing ? null : (
              <>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-gray-100 text-gray-500 hover:bg-gray-200"
                  aria-label={t("urmall.messages.attachImage")}
                >
                  <ImagePlus size={18} />
                </button>
                <AiAssistButton size="icon" getRequest={() => buildBuyerAiRequest(message)} label={t("ai.seller.draftMessage")} />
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
              <GrowingMessageField
                ref={draftInputRef}
                value={draft}
                followRef={threadScrollRef}
                onChange={(event) => setDraft(event.target.value)}
                onPointerDown={keyboard.handleInputPointerDown}
                onFocus={keyboard.handleInputFocus}
                onBlur={keyboard.handleInputBlur}
                placeholder={t("urmall.messages.typeMessage")}
                autoComplete="off"
                className="min-h-10 rounded-2xl border border-gray-200 bg-gray-50 px-3 py-[9px] text-sm font-semibold leading-5 outline-none transition focus:border-emerald-400 focus:bg-white focus:ring-4 focus:ring-emerald-100"
              />
            )}
            {voice.supported && !chat.editing ? (
              // Folds away while a message is being typed, so the box has the room.
              <div className="kt-composer-extras" data-folded={draft.trim() && !voice.recording ? "true" : "false"} inert={draft.trim() && !voice.recording ? "true" : undefined}>
              <VoiceRecordButton
                recording={voice.recording}
                disabled={sending}
                onClick={() => {
                  if (!voice.recording) setAttachment(null);
                  voice.toggle();
                }}
              />
              </div>
            ) : null}
            <button
              type="submit"
              disabled={!canSend}
              aria-label={chat.editing ? i18nText("messageActions.save") : t("urmall.messages.send")}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 text-sm sm:px-4 font-black text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {chat.editing ? <Check size={16} /> : <Send size={16} />}
              <span className="hidden sm:inline">{chat.editing ? i18nText("messageActions.save") : t("urmall.messages.send")}</span>
            </button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <main className="relative h-full min-h-0 overflow-hidden bg-gray-50">
      {renderListScreen()}
      {renderConversationScreen(visibleMessage)}
    </main>
  );
}

function MarketplaceMessagesSkeleton() {
  useUiLocale();
  return (
    <div className="space-y-2" aria-label={i18nText("ui.literals.k8c3b557c4b95")} aria-busy="true">
      {[0, 1, 2, 3].map((item) => (
        <div key={item} className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="kt-startup-shimmer h-4 w-36 rounded-full" />
            <div className="kt-startup-shimmer h-3 w-12 rounded-full" />
          </div>
          <div className="kt-startup-shimmer mt-3 h-3 w-2/5 rounded-full" />
          <div className="kt-startup-shimmer mt-2 h-3 w-4/5 rounded-full" />
        </div>
      ))}
    </div>
  );
}
