// UrMall and Services in Explore Messages, like Marketplace in other apps'
// inboxes: a row for each at the top of the Inbox (only when the person has
// at least one such chat) that opens a list of just those chats. UrMall holds
// chats about items people sell, Services chats with service providers.
import { useMemo, useState } from "react";
import { ChevronRight, Store, Wrench } from "lucide-react";

import AppBackTab from "../../../shared/AppBackTab";
import ConversationRow from "./ConversationRow";
import { topicSides } from "../../../../Backend/services/explore/messageInboxModels.js";
import { topicTitle } from "../../../../Backend/services/explore/topicChatText.js";
import { t } from "../../../../i18n/index.js";
import { useI18n as useUiLocale } from "../../../../i18n/index.js";

const SECTIONS = {
  urmall: {
    Icon: Store,
    tone: "bg-emerald-600",
    title: "urmallPeople.inbox.urmall",
    hint: "urmallPeople.inbox.urmallHint",
    mine: "urmallPeople.inbox.selling",
    theirs: "urmallPeople.inbox.buying",
  },
  services: {
    Icon: Wrench,
    tone: "bg-amber-500",
    title: "urmallPeople.inbox.services",
    hint: "urmallPeople.inbox.servicesHint",
    mine: "urmallPeople.inbox.customers",
    theirs: "urmallPeople.inbox.providers",
  },
};

function otherName(conversation, currentUserId) {
  const otherId = conversation?.participantIds?.find((id) => id !== currentUserId);
  return conversation?.participants?.[otherId]?.displayName || "";
}

// The newest chat in a section, as the row's second line: "Abu · iPhone 13".
function latestLine(conversations, currentUserId) {
  const latest = conversations[0];
  if (!latest) return "";
  return [otherName(latest, currentUserId), topicTitle(latest)].filter(Boolean).join(" · ");
}

export function MessageSectionRows({ urmall = [], services = [], urmallUnread = 0, servicesUnread = 0, currentUserId = "", onOpen }) {
  useUiLocale();
  const rows = [
    ["urmall", urmall, urmallUnread],
    ["services", services, servicesUnread],
  ].filter(([, list]) => list.length);
  if (!rows.length) return null;

  return (
    <div className="space-y-2" aria-label={t("urmallPeople.inbox.sectionsLabel")}>
      {rows.map(([key, list, unread]) => {
        const section = SECTIONS[key];
        const Icon = section.Icon;
        return (
          <button
            key={key}
            type="button"
            onClick={() => onOpen?.(key)}
            className={`kt-pressable flex w-full items-center gap-3 rounded-[22px] border p-3 text-left shadow-sm transition ${
              unread ? "border-emerald-100 bg-emerald-50/80" : "border-slate-200 bg-white hover:bg-slate-50"
            }`}
          >
            <span className={`grid h-11 w-11 flex-none place-items-center rounded-2xl text-white ${section.tone}`}>
              <Icon size={20} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate text-sm font-black text-slate-950">{t(section.title)}</span>
                <span className="flex-none text-xs font-bold text-slate-400">{list.length}</span>
              </span>
              <span className="mt-0.5 block truncate text-xs font-semibold text-slate-500">{latestLine(list, currentUserId) || t(section.hint)}</span>
            </span>
            {unread ? (
              <span className="flex-none rounded-full bg-emerald-600 px-2 py-0.5 text-[11px] font-black text-white">{unread}</span>
            ) : null}
            <ChevronRight size={18} className="flex-none text-slate-400" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

// The list of one section's chats, over the inbox. Filter chips appear only
// when the person is on both sides (sells and buys, or provides and hires).
export function MessageSectionScreen({ section: key, conversations = [], currentUserId = "", onBack, onOpenConversation, className = "" }) {
  useUiLocale();
  const section = SECTIONS[key] || SECTIONS.urmall;
  const Icon = section.Icon;
  const [side, setSide] = useState("all");
  const sides = useMemo(() => topicSides(conversations, currentUserId), [conversations, currentUserId]);
  const showChips = sides.mine.length > 0 && sides.theirs.length > 0;
  const visible = !showChips || side === "all" ? conversations : side === "mine" ? sides.mine : sides.theirs;

  return (
    <section className={`flex h-full min-h-0 flex-col bg-slate-50 ${className}`} data-back-swipe-scope>
      <div className="flex min-w-0 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <AppBackTab onBack={onBack} label={t("urmallPeople.inbox.backToMessages")} historyKey={`explore-messages-${key}`} transientLayer />
        <span className={`grid h-9 w-9 flex-none place-items-center rounded-xl text-white ${section.tone}`}>
          <Icon size={17} aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-base font-black text-slate-950">{t(section.title)}</span>
          <span className="block truncate text-xs font-semibold text-slate-500">{t(section.hint)}</span>
        </span>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
        {showChips ? (
          <div className="flex gap-2" role="tablist">
            {[
              ["all", t("urmallPeople.inbox.all"), conversations.length],
              ["mine", t(section.mine), sides.mine.length],
              ["theirs", t(section.theirs), sides.theirs.length],
            ].map(([value, label, count]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={side === value}
                onClick={() => setSide(value)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-black transition ${
                  side === value ? "bg-slate-950 text-white" : "border border-slate-200 bg-white text-slate-600"
                }`}
              >
                {label} <span className={side === value ? "text-white/70" : "text-slate-400"}>{count}</span>
              </button>
            ))}
          </div>
        ) : null}

        {visible.length ? (
          visible.map((conversation) => (
            <ConversationRow
              key={conversation.id}
              conversation={conversation}
              currentUserId={currentUserId}
              onOpen={onOpenConversation}
            />
          ))
        ) : (
          <p className="rounded-[22px] border border-dashed border-slate-300 bg-white p-6 text-center text-sm font-bold text-slate-500">
            {t("urmallPeople.inbox.empty")}
          </p>
        )}
      </div>
    </section>
  );
}
