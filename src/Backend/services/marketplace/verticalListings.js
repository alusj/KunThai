// The catalog, sponsored cards and shared links use the same visibility rules.
export function availableListings(client, type, columns) {
  if (type === "restaurant") {
    return client.from("marketplace_restaurant_menu_items").select(columns).eq("available", true);
  }
  if (type === "property") {
    return client.from("marketplace_property_listings").select(columns)
      .eq("published", true).eq("availability_status", "available").gt("expires_at", new Date().toISOString());
  }
  throw new Error("Unknown listing type.");
}

export async function readSharedListing(client, type, id, columns) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const { data, error } = await availableListings(client, type, columns).eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}
