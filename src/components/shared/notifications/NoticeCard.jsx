import { Bell, ChevronRight } from "lucide-react";

import { t, useI18n } from "../../../i18n";
import ExpandableText from "../ExpandableText";

// One notification, the same in UrMall and UrRide: what it is about, what
// happened, how long ago, and one button to where it can be dealt with.
const ACCENTS = {
  emerald: { card: "kt-notif-tone-emerald", dot: "bg-emerald-600" },
  green: { card: "kt-notif-tone-green", dot: "bg-green-600" },
  blue: { card: "kt-notif-tone-sky", dot: "bg-blue-600" },
};

export default function NoticeCard({ accent = "emerald", action = "", badge = "", busy = false, busyLabel = "", details = [], Icon = Bell, isNew = false, onOpen, text, tone }) {
  useI18n();
  const colors = ACCENTS[accent] || ACCENTS.emerald;

  return (
    <article className={`rounded-2xl border p-3 ${isNew ? `kt-notif-unread ${colors.card}` : "border-gray-100 bg-white"}`}>
      <div className="flex items-start gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ${tone}`}>
          <Icon size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-2">
            <h3 className="min-w-0 flex-1 break-words text-sm font-black text-gray-950">{text.title}</h3>
            {badge ? <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-800">{badge}</span> : null}
            {isNew ? <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${colors.dot}`} aria-label={t("urmall.biz.actv.stNew")} /> : null}
          </div>
          {text.body ? <ExpandableText text={text.body} className="mt-1 text-sm font-semibold leading-5 text-gray-600" /> : null}
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="min-w-0 text-xs font-bold leading-5 text-gray-400">{details.filter(Boolean).join(" · ")}</p>
            {action ? (
              <button
                type="button"
                data-kt-feedback="off"
                disabled={busy}
                onClick={onOpen}
                className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-xl border border-gray-200 bg-white px-3 text-xs font-black text-gray-800"
              >
                {busy ? busyLabel : action}
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

/** Nothing to show, and that is known for certain. */
export function NoNotices({ title, body }) {
  return (
    <div className="rounded-2xl border border-dashed border-gray-200 bg-white p-8 text-center">
      <Bell size={22} className="mx-auto text-gray-400" aria-hidden="true" />
      <p className="mt-3 text-sm font-black text-gray-950">{title}</p>
      <p className="mt-1 text-sm font-semibold text-gray-500">{body}</p>
    </div>
  );
}
