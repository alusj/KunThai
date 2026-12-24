// What a UrMall notification opens, from its action_target. Pure, so every
// address the server writes can be tested. The exact screens come before the
// "urmall:product" / "urmall:business" groups: "urmall:product-requests" was
// once taken for a product, and its button did nothing.
import { PRODUCT_REQUESTS_TARGET, productRequestIds } from "./productRequestNotice.js";

const after = (target, prefix) => (target.startsWith(`${prefix}:`) ? target.slice(prefix.length + 1) : "");

// -> { screen, detail } | { productId } | { businessId } | null (not UrMall, or
// it names nothing to open)
export function urmallNotificationTarget(item = {}) {
  const target = String(item?.actionTarget || "");
  const data = item?.actionData || {};
  const screen = (name, detail = {}) => ({ screen: name, detail });

  if (target.startsWith(PRODUCT_REQUESTS_TARGET)) {
    // A buyer is looking for something this shop may have.
    return screen("business-requests", { request: productRequestIds(item) });
  }
  if (target.startsWith("urmall:product-requests")) {
    // A shop has the product the buyer asked for: open their requests.
    return screen("product-requests", { requestId: data.requestId || after(target, "urmall:product-requests") });
  }
  if (target.startsWith("urmall:product")) return data.productId ? { productId: data.productId } : null;
  if (target.startsWith("urmall:store")) return data.businessId ? { businessId: data.businessId } : null;
  // A service job request, quote or update: open that job.
  if (target.startsWith("urmall:service-jobs")) return screen("service-jobs", { jobId: data.jobId || after(target, "urmall:service-jobs") });
  // Service profile approved, certified or needing changes.
  if (target === "urmall:service-profile") return screen("service-profile");
  // A "From people" listing: still for sale?, taken down, removed.
  if (target.startsWith("urmall:my-listings")) return screen("my-listings", { listingId: data.listingId || after(target, "urmall:my-listings") });
  if (target.startsWith("urmall:messages")) return screen("messages", { conversationId: item.conversationId || data.conversationId || item.rawId || "" });
  if (target.startsWith("urmall:orders")) return screen("orders", { orderId: item.orderId || item.rawId || "" });
  if (target.startsWith("urmall:admin-roles")) return screen("admin-roles");
  if (target.startsWith("urmall:business-messages")) return screen("business-messages");
  if (target.startsWith("urmall:business")) return screen("business");
  return target.startsWith("urmall") || item?.source === "marketplace" ? screen("") : null;
}
