// Services near the buyer.
//   mode="row"  "Services near you" inside the UrMall grid (full width): one
//               provider per slide with dots below, moving like the Sponsored
//               card. Shown while the area has at least one provider.
//   mode="tab"  the Services tab: only categories that have providers.
import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, ChevronRight, MapPin, Star, Wrench } from "lucide-react";

import { fetchServiceCategories, fetchServicesAreaSummary, fetchServicesNear, SERVICE_PROFILE_CHANGED_EVENT, serviceTradeLabels } from "../../../Backend/services/marketplace/peopleMarketService";
import { visibleServiceCategories } from "../../../Backend/services/marketplace/peopleMarketRules.js";
import { keepPeopleList, peopleListKey, recallPeopleList } from "../../../Backend/services/marketplace/peopleListCache.js";
import { onReturnRefresh } from "../../../Backend/services/returnRefresh";
import { getActiveCountryProfile } from "../../../data/globalCountryProfiles";
import { ensureBuyerLocation, useBuyerLocation } from "../../../Backend/utils/buyerLocationContext";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { useSlideCarousel } from "../../shared/useSlideCarousel.js";
import { openPeopleScreen } from "./peopleEvents";
import { Avatar, ChoiceChips, EmptyNote, primaryButtonClass } from "./peopleUi";
import { useMyServiceStatus } from "./peopleHooks";
import ServiceStatusPill from "./ServiceStatusPill";
import { SERVICE_CATEGORY_ORDER, serviceCategoryIcon, serviceDistance, servicePriceLine } from "./serviceIcons";
import Photo from "../../shared/Photo";

const FRESH_MS = 60_000;
// Providers in the "Services near you" slides, nearest first.
const ROW_SLIDES = 12;
// Work photos under a provider's details; the rest are on their own screen.
const CARD_PHOTOS = 4;

// Providers near the buyer, kept between visits and saved on the phone for
// the place they were fetched (peopleListCache.js): the "Services near you"
// row is drawn at once instead of appearing after a fetch on every visit.
function useServicesNear(category = "") {
  const location = useBuyerLocation();
  const latitude = location?.latitude;
  const longitude = location?.longitude;
  const key = peopleListKey("services", getActiveCountryProfile()?.iso2, category);
  const place = latitude == null ? null : { latitude, longitude };
  const [providers, setProviders] = useState(() => recallPeopleList(key, { place })?.rows || []);
  const [loading, setLoading] = useState(() => !recallPeopleList(key, { place }));

  useEffect(() => {
    ensureBuyerLocation();
  }, []);

  useEffect(() => {
    let alive = true;
    async function load(force = false) {
      if (latitude == null) {
        setLoading(false);
        return;
      }
      const near = { latitude, longitude };
      const kept = recallPeopleList(key, { place: near });
      if (kept) {
        setProviders(kept.rows);
        setLoading(false);
        if (!force && Date.now() - kept.at < FRESH_MS) return;
      } else {
        setProviders([]);
        setLoading(true);
      }
      const rows = await fetchServicesNear({ latitude, longitude, category });
      // An empty answer can be a failed request (fetchServicesNear returns []
      // on errors): keep showing the kept list rather than blanking it.
      if (rows.length || !kept) keepPeopleList(key, rows, { place: near });
      if (alive) {
        if (rows.length || !kept) setProviders(rows);
        setLoading(false);
      }
    }
    load();
    const refresh = () => load(true);
    const offReturn = onReturnRefresh("marketplace", refresh);
    window.addEventListener(SERVICE_PROFILE_CHANGED_EVENT, refresh);
    return () => {
      alive = false;
      offReturn();
      window.removeEventListener(SERVICE_PROFILE_CHANGED_EVENT, refresh);
    };
  }, [category, key, latitude, longitude]);

  return { providers, loading, hasLocation: latitude != null };
}

function openProvider(provider) {
  openPeopleScreen("service-provider", { provider, providerId: provider.userId });
}

// `photosNow`: fetch the work photos before the card is on screen.
export function ServiceProviderCard({ provider, photosNow = false }) {
  const Icon = serviceCategoryIcon(provider.categories[0]);
  const photos = provider.portfolioUrls.slice(0, CARD_PHOTOS);
  const trades = serviceTradeLabels(provider).join(" · ");
  return (
    <button
      type="button"
      onClick={() => openProvider(provider)}
      // Slides are as tall as the tallest one. Details start at the same height
      // on each, so they don't jump; a card with no photos is centred instead.
      className={`kt-pressable group flex w-full min-w-0 flex-col gap-3 overflow-hidden rounded-lg border border-gray-200 bg-white p-3 text-left shadow-sm transition hover:border-emerald-200 hover:shadow-md ${photos.length ? "justify-start" : "justify-center"}`}
    >
      <div className="flex w-full min-w-0 items-start gap-3">
        <div className="relative">
          <Avatar person={provider.person} size="h-14 w-14" />
          <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-lg bg-sky-700 text-white ring-2 ring-white">
            <Icon size={13} />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          {/* Nothing is cut off: every trade, the name and the price line wrap. */}
          <p className="break-words text-sm font-black text-gray-950">{provider.businessName || provider.person.name}</p>
          <p className="mt-0.5 break-words text-[11px] font-black uppercase leading-4 tracking-wide text-sky-700">{trades}</p>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-gray-500">
            <span className="inline-flex items-center gap-0.5 text-amber-600"><Star size={11} fill="currentColor" />{provider.ratingCount ? provider.ratingAvg.toFixed(1) : t("urmall.browse.ratingNew")}</span>
            <span>·</span>
            <span className="truncate">{t("urmallPeople.card.jobsDone", { count: provider.completedJobs })}</span>
            {provider.certifiedCategories.length ? <BadgeCheck size={12} className="shrink-0 text-emerald-600" /> : null}
          </p>
          <p className="mt-0.5 flex items-start gap-1 text-[11px] font-bold leading-4 text-gray-500">
            <MapPin size={11} className="mt-0.5 shrink-0 text-emerald-600" />
            <span className="min-w-0 break-words">{[serviceDistance(provider.distanceKm), servicePriceLine(provider)].filter(Boolean).join(" · ")}</span>
          </p>
        </div>
      </div>
      {/* Small on purpose (at most 66 px each): a look at the work, not a
          product photo. Only what the provider added; none, no row. */}
      {photos.length ? (
        <div className="grid w-full max-w-[18rem] grid-cols-4 gap-2">
          {photos.map((url) => <ProviderPortfolioThumb key={url} url={url} now={photosNow} />)}
        </div>
      ) : null}
    </button>
  );
}

// One provider per slide; the dots below show how many there are. A dot can be
// pressed too, for people on a computer with no finger to swipe.
function ServiceSlides({ providers }) {
  const { activeIndex, canSlide, gestureProps, goTo, trackStyle, viewportRef } = useSlideCarousel(providers.length);
  return (
    <>
      {/* select-none: a finger held on a card pauses it instead of selecting a word. */}
      <div ref={viewportRef} className="select-none overflow-hidden" data-gesture-lock="services-carousel" {...gestureProps}>
        <div className="flex" style={trackStyle}>
          {providers.map((provider, index) => (
            <div key={provider.userId} className="flex w-full shrink-0 px-0.5 pb-1">
              {/* The next slide's photos are fetched ahead, or they would
                  appear only after it has slid in. */}
              <ServiceProviderCard provider={provider} photosNow={index <= activeIndex + 1} />
            </div>
          ))}
        </div>
      </div>
      {canSlide ? (
        <div className="mt-1 flex justify-center">
          {providers.map((provider, index) => (
            <button
              key={provider.userId}
              type="button"
              onClick={() => goTo(index)}
              aria-label={provider.businessName || provider.person.name}
              aria-current={index === activeIndex}
              className="px-[3px] py-1.5"
            >
              <span className={`block h-1.5 rounded-full transition-all ${index === activeIndex ? "w-5 bg-sky-600" : "w-1.5 bg-gray-300"}`} />
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}

// The Services tab's category chips, kept between visits so they do not
// appear a moment after the tab opens.
const TAB_MEMORY = { catalog: [], summary: null };

export default function ServicesMarketplace({ mode = "row" }) {
  useI18n();
  const [category, setCategory] = useState("");
  const [catalog, setCatalog] = useState(TAB_MEMORY.catalog);
  const [summary, setSummary] = useState(TAB_MEMORY.summary);
  const location = useBuyerLocation();
  const { providers, loading, hasLocation } = useServicesNear(mode === "tab" ? category : "");
  // Someone who already offers a service sees "My service" and its status
  // here instead of "Offer yours".
  const myService = useMyServiceStatus();

  useEffect(() => {
    if (mode !== "tab") return undefined;
    let alive = true;
    fetchServiceCategories().then((rows) => {
      const keys = rows.map((row) => row.key);
      if (keys.length) TAB_MEMORY.catalog = keys;
      if (alive) setCatalog(keys);
    });
    if (location?.latitude != null) {
      fetchServicesAreaSummary({ latitude: location.latitude, longitude: location.longitude }).then((next) => {
        if (next) TAB_MEMORY.summary = next;
        if (alive) setSummary(next);
      });
    }
    return () => {
      alive = false;
    };
  }, [location?.latitude, location?.longitude, mode]);

  const categories = useMemo(
    () => (summary ? visibleServiceCategories(summary, catalog.length ? catalog : SERVICE_CATEGORY_ORDER) : []),
    [catalog, summary],
  );

  if (mode === "row") {
    if (loading || !providers.length) return null;
    return (
      <section className="col-span-full rounded-2xl border border-sky-100 bg-sky-50/50 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-black text-gray-950"><Wrench size={15} className="text-sky-700" /> {t("urmallPeople.services.nearTitle")}</p>
            <p className="text-xs font-semibold leading-5 text-gray-500">{t("urmallPeople.services.nearBody")}</p>
          </div>
          {myService ? (
            <button type="button" onClick={() => openPeopleScreen("service-profile")} className="inline-flex shrink-0 flex-col items-end gap-1 text-xs font-black text-sky-700" aria-label={t("urmallPeople.choice.myService")}>
              <span className="inline-flex items-center gap-0.5">{t("urmallPeople.choice.myService")} <ChevronRight size={14} /></span>
              <ServiceStatusPill service={myService} />
            </button>
          ) : (
            <button type="button" onClick={() => openPeopleScreen("service-profile")} className="inline-flex shrink-0 items-center gap-0.5 text-xs font-black text-sky-700">
              {t("urmallPeople.services.offerYours")} <ChevronRight size={14} />
            </button>
          )}
        </div>
        <ServiceSlides providers={providers.slice(0, ROW_SLIDES)} />
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <section className="flex items-start gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sky-950">
        <Wrench size={18} className="mt-0.5 shrink-0 text-sky-700" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">{t("urmallPeople.services.tabTitle")}</p>
          <p className="mt-0.5 text-xs font-semibold leading-5 text-sky-900">{t("urmallPeople.services.tabBody")}</p>
        </div>
      </section>
      {categories.length ? (
        <div className="-mx-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="flex w-max [&>div]:flex-nowrap">
            <ChoiceChips
              options={[
                { value: "", label: t("urmall.search.filterAll") },
                ...categories.map((key) => ({ value: key, label: `${t(`urmallPeople.serviceCategories.${key}`)} ${summary.categories[key]}`, icon: serviceCategoryIcon(key) })),
              ]}
              value={category}
              onChange={setCategory}
            />
          </div>
        </div>
      ) : null}
      {!hasLocation ? (
        <EmptyNote
          title={t("urmallPeople.services.needLocationTitle")}
          body={t("urmallPeople.services.needLocationBody")}
          action={<button type="button" onClick={() => ensureBuyerLocation({ askPermission: true })} className={primaryButtonClass}><MapPin size={16} /> {t("urmallPeople.sell.useMyArea")}</button>}
        />
      ) : loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[1, 2, 3, 4].map((key) => <div key={key} className="h-24 animate-pulse rounded-lg bg-gray-200" />)}</div>
      ) : providers.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {providers.map((provider) => <ServiceProviderCard key={provider.userId} provider={provider} />)}
        </div>
      ) : (
        <EmptyNote title={t("urmallPeople.services.emptyTitle")} body={t("urmallPeople.services.emptyBody")} />
      )}
    </div>
  );
}

export function ProviderPortfolioThumb({ url, now = false }) {
  return <Photo src={resizedImageUrl(url, { width: 360, quality: 70 })} alt="" loading={now ? "eager" : "lazy"} draggable={false} className="aspect-square w-full rounded-lg border border-gray-200 bg-gray-100 object-cover" />;
}
