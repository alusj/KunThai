// Mounted once by UrMall. Opens every "From people" and Services screen when
// asked through openPeopleScreen() (cards, the header "+", notifications,
// chat cards, Explore).
import { useEffect, useState } from "react";

import { fetchPeopleListing, fetchServiceProvider, sessionUserId } from "../../../Backend/services/marketplace/peopleMarketService";
import { guardGuestAction } from "../../../Backend/services/guestModeService";
import { useAccountType } from "../../../Backend/services/accountTypeService";
import { showToast } from "../../../Backend/services/toastService";
import { shortErrorToast } from "../../../Backend/services/friendlyErrorService";
import { t } from "../../../i18n/index.js";
import MyListingsScreen from "./MyListingsScreen";
import PeopleListingDetail from "./PeopleListingDetail";
import SellChoiceSheet from "./SellChoiceSheet";
import SellItemScreen from "./SellItemScreen";
import ServiceJobsScreen from "./ServiceJobsScreen";
import ServiceProfileScreen from "./ServiceProfileScreen";
import ServiceProviderDetail from "./ServiceProviderDetail";
import { OPEN_PEOPLE_SCREEN_EVENT } from "./peopleEvents";
import { pendingUrMallCard } from "./urmallCardPrefetch";
import { KAI_QUOTE_EVENT } from "../../../Backend/services/ai/aiEntityNavigation";
import { usePeopleAttentionCount, useServiceJobsAttentionCount } from "./peopleHooks";

const GUARDED = {
  choice: ["open", "seller workspace"],
  sell: ["sell", "item"],
  mine: ["open", "listings"],
  "service-profile": ["offer", "service"],
  "service-jobs": ["open", "service jobs"],
};

export default function PeopleHub({ onRegisterBusiness }) {
  const { canRegister } = useAccountType();
  const attentionCount = usePeopleAttentionCount();
  const jobsAttentionCount = useServiceJobsAttentionCount();
  const [userId, setUserId] = useState("");
  const [choiceOpen, setChoiceOpen] = useState(false);
  const [sell, setSell] = useState({ open: false, listing: null });
  const [mine, setMine] = useState({ open: false, focusId: "" });
  const [listing, setListing] = useState(null);
  const [serviceProfileOpen, setServiceProfileOpen] = useState(false);
  const [provider, setProvider] = useState(null);
  const [jobs, setJobs] = useState({ open: false, focusId: "" });
  // KAI's guided quote request, waiting for the provider screen to open.
  const [kaiQuote, setKaiQuote] = useState(null);

  useEffect(() => {
    let alive = true;
    sessionUserId().then((id) => alive && setUserId(id));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    async function open(detail = {}) {
      const screen = detail.screen || "";
      const guard = GUARDED[screen];
      if (guard && guardGuestAction(...guard)) return;
      if (screen !== "choice") setChoiceOpen(false);
      try {
        if (screen === "choice") setChoiceOpen(true);
        else if (screen === "sell") setSell({ open: true, listing: detail.listing || null });
        else if (screen === "mine") setMine({ open: true, focusId: String(detail.listingId || "") });
        else if (screen === "service-profile") setServiceProfileOpen(true);
        else if (screen === "service-jobs") setJobs({ open: true, focusId: String(detail.jobId || "") });
        else if (screen === "people-listing") {
          // A shared card fetched it while it was on screen; else read it now.
          const next = detail.listing
            || (detail.listingId ? (await pendingUrMallCard("item", detail.listingId)) || await fetchPeopleListing(detail.listingId) : null);
          if (next && ["active", "awaiting_reply"].includes(next.status)) setListing(next);
          else if (next && next.sellerId === (await sessionUserId())) setMine({ open: true, focusId: next.id });
          else showToast(t("urmallPeople.toast.gone"), "info");
        } else if (screen === "service-provider") {
          const next = detail.provider
            || (detail.providerId ? (await pendingUrMallCard("service", detail.providerId)) || await fetchServiceProvider(detail.providerId) : null);
          if (next && (next.status === "live" || next.userId === (await sessionUserId()))) setProvider(next);
          else showToast(t("urmallPeople.toast.providerGone"), "info");
        }
      } catch (err) {
        showToast(shortErrorToast(err, t("urmallPeople.toast.notLoaded")), "danger");
      }
    }
    const handler = (event) => {
      // KAI re-sends an open until a screen confirms it (aiEntityNavigation).
      if (event.detail) event.detail.handled = true;
      open(event.detail || {});
    };
    window.addEventListener(OPEN_PEOPLE_SCREEN_EVENT, handler);
    return () => window.removeEventListener(OPEN_PEOPLE_SCREEN_EVENT, handler);
  }, []);

  // KAI's guided quote request: the provider opens with "Request a quote"
  // filled in (see ServiceProviderDetail). The person sends it from there.
  useEffect(() => {
    function handleKaiQuote(event) {
      const { provider: next, request } = event.detail || {};
      if (!next?.userId || !request) return;
      event.detail.handled = true;
      setKaiQuote({ key: `${next.userId}-${Date.now()}`, providerId: next.userId, request });
      setProvider((current) => (current?.userId === next.userId ? current : next));
    }
    window.addEventListener(KAI_QUOTE_EVENT, handleKaiQuote);
    return () => window.removeEventListener(KAI_QUOTE_EVENT, handleKaiQuote);
  }, []);

  return (
    <>
      <SellChoiceSheet
        open={choiceOpen}
        onClose={() => setChoiceOpen(false)}
        attentionCount={attentionCount}
        jobsAttentionCount={jobsAttentionCount}
        canRegisterBusiness={canRegister}
        onSellItem={() => {
          setChoiceOpen(false);
          setSell({ open: true, listing: null });
        }}
        onMyListings={() => {
          setChoiceOpen(false);
          setMine({ open: true, focusId: "" });
        }}
        onOfferService={() => {
          setChoiceOpen(false);
          setServiceProfileOpen(true);
        }}
        onServiceJobs={() => {
          setChoiceOpen(false);
          setJobs({ open: true, focusId: "" });
        }}
        onRegisterBusiness={() => {
          setChoiceOpen(false);
          onRegisterBusiness?.();
        }}
      />

      <SellItemScreen
        open={sell.open}
        listing={sell.listing}
        onClose={() => setSell({ open: false, listing: null })}
        onOpenMyListings={() => setMine({ open: true, focusId: "" })}
      />

      <MyListingsScreen
        open={mine.open}
        focusListingId={mine.focusId}
        onClose={() => setMine({ open: false, focusId: "" })}
        onSellItem={() => setSell({ open: true, listing: null })}
        onEditListing={(item) => setSell({ open: true, listing: item })}
      />

      <PeopleListingDetail
        listing={listing}
        currentUserId={userId}
        onClose={() => setListing(null)}
        onOpenListing={(item) => setListing(item)}
        onManage={(item) => setMine({ open: true, focusId: item?.id || "" })}
      />

      <ServiceProfileScreen
        open={serviceProfileOpen}
        onClose={() => setServiceProfileOpen(false)}
        onOpenJobs={() => setJobs({ open: true, focusId: "" })}
      />

      <ServiceProviderDetail
        provider={provider}
        currentUserId={userId}
        onClose={() => setProvider(null)}
        onOpenJobs={() => setJobs({ open: true, focusId: "" })}
        onManage={() => setServiceProfileOpen(true)}
        kaiQuote={kaiQuote}
        onKaiQuoteUsed={() => setKaiQuote(null)}
      />

      <ServiceJobsScreen
        open={jobs.open}
        focusJobId={jobs.focusId}
        onClose={() => setJobs({ open: false, focusId: "" })}
      />
    </>
  );
}
