import { useState } from "react";
import { Compass, Store, CarFront, BellRing, MessageSquare, MapPinned, Sparkles } from "lucide-react";

import { EXPLORE_TOPIC_CATALOG, STARTER_EXPLORE_TOPICS } from "../../data/exploreTopics";
import { useI18n, t } from "../../i18n";
import OnboardingFrame from "./OnboardingFrame";
import OnboardingActions from "./OnboardingActions";
import { uiText as translateUi } from "../../i18n/index.js";

const options = [
  { id: "nearby", labelKey: "optNearby", icon: MapPinned },
  { id: "social", labelKey: "optSocial", icon: Compass },
  { id: "shopping", labelKey: "optShopping", icon: Store },
  { id: "business", labelKey: "optBusiness", icon: BellRing },
  { id: "rides", labelKey: "optRides", icon: CarFront },
  { id: "messages", labelKey: "optMessages", icon: MessageSquare },
];

const surfaceOptions = [
  { id: "explore", labelKey: "openExplore", bodyKey: "openExploreBody" },
  { id: "marketplace", labelKey: "openMarketplace", bodyKey: "openMarketplaceBody" },
  { id: "transport", labelKey: "openTransport", bodyKey: "openTransportBody" },
];

// The last sign-up screen. Nothing here is required (every choice has a
// default), so it can be skipped, and "Enter KunThai" finishes sign-up.
export default function InterestsStep({ values, saving = false, error = "", onToggleInterest, onToggleContentTopic, onChange, onBack, onFinish, onSkip }) {
  useI18n();
  const [showAllTopics, setShowAllTopics] = useState(false);
  const visibleTopics = showAllTopics ? EXPLORE_TOPIC_CATALOG : STARTER_EXPLORE_TOPICS;

  return (
    <OnboardingFrame
      step={2}
      total={2}
      title={t("onboarding.interests.title")}
      subtitle={t("onboarding.interests.subtitle")}
      onSkip={onSkip}
      skipDisabled={saving}
    >
      <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="rounded-[28px] border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-semibold text-slate-900">{t("onboarding.interests.careAbout")}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {options.map((option) => {
              const Icon = option.icon;
              const active = values.interests.includes(option.id);

              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onToggleInterest(option.id)}
                  className={`flex items-center gap-3 rounded-[22px] border px-4 py-4 text-left transition ${
                    active ? "border-sky-500 bg-sky-50" : "border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${active ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-600"}`}>
                    <Icon size={18} />
                  </span>
                  <span className="text-sm font-semibold text-slate-900">{t(`onboarding.interests.${option.labelKey}`)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-[28px] border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-sm font-semibold text-slate-900">{t("onboarding.interests.openFirst")}</p>
          <div className="mt-4 space-y-3">
            {surfaceOptions.map((surface) => (
              <button
                key={surface.id}
                type="button"
                onClick={() => onChange("primarySurface", surface.id)}
                className={`w-full rounded-[22px] border px-4 py-4 text-left transition ${
                  values.primarySurface === surface.id
                    ? "border-orange-500 bg-orange-50"
                    : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <p className="text-sm font-semibold text-slate-900">{t(`onboarding.interests.${surface.labelKey}`)}</p>
                <p className="mt-1 text-sm leading-6 text-slate-600">{t(`onboarding.interests.${surface.bodyKey}`)}</p>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-[28px] border border-sky-100 bg-sky-50/60 p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-11 w-11 flex-none items-center justify-center rounded-2xl bg-sky-700 text-white">
              <Sparkles size={18} />
            </span>
            <div>
              <p className="text-sm font-semibold text-slate-950">{t("onboarding.interests.enjoySeeing")}</p>
              <p className="mt-1 text-sm leading-6 text-slate-600">
                {t("onboarding.interests.topicsHint")}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-sky-800 shadow-sm">
            {t("onboarding.interests.nSelected", { count: values.contentTopics.length })}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {visibleTopics.map((topic) => {
            const active = values.contentTopics.includes(topic.slug);
            return (
              <button
                key={topic.slug}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleContentTopic(topic.slug)}
                className={`rounded-full border px-3.5 py-2 text-sm font-semibold transition ${
                  active
                    ? "border-sky-700 bg-sky-700 text-white"
                    : "border-sky-100 bg-white text-slate-700 hover:border-sky-300"
                }`}
              >
                {topic.name}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setShowAllTopics((current) => !current)}
          className="mt-4 text-sm font-semibold text-sky-800"
        >
          {showAllTopics ? t("onboarding.interests.showFewer") : t("onboarding.interests.showMore")}
        </button>
      </div>

      {error ? (
        <p className="mt-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">
          {translateUi(error)}
        </p>
      ) : null}

      <OnboardingActions
        primaryLabel={t("onboarding.ready.enterKunThai")}
        busyLabel={t("onboardingFinish.entering")}
        busy={saving}
        onPrimary={(event) => onFinish?.(event)}
        onBack={onBack}
      />
    </OnboardingFrame>
  );
}
