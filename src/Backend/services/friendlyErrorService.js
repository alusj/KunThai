// Turns raw thrown errors into plain-language messages anyone can understand.
//
// The most common confusing case is a dropped connection: the browser rejects
// fetch with "TypeError: Failed to fetch" (and supabase-js surfaces the same
// text), which means nothing to a real user. When we can tell the failure is a
// network fault, we replace it with a simple, localized "you've lost your
// network connection" line instead of the technical error. For everything else
// we keep the error's own message (or a gentle fallback) so genuine problems
// still surface.

import { t } from "../../i18n/index";
import { TRANSLATIONS } from "../../i18n/loadedTranslations";
import { announceConnectionTrouble, isOnline } from "./networkService";

// Strings that browsers / fetch / supabase-js emit when a request never reached
// the network. Matched case-insensitively against the error message and name.
const NETWORK_ERROR_PATTERNS = [
  "failed to fetch",
  "networkerror",
  "network error",
  "network request failed",
  "load failed",
  "fetch failed",
  "the internet connection appears to be offline",
  "connection was lost",
  "err_internet_disconnected",
  "err_network",
  "err_connection",
  "err_name_not_resolved",
  "err_timed_out",
];

// Raw runtime / protocol noise that must never reach a user as a message. These
// are matched on message CONTENT only (never on the online flag), so ordinary
// human messages — including success toasts shown while offline — pass through
// untouched.
const TECHNICAL_NOISE_PATTERNS = [
  "typeerror",
  "referenceerror",
  "syntaxerror",
  "rangeerror",
  "is not a function",
  "is not defined",
  "cannot read propert",
  "undefined is not",
  "null is not",
  "[object object]",
  "unexpected token",
  "json.parse",
  "json parse",
  "internal server error",
  "bad gateway",
  "service unavailable",
  "gateway timeout",
  "xmlhttprequest",
  // Safari's wording for a SyntaxError (bad JSON, base64 or URL).
  "did not match the expected pattern",
  // The database's own wording: table, column and rule names.
  "could not embed",
  "more than one relationship",
  "schema cache",
  "row-level security",
  "violates foreign key",
  "violates check constraint",
  "violates not-null",
  "violates unique constraint",
  "duplicate key value",
  "permission denied for",
  "invalid input syntax",
  "statement timeout",
  "pgrst",
];

function errorText(error) {
  if (!error) return "";
  if (typeof error === "string") return error;
  return `${error.name || ""} ${error.message || ""}`.toLowerCase();
}

// True when the failure looks like a lost/broken connection rather than a real
// server or validation error. The error text decides first. While the device
// reports itself offline, an error with no readable message or raw runtime
// noise is also the connection — but a plain human message (a validation or
// business rule thrown before any request) is still that message.
export function isNetworkError(error) {
  const text = errorText(error);
  if (text.trim() && NETWORK_ERROR_PATTERNS.some((pattern) => text.includes(pattern))) return true;
  if (isOnline()) return false;
  const message = typeof error === "string" ? error : String(error?.message || "");
  const lower = message.trim().toLowerCase();
  return !lower
    || error?.name === "TypeError"
    || TECHNICAL_NOISE_PATTERNS.some((pattern) => lower.includes(pattern));
}

// The friendly "lost your connection" line in every language the app has
// loaded (English and the one it shows: loadedTranslations.js). Services often
// rethrow `new Error(friendlyErrorMessage(error))`, which drops the original
// error, so this is how a caught error is still recognised as the connection.
function isNetworkLostText(message) {
  return Object.values(TRANSLATIONS).some((bundle) => bundle?.common?.networkLost === message);
}

// A lost connection, from the raw error or from a message already made friendly.
export function isConnectionFailure(errorOrMessage) {
  if (!errorOrMessage) return false;
  const message = typeof errorOrMessage === "string" ? errorOrMessage : String(errorOrMessage.message || "");
  if (isNetworkLostText(message.trim())) return true;
  return isNetworkError(errorOrMessage);
}

// Every toast is 15–25 characters, spaces included (user rule, 2026-09-22).
export const TOAST_MIN_LENGTH = 15;
export const TOAST_MAX_LENGTH = 25;

// The message for a toast about a failed action. A server's own message is
// shown only when it is plain language and already fits a toast; otherwise the
// short, specific fallback for that action is ("Couldn't remove admin"). A lost
// connection still returns the network line, so showToast hands it to the one
// global offline toast.
export function shortErrorToast(error, fallback) {
  if (isConnectionFailure(error)) return t("common.networkLost");
  const refusal = postControlRefusal(error);
  if (refusal) return refusal;
  const message = friendlyErrorMessage(error, fallback);
  return message.length >= TOAST_MIN_LENGTH && message.length <= TOAST_MAX_LENGTH ? message : fallback;
}

// For a message shown inside a card, form, sheet or banner. A lost connection
// yields "" — the component keeps its normal state — and the global network
// toast says why instead. Everything else is the usual friendly message, so
// real backend and validation errors still show where they happened.
export function inlineErrorMessage(error, fallback = "") {
  if (isConnectionFailure(error) && announceConnectionTrouble()) return "";
  return friendlyErrorMessage(error, fallback);
}

// The main helper. Returns a message safe to show inline or in a toast:
//   - network fault  -> friendly localized "lost connection" line
//   - anything else   -> the error's own message, or `fallback` if it has none.
// `fallback` should itself be plain language; when omitted we use a gentle,
// localized "something went wrong, please try again".
export function friendlyErrorMessage(error, fallback = "") {
  if (isNetworkError(error)) {
    return t("common.networkLost");
  }
  const refusal = postControlRefusal(error);
  if (refusal) return refusal;
  const message = typeof error === "string" ? error : String(error?.message || "").trim();
  if (message) return sanitizeUserMessage(message);
  return fallback || t("common.tryAgain");
}

// Sanitizes an already-built string message right before it is shown (toast or
// inline). Network faults become the friendly "lost connection" line, raw
// technical noise becomes a gentle "something went wrong", and everything else
// — normal human copy — is returned unchanged. Content-only: a success message
// is never rewritten just because the device happens to be offline.
export function sanitizeUserMessage(message) {
  if (typeof message !== "string") return message;
  const text = message.trim();
  if (!text) return text;
  // One phone number, one account: the database refusal from
  // 20261016140000_phone_one_account.sql.
  if (text.includes("KT_PHONE_IN_USE")) return t("phoneOwnership.inUse");
  // A company adds an operator once: the database refusal from
  // 20261027120000_urride_company_adds_operator_once.sql, in the reader's language.
  const repeatedOperator = text.match(/^(.+) is already on your team\. A company can add an operator only once\.$/);
  if (repeatedOperator) return t("operatorDashboards.alreadyOnTeam", { name: repeatedOperator[1] });
  // A plan limit refused by the database arrives as a code
  // ("KUNTHAI_PLAN_LIMIT|urride|admins|1|1|pro"). Screens that know the limit
  // explain it in full; anywhere else it is at least never shown raw.
  if (text.includes("KUNTHAI_PLAN_LIMIT")) return t("urrideTeamOperators.roleLimitToast");
  const lower = text.toLowerCase();
  if (NETWORK_ERROR_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return t("common.networkLost");
  }
  if (TECHNICAL_NOISE_PATTERNS.some((pattern) => lower.includes(pattern))) {
    return t("common.tryAgain");
  }
  return text;
}

// A post's owner limited this action (Advanced Post Controls). The database
// refuses it with a KT_* code; the person gets the plain reason instead.
const POST_CONTROL_REFUSALS = {
  KT_POST_UNAVAILABLE: "postControls.errPostUnavailable",
  KT_COMMENTS_DISABLED: "postControls.errCommentsDisabled",
  KT_COMMENTS_FOLLOWERS_ONLY: "postControls.errCommentsFollowersOnly",
  KT_LIKES_DISABLED: "postControls.errLikesDisabled",
  KT_REPOSTS_DISABLED: "postControls.errRepostsDisabled",
  KT_TOO_MANY_EXCLUSIONS: "postControls.errTooManyExclusions",
  KT_TOO_MANY_LOCATIONS: "postControls.errTooManyLocations",
  KT_SCHEDULE_TOO_FAR: "postControls.errScheduleTooFar",
};

export function postControlRefusal(error) {
  if (!error) return "";
  const text = typeof error === "string" ? error : `${error.message || ""} ${error.details || ""}`;
  const code = Object.keys(POST_CONTROL_REFUSALS).find((key) => text.includes(key));
  return code ? t(POST_CONTROL_REFUSALS[code]) : "";
}
