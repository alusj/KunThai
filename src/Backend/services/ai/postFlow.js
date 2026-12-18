import { useSyncExternalStore } from "react";

import { KAI_POST_FLOW_COPY } from "../../../i18n/kaiPostFlow.js";
import { enterKaiFlow, registerKaiFlow } from "./kaiFlowSwitch.js";
import { matchOption, matchYesNo } from "./tripAnswerParsing.js";

// KAI — writing a whole Explore post in the chat.
//
// "Write a post with me" (or "write a post about our bakery…" typed in any
// language) asks a few questions in the chat: what the post is about, a photo
// or video of the person's own (KAI never makes images), and how it should
// sound. KAI then writes the caption, title, hashtags and topic with the
// Explore tasks the composer already uses, and shows the post. "Use this post"
// opens Explore's REAL post composer with everything filled in; the person can
// change anything there and taps Post themselves (the caution card still
// shows). KAI never posts anything.
//
// Like the guided order (orderFlow.js), the questions are asked here, not by a
// model, so none can be skipped; the model only writes the words.

let state = idleState();
const listeners = new Set();
let runToken = 0;
let controller = null;

function idleState() {
  return { active: false, transcript: [], question: null, busy: "", data: {} };
}

function emit(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePostFlow() {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function getPostFlow() {
  return state;
}

// The chat UI plugs in the browser services (see AiPostFlow.jsx), so this file
// runs in plain Node tests.
//   writePost({ about, tone, media, change, previous, variant, language, signal })
//                         -> { body, title, topic: { slug, name } | null }
//   openComposer(post)    -> opens Explore's composer filled in
//                            ({ body, title, topicSlug, file, mediaKind })
//   previewUrl(file)      -> a URL the chat can show the picked file from
//   releaseUrl(url)       -> frees that URL
const services = {
  locale: () => "en",
  writePost: async () => {
    throw new Error("KAI can't write posts here.");
  },
  openComposer: () => {},
  previewUrl: () => "",
  releaseUrl: () => {},
};

export function setPostFlowServices(patch = {}) {
  Object.entries(patch).forEach(([name, value]) => {
    if (typeof value === "function" && name in services) services[name] = value;
  });
}

/** Copy in the person's language (falls back to English). */
export function postText(key, vars = null) {
  const copy = KAI_POST_FLOW_COPY[services.locale()] || KAI_POST_FLOW_COPY.en;
  const template = copy[key] ?? KAI_POST_FLOW_COPY.en[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] !== undefined && vars[name] !== null ? String(vars[name]) : match));
}

let messageSeq = 0;
function message(from, text, extra = {}) {
  messageSeq += 1;
  return { id: `post-${Date.now().toString(36)}-${messageSeq}`, from, text, ...extra };
}

function say(text, extra = {}) {
  emit({ transcript: [...state.transcript, message("kai", text, extra)] });
}

function ask(step, text, { options = [], input = null, card = null } = {}) {
  emit({
    transcript: [...state.transcript, message("kai", text, card ? { card } : {})],
    question: { step, options, input },
    busy: "",
  });
}

function reask(text) {
  const question = state.question || state.lastQuestion;
  if (!question) return;
  ask(question.step, text, { options: question.options, input: question.input });
}

function answered(label, extra = {}) {
  emit({ transcript: [...state.transcript, message("user", label, extra)], lastQuestion: state.question, question: null });
}

function setData(patch) {
  emit({ data: { ...state.data, ...patch } });
}

// --- "write a post about…" in any language ------------------------------------

const LETTERS = "\\p{L}\\p{M}";

// verbs / nouns: regex alternatives. `either`: the noun may come first
// (Japanese, Hindi, Marathi, Bengali, Urdu, German). `joined`: the script
// has no spaces between words, so no word edge is required.
const REQUEST_LANGUAGES = [
  {
    // English is matched tightly: "write a post", "create a new post",
    // "write me a caption" — not "make changes to my post".
    pattern: /(?:^|[^\p{L}])((?:write|create|make|draft|compose|prepare)\s+(?:me\s+|us\s+)?(?:a|an|my|our|one|the|some)?\s*(?:new\s+|short\s+|quick\s+|nice\s+|good\s+|great\s+|catchy\s+|fun\s+)?(?:explore\s+|urfeed\s+|swip\s+|social\s+(?:media\s+)?|facebook\s+|instagram\s+)?(?:post|caption)s?)(?![\p{L}])/iu,
  },
  { verbs: "écri|ecri|rédig|redig|crée|cree|créer|creer|fais|faire|prépar|prepar", nouns: "publication|post" },
  { verbs: "escrib|redact|crea|haz|hacer|prepar", nouns: "publicación|publicacion|post|posteo" },
  { verbs: "escrev|redij|cri[ae]|faç|fac|faz|prepar", nouns: "publicação|publicacao|postagem|post" },
  { verbs: "schreib|erstell|verfass|mach|entwirf|entwerf", nouns: "beitrag|post", either: true },
  { verbs: "tulis|buat|bikin|susun", nouns: "postingan|unggahan|kiriman|post" },
  { verbs: "напиш|написа|созда|сдела|состав|подготов", nouns: "пост|публикаци" },
  { verbs: "viết|viet|tạo|tao|soạn|soan|làm", nouns: "bài đăng|bai dang|bài viết|bai viet|post" },
  { verbs: "写|寫|创建|創建|编写|編寫|撰写|撰寫|做|发|發", nouns: "帖子|贴文|貼文|帖文|动态|動態", joined: true, gap: 14 },
  { verbs: "書|作|つく", nouns: "投稿|ポスト", joined: true, either: true, gap: 14 },
  { verbs: "اكتب|أكتب|اكتبي|انشئ|أنشئ|اصنع|كتابة|إنشاء|جهز|جهّز", nouns: "منشور|بوست", either: true },
  { verbs: "लिख|बना|तैयार", nouns: "पोस्ट", either: true },
  { verbs: "लिह|बनव|तयार", nouns: "पोस्ट", either: true },
  { verbs: "লিখ|বানা|তৈরি", nouns: "পোস্ট", either: true },
  { verbs: "لکھ|بنا|تیار", nouns: "پوسٹ", either: true },
].map((language) => {
  if (language.pattern) return { pattern: language.pattern };
  const gap = `[^.!?。！？\\n]{0,${language.gap || 25}}?`;
  // Joined scripts take no word endings: they would swallow the subject.
  const tail = language.joined ? "" : `[${LETTERS}]*`;
  const verb = `(?:${language.verbs})${tail}`;
  const noun = `(?:${language.nouns})${tail}`;
  // Captured: [1] the whole request, [2] what sits between the verb and noun
  // (verb first), [3] the same when the noun comes first.
  const forward = `${verb}(${gap})${noun}`;
  const backward = `${noun}(${gap})${verb}`;
  const edge = language.joined ? "" : `(?:^|[^${LETTERS}])`;
  const body = language.either ? `(?:${forward}|${backward})` : forward;
  return { pattern: new RegExp(`${edge}(${body})`, "iu"), joined: Boolean(language.joined) };
});

// "How do I create a post?" asks how; it is answered, not started.
const HOW_QUESTION = /(?:^|[^\p{L}])(?:how|comment|cómo|como|wie|bagaimana|gimana|cara|как|làm sao|lam sao|cách|cach|كيف|कैसे|कसे|कशी|কিভাবে|কীভাবে|کیسے)(?![\p{L}])|怎么|怎麼|如何|どうやって|方法|やり方|作り方/iu;

function findPostRequest(text) {
  const value = String(text || "").normalize("NFC");
  if (!value.trim() || value.length > 400 || HOW_QUESTION.test(value)) return null;
  for (const language of REQUEST_LANGUAGES) {
    const match = language.pattern.exec(value);
    if (!match) continue;
    const request = match[1];
    const start = match.index + match[0].length - request.length;
    const nounFirst = typeof match[3] === "string";
    // Between the words sits the subject in Chinese and Japanese, and when
    // the noun comes first ("einen Beitrag über unser Café schreiben");
    // otherwise only articles and adjectives ("une courte publication").
    const gap = language.joined || nounFirst ? (nounFirst ? match[3] : match[2]) || "" : "";
    return {
      before: value.slice(0, start),
      after: value.slice(start + request.length),
      gap,
    };
  }
  return null;
}

/** True when the person asked KAI to write a post ("write a post about…"). */
export function isPostRequest(text) {
  return Boolean(findPostRequest(text));
}

// Words around the subject that are not the subject: polite words, "help me",
// "about", and the like, in every language.
const EDGE_WORDS = [
  "please", "pls", "plz", "kai", "hey", "hi", "hello", "now", "thanks", "thank you", "for me", "for us", "with me", "with us",
  "help me to", "help me", "help us", "can you", "could you", "would you", "will you", "i want you to", "i want to", "i'd like you to",
  "i'd like to", "i need you to", "i need", "me", "us", "about", "on", "regarding", "for", "that says", "saying", "announcing", "to announce",
  "s'il te plaît", "s'il vous plaît", "stp", "svp", "aide-moi à", "aidez-moi à", "peux-tu", "pouvez-vous", "à propos de", "à propos d'",
  "au sujet de", "sur", "pour", "concernant", "por favor", "ayúdame a", "puedes", "acerca de", "sobre", "para", "me ajuda a", "pode",
  "bitte", "hilf mir", "kannst du", "können sie", "über", "zum", "zur", "zu", "für", "tolong", "bantu saya", "bisakah kamu", "tentang",
  "mengenai", "soal", "untuk", "пожалуйста", "помоги", "можешь", "на тему", "обо", "об", "о", "про", "для", "giúp tôi", "bạn có thể",
  "xin", "nhé", "về", "cho", "من فضلك", "لو سمحت", "عن", "حول", "بخصوص", "कृपया", "के बारे में", "बद्दल", "पर", "वर", "एक",
  "অনুগ্রহ করে", "সম্পর্কে", "নিয়ে", "একটা", "একটি", "براہ کرم", "کے بارے میں", "ایک",
].sort((a, b) => b.length - a.length);

// Japanese and Chinese join words, so these are cut without a word edge.
const JOINED_EDGE_WORDS = [
  "について", "に関する", "关于", "關於", "有关", "有關", "帮我", "幫我", "请", "請", "ください", "下さい", "お願いします", "お願い",
  "一条", "一條", "一个", "一個", "一篇", "条", "條", "个", "個", "篇", "の", "を", "で", "的",
].sort((a, b) => b.length - a.length);

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const EDGE_ALTERNATIVES = EDGE_WORDS.map(escapeRegex).join("|");
const JOINED_ALTERNATIVES = JOINED_EDGE_WORDS.map(escapeRegex).join("|");
const PUNCTUATION = /^[\s,.:;!?¿¡\-–—"'“”«»()。、，！？：；]+|[\s,.:;!?¿¡\-–—"'“”«»()。、，！？：；]+$/gu;
const LEADING_WORD = new RegExp(`^(?:${EDGE_ALTERNATIVES})(?=$|[^${LETTERS}])`, "iu");
// No lookbehind: iOS 15 WebKit cannot parse it.
const TRAILING_WORD = new RegExp(`(^|[^${LETTERS}])(?:${EDGE_ALTERNATIVES})$`, "iu");
const LEADING_JOINED = new RegExp(`^(?:${JOINED_ALTERNATIVES})`, "u");
const TRAILING_JOINED = new RegExp(`(?:${JOINED_ALTERNATIVES})$`, "u");

function trimSubject(text) {
  let value = String(text || "");
  for (let round = 0; round < 12; round += 1) {
    const next = value
      .replace(PUNCTUATION, "")
      .replace(LEADING_WORD, "")
      .replace(TRAILING_WORD, "$1")
      .replace(LEADING_JOINED, "")
      .replace(TRAILING_JOINED, "");
    if (next === value) break;
    value = next;
  }
  return value.trim();
}

const JOINED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function meaningful(text) {
  const letters = (text.match(/[\p{L}\p{M}]/gu) || []).length;
  return letters >= (JOINED_SCRIPT.test(text) ? 3 : 6);
}

/**
 * What the post is about, when the request already says it ("write a post
 * about our bakery opening" -> "our bakery opening"). "" when it does not.
 */
export function postAboutFromText(text) {
  const found = findPostRequest(text);
  if (!found) return "";
  for (const part of [found.after, found.gap, found.before]) {
    const subject = trimSubject(part);
    if (subject && meaningful(subject)) return subject.slice(0, 600);
  }
  return "";
}

// --- starting and stopping ----------------------------------------------------

function abortWriting() {
  controller?.abort();
  controller = null;
}

function releaseMedia(media = state.data.media) {
  if (media?.url) services.releaseUrl(media.url);
}

/**
 * Starts writing a post. `text` is what the person typed (shown as their
 * message); the subject is taken from it when it says what the post is about.
 */
export function startPostFlow(text = "", { fromPrompt = false } = {}) {
  enterKaiFlow("post");
  abortWriting();
  runToken += 1;
  releaseMedia();
  const typed = String(text || "").trim();
  const about = fromPrompt ? "" : postAboutFromText(typed);
  state = { ...idleState(), active: true, transcript: typed ? [message("user", typed)] : [], data: about ? { about } : {} };
  emit({});
  say(postText("intro"));
  proceed();
}

/** Stop: nothing is posted. Silent = "New chat" (everything is wiped). */
export function cancelPostFlow({ silent = false } = {}) {
  abortWriting();
  runToken += 1;
  if (silent) {
    releaseMedia();
    state = idleState();
    emit({});
    return;
  }
  if (!state.active) return;
  emit({ question: null, busy: "" });
  say(postText("cancelled"));
  emit({ active: false });
}

registerKaiFlow("post", () => cancelPostFlow({ silent: true }));

export function postFlowWantsText() {
  return Boolean(state.active && state.question && !state.busy);
}

// --- the questions, in order --------------------------------------------------

function proceed() {
  const { data } = state;
  if (!data.about) return askAbout();
  if (!data.mediaAsked) return askMedia();
  if (!data.tone) return askTone();
  return write();
}

function askAbout() {
  ask("about", postText("askAbout"), { input: { placeholder: postText("aboutPlaceholder") } });
}

function askMedia() {
  ask("media", postText("askMedia"), {
    options: [
      { value: "pick", label: postText("pickMedia"), pick: true, primary: true },
      { value: "none", label: postText("noMedia") },
    ],
  });
}

const TONE_OPTIONS = [
  ["friendly", "toneFriendly"],
  ["professional", "toneProfessional"],
  ["playful", "tonePlayful"],
  ["neutral", "toneSimple"],
];

function askTone() {
  ask("tone", postText("askTone"), { options: TONE_OPTIONS.map(([value, key]) => ({ value, label: postText(key) })) });
}

function draftCard(draft) {
  const media = state.data.media;
  return {
    type: "draft",
    title: draft.title || "",
    body: draft.body || "",
    topic: draft.topic?.name || "",
    media: media ? { kind: media.kind, url: media.url } : null,
  };
}

function showDraft() {
  ask("draft", postText("draftReady"), {
    card: draftCard(state.data.draft),
    options: [
      { value: "use", label: postText("useDraft"), primary: true },
      { value: "another", label: postText("anotherVersion") },
      { value: "change", label: postText("changeSomething") },
    ],
  });
}

async function write({ change = "" } = {}) {
  abortWriting();
  runToken += 1;
  const token = runToken;
  const { data } = state;
  const previous = change ? data.draft?.body || "" : "";
  const variant = change ? 0 : Number(data.variant || 0);
  controller = typeof AbortController === "undefined" ? null : new AbortController();
  emit({ question: null, busy: postText("writing") });

  let draft = null;
  try {
    draft = await services.writePost({
      about: data.about,
      tone: data.tone || "neutral",
      media: data.media || null,
      change,
      previous,
      variant,
      language: services.locale(),
      signal: controller?.signal,
    });
  } catch {
    draft = null;
  }
  if (token !== runToken) return;
  controller = null;

  if (!draft?.body) {
    ask("failed", postText("writeFailed"), { options: [{ value: "retry", label: postText("tryAgain"), primary: true }] });
    setData({ retryChange: change });
    return;
  }
  setData({
    draft: { body: String(draft.body), title: String(draft.title || ""), topic: draft.topic?.slug ? draft.topic : null },
    variant,
    // A change becomes part of what the post is about for later versions.
    ...(change ? { about: `${data.about}\n${change}`.slice(0, 1200) } : {}),
    retryChange: "",
  });
  showDraft();
}

let handOffListener = null;

/** The chat steps out of the way when the composer opens (AiChatPanel). */
export function onPostHandOff(listener) {
  handOffListener = listener;
  return () => {
    if (handOffListener === listener) handOffListener = null;
  };
}

function handOff() {
  const { draft, media } = state.data;
  services.openComposer({
    body: draft.body,
    title: draft.title,
    topicSlug: draft.topic?.slug || "",
    file: media?.file || null,
    mediaKind: media?.kind || "text",
  });
  say(postText("opened"));
  emit({ active: false, question: null });
  handOffListener?.();
}

function route(step, value) {
  switch (step) {
    case "media":
      if (value === "none") {
        setData({ mediaAsked: true, media: null });
        return proceed();
      }
      return reask(postText("tapOption"));
    case "tone":
      setData({ tone: value });
      return proceed();
    case "draft":
      if (value === "use") return handOff();
      if (value === "another") {
        setData({ variant: Number(state.data.variant || 0) + 1 });
        return write();
      }
      return ask("change", postText("askChange"), { input: { placeholder: postText("changePlaceholder") } });
    case "failed":
      return write({ change: state.data.retryChange || "" });
    default:
      return reask(postText("tapOption"));
  }
}

// --- answers ---------------------------------------------------------------------

/** A tapped option. "pick" (choose a photo or video) is handled by the chat UI. */
export function choosePostOption(value) {
  const question = state.question;
  if (!state.active || !question || state.busy) return;
  const option = question.options.find((item) => item.value === value);
  if (!option || option.pick) return;
  answered(option.label);
  route(question.step, value);
}

/** A typed answer to the question KAI is asking. */
export function submitPostText(raw) {
  const text = String(raw || "").trim();
  const question = state.question;
  if (!text || !postFlowWantsText()) return;
  answered(text);
  const { step, options } = question;

  switch (step) {
    case "about":
      setData({ about: text.slice(0, 600) });
      return proceed();
    case "media":
      // "No" / "skip" means no photo; a photo can only be chosen with the button.
      return matchYesNo(text).answer === "no" || matchOption(text, options)?.value === "none"
        ? route("media", "none")
        : reask(postText("tapOption"));
    case "tone": {
      const option = matchOption(text, options);
      return option ? route("tone", option.value) : reask(postText("tapOption"));
    }
    case "draft": {
      // Only a button's own words (or a plain "yes") count as tapping it:
      // "use more emojis" is a change, not "Use this post".
      const yes = matchYesNo(text);
      const option = yes.answer === "yes" && !yes.rest
        ? options.find((item) => item.value === "use")
        : matchOption(text, options, { ordinal: false, keywords: false });
      if (option) return route("draft", option.value);
      // Anything else typed at the post is what to change ("make it shorter").
      return write({ change: text });
    }
    case "change":
      return write({ change: text });
    default:
      return reask(postText("tapOption"));
  }
}

const VIDEO_NAME = /\.(mp4|mov|m4v|webm|3gp|mkv|avi)$/i;
const IMAGE_NAME = /\.(jpe?g|png|gif|webp|heic|heif|avif|bmp)$/i;

export function mediaKindOf(file) {
  const type = String(file?.type || "");
  const name = String(file?.name || "");
  if (type.startsWith("video/") || (!type && VIDEO_NAME.test(name))) return "video";
  if (type.startsWith("image/") || (!type && IMAGE_NAME.test(name))) return "image";
  return "";
}

/** The photo or video the person picked for the post. */
export function submitPostMedia(file) {
  const question = state.question;
  if (!state.active || question?.step !== "media" || state.busy || !file) return;
  const kind = mediaKindOf(file);
  if (!kind) {
    reask(postText("badMedia"));
    return;
  }
  releaseMedia();
  const url = services.previewUrl(file) || "";
  answered(postText(kind === "video" ? "mediaVideo" : "mediaPhoto"), { card: { type: "media", kind, url } });
  setData({ mediaAsked: true, media: { file, kind, url, name: String(file.name || "") } });
  proceed();
}
