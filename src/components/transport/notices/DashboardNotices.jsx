import { useEffect } from "react";

import { useNoticeList, useNoticeNews } from "../../../Backend/hooks/useNoticeList";
import { campaignContentFromRow } from "../../../Backend/services/campaigns/campaignModel";
import { formatRelativeTime } from "../../../Backend/services/explore/time";
import { notificationDisplayText } from "../../../Backend/services/notificationText";
import { urrideNoticeListOpened } from "../../../Backend/services/urrideNotices";
import { t, uiText as translateUi, useI18n } from "../../../i18n";
import NoticeCard, { NoNotices } from "../../shared/notifications/NoticeCard";
import { noticeLook } from "./noticeLooks";

/**
 * An operator's or a company's notifications: everything in one list, the
 * newest at the top, like UrMall's seller notifications. It only informs: what
 * was new when it opened is tinted, and nothing here buzzes.
 *
 * `actionOf(notice)` says what the button of a notice does, or nothing:
 * { label, run }. `titleOf(notice)` gives a clearer title than the stored one.
 * `known` is false until the list was loaded once.
 */
export default function DashboardNotices({ accent, actionOf, campaigns, known = true, notices, onNewsOpened, scope, setCampaigns, titleOf }) {
  useI18n();
  const fresh = useNoticeList({ scope, notices });
  const openNews = useNoticeNews({ campaigns, setCampaigns, onOpened: onNewsOpened });

  useEffect(() => urrideNoticeListOpened(), []);

  if (!notices.length) {
    // Nothing is known yet: say nothing.
    if (!known) return null;
    return <NoNotices title={t("urride.notifications.emptyTitle")} body={t("urride.opDash.noAlertsBody")} />;
  }

  return (
    <div className="space-y-3">
      {notices.map((notice) => {
        const { Icon, tone } = noticeLook(notice.kind);
        const isNew = fresh.has(notice.id);
        const details = [notice.created_at ? formatRelativeTime(notice.created_at) : ""];
        if (notice.from === "news") {
          const content = campaignContentFromRow(notice.source);
          return (
            <NoticeCard
              key={notice.id}
              accent={accent}
              action={content.hasAction ? content.actionLabel : ""}
              badge={content.badge || ""}
              details={details}
              Icon={Icon}
              isNew={isNew}
              onOpen={() => openNews(notice.source)}
              text={notificationDisplayText(content.title, content.body)}
              tone={tone}
            />
          );
        }
        const text = notificationDisplayText(titleOf?.(notice) || notice.title, notice.body);
        const action = actionOf?.(notice);
        return (
          <NoticeCard
            key={notice.id}
            accent={accent}
            action={action?.label || ""}
            details={details}
            Icon={Icon}
            isNew={isNew}
            onOpen={action?.run}
            text={{ title: translateUi(text.title), body: text.body ? translateUi(text.body) : "" }}
            tone={tone}
          />
        );
      })}
    </div>
  );
}
