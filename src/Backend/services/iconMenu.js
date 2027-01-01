// The KunThai icon's own menu on the phone's home screen (press and hold): what
// is in it, and what each choice opens. Four at most: iPhone shows no more, and
// Android launchers have room for about as many. iconMenuService.js hands it to
// the phone; the words are `iconMenu` in the translations.

// Opened like a tapped notification: they wait until KunThai is ready.
export const ICON_MENU_ROUTES = Object.freeze({
  messages: "messages",
  book: "urride:book",
  requests: "urride:operator-requests",
  search: "urmall:search",
  orders: "urmall:business-orders",
  post: "explore:compose",
});

// An operator answers requests rather than booking a ride, and a seller goes to
// their orders rather than searching. Signed out: no menu.
export function iconMenuItems({ signedIn = false, operator = false, seller = false } = {}) {
  if (!signedIn) return [];
  return ["messages", operator ? "requests" : "book", seller ? "orders" : "search", "post"];
}
