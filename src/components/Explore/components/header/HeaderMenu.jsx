import { createPortal } from "react-dom";
import {
  HiOutlineArrowLeft,
  HiOutlineArrowRightOnRectangle,
  HiOutlineArrowsRightLeft,
  HiOutlineBolt,
  HiOutlineBookmark,
  HiOutlineBuildingOffice2,
  HiOutlineChatBubbleLeftRight,
  HiOutlineCircleStack,
  HiOutlineCog6Tooth,
  HiOutlineDevicePhoneMobile,
  HiOutlineDocumentText,
  HiOutlineExclamationTriangle,
  HiOutlineInformationCircle,
  HiOutlineKey,
  HiOutlineLightBulb,
  HiOutlineQuestionMarkCircle,
  HiOutlineRocketLaunch,
  HiOutlineScale,
  HiOutlineShieldCheck,
  HiOutlineUserGroup,
} from "react-icons/hi2";

import { useState } from "react";
import { signOutSocialSession } from "../../../../Backend/services/sessionService";
import { showToast } from "../../../../Backend/services/toastService";
import { shortErrorToast } from "../../../../Backend/services/friendlyErrorService";
import { useI18n } from "../../../../i18n";

import MenuSection from "./menu/MenuSection";
import MenuActionButton from "./menu/MenuActionButton";
import Avatar from "../../shared/Avatar";
import SpaceActivityBadge, { SpaceActivitySummary } from "../../shared/SpaceActivityBadge";
import { t as i18nText } from "../../../../i18n/index";
import { useExploreMessageStatus } from "../../../../Backend/hooks/useExploreMessageStatus";

// Each item is [navigationTarget, i18nKey, icon]; label/description resolve from
// the `menu.items.<i18nKey>Label / Description` translation keys at render time.
const MENU_GROUPS = [
  {
    groupKey: "social",
    items: [
      ["messages", "messages", HiOutlineChatBubbleLeftRight],
      ["connections", "connections", HiOutlineUserGroup],
      ["activity", "activity", HiOutlineBolt],
      ["saved-posts", "savedPosts", HiOutlineBookmark],
      ["my-posts", "myPosts", HiOutlineDocumentText],
    ],
  },
  {
    groupKey: "settingsPrivacy",
    items: [
      ["settings", "settings", HiOutlineCog6Tooth],
      ["privacy", "privacy", HiOutlineShieldCheck],
      ["security", "security", HiOutlineKey],
      ["permissions", "permissions", HiOutlineDevicePhoneMobile],
      ["data-mobile-use", "dataMobile", HiOutlineCircleStack],
    ],
  },
  {
    groupKey: "support",
    items: [
      ["help-center", "helpCenter", HiOutlineQuestionMarkCircle],
      ["your-voice", "yourVoice", HiOutlineLightBulb],
      ["join-kunthai", "joinKunThai", HiOutlineRocketLaunch],
      ["report-problem", "reportProblem", HiOutlineExclamationTriangle],
      ["safety-center", "safetyCenter", HiOutlineShieldCheck],
      ["terms-policies", "policyCenter", HiOutlineScale],
      ["about-kunthai", "aboutKunThai", HiOutlineInformationCircle],
    ],
  },
];

export function SocialMenuContent({ compact = false, currentProfile = null, onClose, onNavigate, onSelectIdentity, spaces = [], spaceActivity = {} }) {
  const { t } = useI18n();
  const messageStatus = useExploreMessageStatus(currentProfile?.userId || "");
  const messagesUnread = Number(messageStatus.unreadCount) || 0;
  const handleSelect = (target) => {
    onClose?.();

    const navigationMap = {
      profile: "Profile",
      "my-posts": "MyPosts",
      "saved-posts": "SavedPosts",
      activity: "Activity",
      messages: "Messages",
      connections: "Connections",
      privacy: "Privacy",
      settings: "Settings",
      security: "Security",
      permissions: "Permissions",
      "data-mobile-use": "DataMobileUse",
      "help-center": "HelpCenter",
      "your-voice": "YourVoice",
      "join-kunthai": "JoinKunThai",
      "report-problem": "ReportProblem",
      "safety-center": "SafetyCenter",
      "terms-policies": "TermsPolicies",
      "about-kunthai": "AboutKunThai",
      "future-features": "FutureFeatures",
    };

    if (navigationMap[target]) {
      onNavigate?.(navigationMap[target], { fromMenu: true });
    }
  };

  const handleSwitchAccount = async () => {
    onClose?.();
    onNavigate?.("SwitchAccount", { fromMenu: true });
  };

  // "" -> "confirm" -> "busy"; the menu closes only once sign-out worked.
  const [signOutState, setSignOutState] = useState("");
  const handleSignOut = async () => {
    if (signOutState === "busy") return;
    setSignOutState("busy");
    try {
      await signOutSocialSession();
      setSignOutState("");
      onClose?.();
    } catch (error) {
      setSignOutState("");
      showToast(shortErrorToast(error, t("settings.toastSignOutError")), "danger");
    }
  };

  return (
    <>
      {/* In the side drawer (compact) the menu is its own scroller. Full
          screen, the screen around it scrolls: a non-scrolling box with
          overscroll-contain here would swallow every swipe on Android
          (Chrome stops the scroll at it and never hands it to the screen). */}
      <div className={`flex-1 bg-slate-50 px-4 pt-4 pb-[calc(var(--kt-safe-area-bottom)+1.5rem)] sm:px-6 sm:pt-6 ${compact ? "min-h-0 touch-pan-y overflow-y-auto overscroll-contain" : ""}`}>
        <div className="mx-auto max-w-6xl space-y-5">
          {spaces.length ? (
          <div className="rounded-[26px] border border-slate-200 bg-white p-3 shadow-sm">
            <div className="mb-2 flex items-center justify-between gap-3 px-1">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700">{t("menu.spacesTitle")}</p>
                <p className="mt-1 text-sm font-semibold text-slate-500">{t("menu.spacesDescription")}</p>
              </div>
            </div>
            <div className="space-y-2">
              {spaces.map((space) => {
                const active = currentProfile?.spaceId && currentProfile.spaceId === space.spaceId;
                const invited = space.membershipStatus === "pending";
                // No badge on the Space being acted as: its activity is on screen.
                const activity = active ? null : spaceActivity[space.spaceId];
                return (
                  <MenuActionButton
                    key={space.spaceId}
                    badge={<SpaceActivityBadge activity={activity} />}
                    detail={<SpaceActivitySummary activity={activity} className="mt-0.5" />}
                    icon={HiOutlineBuildingOffice2}
                    label={space.displayName || t("explore.spaceFallback")}
                    description={invited
                      ? `${t("profile.accept")} / ${t("profile.decline")}`
                      : i18nText("ui.literals.k46d33b4835b6", { value0: active ? t("explore.spaceActivePrefix") : "", value1: space.categoryLabel || t("explore.spaceDefault"), value2: space.memberRole || t("explore.spaceMember") })}
                    tone={active ? "strong" : "default"}
                    onClick={() => {
                      if (invited) {
                        onNavigate?.("Profile", { fromMenu: true, inviteSpaceId: space.spaceId });
                        return;
                      }
                      onClose?.();
                      onSelectIdentity?.(space, { openProfile: true });
                    }}
                  />
                );
              })}
            </div>
          </div>
          ) : null}

          <div className={`grid gap-5 ${compact ? "grid-cols-1" : "lg:grid-cols-2 xl:grid-cols-3"}`}>
            {MENU_GROUPS.map((group) => (
              <MenuSection key={group.groupKey} title={t(`menu.groups.${group.groupKey}Title`)} description={t(`menu.groups.${group.groupKey}Description`)}>
                {group.items.map(([target, i18nKey, icon]) => (
                  <MenuActionButton
                    key={target}
                    badge={target === "messages" && messagesUnread ? (
                      <span className="flex-none rounded-full bg-sky-600 px-2 py-0.5 text-[11px] font-black text-white">{messagesUnread > 99 ? "99+" : messagesUnread}</span>
                    ) : null}
                    icon={icon}
                    label={t(`menu.items.${i18nKey}Label`)}
                    description={t(`menu.items.${i18nKey}Description`)}
                    onClick={() => handleSelect(target)}
                  />
                ))}
              </MenuSection>
            ))}

            <MenuSection title={t("menu.groups.accountTitle")} description={t("menu.groups.accountDescription")}>
              <MenuActionButton
                icon={HiOutlineArrowsRightLeft}
                label={t("menu.items.switchAccountLabel")}
                description={t("menu.items.switchAccountDescription")}
                tone="strong"
                onClick={handleSwitchAccount}
              />
              <MenuActionButton
                icon={HiOutlineArrowRightOnRectangle}
                label={t("menu.items.signOutLabel")}
                description={t("menu.items.signOutDescription")}
                tone="danger"
                onClick={() => setSignOutState((current) => (current === "busy" ? current : "confirm"))}
              />
              {signOutState ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3">
                  <p className="text-sm font-bold text-rose-800">{t("exploreSettingsFix.signOutConfirm")}</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => setSignOutState("")} disabled={signOutState === "busy"} className="h-10 flex-1 rounded-xl bg-white text-sm font-black text-slate-700 disabled:opacity-60">
                      {t("common.cancel")}
                    </button>
                    <button type="button" onClick={handleSignOut} disabled={signOutState === "busy"} className="h-10 flex-1 rounded-xl bg-rose-600 text-sm font-black text-white disabled:opacity-60">
                      {signOutState === "busy" ? t("exploreSettingsFix.signingOut") : t("menu.items.signOutLabel")}
                    </button>
                  </div>
                </div>
              ) : null}
              <MenuActionButton
                icon={HiOutlineRocketLaunch}
                label={t("menu.items.futureFeaturesLabel")}
                description={t("menu.items.futureFeaturesDescription")}
                tone="strong"
                onClick={() => handleSelect("future-features")}
              />
            </MenuSection>
          </div>
        </div>
      </div>
    </>
  );
}

// The menu's top bar: back, and the person's own picture and name, which open
// their profile (and switch back to it while acting as a Space). The side
// drawer reaches the top of the phone, so there (`drawer`) the bar keeps clear
// of the clock itself; the full screen already does.
export function SocialMenuHeader({ drawer = false, onClose, onOpenProfile, profile = null }) {
  const { t } = useI18n();
  const name = profile?.displayName || profile?.name || "KunThai";
  return (
    <header className={`flex flex-none items-center gap-3 border-b border-slate-200 bg-white px-4 ${drawer ? "kt-safe-panel-header" : "py-3"}`}>
      <button type="button" onClick={onClose} className="kt-glass flex h-11 w-11 flex-none items-center justify-center text-xl text-slate-800" aria-label={t("explore.closeMenu")}>
        <HiOutlineArrowLeft />
      </button>
      <button type="button" onClick={onOpenProfile} aria-label={`${name}. ${t("menu.yourProfileLabel")}`} className="kt-pressable flex min-w-0 flex-1 items-center gap-3 rounded-2xl py-0.5 text-left">
        <Avatar name={name} src={profile?.avatarUrl || ""} size="md" />
        <span className="min-w-0 truncate text-lg font-bold text-slate-950">{name}</span>
      </button>
    </header>
  );
}

export default function HeaderMenu({ open, onClose, onNavigate }) {
  const { t } = useI18n();
  if (!open) return null;

  return createPortal(
    <section className="fixed inset-0 z-50 flex h-screen flex-col bg-slate-100">
      <header className="border-b border-slate-200 bg-white px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="kt-glass flex h-11 w-11 flex-none items-center justify-center text-xl text-slate-800"
            aria-label={t("nav.backToExplore")}
          >
            <HiOutlineArrowLeft />
          </button>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-sky-700">KunThai</p>
            <h2 className="mt-1 text-xl font-semibold text-slate-950">{t("nav.socialMenu")}</h2>
          </div>
        </div>
      </header>
      <aside className="flex min-h-0 w-full flex-1 flex-col bg-white shadow-sm">
        <SocialMenuContent onClose={onClose} onNavigate={onNavigate} />
      </aside>
    </section>,
    document.body,
  );
}
