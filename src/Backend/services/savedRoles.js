// What this phone already keeps about the signed-in person's work, read without
// loading UrRide or UrMall: transportOperatorAccountService.js saves the
// operator account it last loaded, sellerRegistrationService.js the business
// that was last open.

export const OPERATOR_ACCOUNT_KEY = "kuntai.transport.operatorAccount";
export const ACTIVE_BUSINESS_PREFIX = "kunthai.marketplace.active-business.v1";

export function savedOperator(userId) {
  if (!userId) return false;
  try {
    const account = JSON.parse(localStorage.getItem(OPERATOR_ACCOUNT_KEY) || "null");
    return Boolean(account?.id && account.userId === userId);
  } catch {
    return false;
  }
}

export function savedSeller(userId) {
  if (!userId) return false;
  try {
    return Boolean(localStorage.getItem(`${ACTIVE_BUSINESS_PREFIX}.${userId}`));
  } catch {
    return false;
  }
}
