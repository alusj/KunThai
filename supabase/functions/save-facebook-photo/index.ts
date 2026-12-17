// Keeps a copy of the person's Facebook profile photo in KunThai's own storage.
//
// "Continue with Facebook" brings back the person's name, email and profile
// photo, and the app fills their KunThai profile with them (the way TikTok
// does). Facebook's photo address is temporary: it carries a signature that
// expires, after which the picture stops loading. So right after a Facebook
// sign-in the app calls this function, which:
//   1. checks who is signed in (the caller's KunThai session) and that the
//      account has a Facebook identity,
//   2. leaves the photo alone when the person already shows one of their own
//      (anything that is not a Facebook photo or an earlier copy made here),
//   3. gets the photo: with the Facebook access token from that sign-in, when
//      the app has it (checked to be for KunThai's Facebook app and for this
//      same Facebook person), a 320 x 320 picture; otherwise the Facebook
//      address the sign-in saved on the account,
//   4. downloads it, only from Facebook's own photo hosts, at most 2 MB,
//   5. saves it as explore-media/<user id>/profile-facebook.jpg, one file per
//      account that each later Facebook sign-in replaces, and points the
//      account's photo (user metadata and the Explore profile) at that copy.
//
// Environment: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase),
// optional FACEBOOK_APP_ID (defaults to KunThai's) and FACEBOOK_APP_SECRET
// (only needed if "Require App Secret" is on in the Facebook app). Tokens and
// photo addresses are never logged.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const FACEBOOK_APP_ID = Deno.env.get("FACEBOOK_APP_ID") || "1594667472308339";
const FACEBOOK_APP_SECRET = Deno.env.get("FACEBOOK_APP_SECRET") || "";
const GRAPH = "https://graph.facebook.com/v24.0";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const PHOTO_SIZE = 320;
const BUCKET = "explore-media";
const STORED_NAME = "profile-facebook";
const IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// Facebook serves profile photos from platform-lookaside.fbsbx.com (which
// redirects) and from *.fbcdn.net. Nothing else is ever downloaded.
function isFacebookPhotoHost(host: string) {
  const name = host.toLowerCase();
  return name === "platform-lookaside.fbsbx.com" || name === "fbcdn.net" || name.endsWith(".fbcdn.net");
}

function isFacebookPhotoUrl(value: unknown) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" && isFacebookPhotoHost(url.hostname);
  } catch {
    return false;
  }
}

// A photo this function saved earlier: replacing it is fine.
function isStoredFacebookCopy(value: unknown, userId: string) {
  return String(value || "").includes(`/${BUCKET}/${userId}/${STORED_NAME}.`);
}

async function appSecretProof(accessToken: string) {
  if (!FACEBOOK_APP_SECRET) return "";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(FACEBOOK_APP_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(accessToken));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function graph(path: string, params: Record<string, string>, accessToken: string) {
  const url = new URL(`${GRAPH}/${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const proof = await appSecretProof(accessToken);
  if (proof) url.searchParams.set("appsecret_proof", proof);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, body };
}

// The photo address from Facebook itself, when the access token is KunThai's
// and belongs to this account's Facebook person. "" when there is none (or the
// person has Facebook's default silhouette).
async function photoFromAccessToken(accessToken: string, facebookIds: Set<string>) {
  const app = await graph("app", { fields: "id" }, accessToken);
  if (!app.ok || String(app.body?.id || "") !== FACEBOOK_APP_ID) return "";
  const me = await graph("me", { fields: "id" }, accessToken);
  if (!me.ok || !facebookIds.has(String(me.body?.id || ""))) return "";
  const picture = await graph(
    "me/picture",
    { width: String(PHOTO_SIZE), height: String(PHOTO_SIZE), redirect: "false" },
    accessToken,
  );
  const data = picture.body?.data || {};
  if (!picture.ok || data.is_silhouette) return "";
  return isFacebookPhotoUrl(data.url) ? String(data.url) : "";
}

// Downloads a Facebook photo, following redirects only between Facebook's
// photo hosts. Returns null when it cannot be used.
async function downloadPhoto(address: string) {
  let url = address;
  for (let hop = 0; hop < 4; hop += 1) {
    if (!isFacebookPhotoUrl(url)) return null;
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      await response.body?.cancel();
      if (!next) return null;
      url = new URL(next, url).toString();
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const type = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const extension = IMAGE_TYPES[type];
    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (!extension || declaredLength > MAX_PHOTO_BYTES) {
      await response.body?.cancel();
      return null;
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) return null;
    return { bytes, type, extension };
  }
  return null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return json(405, { code: "method_not_allowed" });

  const jwt = String(request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return json(401, { code: "not_signed_in" });

  const { accessToken } = await request.json().catch(() => ({}));
  const token = typeof accessToken === "string" && accessToken.length >= 20 && accessToken.length <= 4096
    ? accessToken
    : "";

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: userError } = await admin.auth.getUser(jwt);
    const user = userData?.user;
    if (userError || !user?.id) return json(401, { code: "not_signed_in" });

    const metadata = (user.user_metadata || {}) as Record<string, unknown>;
    const facebookIds = new Set<string>();
    for (const identity of user.identities || []) {
      if (identity.provider === "facebook") {
        const id = String(identity.identity_data?.provider_id || identity.identity_data?.sub || identity.id || "");
        if (id) facebookIds.add(id);
      }
    }
    if (metadata.signed_in_with === "facebook_native") {
      const id = String(metadata.provider_id || metadata.sub || "");
      if (id) facebookIds.add(id);
    }
    if (!facebookIds.size) return json(200, { status: "not_facebook" });

    const { data: profileRow } = await admin
      .from("explore_profiles")
      .select("avatar_url")
      .eq("user_id", user.id)
      .maybeSingle();

    // The photo the person shows now. A photo of their own choosing stays.
    const shownPhoto = String(profileRow?.avatar_url || metadata.avatar_url || metadata.picture || "");
    const replaceable = (value: unknown) =>
      !value || isFacebookPhotoUrl(value) || isStoredFacebookCopy(value, user.id);
    if (!replaceable(shownPhoto)) return json(200, { status: "kept_own_photo" });

    let source = token ? await photoFromAccessToken(token, facebookIds) : "";
    if (!source) {
      source = [metadata.avatar_url, metadata.picture].map(String).find((value) => isFacebookPhotoUrl(value)) || "";
    }
    if (!source) return json(200, { status: "no_facebook_photo" });

    const photo = await downloadPhoto(source);
    if (!photo) return json(200, { status: "photo_unavailable" });

    const path = `${user.id}/${STORED_NAME}.${photo.extension}`;
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, photo.bytes, {
      contentType: photo.type,
      cacheControl: "3600",
      upsert: true,
    });
    if (uploadError) throw uploadError;

    const publicUrl = admin.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    // The address stays the same when a later sign-in replaces the file, so a
    // version keeps phones and browsers from showing the older picture.
    const avatarUrl = `${publicUrl}?v=${Date.now()}`;

    const { error: metadataError } = await admin.auth.admin.updateUserById(user.id, {
      user_metadata: { avatar_url: avatarUrl, picture: avatarUrl },
    });
    if (metadataError) throw metadataError;

    // The Explore profile follows, unless the person picked a photo of their
    // own while this ran.
    if (profileRow) {
      const { data: latest } = await admin
        .from("explore_profiles")
        .select("avatar_url")
        .eq("user_id", user.id)
        .maybeSingle();
      if (replaceable(latest?.avatar_url)) {
        const { error: profileError } = await admin
          .from("explore_profiles")
          .update({ avatar_url: avatarUrl, updated_at: new Date().toISOString() })
          .eq("user_id", user.id);
        if (profileError) console.error("save-facebook-photo: profile update failed");
      }
    }

    return json(200, { status: "saved", avatarUrl });
  } catch (error) {
    console.error("save-facebook-photo failed:", error instanceof Error ? error.name : "unknown");
    return json(500, { code: "server_error" });
  }
});
