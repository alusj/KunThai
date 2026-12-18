import { motion } from "framer-motion";
import { ImagePlus, PenLine, Send, Video, X } from "lucide-react";

import {
  cancelPostFlow,
  choosePostOption,
  postText,
  setPostFlowServices,
  submitPostMedia,
  usePostFlow,
} from "../../../Backend/services/ai/postFlow";
import { runAiTask } from "../../../Backend/services/ai/aiService";
import { loadExploreTopicsForAi, prepareImageForAi } from "../../../Backend/services/ai/exploreAi";
import { mergeHashtagsIntoText } from "../../../Backend/services/ai/exploreAiModels";
import { openKaiPostComposer } from "../../../Backend/services/ai/kaiPostHandOff";
import KaiBadge from "../KaiBadge";
import { getLocale } from "../../../i18n";
import { useI18n as useUiLocale } from "../../../i18n/index.js";

// KAI — writing a whole Explore post, shown inside the chat. KAI's questions
// and the person's answers read like the rest of the conversation; options are
// buttons, free answers are typed in the normal chat box, and the photo or
// video is the person's own, picked from their phone. The last step opens
// Explore's own post composer, filled in; the person posts it from there.

const MAX_HASHTAGS = 5;

// The words come from the same Explore tasks the composer's KAI button uses:
// three captions (the photo is looked at when there is one), then a title,
// hashtags and a topic for the caption chosen.
async function writeKaiPost({ about, tone, media, change, previous, variant, language, signal }) {
  const mediaKind = media?.kind === "video" ? "video" : media?.kind === "image" ? "image" : "text";
  const notes = change && previous
    ? `${about}\n\nCurrent post:\n${previous}\n\nChange it like this: ${change}`
    : about;
  const image = mediaKind === "image" && media?.url ? await prepareImageForAi(media.url) : "";

  const captions = await runAiTask({
    task: "explore.caption_generate",
    surface: "explore",
    input: { text: notes, mediaKind, tone, language, ...(image ? { image } : {}) },
    context: { screen: "KAI post writer" },
    signal,
  });
  const options = (captions?.result?.items || []).filter(Boolean);
  if (!options.length) throw new Error("no-caption");
  const caption = String(options[variant % options.length]).trim();

  const [titleResult, tagsResult, topicResult] = await Promise.allSettled([
    runAiTask({ task: "explore.title_suggest", surface: "explore", input: { text: caption, language }, signal }),
    runAiTask({ task: "explore.hashtags", surface: "explore", input: { text: caption }, signal }),
    loadExploreTopicsForAi().then((topics) =>
      topics.length ? runAiTask({ task: "explore.topic_suggest", surface: "explore", input: { text: caption, topics }, signal }) : null,
    ),
  ]);
  const title = titleResult.status === "fulfilled" ? String(titleResult.value?.result?.items?.[0] || "") : "";
  const tags = tagsResult.status === "fulfilled" ? (tagsResult.value?.result?.items || []).slice(0, MAX_HASHTAGS) : [];
  const topic = topicResult.status === "fulfilled" && topicResult.value?.result?.kind === "topic" ? topicResult.value.result.topic : null;

  return { body: mergeHashtagsIntoText(caption, tags).trim(), title, topic };
}

setPostFlowServices({
  locale: getLocale,
  writePost: writeKaiPost,
  openComposer: openKaiPostComposer,
  previewUrl: (file) => (typeof URL !== "undefined" && URL.createObjectURL ? URL.createObjectURL(file) : ""),
  releaseUrl: (url) => {
    if (String(url).startsWith("blob:")) URL.revokeObjectURL(url);
  },
});

function MediaThumb({ media, className = "" }) {
  if (!media?.url) return null;
  return media.kind === "video" ? (
    <video src={`${media.url}#t=0.1`} muted playsInline preload="metadata" className={`bg-slate-900 object-cover ${className}`} />
  ) : (
    <img src={media.url} alt="" decoding="async" className={`bg-slate-100 object-cover ${className}`} />
  );
}

function DraftCard({ card }) {
  useUiLocale();
  return (
    <div className="mt-2 overflow-hidden rounded-2xl border border-sky-200 bg-white" data-kai-post-draft>
      <div className="flex items-center justify-between gap-2 border-b border-sky-100 bg-sky-50/70 px-3 py-2">
        <span className="flex items-center gap-1.5 text-xs font-black uppercase tracking-[0.12em] text-sky-700">
          <PenLine size={13} /> {postText("draftTitle")}
        </span>
        <KaiBadge kind="post" />
      </div>
      {card.media ? <MediaThumb media={card.media} className="block max-h-52 w-full" /> : null}
      <div className="space-y-1.5 px-3 py-2.5">
        {card.title ? (
          <p className="text-sm font-black text-slate-900">
            <span className="sr-only">{postText("titleLabel")}: </span>
            {card.title}
          </p>
        ) : null}
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">{card.body}</p>
        {card.topic ? (
          <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
            {postText("topicLabel")}: <span className="truncate">{card.topic}</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function OptionButton({ option }) {
  const tone = option.primary
    ? "border-sky-600 bg-sky-600 text-white hover:bg-sky-700"
    : "border-slate-200 bg-white text-slate-700 hover:border-sky-300 hover:bg-sky-50";
  const classes = `inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-2xl border px-3 py-2 text-left text-xs font-black transition ${tone}`;

  // The person's own photo or video, from their phone. KAI never makes one.
  if (option.pick) {
    return (
      <label
        className={classes}
        onClick={() => window.dispatchEvent(new CustomEvent("kuntai-suppress-screenshot-prompt", { detail: { durationMs: 3500 } }))}
      >
        <ImagePlus size={13} className="flex-none" />
        <span className="min-w-0 break-words">{option.label}</span>
        <input
          type="file"
          accept="image/*,video/*"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) submitPostMedia(file);
          }}
        />
      </label>
    );
  }

  return (
    <button type="button" onClick={() => choosePostOption(option.value)} className={classes}>
      {option.primary ? <Send size={13} className="flex-none" /> : null}
      <span className="min-w-0 break-words">{option.label}</span>
    </button>
  );
}

export default function AiPostFlow() {
  useUiLocale();
  const flow = usePostFlow();
  if (!flow.transcript.length && !flow.busy) return null;
  const question = flow.active ? flow.question : null;

  return (
    <div className="space-y-3" data-kai-post-flow>
      {flow.transcript.map((entry) =>
        entry.from === "user" ? (
          <div key={entry.id} className="flex flex-col items-end gap-1.5">
            {entry.card?.type === "media" ? (
              <div className="relative">
                <MediaThumb media={entry.card} className="h-28 w-28 rounded-2xl rounded-br-md" />
                {entry.card.kind === "video" ? (
                  <span className="absolute bottom-1.5 left-1.5 grid h-6 w-6 place-items-center rounded-full bg-slate-950/70 text-white">
                    <Video size={12} />
                  </span>
                ) : null}
              </div>
            ) : null}
            <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-slate-900 px-3.5 py-2 text-sm leading-relaxed text-white">{entry.text}</p>
          </div>
        ) : (
          <div key={entry.id} className="max-w-[94%]">
            <div className="rounded-2xl rounded-bl-md border border-slate-200 bg-white px-3.5 py-3">
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{entry.text}</p>
              {entry.card?.type === "draft" ? <DraftCard card={entry.card} /> : null}
            </div>
          </div>
        ),
      )}

      {flow.active && flow.busy ? (
        <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-slate-200 bg-white px-3.5 py-3 text-xs font-bold text-slate-500">
          <motion.span className="h-2 w-2 rounded-full bg-sky-500" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1, repeat: Infinity }} />
          {flow.busy}
        </div>
      ) : null}

      {question && !flow.busy ? (
        <div className="space-y-2 pl-1">
          {question.options.length ? (
            <div className="flex flex-wrap gap-1.5">
              {question.options.map((option) => (
                <OptionButton key={option.value} option={option} />
              ))}
            </div>
          ) : null}
          <button
            type="button"
            onClick={() => cancelPostFlow()}
            className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-black text-slate-500"
          >
            <X size={11} /> {postText("cancel")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
