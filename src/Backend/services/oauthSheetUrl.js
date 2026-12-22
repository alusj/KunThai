// The first address of the iPhone Facebook sign-in sheet.
//
// iOS asks '"KunThai" Wants to Use "<host>" to Sign In' and takes <host> from
// the address the sheet opens. Opening Supabase directly showed its project
// address. kunthai.app/auth/v1/authorize forwards to the same Supabase page
// (redirects in vercel.json), so the prompt names kunthai.app. The redirect
// must be live on kunthai.app before an app build that uses this ships.
const SHEET_HOST = "kunthai.app";
// The only project vercel.json forwards to; any other one is opened directly.
const FORWARDED_HOST = "gwiqnoymozmvzhfjvysy.supabase.co";
const AUTHORIZE_PATH = "/auth/v1/authorize";

export function kunthaiSheetUrl(authorizeUrl) {
  let url;
  try {
    url = new URL(authorizeUrl);
  } catch {
    return authorizeUrl;
  }
  if (url.host !== FORWARDED_HOST || url.pathname !== AUTHORIZE_PATH) return authorizeUrl;
  url.host = SHEET_HOST;
  return url.toString();
}
