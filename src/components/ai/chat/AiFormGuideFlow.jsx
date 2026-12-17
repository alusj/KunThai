import { lazy, Suspense } from "react";
import { AlertTriangle, Camera, Check, CheckCircle2, FileUp, LocateFixed, MapPin } from "lucide-react";

import {
  attachFormGuideFile,
  cancelFormGuide,
  chooseFormGuideOption,
  closeFormGuidePicker,
  editFormGuideRow,
  guideText,
  setFormGuideDocumentReader,
  setFormGuideI18n,
  submitFormGuidePin,
  toggleFormGuideOption,
  useFormGuideFlow,
} from "../../../Backend/services/ai/formGuideFlow";
import { readDocumentWithKai } from "../../../Backend/services/ai/documentCheck";
import { getLocale, uiText, useI18n as useUiLocale } from "../../../i18n/index.js";
import { KaiCheckCard, KaiChoiceContent, KaiChoices, KaiThread } from "./KaiSession";
import { kaiChoiceClass } from "./kaiThread";

setFormGuideI18n({ locale: getLocale, translate: uiText });
// KAI reads each picked document or photo before it goes on the form.
setFormGuideDocumentReader(({ file, slot, photo, screenId, signal }) =>
  readDocumentWithKai({
    file,
    slot,
    photo,
    surface: String(screenId || "").startsWith("urmall") ? "urmall" : "urride",
    language: getLocale(),
    signal,
  }),
);

// KAI — guided form filling, shown inside the chat as a route of stops: each
// answered question, the one KAI is waiting on, and what is left. Choices are
// buttons, free answers are typed in the normal chat box, photos and files are
// picked with a button, and each screen goes into the form only from its
// "Insert information" button.

const AiTripPinPicker = lazy(() => import("./AiTripPinPicker"));

const PRIMARY_VALUES = new Set(["insert", "next", "recheck", "confirm"]);

// A row's value on the check card: a picked photo's thumbnail, and whether
// KAI read and checked a document.
function RowValue({ row }) {
  const [, value, , preview, note] = row;
  return (
    <span className="flex min-w-0 items-center gap-2">
      {preview ? <img src={preview} alt="" className="h-10 w-10 flex-none rounded-lg object-cover" /> : null}
      <span className="min-w-0">
        {value}
        {note ? <CheckNote note={note} /> : null}
      </span>
    </span>
  );
}

// Under a document in the summary: whether KAI read and checked it.
function CheckNote({ note }) {
  const tone = note.tone === "ok" ? "text-emerald-700" : note.tone === "warn" ? "text-amber-700" : "text-slate-400";
  const Icon = note.tone === "ok" ? CheckCircle2 : note.tone === "warn" ? AlertTriangle : null;
  return (
    <span className={`mt-0.5 flex items-center gap-1 text-xs font-medium ${tone}`}>
      {Icon ? <Icon size={11} /> : null}
      {note.text}
    </span>
  );
}

// One of the person's answers: a picked photo, a map pin or a file.
function AnswerContent({ entry }) {
  const preview = entry.attachment?.preview;
  return (
    <>
      {preview ? <img src={preview} alt="" className="mb-1.5 max-h-40 rounded-xl object-cover" /> : null}
      <span className="flex items-start gap-1.5">
        {entry.pin ? <MapPin size={15} className="kai-gold-text mt-0.5 flex-none" /> : null}
        {entry.attachment && !preview ? <FileUp size={15} className="kai-gold-text mt-0.5 flex-none" /> : null}
        <span className="min-w-0">{entry.text}</span>
      </span>
    </>
  );
}

function UploadButton({ question }) {
  return (
    <label className={kaiChoiceClass(true)}>
      <KaiChoiceContent icon={question.photo ? Camera : FileUp} label={guideText(question.photo ? "choosePhoto" : "chooseFile")} primary />
      <input
        type="file"
        accept={question.accept}
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) attachFormGuideFile(file);
        }}
      />
    </label>
  );
}

export default function AiFormGuideFlow() {
  useUiLocale();
  const flow = useFormGuideFlow();
  if (!flow.transcript.length) return null;
  const question = flow.active && !flow.busy ? flow.question : null;
  const checking = question?.key === "__section";
  // Only the latest summary, while it waits for its answer, can be changed.
  const liveSummaryId = checking ? [...flow.transcript].reverse().find((entry) => entry.card?.type === "summary")?.id : "";
  const busyText = flow.busy === "inserting" ? guideText("inserting") : flow.busy === "reading" ? guideText("reading") : guideText("checking");

  return (
    <div data-kai-form-guide>
      <KaiThread
        transcript={flow.transcript}
        waiting={Boolean(question)}
        busy={flow.active && flow.busy ? busyText : ""}
        busyAction={
          flow.busy === "reading" ? (
            // Reading a file can take a few seconds: Stop stays at hand.
            <button type="button" onClick={() => cancelFormGuide()} className="kai-chip h-9 flex-none rounded-full px-3.5 text-sm font-semibold">
              {guideText("cancel")}
            </button>
          ) : null
        }
        renderAnswer={(entry) => <AnswerContent entry={entry} />}
        renderCard={(entry) =>
          entry.card?.type === "summary" ? (
            <KaiCheckCard
              title={guideText("rowsTitle")}
              rows={entry.card.rows}
              editable={entry.id === liveSummaryId}
              onEdit={editFormGuideRow}
              changeLabel={(row) => guideText("changeRow", { row })}
              renderValue={(row) => <RowValue row={row} />}
            />
          ) : null
        }
      >
        {question ? (
          question.kind === "multi" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {question.options.map((option) => {
                  const selected = question.selected.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => toggleFormGuideOption(option.value)}
                      className={`kai-chip inline-flex min-h-[44px] max-w-full items-center gap-1.5 rounded-full px-4 py-2 text-left text-[15px] font-semibold transition ${selected ? "kai-choice-selected" : ""}`}
                    >
                      {selected ? <Check size={15} className="flex-none" /> : null}
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <KaiChoices
                options={[
                  { value: "__done", label: guideText("done"), primary: true },
                  { value: "__skip", label: guideText("skip") },
                ]}
                final
                onChoose={chooseFormGuideOption}
              />
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {question.kind === "upload" ? <UploadButton question={question} /> : null}
              <KaiChoices
                options={question.options}
                final={checking}
                onChoose={chooseFormGuideOption}
                isPrimary={(option) => PRIMARY_VALUES.has(option.value)}
                iconFor={(option) => (option.value === "__current" ? LocateFixed : option.value === "__map" ? MapPin : null)}
              />
            </div>
          )
        ) : null}
      </KaiThread>

      {flow.active && flow.picker ? (
        <Suspense fallback={null}>
          <AiTripPinPicker picker={flow.picker} onPicked={submitFormGuidePin} onClose={closeFormGuidePicker} />
        </Suspense>
      ) : null}
    </div>
  );
}
