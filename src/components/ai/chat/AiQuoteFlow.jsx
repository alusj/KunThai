import { imageSelection } from "../../../Backend/services/media/imageSelection";
import { BadgeCheck, Camera, MapPin, MessageSquareQuote, ShieldCheck, Star } from "lucide-react";

import {
  attachQuotePhotos,
  chooseQuoteOption,
  editQuoteAnswer,
  quoteText,
  setQuoteFlowServices,
  startServiceQuote,
  useQuoteFlow,
} from "../../../Backend/services/ai/quoteFlow";
import { openKaiQuote, openServiceProvider } from "../../../Backend/services/ai/aiEntityNavigation";
import { fetchServiceProvider } from "../../../Backend/services/marketplace/peopleMarketService";
import { optimizeImageFile } from "../../../Backend/services/marketplace/imageOptimization";
import { readCachedBuyerLocation } from "../../../Backend/utils/buyerLocationContext";
import { Avatar } from "../../Marketplace/people/peopleUi";
import { serviceCategoryIcon, serviceDistance, servicePriceLine } from "../../Marketplace/people/serviceIcons";
import { getLocale, t } from "../../../i18n";
import { useI18n as useUiLocale } from "../../../i18n/index.js";
import { KaiCheckCard, KaiChoiceContent, KaiChoices, KaiThread } from "./KaiSession";
import { kaiChoiceClass } from "./kaiThread";

// KAI — the guided service quote request, shown inside the chat as a route of
// stops: each answered question, the one KAI is waiting on, and what is left.
// The last step opens the provider's own "Request a quote" form, filled in.
// The person sends it from there.

setQuoteFlowServices({
  locale: getLocale,
  sendLabel: () => t("urmallPeople.jobs.send"),
  categoryLabel: (key) => t(`urmallPeople.serviceCategories.${key}`),
  areaGuess: () => readCachedBuyerLocation()?.city || "",
  formatWhen: (date) => {
    try {
      return new Intl.DateTimeFormat(getLocale(), { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(date);
    } catch {
      return date.toLocaleString();
    }
  },
  // Loaded fresh, as the provider's screen loads them; the distance comes
  // from the search that found them.
  loadProvider: async (provider) => {
    const loaded = await fetchServiceProvider(provider.userId);
    return loaded ? { ...loaded, distanceKm: loaded.distanceKm ?? provider.distanceKm ?? null } : null;
  },
  // Made smaller at once, so the chat and the form never hold full-size photos.
  preparePhoto: (file) => optimizeImageFile(file, "product"),
  previewUrl: (file) => (typeof URL !== "undefined" && URL.createObjectURL ? URL.createObjectURL(file) : ""),
  openRequest: ({ provider, request }) => openKaiQuote({ provider, request }),
});

function PhotoStrip({ urls, size = "h-14 w-14" }) {
  if (!urls?.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {urls.map((url) => (
        <img key={url} src={url} alt="" className={`${size} rounded-lg object-cover`} />
      ))}
    </div>
  );
}

/** A provider as KAI shows them: trades, ID check, rating, distance and price. */
export function ServiceProviderLine({ provider }) {
  useUiLocale();
  const Icon = serviceCategoryIcon(provider.categories?.[0]);
  const trades = (provider.categories || []).map((key) => t(`urmallPeople.serviceCategories.${key}`)).join(" · ");
  return (
    <>
      <span className="relative flex-none">
        <Avatar person={provider.person} size="h-14 w-14" />
        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-lg bg-sky-700 text-white ring-2 ring-white">
          <Icon size={13} />
        </span>
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1 text-sm font-black text-slate-900">
          <span className="truncate">{provider.businessName || provider.person?.name}</span>
          {provider.certifiedCategories?.length ? <BadgeCheck size={13} className="flex-none text-emerald-600" aria-hidden="true" /> : null}
        </span>
        <span className="block truncate text-[11px] font-black uppercase tracking-wide text-sky-700">{trades}</span>
        <span className="flex items-center gap-1 truncate text-[11px] font-bold text-slate-500">
          <span className="inline-flex flex-none items-center gap-0.5 text-amber-600">
            <Star size={10} fill="currentColor" />
            {provider.ratingCount ? provider.ratingAvg.toFixed(1) : t("urmall.browse.ratingNew")}
          </span>
          <span>·</span>
          <span className="inline-flex flex-none items-center gap-0.5 text-emerald-700">
            <ShieldCheck size={10} />
            {t("urmallPeople.provider.idChecked")}
          </span>
          <span>·</span>
          <span className="truncate">{t("urmallPeople.card.jobsDone", { count: provider.completedJobs || 0 })}</span>
        </span>
        <span className="flex items-center gap-1 truncate text-[11px] font-bold text-slate-500">
          <MapPin size={10} className="flex-none text-emerald-600" />
          <span className="truncate">{[serviceDistance(provider.distanceKm), servicePriceLine(provider)].filter(Boolean).join(" · ")}</span>
        </span>
      </span>
    </>
  );
}

/** A provider KAI found: tap to open them, or Request quote to start the guided request. */
export function ServiceCard({ provider, onOpened, request = "" }) {
  useUiLocale();
  const name = provider.businessName || provider.person?.name || "";
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-2.5">
      <button
        type="button"
        onClick={() => {
          openServiceProvider(provider);
          onOpened?.();
        }}
        className="flex w-full min-w-0 items-center gap-3 text-left"
      >
        <ServiceProviderLine provider={provider} />
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => startServiceQuote(provider, { request })}
          aria-label={quoteText("quoteButtonLabel", { provider: name })}
          className="inline-flex h-8 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-black text-white transition hover:bg-emerald-700"
        >
          <MessageSquareQuote size={12} />
          {quoteText("quoteButton")}
        </button>
      </div>
    </div>
  );
}

export default function AiQuoteFlow() {
  useUiLocale();
  const flow = useQuoteFlow();
  if (!flow.transcript.length && !flow.busy) return null;
  const question = flow.active && !flow.busy ? flow.question : null;
  const checking = question?.step === "summary";
  // Only the summary that is still waiting for an answer can be changed.
  const liveSummaryId = checking ? [...flow.transcript].reverse().find((entry) => entry.card?.type === "summary")?.id : null;

  return (
    <div data-kai-quote-flow>
      <KaiThread
        transcript={flow.transcript}
        waiting={Boolean(question)}
        busy={flow.active ? flow.busy : ""}
        renderAnswer={(entry) => (
          <>
            {entry.text}
            {entry.card?.type === "photos" ? <PhotoStrip urls={entry.card.urls} /> : null}
          </>
        )}
        renderCard={(entry) => {
          if (entry.card?.type === "provider") {
            return (
              <div className="kai-card mt-3 flex items-center gap-3 rounded-2xl p-2.5">
                <ServiceProviderLine provider={entry.card.provider} />
              </div>
            );
          }
          if (entry.card?.type === "summary") {
            return (
              <KaiCheckCard
                title={quoteText("summaryTitle")}
                rows={entry.card.rows}
                editable={entry.id === liveSummaryId}
                onEdit={editQuoteAnswer}
                changeLabel={(row) => quoteText("changeRow", { row })}
              >
                <PhotoStrip urls={entry.card.photos} size="h-12 w-12" />
                <div className="h-2" />
              </KaiCheckCard>
            );
          }
          return null;
        }}
      >
        {question ? (
          <KaiChoices
            options={question.options}
            final={checking}
            onChoose={chooseQuoteOption}
            isPrimary={(option) => Boolean(option.primary || option.file)}
            renderOption={(option, primary) =>
              option.file ? (
                // The phone's own photo picker; nothing is uploaded until the
                // person sends the request from the provider's form.
                <label key={option.value} className={kaiChoiceClass(primary)}>
                  <KaiChoiceContent icon={Camera} label={option.label} primary={primary} />
                  <input
                    type="file"
                    accept="image/*"
                    {...imageSelection(option.remaining)}
                    className="sr-only"
                    onChange={(event) => {
                      const files = Array.from(event.target.files || []);
                      event.target.value = "";
                      if (files.length) attachQuotePhotos(files);
                    }}
                  />
                </label>
              ) : null
            }
          />
        ) : null}
      </KaiThread>
    </div>
  );
}
