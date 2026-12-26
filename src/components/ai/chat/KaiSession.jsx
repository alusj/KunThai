import { Check, Pencil } from "lucide-react";

import { kaiChoiceClass, threadStops } from "./kaiThread";

// KAI — the pieces every guided session shares: the route of stops, the
// person's own messages, KAI's working line, the answer buttons and the check
// card. Colours come from kaiTheme.css.

/** The person's own message: forest, on the right. */
export function KaiUserBubble({ children }) {
  return (
    <div className="flex justify-end">
      <div className="kai-user-bubble max-w-[85%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md px-4 py-2.5 text-[15px] leading-relaxed">
        {children}
      </div>
    </div>
  );
}

/** KAI at work: what it is doing, on a thin gold line that runs while it works. */
export function KaiWorking({ label, action = null }) {
  return (
    <div className="flex items-center gap-3" role="status">
      <div className="min-w-0 flex-1">
        <p className="kai-ink text-sm font-medium">{label}</p>
        <span className="kai-work-track mt-2 block h-0.5 w-full overflow-hidden rounded-full" aria-hidden="true">
          <span className="kai-work-run block h-full w-1/3 rounded-full" />
        </span>
      </div>
      {action}
    </div>
  );
}

// A question's first line is the question; any lines under it are details
// (a price, what is in stock) and read quieter.
function splitQuestion(text) {
  const value = String(text || "");
  const at = value.indexOf("\n");
  return at < 0 ? [value, ""] : [value.slice(0, at), value.slice(at + 1).trim()];
}

function StopNode({ status }) {
  if (status === "done") {
    return (
      <span className="kai-node kai-node-done" aria-hidden="true">
        <Check size={11} strokeWidth={4} />
      </span>
    );
  }
  return <span className={`kai-node kai-node-${status}`} aria-hidden="true" />;
}

/**
 * A guided session as a route: answered questions (gold, with the answer),
 * the question KAI is waiting on (gold ring, its buttons under it), and what
 * KAI said along the way. `renderCard(entry, status)` draws a message's card;
 * `renderAnswer(entry)` draws one of the person's answers; `children` are the
 * current question's buttons.
 */
export function KaiThread({ transcript, waiting, busy = "", busyAction = null, renderCard, renderAnswer, children, label }) {
  const { lead, stops } = threadStops(transcript, waiting);
  const hasCurrent = stops.some((stop) => stop.status === "current");
  const answer = (entry) => (renderAnswer ? renderAnswer(entry) : entry.text);

  return (
    <div className="space-y-4" aria-label={label}>
      {lead.map((entry) => (
        <KaiUserBubble key={entry.id}>{answer(entry)}</KaiUserBubble>
      ))}
      {stops.length || busy ? (
        <ol className="kai-thread">
          {stops.map((stop, index) => {
            const last = index === stops.length - 1 && !busy;
            const { entry, status } = stop;
            const card = renderCard?.(entry, status) || null;
            const [question, details] = splitQuestion(entry.text);
            return (
              <li key={entry.id} className={`kai-stop kai-stop-${status}`} data-last={last ? "true" : undefined}>
                <StopNode status={status} />
                {status === "done" ? (
                  <>
                    <p className="kai-muted line-clamp-2 text-[13px] leading-snug">{question}</p>
                    {card}
                    {stop.answers.map((reply) => (
                      <div key={reply.id} className="kai-ink mt-1 whitespace-pre-wrap break-words text-[15px] font-semibold leading-snug">
                        {answer(reply)}
                      </div>
                    ))}
                  </>
                ) : status === "current" ? (
                  <>
                    <p className="kai-ink whitespace-pre-wrap text-[17px] font-semibold leading-snug">{question}</p>
                    {details ? <p className="kai-muted mt-1 whitespace-pre-wrap text-sm leading-snug">{details}</p> : null}
                    {card}
                    {children ? <div className="mt-3">{children}</div> : null}
                  </>
                ) : (
                  <>
                    <p className="kai-ink whitespace-pre-wrap text-[15px] leading-relaxed">{entry.text}</p>
                    {card}
                  </>
                )}
              </li>
            );
          })}
          {busy ? (
            <li className="kai-stop kai-stop-working" data-last="true">
              <span className="kai-node kai-node-working" aria-hidden="true" />
              <KaiWorking label={busy} action={busyAction} />
            </li>
          ) : null}
        </ol>
      ) : null}
      {!hasCurrent && waiting && children ? <div className="pl-9">{children}</div> : null}
    </div>
  );
}

/** The inside of an answer row: icon, label and an optional hint. */
export function KaiChoiceContent({ icon: Icon = null, label, hint = "", primary = false }) {
  return (
    <>
      {Icon ? (
        <span className={`kai-choice-icon grid h-9 w-9 flex-none place-items-center rounded-full ${primary ? "kai-choice-icon-primary" : ""}`}>
          <Icon size={17} />
        </span>
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-semibold leading-snug">{label}</span>
        {hint ? <span className="kai-choice-hint mt-0.5 block break-words text-[13px] leading-snug">{hint}</span> : null}
      </span>
    </>
  );
}

/**
 * The answers KAI offers. Short answers (numbers) are a row of round buttons;
 * the rest are full rows, the suggested one in forest. On the check step
 * (`final`) the main answer is the gold button and the others are quiet.
 */
export function KaiChoices({ options = [], onChoose, isPrimary = (option) => Boolean(option.primary), iconFor = () => null, final = false, wrap = false, renderOption }) {
  if (!options.length) return null;
  if (final) {
    return (
      <div className="flex flex-col gap-1">
        {options.map((option) =>
          isPrimary(option) ? (
            <button
              key={option.value}
              type="button"
              onClick={() => onChoose(option.value, option)}
              className="kai-gold-button h-12 w-full rounded-full px-5 text-base font-bold transition"
            >
              {option.label}
            </button>
          ) : (
            <button
              key={option.value}
              type="button"
              onClick={() => onChoose(option.value, option)}
              className="kai-text-button h-11 w-full rounded-full px-5 text-[15px] font-semibold transition"
            >
              {option.label}
            </button>
          ),
        )}
      </div>
    );
  }
  // `wrap`: short answers of one kind side by side, however long the word.
  const compact = wrap || options.every((option) => String(option.label || "").length <= 4 && !option.hint);
  if (compact) {
    return (
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChoose(option.value, option)}
            className="kai-chip h-11 min-w-[44px] rounded-full px-4 text-[15px] font-semibold transition"
          >
            {option.label}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {options.map((option) => {
        const primary = isPrimary(option);
        const custom = renderOption?.(option, primary);
        if (custom) return custom;
        return (
          <button key={option.value} type="button" onClick={() => onChoose(option.value, option)} className={kaiChoiceClass(primary)}>
            <KaiChoiceContent icon={iconFor(option)} label={option.label} hint={option.hint} primary={primary} />
          </button>
        );
      })}
    </div>
  );
}

/**
 * The check before the hand-off: every answer on one card. While it is the
 * question KAI is waiting on, a line can be tapped to change just that answer.
 * Rows are [label, value, key, …]; `renderValue(row)` can draw a value richer.
 */
export function KaiCheckCard({ title, rows = [], editable = false, onEdit, changeLabel, renderValue, children }) {
  return (
    <div className="kai-card mt-3 rounded-[22px] px-4 pb-2 pt-3.5">
      {title ? <p className="kai-ink text-base font-bold">{title}</p> : null}
      <div className="mt-1">
        {rows.map((row) => {
          const [label, value, key] = row;
          const body = (
            <>
              <span className="kai-muted w-[76px] flex-none pt-px text-[13px] leading-snug">{label}</span>
              <span className="kai-ink min-w-0 flex-1 break-words text-[15px] font-semibold leading-snug">{renderValue ? renderValue(row) : value}</span>
            </>
          );
          return editable && key ? (
            <button
              key={key}
              type="button"
              onClick={() => onEdit(key)}
              aria-label={changeLabel ? changeLabel(label) : label}
              className="kai-check-row flex w-full items-start gap-2 py-2.5 text-left"
            >
              {body}
              <Pencil size={15} className="kai-muted mt-0.5 flex-none" aria-hidden="true" />
            </button>
          ) : (
            <div key={key || label} className="kai-check-row flex items-start gap-2 py-2.5">
              {body}
            </div>
          );
        })}
      </div>
      {children}
    </div>
  );
}
