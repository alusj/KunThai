import { getSavedAddressContact } from "../../shared/savedAddresses/savedAddressModel";

// Picking a saved delivery address fills the whole order contact in one tap:
// the address and its map point, plus the saved contact name, phone, note and
// front picture. Values the saved address lacks leave the typed ones alone.
// Shared by the product order form and KAI's guided order.
export function mapSavedAddressToOrder(address = {}) {
  const contact = getSavedAddressContact(address);
  return {
    addressType: address.category || address.type || "Resident",
    customCategory: address.customCategory || "",
    ...(contact.name ? { buyerName: contact.name } : {}),
    ...(contact.phone ? { phone: contact.phone } : {}),
    ...(contact.note ? { note: contact.note } : {}),
    // A saved address without a picture keeps one the buyer added here.
    ...(contact.frontPictureUrl ? { frontPictureUrl: contact.frontPictureUrl } : {}),
    address: address.street || address.address || address.detectedAddress || "",
    detectedAddress: address.detectedAddress || "",
    coordinates: address.coordinates || null,
  };
}
