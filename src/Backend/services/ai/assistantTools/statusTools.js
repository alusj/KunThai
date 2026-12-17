import { fetchBuyerOrders } from "../../marketplace/buyerMarketplaceService";
import { fetchMyServiceJobs } from "../../marketplace/peopleMarketService";
import { fetchActiveTrips } from "../../../../components/services/passengerTransportService";
import { buildStatusAnswer } from "../statusModels";

// KAI — "where's my order / ride / quote?".
//
// The person's own UrMall orders, UrRide trips and service quote requests, as
// the app's own screens load them. The chat shows each as a status card with
// the actions those screens offer (open it, message the seller, cancel an
// order the seller has not accepted, see a quote). KAI itself changes nothing:
// every action is the person's own tap.

async function settle(promise) {
  try {
    return { value: await promise };
  } catch (error) {
    return { error: error?.message ? String(error.message).slice(0, 160) : "Could not load." };
  }
}

async function getMyStatus(args) {
  const about = args.about || "any";
  const want = (kind) => about === "any" || about === kind;
  const [orders, trips, jobs] = await Promise.all([
    want("order") ? settle(fetchBuyerOrders()) : null,
    want("ride") ? settle(fetchActiveTrips()) : null,
    want("quote") ? settle(fetchMyServiceJobs()) : null,
  ]);
  return buildStatusAnswer({ about, orders, trips, jobs });
}

export const STATUS_TOOLS = {
  get_my_status: getMyStatus,
};
