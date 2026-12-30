// "From people" in the UrMall feed.
//   mode="mixed"  cards placed straight into the "All" grid (like meals/hotels)
//   mode="people" the People tab: category chips + grid + a sell prompt
import { useEffect, useMemo, useState } from "react";
import { Plus, UserRound } from "lucide-react";

import { PEOPLE_LISTINGS_CHANGED_EVENT, fetchPeopleListings } from "../../../Backend/services/marketplace/peopleMarketService";
import { keepPeopleList, peopleListKey, recallPeopleList } from "../../../Backend/services/marketplace/peopleListCache.js";
import { onReturnRefresh } from "../../../Backend/services/returnRefresh";
import { getActiveCountryProfile } from "../../../data/globalCountryProfiles";
import { PEOPLE_CATEGORIES } from "../../../Backend/services/marketplace/peopleMarketRules.js";
import { useI18n } from "../../../i18n";
import { t } from "../../../i18n/index.js";
import PeopleListingCard from "./PeopleListingCard";
import { openPeopleScreen } from "./peopleEvents";
import { ChoiceChips, EmptyNote, primaryButtonClass } from "./peopleUi";

const FRESH_MS = 60_000;

// Items people sell (often from Explore's "Sell an item"). Kept between
// visits and saved on the phone (peopleListCache.js), so UrMall draws them
// with the shop products instead of fetching them again each time.
function usePeopleListings({ search = "", category = "" } = {}) {
  const key = peopleListKey("people", getActiveCountryProfile()?.iso2, search, category);
  const [rows, setRows] = useState(() => recallPeopleList(key)?.rows || []);
  const [loading, setLoading] = useState(() => !recallPeopleList(key));

  useEffect(() => {
    let alive = true;
    async function load(force = false) {
      const kept = recallPeopleList(key);
      if (kept) {
        setRows(kept.rows);
        setLoading(false);
        if (!force && Date.now() - kept.at < FRESH_MS) return;
      } else {
        setRows([]);
        setLoading(true);
      }
      try {
        const next = await fetchPeopleListings({ search, category });
        keepPeopleList(key, next);
        if (alive) setRows(next);
      } catch {
        // The rest of UrMall keeps working without these cards.
      } finally {
        if (alive) setLoading(false);
      }
    }
    load();
    const refresh = () => load(true);
    const offReturn = onReturnRefresh("marketplace", refresh);
    window.addEventListener(PEOPLE_LISTINGS_CHANGED_EVENT, refresh);
    window.addEventListener("marketplace-products-updated", refresh);
    return () => {
      alive = false;
      offReturn();
      window.removeEventListener(PEOPLE_LISTINGS_CHANGED_EVENT, refresh);
      window.removeEventListener("marketplace-products-updated", refresh);
    };
  }, [category, key, search]);

  return { rows, loading };
}

function openListing(listing) {
  openPeopleScreen("people-listing", { listing });
}

export default function PeopleMarketplace({ mode = "mixed", search = "", limit = 8 }) {
  useI18n();
  const [category, setCategory] = useState("all");
  const { rows, loading } = usePeopleListings({ search, category: mode === "people" ? category : "" });
  const categoryOptions = useMemo(
    () => [{ value: "all", label: t("urmall.search.filterAll") }, ...PEOPLE_CATEGORIES.map((key) => ({ value: key, label: t(`urmallPeople.categories.${key}`) }))],
    [],
  );

  if (mode === "mixed") {
    if (loading || !rows.length) return null;
    return rows.slice(0, limit).map((listing) => <PeopleListingCard key={`people-${listing.id}`} listing={listing} onClick={() => openListing(listing)} />);
  }

  return (
    <div className="space-y-4">
      <section className="flex items-start gap-3 rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-teal-950">
        <UserRound size={18} className="mt-0.5 shrink-0 text-teal-700" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black">{t("urmallPeople.tab.title")}</p>
          <p className="mt-0.5 text-xs font-semibold leading-5 text-teal-900">{t("urmallPeople.tab.body")}</p>
        </div>
        <button type="button" onClick={() => openPeopleScreen("sell")} className="kt-pressable inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-teal-700 px-3 text-xs font-black text-white">
          <Plus size={14} /> {t("urmallPeople.tab.sell")}
        </button>
      </section>
      <div className="-mx-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex w-max gap-2 [&>div]:flex-nowrap">
          <ChoiceChips options={categoryOptions} value={category} onChange={setCategory} />
        </div>
      </div>
      {loading && !rows.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 6 }).map((_, index) => <div key={index} className="aspect-[3/4] animate-pulse rounded-lg bg-gray-200" />)}
        </div>
      ) : rows.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {rows.map((listing) => <PeopleListingCard key={listing.id} listing={listing} onClick={() => openListing(listing)} />)}
        </div>
      ) : (
        <EmptyNote
          title={t("urmallPeople.tab.emptyTitle")}
          body={t("urmallPeople.tab.emptyBody")}
          action={<button type="button" onClick={() => openPeopleScreen("sell")} className={primaryButtonClass}><Plus size={16} /> {t("urmallPeople.choice.sellItem")}</button>}
        />
      )}
    </div>
  );
}
