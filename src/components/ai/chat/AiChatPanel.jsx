import { useEffect, useMemo, useRef, useState } from "react";
import useBackdropClose from "../useBackdropClose";
import { haptics } from "../../../Backend/services/feedbackService";
import { AnimatePresence, motion } from "framer-motion";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  ClipboardList,
  Copy,
  CornerDownLeft,
  MessageSquarePlus,
  RefreshCw,
  Scale,
  Send,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";

import { useI18n } from "../../../i18n";
import { aiSurfaceLabel } from "../../../Backend/services/ai/aiSurfaceService";
import { snapshotAiScreen, useAiScreenVersion } from "../../../Backend/services/ai/aiScreenContext";
import {
  assistantRequestFor,
  clearAssistantConversation,
  rateAssistantReply,
  regenerateAssistantReply,
  sendAssistantMessage,
  stopAssistantReply,
  useAssistantConversation,
} from "../../../Backend/services/ai/assistantConversationStore";
import { assistantProgressLabel, assistantPromptsFor, assistantRoleLabel } from "../../../Backend/services/ai/assistantPrompts";
import { runAssistantAction } from "../../../Backend/services/ai/assistantActions";
import useBodyScrollLock from "../../shared/useBodyScrollLock";
import AiEntityCards from "./AiEntityCards";
import AiChatActionButtons from "./AiChatActionButtons";
import AiScreenActionCards from "./AiScreenActionCards";
import AiTripBookingFlow from "./AiTripBookingFlow";
import {
  cancelTripBooking,
  onTripHandOff,
  startTripFromScratch,
  submitTripText,
  tripFlowWantsText,
  tripText,
  useTripBookingFlow,
} from "../../../Backend/services/ai/tripBookingFlow";
import AiFormGuideFlow from "./AiFormGuideFlow";
import {
  cancelFormGuide,
  formGuideWantsText,
  guideText,
  startFormGuide,
  submitFormGuideText,
  useFormGuideFlow,
} from "../../../Backend/services/ai/formGuideFlow";
import AiOrderFlow from "./AiOrderFlow";
import {
  cancelOrderFlow,
  onOrderHandOff,
  orderFlowWantsText,
  orderText,
  startProductOrder,
  submitOrderText,
  useOrderFlow,
} from "../../../Backend/services/ai/orderFlow";
import AiQuoteFlow from "./AiQuoteFlow";
import {
  cancelQuoteFlow,
  onQuoteHandOff,
  quoteFlowWantsText,
  quoteText,
  startServiceQuote,
  submitQuoteText,
  useQuoteFlow,
} from "../../../Backend/services/ai/quoteFlow";
import AiPostFlow from "./AiPostFlow";
import AiReportAnswer from "../AiReportAnswer";
import {
  cancelPostFlow,
  isPostRequest,
  onPostHandOff,
  postFlowWantsText,
  postText,
  startPostFlow,
  submitPostText,
  usePostFlow,
} from "../../../Backend/services/ai/postFlow";
import { getActiveAiScreen } from "../../../Backend/services/ai/aiScreenContext";
import { setKaiWaiting } from "../../../Backend/services/ai/kaiWaitingSignal";
import { firstNameFrom, greetingKey, kaiWhereLine } from "../../../Backend/services/ai/kaiGreeting";
import supabase from "../../../Backend/lib/supabaseClient";
import { uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import { DEFAULT_PROMPT_ICON, promptIconMap } from "./kaiPromptIcons";
import { KaiUserBubble, KaiWorking } from "./KaiSession";
import { guideProgress, orderProgress, quoteProgress, tripProgress } from "./kaiSessionProgress";
import "../kaiTheme.css";
import { useBackToClose } from "../../../Backend/hooks/useBrowserBack";

// KAI — the conversational assistant.
//
// Opened from the floating KAI button or from a screen that wants a
// conversation (UrMall search, UrRide, seller tools, admin). It always knows
// the section and role it was opened for, suggests prompts that fit, and shows
// real KunThai records under each answer. Nothing it shows is actioned without
// the person pressing a button.

// The panel opens at 90% of the screen height (75% left too little room for
// the conversation on phones). Dragging the header (or its handle) snaps to
// one of these; dragging it below CLOSE_BELOW closes KAI.
const HEIGHT_STEPS = [25, 50, 90];
const DEFAULT_HEIGHT = 90;
const CLOSE_BELOW = 15;
const DRAG_SLOP = 6;

function nearestHeightStep(percent) {
  let best = 0;
  HEIGHT_STEPS.forEach((step, index) => {
    if (Math.abs(step - percent) < Math.abs(HEIGHT_STEPS[best] - percent)) best = index;
  });
  return best;
}

// One smooth slide that settles without bouncing (the iOS sheet curve), in
// and out. A spring overshot, and on phones the keyboard opening mid-slide
// resized the panel, so it looked like it shook.
const SHEET_EASE_IN = [0.32, 0.72, 0, 1];
const SHEET_EASE_OUT = [0.4, 0, 1, 1];
const isTouchDevice = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;

function IconButton({ onClick, label, children, disabled = false, active = "" }) {
  useUiLocale();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={translateUi(label)}
      title={translateUi(label)}
      className={`grid h-8 w-8 place-items-center rounded-full border transition disabled:opacity-40 ${active || "kai-icon-button"}`}
    >
      {children}
    </button>
  );
}

export default function AiChatPanel({ open, request, onClose }) {
  const { t , locale: memoLocale } = useI18n();
  const conversation = useAssistantConversation();
  // KAI's guided UrRide booking. While it is asking a question, what the
  // person types answers that question instead of going to the AI model.
  const tripFlow = useTripBookingFlow();
  const tripQuestion = tripFlow.active ? tripFlow.question : null;
  // KAI's guided form filling (registrations): same idea, one question at a
  // time, and each section is filled only from its "Fill" button.
  const formGuide = useFormGuideFlow();
  const guideQuestion = formGuide.active ? formGuide.question : null;
  // KAI's guided UrMall order: same idea, ending on UrMall's own order form.
  const orderFlow = useOrderFlow();
  const orderQuestion = orderFlow.active && !orderFlow.picker ? orderFlow.question : null;
  const quoteFlow = useQuoteFlow();
  const quoteQuestion = quoteFlow.active ? quoteFlow.question : null;
  // KAI writing a whole Explore post: same idea, ending on Explore's own
  // post composer.
  const postFlow = usePostFlow();
  const postQuestion = postFlow.active ? postFlow.question : null;
  const [draft, setDraft] = useState("");
  const [selection, setSelection] = useState([]);
  const [copiedId, setCopiedId] = useState("");
  // The panel opens at 90% of the screen. Dragging the header follows the
  // finger and snaps to 25, 50 or 90% on release; tapping the handle switches
  // between 90 and 50%, and the arrow keys step through the sizes. The
  // conversation stays visible at every size.
  const [heightStep, setHeightStep] = useState(HEIGHT_STEPS.indexOf(DEFAULT_HEIGHT));
  const heightPercent = HEIGHT_STEPS[heightStep];
  const [dragHeight, setDragHeight] = useState(null); // px, while the header is dragged
  const resizeRef = useRef(null);
  const [firstName, setFirstName] = useState("");
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const autoSentRef = useRef("");

  const surface = request?.surface || "global";
  const role = request?.role || "";
  const canInsert = typeof request?.onInsert === "function";
  // Prompts that fit the screen under the chat come first (fill this form,
  // suggest a reply), then the section's usual prompts.
  const screenVersion = useAiScreenVersion();
  const prompts = useMemo(() => {
    const capabilities = (open ? snapshotAiScreen()?.capabilities : null) || [];
    const screenPrompts = [
      capabilities.includes("order") ? orderText("promptOrder") : "",
      capabilities.includes("quote") ? quoteText("promptQuote") : "",
      capabilities.includes("form") ? t("ai.chat.screen.promptFill") : "",
      capabilities.includes("message") ? t("ai.chat.screen.promptReply") : "",
      capabilities.length ? t("ai.chat.screen.promptHelp") : "",
    ].filter(Boolean);
    // Explore already suggests "Help me write a post about my business".
    const postPrompts = surface === "global" ? [postText("prompt")] : [];
    return [...screenPrompts, ...postPrompts, ...assistantPromptsFor(surface, role)].slice(0, 6);
    // screenVersion re-runs this when the screen underneath changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surface, role, open, screenVersion, t, memoLocale]);
  const roleLabel = assistantRoleLabel(role);
  const fillPrompt = t("ai.chat.screen.promptFill");
  const bookRidePrompt = t("ai.chat.prompts.passenger1");
  const sendParcelPrompt = tripText("promptParcel");
  const formCapable = prompts.includes(fillPrompt);
  const orderPrompt = orderText("promptOrder");
  const orderCapable = prompts.includes(orderPrompt);
  const quotePrompt = quoteText("promptQuote");
  const quoteCapable = prompts.includes(quotePrompt);
  // The suggestions that start KAI's post writer. They ask what the post is
  // about ("my business" is not a subject).
  const postPrompts = [postText("prompt"), t("ai.chat.prompts.explore1")];

  // One guided flow at a time.
  function beginFormGuide() {
    cancelTripBooking({ silent: true });
    startFormGuide();
    setDraft("");
  }

  useBodyScrollLock(open);
  const closeFromBackdrop = useBackdropClose(open, onClose);
  useBackToClose(open, onClose, "kai-chat");

  // Every new conversation opens at the default height. The size is reset
  // without its height animation, so it never grows or shrinks while the
  // panel is sliding in.
  const [sizeAnimated, setSizeAnimated] = useState(false);
  const settledRef = useRef(false);
  useEffect(() => {
    if (!open) return;
    settledRef.current = false;
    setSizeAnimated(false);
    setDragHeight(null);
    setHeightStep(HEIGHT_STEPS.indexOf(DEFAULT_HEIGHT));
  }, [open, request?.key]);

  // The greeting uses the first name from the person's own sign-in (read
  // from the phone, no network), and goes without a name when there is none.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (live) setFirstName(firstNameFrom(data?.session?.user));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open]);

  // A guided booking, order, quote, post or form filling left open while the
  // panel is closed: the KAI button shows its gold "waiting" arc.
  const flowOpen = Boolean(tripFlow.active || formGuide.active || orderFlow.active || quoteFlow.active || postFlow.active);
  useEffect(() => {
    setKaiWaiting(flowOpen && !open);
  }, [flowOpen, open]);
  useEffect(() => () => setKaiWaiting(false), []);

  function send(text, extra = {}) {
    if (tripFlowWantsText()) {
      submitTripText(text);
      setDraft("");
      return;
    }
    if (formGuideWantsText()) {
      submitFormGuideText(text);
      setDraft("");
      return;
    }
    if (orderFlowWantsText()) {
      submitOrderText(text);
      setDraft("");
      return;
    }
    if (quoteFlowWantsText()) {
      submitQuoteText(text);
      setDraft("");
      return;
    }
    if (postFlowWantsText()) {
      submitPostText(text);
      setDraft("");
      return;
    }
    // "Write a post with me", or "write a post about…" in any language, runs
    // the guided post writing, ending on Explore's own composer.
    if (surface !== "admin" && (postPrompts.includes(text) || isPostRequest(text))) {
      startPostFlow(text, { fromPrompt: postPrompts.includes(text) });
      setDraft("");
      return;
    }
    // "Help me order this" on an open product runs the guided order.
    if (text === orderPrompt && orderCapable) {
      const product = getActiveAiScreen()?.order?.product?.();
      if (product) {
        startProductOrder(product);
        setDraft("");
        return;
      }
    }
    // "Help me request a quote" on an open provider runs the guided request.
    if (text === quotePrompt && quoteCapable) {
      const provider = getActiveAiScreen()?.quote?.provider?.();
      if (provider) {
        startServiceQuote(provider);
        setDraft("");
        return;
      }
    }
    // "Fill this form for me" runs the guided questions instead of a model
    // reply that fills everything at once.
    if (text === fillPrompt && formCapable) {
      beginFormGuide();
      return;
    }
    // "Help me book a ride" and "Help me send a parcel" run the guided booking
    // from the destination question, instead of a model reply that may only
    // point at UrRide.
    if (text === bookRidePrompt || text === sendParcelPrompt) {
      if (formGuide.transcript.length) cancelFormGuide({ silent: true });
      startTripFromScratch(text, { mode: text === sendParcelPrompt ? "delivery" : "ride" });
      setDraft("");
      return;
    }
    // A finished (or cancelled) guided flow makes way for the new question.
    if (tripFlow.transcript.length) cancelTripBooking({ silent: true });
    if (formGuide.transcript.length) cancelFormGuide({ silent: true });
    if (orderFlow.transcript.length) cancelOrderFlow({ silent: true });
    if (quoteFlow.transcript.length) cancelQuoteFlow({ silent: true });
    if (postFlow.transcript.length) cancelPostFlow({ silent: true });
    sendAssistantMessage({
      text,
      surface,
      role,
      screen: request?.screen || "",
      facts: request?.facts || null,
      ...extra,
    });
    setDraft("");
    setSelection([]);
  }

  // A screen can open the assistant with a message ready to go
  // ("Find similar products", a natural-language UrMall search).
  useEffect(() => {
    if (!open || !request?.message) return;
    const key = `${request.key || ""}:${request.message}`;
    if (autoSentRef.current === key) return;
    autoSentRef.current = key;
    if (request.autoSend) {
      send(request.message, { selection: request.selection || [] });
    } else {
      setDraft(request.message);
    }
    // send closes over the current request by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, request?.key, request?.message]);

  // Focus the message box once the panel has settled, and only where there
  // is a hardware keyboard: on a phone the on-screen keyboard would push the
  // panel up right as it opens. People tap the box when they want to type.
  function handleSheetSettled() {
    if (!open) return;
    settledRef.current = true;
    setSizeAnimated(true);
    if (!isTouchDevice()) inputRef.current?.focus({ preventScroll: true });
  }

  // The opening screen (nothing asked yet) reads from the top, greeting first;
  // once there is a conversation the list follows the latest message.
  const openingRef = useRef(true);
  useEffect(() => {
    // Jump to the latest message while the panel slides in; glide afterwards.
    if (openingRef.current) return;
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: settledRef.current ? "smooth" : "auto" });
  }, [conversation.messages.length, conversation.busy, tripFlow.transcript.length, tripFlow.busy, formGuide.transcript.length, formGuide.question, orderFlow.transcript.length, orderFlow.busy, quoteFlow.transcript.length, quoteFlow.busy, postFlow.transcript.length, postFlow.busy]);

  // A short vibration for each thing KAI does: a light tap when it starts
  // answering, the smallest tick each time it moves to a new step mid-search
  // (searching -> comparing -> ...), and a short success buzz when the reply
  // is done (a light tap if it failed). The guided trip booking taps when it
  // starts working and when it finishes. Follows the Vibration switch.
  const lastReply = [...conversation.messages].reverse().find((message) => message.author !== "user");
  const replyStatus = lastReply ? `${lastReply.id}:${lastReply.status}` : "";
  const progressStep = conversation.busy ? String(conversation.progress || "").split(",").filter(Boolean)[0] || "" : "";
  const anyFlowBusy = Boolean(tripFlow.busy || orderFlow.busy || postFlow.busy);
  const hapticStateRef = useRef({ busy: false, step: "", reply: "", flowBusy: false });
  useEffect(() => {
    const previous = hapticStateRef.current;
    hapticStateRef.current = { busy: conversation.busy, step: progressStep, reply: replyStatus, flowBusy: anyFlowBusy };
    if (!open) return;
    if (conversation.busy && !previous.busy) haptics.light();
    else if (conversation.busy && progressStep && previous.step && progressStep !== previous.step) haptics.selection();
    if (replyStatus !== previous.reply && previous.reply.split(":")[0] === replyStatus.split(":")[0]) {
      if (lastReply?.status === "done") haptics.success();
      else if (lastReply?.status === "error") haptics.light();
    }
    if (anyFlowBusy && !previous.flowBusy) haptics.light();
    else if (!anyFlowBusy && previous.flowBusy) haptics.success();
    // lastReply is described by replyStatus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conversation.busy, progressStep, replyStatus, anyFlowBusy]);

  // The keyboard shrinks the app (Capacitor Keyboard resize "native"), and the
  // panel with it. The message list then keeps its old scroll position, so the
  // newest messages slid under the text box. While the person is reading the
  // latest messages, the list stays pinned to the bottom whenever its size
  // changes (keyboard up or down, panel size, a growing text box), so the last
  // message always sits just above the text box and keyboard.
  const pinnedToLatestRef = useRef(true);
  function rememberListPosition() {
    const list = listRef.current;
    if (!list) return;
    pinnedToLatestRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  }
  function scrollToLatest() {
    const list = listRef.current;
    if (list && !openingRef.current) list.scrollTop = list.scrollHeight;
  }
  function keepLatestInView() {
    pinnedToLatestRef.current = true;
    // Once now, and again when the keyboard has finished opening.
    scrollToLatest();
    window.setTimeout(scrollToLatest, 350);
  }
  useEffect(() => {
    const list = listRef.current;
    if (!open || !list || typeof ResizeObserver === "undefined") return undefined;
    pinnedToLatestRef.current = true;
    const observer = new ResizeObserver(() => {
      if (pinnedToLatestRef.current) scrollToLatest();
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [open]);

  // When the filled booking form opens, the chat steps out of the way.
  useEffect(() => onTripHandOff(() => onClose?.()), [onClose]);
  useEffect(() => onOrderHandOff(() => onClose?.()), [onClose]);
  useEffect(() => onQuoteHandOff(() => onClose?.()), [onClose]);
  useEffect(() => onPostHandOff(() => onClose?.()), [onClose]);

  function toggleSelect(id) {
    setSelection((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id].slice(-3)));
  }

  async function copy(message) {
    try {
      await navigator.clipboard.writeText(message.text);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId(""), 1500);
    } catch {
      // The text stays selectable when clipboard access is refused.
    }
  }

  function insert(message) {
    request?.onInsert?.(message.text, { task: "assistant.chat", kind: "text" });
    onClose?.();
  }

  function stepHeight(delta) {
    setHeightStep((current) => Math.min(HEIGHT_STEPS.length - 1, Math.max(0, current + delta)));
  }

  function toggleHeight() {
    const largest = HEIGHT_STEPS.length - 1;
    setHeightStep((current) => (current === largest ? largest - 1 : largest));
  }

  function onHeaderPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    if (event.target.closest?.("button")) return;
    const sheet = event.currentTarget.closest("section");
    if (!sheet) return;
    resizeRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: sheet.getBoundingClientRect().height,
      fromHandle: Boolean(event.target.closest?.("[data-kai-handle]")),
      moved: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function onHeaderPointerMove(event) {
    const drag = resizeRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(dy) < DRAG_SLOP) return;
    drag.moved = true;
    const viewport = window.innerHeight || 1;
    setDragHeight(Math.min(viewport * 0.94, Math.max(0, drag.startHeight - dy)));
  }

  function onHeaderPointerUp(event) {
    const drag = resizeRef.current;
    resizeRef.current = null;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved) {
      if (drag.fromHandle) toggleHeight();
      return;
    }
    const viewport = window.innerHeight || 1;
    const percent = ((drag.startHeight - (event.clientY - drag.startY)) / viewport) * 100;
    if (percent < CLOSE_BELOW) {
      // The panel slides away from where the finger left it.
      onClose?.();
      return;
    }
    const step = nearestHeightStep(percent);
    setDragHeight(null);
    setHeightStep(step);
    if (step !== heightStep) haptics.selection();
  }

  function onHandleKeyDown(event) {
    const keys = {
      ArrowUp: () => stepHeight(1),
      ArrowRight: () => stepHeight(1),
      ArrowDown: () => stepHeight(-1),
      ArrowLeft: () => stepHeight(-1),
      Home: () => setHeightStep(0),
      End: () => setHeightStep(HEIGHT_STEPS.length - 1),
      Enter: toggleHeight,
      " ": toggleHeight,
    };
    if (!keys[event.key]) return;
    event.preventDefault();
    keys[event.key]();
  }

  if (typeof document === "undefined") return null;

  const empty = !conversation.messages.length && !tripFlow.transcript.length && !formGuide.transcript.length && !orderFlow.transcript.length && !orderFlow.busy && !quoteFlow.transcript.length && !quoteFlow.busy && !postFlow.transcript.length;
  openingRef.current = empty;
  const inputPlaceholder = tripQuestion
    ? tripQuestion.input?.placeholder || tripText("typeAnswer")
    : guideQuestion
      ? guideText("typeAnswer")
      : orderQuestion
        ? orderQuestion.input?.placeholder || orderText("typeAnswer")
        : quoteQuestion
          ? quoteQuestion.input?.placeholder || orderText("typeAnswer")
          : postQuestion
            ? postQuestion.input?.placeholder || postText("typeAnswer")
            : t("ai.chat.placeholder");
  const guideInputType = guideQuestion?.kind === "text" ? guideQuestion.inputType : "";
  const greetingWord = t(`ai.chat.${greetingKey()}`);
  const greeting = firstName
    ? t("ai.chat.greetName", { greeting: greetingWord, name: firstName })
    : t("ai.chat.greetPlain", { greeting: greetingWord });
  const whereLine = kaiWhereLine(t, aiSurfaceLabel(surface), roleLabel);
  // A guided session running in the chat: its name, how far it has got, and
  // Stop in the header (the flows no longer carry their own Cancel).
  const session = tripFlow.active
    ? {
        title: t(tripFlow.data?.mode === "delivery" ? "ai.chat.sessionDelivery" : "ai.chat.sessionTrip"),
        progress: tripProgress(tripFlow.data, tripFlow.question),
        stop: () => cancelTripBooking(),
      }
    : orderFlow.active
      ? { title: t("ai.chat.sessionOrder"), progress: orderProgress(orderFlow.data, orderFlow.question), stop: () => cancelOrderFlow() }
      : quoteFlow.active
        ? { title: t("ai.chat.sessionQuote"), progress: quoteProgress(quoteFlow.data, quoteFlow.question, quoteFlow.provider), stop: () => cancelQuoteFlow() }
        : formGuide.active
          ? { title: t("ai.chat.sessionGuide"), progress: guideProgress(formGuide), stop: () => cancelFormGuide() }
          : postFlow.active
            ? { title: t("ai.chat.sessionPost"), progress: null, stop: () => cancelPostFlow() }
            : null;
  const sessionProgress = session?.progress && session.progress.total > (session.progress.parts ? 1 : 0) ? session.progress : null;
  const headerTitle = session?.title || request?.title || t("ai.chat.title");
  const headerLine = sessionProgress
    ? sessionProgress.ready
      ? t("ai.chat.progressReady")
      : t(sessionProgress.parts ? "ai.chat.progressParts" : "ai.chat.progressDetails", { done: sessionProgress.done, total: sessionProgress.total })
    : session && formGuide.active && formGuide.screenTitle
      ? formGuide.screenTitle
      : whereLine;
  const promptIcons = promptIconMap(t, {
    order: orderPrompt,
    quote: quotePrompt,
    fill: fillPrompt,
    reply: t("ai.chat.screen.promptReply"),
    help: t("ai.chat.screen.promptHelp"),
    post: postText("prompt"),
    parcel: sendParcelPrompt,
  });

  // "New chat" starts over completely: the conversation, any guided booking,
  // form filling or order (finished ones too), the selection and the typed draft.
  function startNewChat() {
    clearAssistantConversation();
    cancelTripBooking({ silent: true });
    cancelFormGuide({ silent: true });
    cancelOrderFlow({ silent: true });
    cancelQuoteFlow({ silent: true });
    cancelPostFlow({ silent: true });
    setSelection([]);
    setDraft("");
  }

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="kt-ai-chat"
          className="fixed inset-0 z-[2147483050] flex items-end justify-end bg-slate-950/40"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.26, ease: "easeOut" }}
          onMouseDown={closeFromBackdrop}
          role="presentation"
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-label={t("ai.chat.title")}
            style={{ height: dragHeight === null ? `${heightPercent}dvh` : `${dragHeight}px`, willChange: "transform" }}
            className={`kai-mist flex w-full flex-col overflow-hidden rounded-t-[28px] shadow-2xl sm:max-w-md sm:rounded-l-[28px] sm:rounded-tr-none ${
              sizeAnimated && dragHeight === null ? "transition-[height] duration-300 ease-out motion-reduce:transition-none" : ""
            }`}
            initial={{ y: "100%" }}
            animate={{ y: 0, transition: { duration: 0.36, ease: SHEET_EASE_IN } }}
            exit={{ y: "100%", transition: { duration: 0.26, ease: SHEET_EASE_OUT } }}
            onAnimationComplete={handleSheetSettled}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <motion.header
              className="kai-header relative touch-none select-none px-4 pb-3.5 text-white"
              data-gesture-lock="true"
              onPointerDown={onHeaderPointerDown}
              onPointerMove={onHeaderPointerMove}
              onPointerUp={onHeaderPointerUp}
              onPointerCancel={() => {
                resizeRef.current = null;
                setDragHeight(null);
              }}
            >
              <div
                data-kai-handle
                role="slider"
                tabIndex={0}
                aria-label={t("ai.chat.resize")}
                aria-orientation="vertical"
                aria-valuemin={HEIGHT_STEPS[0]}
                aria-valuemax={HEIGHT_STEPS[HEIGHT_STEPS.length - 1]}
                aria-valuenow={heightPercent}
                aria-valuetext={t("ai.chat.sizeValue", { percent: heightPercent })}
                title={t("ai.chat.resize")}
                onKeyDown={onHandleKeyDown}
                className="kai-handle-zone -mx-4 flex h-6 cursor-grab items-center justify-center outline-none active:cursor-grabbing"
              >
                <span className="kai-handle h-1 w-10 rounded-full transition-colors" />
              </div>
              <div className="flex items-center gap-3">
                <span className="kai-header-coin grid h-10 w-10 flex-none place-items-center rounded-full">
                  <Sparkles size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-base font-bold leading-tight">{headerTitle}</h2>
                  <p className="kai-header-sub mt-0.5 truncate text-xs font-medium" aria-live="polite">{headerLine}</p>
                </div>
                {session ? (
                  <button
                    type="button"
                    onClick={session.stop}
                    className="kai-header-pill h-10 flex-none rounded-full px-4 text-sm font-semibold transition"
                  >
                    {t("ai.stop")}
                  </button>
                ) : !empty ? (
                  <button
                    type="button"
                    onClick={startNewChat}
                    aria-label={t("ai.chat.newChat")}
                    title={t("ai.chat.newChat")}
                    className="kai-header-button grid h-10 w-10 flex-none place-items-center rounded-full transition"
                  >
                    <MessageSquarePlus size={17} />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose?.();
                  }}
                  aria-label={t("ai.close")}
                  title={t("ai.close")}
                  className="kai-header-button grid h-10 w-10 flex-none place-items-center rounded-full transition"
                >
                  <X size={18} />
                </button>
              </div>
              {sessionProgress ? (
                <span className="kai-header-track absolute inset-x-0 bottom-0 h-[3px]" aria-hidden="true">
                  <span className="kai-header-progress block h-full" style={{ width: `${Math.round(sessionProgress.fraction * 100)}%` }} />
                </span>
              ) : null}
            </motion.header>

            <div
              ref={listRef}
              onScroll={rememberListPosition}
              className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 py-4"
              aria-live="polite"
            >
              {empty ? (
                <div className="px-2 pb-2 pt-3" data-kai-opening>
                  <h3 className="kai-greeting kai-ink text-[27px] leading-[1.15]">{greeting}</h3>
                  <p className="kai-muted mt-2 max-w-[36ch] text-sm leading-relaxed">{t("ai.chat.welcomeBody")}</p>
                  {formCapable ? (
                    <div className="kai-guide-card mt-5 rounded-2xl p-4" data-kai-form-guide-start>
                      <p className="kai-ink flex items-center gap-2 text-sm font-semibold">
                        <ClipboardList size={16} className="kai-gold-text flex-none" /> {guideText("startTitle")}
                      </p>
                      <p className="kai-muted mt-1 text-[13px] leading-relaxed">{guideText("startBody")}</p>
                      <button
                        type="button"
                        onClick={beginFormGuide}
                        className="kai-gold-button mt-3 inline-flex h-10 items-center rounded-full px-5 text-sm font-semibold transition"
                      >
                        {guideText("startButton")}
                      </button>
                    </div>
                  ) : null}
                  <p className="kai-muted mt-6 px-1 text-xs font-medium">{t("ai.tryAsking")}</p>
                  <div className="kai-card mt-2 overflow-hidden rounded-2xl">
                    {prompts.map((prompt) => {
                      const Icon = promptIcons.get(prompt) || DEFAULT_PROMPT_ICON;
                      return (
                        <button
                          key={prompt}
                          type="button"
                          onClick={() => send(prompt)}
                          className="kai-row flex w-full items-center gap-3 px-3 py-3 text-left outline-none transition-colors"
                        >
                          <span className="kai-row-icon grid h-8 w-8 flex-none place-items-center rounded-full">
                            <Icon size={15} />
                          </span>
                          <span className="kai-ink min-w-0 flex-1 text-sm font-medium leading-snug">{prompt}</span>
                          <ChevronRight size={16} className="kai-muted flex-none" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {conversation.messages.map((message) =>
                message.author === "user" ? (
                  <KaiUserBubble key={message.id}>{message.text}</KaiUserBubble>
                ) : (
                  <div key={message.id} className="max-w-[94%]">
                    {message.status === "loading" ? (
                      <div className="kai-reply rounded-[20px] rounded-bl-md px-4 py-3.5">
                        <KaiWorking
                          label={assistantProgressLabel(conversation.progress)}
                          action={
                            <button
                              type="button"
                              onClick={stopAssistantReply}
                              className="kai-chip inline-flex h-9 flex-none items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold"
                            >
                              <Square size={11} />
                              {t("ai.stop")}
                            </button>
                          }
                        />
                      </div>
                    ) : null}

                    {message.status === "stopped" ? (
                      <div className="kai-reply kai-muted flex items-center justify-between gap-2 rounded-[20px] px-4 py-2.5 text-sm font-medium">
                        {t("ai.chat.stopped")}
                        <IconButton onClick={() => regenerateAssistantReply(message.id)} label={t("ai.retry")} disabled={conversation.busy}>
                          <RefreshCw size={12} />
                        </IconButton>
                      </div>
                    ) : null}

                    {message.status === "error" ? (
                      <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3" role="alert">
                        <p className="flex items-start gap-2 text-sm font-bold text-rose-900">
                          <AlertTriangle size={15} className="mt-0.5 flex-none text-rose-600" />
                          {translateUi(message.error?.message)}
                        </p>
                        {message.error?.retryable ? (
                          <button
                            type="button"
                            onClick={() => regenerateAssistantReply(message.id)}
                            disabled={conversation.busy}
                            className="mt-2 inline-flex items-center gap-1 rounded-full border border-rose-200 bg-white px-3 py-1 text-xs font-black text-rose-700 disabled:opacity-50"
                          >
                            <RefreshCw size={12} />
                            {t("ai.retry")}
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    {message.status === "done" ? (
                      <div className="kai-reply rounded-[20px] rounded-bl-md px-4 py-3">
                        <p className="kai-ink whitespace-pre-wrap text-[15px] leading-relaxed">{message.text}</p>
                        <AiEntityCards
                          entities={message.entities}
                          selection={selection}
                          onToggleSelect={toggleSelect}
                          onOpened={onClose}
                          request={assistantRequestFor(message)}
                        />
                        <AiScreenActionCards actions={message.actions} onDone={onClose} />
                        <AiChatActionButtons actions={message.actions} onRun={(action) => runAssistantAction(action, { onDone: onClose, request: assistantRequestFor(message) })} />
                        <div className="mt-3 flex flex-wrap items-center gap-1.5 pt-2.5" style={{ borderTop: "1px solid var(--kai-field)" }}>
                          {canInsert ? (
                            <button
                              type="button"
                              onClick={() => insert(message)}
                              className="kai-choice-primary inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold"
                            >
                              <CornerDownLeft size={11} />
                              {request?.insertLabel || t("ai.useThis")}
                            </button>
                          ) : null}
                          <IconButton onClick={() => copy(message)} label={t("ai.copy")}>
                            {copiedId === message.id ? <Check size={12} /> : <Copy size={12} />}
                          </IconButton>
                          <IconButton onClick={() => regenerateAssistantReply(message.id)} label={t("ai.regenerate")} disabled={conversation.busy}>
                            <RefreshCw size={12} />
                          </IconButton>
                          <span className="ml-auto flex gap-1">
                            <IconButton
                              onClick={() => rateAssistantReply(message.id, "up")}
                              label={t("ai.helpful")}
                              active={message.feedback === "up" ? "border-emerald-300 bg-emerald-50 text-emerald-700" : ""}
                            >
                              <ThumbsUp size={12} />
                            </IconButton>
                            <IconButton
                              onClick={() => rateAssistantReply(message.id, "down")}
                              label={t("ai.notHelpful")}
                              active={message.feedback === "down" ? "border-rose-300 bg-rose-50 text-rose-700" : ""}
                            >
                              <ThumbsDown size={12} />
                            </IconButton>
                            <AiReportAnswer compact usageId={message.usageId || ""} answer={message.text || ""} surface={surface} />
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ),
              )}
              <AiTripBookingFlow />
              <AiFormGuideFlow />
              <AiOrderFlow />
              <AiQuoteFlow />
              <AiPostFlow />
            </div>

            {selection.length >= 2 ? (
              <div className="kai-composer px-3 py-2">
                <button
                  type="button"
                  disabled={conversation.busy}
                  onClick={() => send(t("ai.chat.compareMessage"), { selection })}
                  className="kai-gold-button flex h-11 w-full items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold disabled:opacity-50"
                >
                  <Scale size={15} />
                  {t("ai.chat.compareSelected", { count: selection.length })}
                </button>
              </div>
            ) : null}

            <footer data-kt-keyboard-avoid="off" className="kai-composer px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">
              {!empty && !conversation.busy && !tripQuestion && !guideQuestion && !orderQuestion && !quoteQuestion && !postQuestion && !postFlow.busy ? (
                <div className="-mx-3 mb-2 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label={t("ai.chat.quickActions")}>
                  {prompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => send(prompt)}
                      className="kai-chip flex-none rounded-full px-3.5 py-2 text-[13px] font-semibold transition"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              ) : null}
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  send(draft);
                }}
                className="flex items-end gap-2"
              >
                <textarea
                  ref={inputRef}
                  onFocus={keepLatestInView}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value.slice(0, 1_500))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      send(draft);
                    }
                  }}
                  rows={1}
                  inputMode={
                    tripQuestion?.input?.type === "number" || guideInputType === "number" || orderQuestion?.input?.type === "number"
                      ? "decimal"
                      : tripQuestion?.input?.type === "tel" || guideInputType === "tel" || orderQuestion?.input?.type === "tel"
                        ? "tel"
                        : guideInputType === "email"
                          ? "email"
                          : guideInputType === "url"
                            ? "url"
                            : undefined
                  }
                  placeholder={inputPlaceholder}
                  className="kai-field max-h-28 min-h-[2.75rem] flex-1 resize-none rounded-[22px] px-4 py-2.5 text-sm outline-none transition"
                />
                {conversation.busy ? (
                  <button
                    type="button"
                    onClick={stopAssistantReply}
                    aria-label={t("ai.stop")}
                    className="kai-field grid h-11 w-11 flex-none place-items-center rounded-full"
                  >
                    <Square size={15} />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!draft.trim()}
                    aria-label={t("ai.send")}
                    className="kai-gold-button kai-send grid h-11 w-11 flex-none place-items-center rounded-full transition"
                  >
                    <Send size={16} />
                  </button>
                )}
              </form>
              <p className="kai-muted mt-1.5 text-center text-[11px]">{t("ai.chat.disclaimer")}</p>
            </footer>
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
