// Store links carry an ID. Select the same public fields as a product card
// before choosing which catalog and local business day to display.
export const PUBLIC_SELLER_COLUMNS = [
  "id,business_name,business_kind,description,address,city,country,phone,whatsapp_enabled,whatsapp,email,website_url",
  "latitude,longitude,business_type,delivery_enabled,pickup_enabled,open_time,close_time,country_iso,currency",
  "logo_url,banner_url,verification_status,readiness_score,created_at,public_business_id",
].join(",");

export function sellerNeedsLookup(seller) {
  return Boolean(seller?.id && !seller.businessKind && !seller.business_kind && !seller.verticalType);
}

export async function readLinkedBusiness(client, id) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data, error } = await client.from("marketplace_businesses")
    .select(PUBLIC_SELLER_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

const VERTICAL_BY_BUSINESS_KIND = {
  restaurant: "restaurant",
  hotel: "hotel",
  property: "property",
  property_agent: "property",
};

export function getSellerVertical(seller) {
  const explicit = VERTICAL_BY_BUSINESS_KIND[String(seller?.verticalType || "").toLowerCase()];
  const kind = String(seller?.businessKind || seller?.business_kind || "").toLowerCase();
  return explicit || VERTICAL_BY_BUSINESS_KIND[kind] || "retail";
}
