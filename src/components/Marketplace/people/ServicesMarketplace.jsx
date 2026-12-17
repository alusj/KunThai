// Services near the buyer.
//   mode="row"  "Services near you" strip inside the UrMall grid (full width),
//               shown while the area has at least one provider.
//   mode="tab"  the Services tab: only categories that have providers.
import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, ChevronRight, MapPin, Star, Wrench } from "lucide-react";

import { fetchServiceCategories, fetchServicesAreaSummary, fetchServicesNear, SERVICE_PROFILE_CHANGED_EVENT } from "../../../Backend/services/marketplace/peopleMarketService";
import { visibleServiceCategories } from "../../../Backend/services/marketplace/peopleMarketRules.js";
import { ensureBuyerLocation, useBuyerLocation } from "../../../Backend/utils/buyerLocationContext";
import { resizedImageUrl } from "../../../Backend/lib/imageProxy";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import { openPeopleScreen } from "./peopleEvents";
import { Avatar, ChoiceChips, EmptyNote, primaryButtonClass } from "./peopleUi";
import { SERVICE_CATEGORY_ORDER, serviceCategoryIcon, serviceDistance, servicePriceLine } from "./serviceIcons";

function useServicesNear(category = "") {
  const location = useBuyerLocation();
  const [providers, setProviders] = useState([]);
  const [loading, setLoading] = useState(true);
  const latitude = location?.latitude;
  const longitude = location?.longitude;

  useEffect(() => {
    ensureBuyerLocation();
  }, []);

  useEffect(() => {
    let alive = true;
    async function load() {
      if (latitude == null) {
        setLoading(false);
        return;
      }
      const rows = await fetchServicesNear({ latitude, longitude, category });
      if (alive) {
        setProviders(rows);
        setLoading(false);
      }
    }
    load();
    window.addEventListener(SERVICE_PROFILE_CHANGED_EVENT, load);
    return () => {
      alive = false;
      window.removeEventListener(SERVICE_PROFILE_CHANGED_EVENT, load);
    };
  }, [category, latitude, longitude]);

  return { providers, loading, hasLocation: latitude != null };
}

function openProvider(provider) {
  openPeopleScreen("service-provider", { provider, providerId: provider.userId });
}

export function ServiceProviderCard({ provider, compact = false }) {
  const Icon = serviceCategoryIcon(provider.categories[0]);
  const trades = provider.categories.map((key) => t(`urmallPeople.serviceCategories.${key}`)).join(" · ");
  return (
    <button
      type="button"
      onClick={() => openProvider(provider)}
      className={`kt-pressable group flex min-w-0 items-start gap-3 overflow-hidden rounded-lg border border-gray-200 bg-white p-3 text-left shadow-sm transition hover:border-emerald-200 hover:shadow-md ${compact ? "w-[17.5rem] shrink-0 snap-start" : "w-full"}`}
    >
      <div className="relative">
        <Avatar person={provider.person} size="h-14 w-14" />
        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-lg bg-sky-700 text-white ring-2 ring-white">
          <Icon size={13} />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-black text-gray-950">{provider.businessName || provider.person.name}</p>
        <p className="truncate text-[11px] font-black uppercase tracking-wide text-sky-700">{trades}</p>
        <p className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-gray-500">
          <span className="inline-flex items-center gap-0.5 text-amber-600"><Star size={11} fill="currentColor" />{provider.ratingCount ? provider.ratingAvg.toFixed(1) : t("urmall.browse.ratingNew")}</span>
          <span>·</span>
          <span className="truncate">{t("urmallPeople.card.jobsDone", { count: provider.completedJobs })}</span>
          {provider.certifiedCategories.length ? <BadgeCheck size={12} className="shrink-0 text-emerald-600" /> : null}
        </p>
        <p className="mt-0.5 flex items-center gap-1 text-[11px] font-bold text-gray-500">
          <MapPin size={11} className="shrink-0 text-emerald-600" />
          <span className="truncate">{[serviceDistance(provider.distanceKm), servicePriceLine(provider)].filter(Boolean).join(" · ")}</span>
        </p>
      </div>
    </button>
  );
}

export default function ServicesMarketplace({ mode = "row" }) {
  useI18n();
  const [category, setCategory] = useState("");
  const [catalog, setCatalog] = useState([]);
  const [summary, setSummary] = useState(null);
  const location = useBuyerLocation();
  const { providers, loading, hasLocation } = useServicesNear(mode === "tab" ? category : "");

  useEffect(() => {
    if (mode !== "tab") return undefined;
    let alive = true;
    fetchServiceCategories().then((rows) => alive && setCatalog(rows.map((row) => row.key)));
    if (location?.latitude != null) {
      fetchServicesAreaSummary({ latitude: location.latitude, longitude: location.longitude }).then((next) => alive && setSummary(next));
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
            <p className="truncate text-xs font-semibold text-gray-500">{t("urmallPeople.services.nearBody")}</p>
          </div>
          <button type="button" onClick={() => openPeopleScreen("service-profile")} className="inline-flex shrink-0 items-center gap-0.5 text-xs font-black text-sky-700">
            {t("urmallPeople.services.offerYours")} <ChevronRight size={14} />
          </button>
        </div>
        <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {providers.slice(0, 12).map((provider) => <ServiceProviderCard key={provider.userId} provider={provider} compact />)}
        </div>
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

export function ProviderPortfolioThumb({ url }) {
  return <img src={resizedImageUrl(url, { width: 360, quality: 70 })} alt="" loading="lazy" className="aspect-square w-full rounded-lg bg-gray-100 object-cover" />;
}
