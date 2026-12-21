// One door into "Request a product". ProductRequestHub (mounted by UrMall)
// listens; the search's "Can't find it?", an out-of-stock product, the buyer
// menu and notifications call this.
//   screen: "new" (the form, optionally prefilled) | "mine" (the buyer's requests)
export const OPEN_PRODUCT_REQUEST_EVENT = "urmall-open-product-request";

export function openProductRequest(screen = "new", detail = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_PRODUCT_REQUEST_EVENT, { detail: { ...detail, screen } }));
}
