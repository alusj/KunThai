import { HiOutlineArrowsRightLeft } from "react-icons/hi2";

import { describeSpaceActivity } from "../../../Backend/services/explore/spaceActivityModel";
import { t as i18nText, uiText as translateUi, useI18n as useUiLocale } from "../../../i18n/index.js";
import Avatar from "./Avatar";

// What is new in the person's Spaces while they use another account, one card
// for each Space. Switch goes to that Space, on what is new there. On the
// Messages screen only the messages count.
export default function SpaceNoticeCards({ news = [], onSwitch, messagesOnly = false }) {
  useUiLocale();
  const cards = messagesOnly ? news.filter(({ activity }) => activity.messages > 0) : news;
  if (!cards.length) return null;

  return (
    <section aria-label={i18nText("spaceNotices.fromSpaces")} className="space-y-2">
      <h3 className="px-1 text-sm font-black text-slate-700">{i18nText("spaceNotices.fromSpaces")}</h3>
      {cards.map(({ space, activity }) => (
        <article key={space.spaceId} className="flex items-center gap-3 rounded-[22px] border border-sky-200 bg-white px-3.5 py-3 shadow-sm">
          <Avatar name={space.displayName} src={space.avatarUrl || ""} size="md" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-black text-slate-950">{space.displayName}</p>
            <p className="mt-0.5 text-xs font-bold leading-5 text-slate-600">
              {describeSpaceActivity(messagesOnly ? { messages: activity.messages, total: activity.messages } : activity, translateUi)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSwitch?.(space, activity.messages ? "Messages" : "Activity")}
            aria-label={i18nText("spaceNotices.switchTo", { space: space.displayName })}
            className="inline-flex h-10 flex-none items-center gap-1.5 rounded-full bg-slate-950 px-4 text-sm font-black text-white"
          >
            <HiOutlineArrowsRightLeft className="text-base" aria-hidden="true" />
            {i18nText("spaceNotices.switch")}
          </button>
        </article>
      ))}
    </section>
  );
}
