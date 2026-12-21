// One door into the "From people" and Services screens. PeopleHub (mounted by
// UrMall) listens; cards, the header "+", the menu and notifications call this.
//   screen: "choice" | "sell" | "mine" | "people-listing" | "service-profile"
//           | "service-provider" | "service-jobs"
export const OPEN_PEOPLE_SCREEN_EVENT = "urmall-open-people-screen";

export function openPeopleScreen(screen, detail = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_PEOPLE_SCREEN_EVENT, { detail: { ...detail, screen } }));
}

// Screens UrMall's deep links (pushes, chat cards, Explore) may ask for.
export const PEOPLE_DEEP_LINK_SCREENS = new Set([
  "sell-item",
  "my-listings",
  "people-listing",
  "service-profile",
  "service-provider",
  "service-jobs",
]);

export function peopleScreenFromDeepLink(request = {}) {
  const screen = request.screen === "sell-item" ? "sell" : request.screen === "my-listings" ? "mine" : request.screen;
  return {
    screen,
    listingId: request.listingId || request.id || "",
    providerId: request.providerId || "",
    jobId: request.jobId || "",
    // Already fetched by the card that was tapped (urmallCardPrefetch).
    ...(request.listing ? { listing: request.listing } : {}),
    ...(request.provider ? { provider: request.provider } : {}),
  };
}
