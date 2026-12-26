// UrMall stays mounted while its tabs change. Acknowledge KAI and app links
// here, then let the destination render the request once it is on screen.
export function listenForMarketplaceOpens(target, openBrowse, openListing) {
  function receive(event) {
    const detail = event.detail;
    if (!detail || detail.handled) return;
    if (event.type === "marketplace-open-product" && detail.product?.id) {
      openBrowse({ product: detail.product });
    } else if (event.type === "marketplace-open-vertical" && detail.type && (detail.item || detail.id)) {
      openListing({ type: detail.type, item: detail.item, id: detail.id });
    } else if (event.type.includes("seller") && detail.seller?.id) {
      openBrowse({ seller: detail.seller }, true);
    } else {
      return;
    }
    detail.handled = true;
  }

  const names = ["marketplace-open-product", "marketplace-open-vertical", "marketplace-open-seller", "marketplace-open-shared-seller"];
  for (const name of names) target.addEventListener(name, receive);
  return () => {
    for (const name of names) target.removeEventListener(name, receive);
  };
}
