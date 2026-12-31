import { createClient } from "@supabase/supabase-js";

import { handleCors } from "../server/cors.js";
import { checkRateLimits, requestIp, sendRateLimited } from "../server/rateLimit.js";
import { createVideoPostReviewer } from "../server/explore/videoPostReview.js";

const supabaseUrl = () => process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "";
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };

// Moderation is OFF unless KUNTHAI_CONTENT_MODERATION_ENABLED is set to
// true/1/yes/on. KunThai shows a caution card before every post instead
// (decided 2026-12-27).
export function isServerModerationEnabled(value = process.env.KUNTHAI_CONTENT_MODERATION_ENABLED) {
  return ["1", "true", "yes", "on"].includes(String(value ?? "").trim().toLowerCase());
}

function json(res, status, payload) {
  return res.status(status).json(payload);
}

function approvedResult(provider, flags = []) {
  return { ok: true, status: "approved", provider, flags };
}

function blockedResult(provider, flags = []) {
  return { ok: false, status: "blocked", provider, flags };
}

function failedResult(provider, flags = []) {
  return { ok: false, status: "failed", provider, flags };
}

function isDataUrl(value) {
  return typeof value === "string" && value.startsWith("data:");
}

function dataUrlToFile(dataUrl, filename = "upload.bin") {
  const [meta, base64] = String(dataUrl || "").split(",");
  const mime = meta?.match(/^data:(.*?);base64$/)?.[1] || "application/octet-stream";
  const buffer = Buffer.from(base64 || "", "base64");
  const blob = new Blob([buffer], { type: mime });

  return typeof File !== "undefined" ? new File([blob], filename, { type: mime }) : blob;
}

const LOCAL_TEXT_RULES = [
  ["direct-threat", /\b(?:i\s+(?:want to|will|am going to|am gonna)|i['’]m\s+(?:going to|gonna))\s+(?:kill|hurt)\s+(?:you|him|her|them|everyone|everybody)\b/i],
  ["self-harm-encouragement", /\bkill yourself\b/i],
  ["mass-threat", /\b(?:kill|hurt)\s+(?:everyone|everybody)\b/i],
  ["porn-keyword", /\b(?:porn|nude|naked|sex video|xxx)\b/i],
  ["terror-keyword", /\b(?:terrorist|bomb attack|isis|al qaeda)\b/i],
];

function moderateTextLocally(text) {
  const value = String(text || "").trim();

  if (!value) return approvedResult("local-text");

  const flags = LOCAL_TEXT_RULES
    .filter(([, pattern]) => pattern.test(value))
    .map(([flag]) => flag);

  return flags.length
    ? blockedResult("local-text", flags)
    : approvedResult("local-text");
}

const SIGHTENGINE_RULES = [
  { flag: "nudity", threshold: 0.85, paths: [["nudity", "sexual_activity"]] },
  { flag: "sexual_display", threshold: 0.85, paths: [["nudity", "sexual_display"]] },
  { flag: "erotica", threshold: 0.92, paths: [["nudity", "erotica"]] },
  { flag: "weapon", threshold: 0.95, paths: [["weapon"]] },
  { flag: "drugs", threshold: 0.9, paths: [["recreational_drug"]] },
  { flag: "gore", threshold: 0.85, paths: [["gore", "prob"], ["gore"]] },
  { flag: "offensive", threshold: 0.9, paths: [["offensive", "prob"], ["offensive"]] },
  { flag: "violence", threshold: 0.92, paths: [["violence", "prob"], ["violence"]] },
  { flag: "self_harm", threshold: 0.88, paths: [["self-harm", "prob"], ["self_harm", "prob"], ["self_harm"]] },
];

const SIGHTENGINE_IMAGE_MODELS = "nudity-2.1,weapon,recreational_drug,offensive,gore-2.0";
const SIGHTENGINE_VIDEO_MODELS = "nudity-2.1,weapon,recreational_drug,offensive,gore-2.0,violence,self-harm";

function isSafeKey(key) {
  const value = String(key || "").toLowerCase();
  return (
    value === "none" ||
    value === "safe" ||
    value.startsWith("no_") ||
    value.startsWith("not_") ||
    value.startsWith("non_")
  );
}

function getMaxPositiveScore(value) {
  if (Number.isFinite(Number(value))) return Number(value);

  if (!value || typeof value !== "object" || Array.isArray(value)) return 0;

  return Object.entries(value).reduce((max, [key, item]) => {
    if (isSafeKey(key)) return max;
    return Math.max(max, getMaxPositiveScore(item));
  }, 0);
}

function getValueAtPath(root, path = []) {
  return path.reduce((current, key) => {
    if (!current || typeof current !== "object") return undefined;
    return current[key];
  }, root);
}

function getSightengineFlags(data) {
  const flags = new Map();

  for (const rule of SIGHTENGINE_RULES) {
    const score = Math.max(
      ...rule.paths.map((path) => getMaxPositiveScore(getValueAtPath(data, path))),
    );

    if (score >= rule.threshold) {
      flags.set(rule.flag, score);
    }
  }

  return Array.from(flags.entries()).map(
    ([flag, score]) => `${flag}:${score.toFixed(2)}`
  );
}

function getSightengineVideoFlags(data) {
  const frames = Array.isArray(data?.data?.frames)
    ? data.data.frames
    : Array.isArray(data?.frames)
      ? data.frames
      : [];
  const flags = new Map();

  for (const frame of frames.length ? frames : [data]) {
    const position = frame?.info?.position;

    for (const flag of getSightengineFlags(frame)) {
      const [name, score = "0"] = flag.split(":");
      const current = flags.get(name);
      const nextScore = Number(score || 0);

      if (!current || nextScore > current.score) {
        flags.set(name, {
          score: nextScore,
          position,
        });
      }
    }
  }

  return Array.from(flags.entries()).map(([flag, detail]) => {
    const suffix = Number.isFinite(Number(detail.position)) ? `@${detail.position}ms` : "";
    return `${flag}:${detail.score.toFixed(2)}${suffix}`;
  });
}

async function moderateImageWithSightengine(imageDataUrl, filename = "image.jpg") {
  if (!isDataUrl(imageDataUrl)) {
    return failedResult("sightengine-invalid-image", ["invalid-image-data"]);
  }

  const apiUser = process.env.SIGHTENGINE_USER;
  const apiSecret = process.env.SIGHTENGINE_SECRET;

  if (!apiUser || !apiSecret) {
    return failedResult("sightengine-missing", ["sightengine-keys-missing"]);
  }

  try {
    const form = new FormData();

    form.append("media", dataUrlToFile(imageDataUrl, filename), filename);
    form.append("models", SIGHTENGINE_IMAGE_MODELS);
    form.append("api_user", apiUser);
    form.append("api_secret", apiSecret);

    const response = await fetch("https://api.sightengine.com/1.0/check.json", {
      method: "POST",
      body: form,
    });

    const data = await response.json().catch(() => null);

    if (!response.ok || !data || data.status === "failure" || data.status === "error") {
      return failedResult("sightengine-error", [
        data?.error?.message || data?.error || "sightengine-check-failed",
      ]);
    }

    const flags = getSightengineFlags(data);

    return flags.length
      ? blockedResult("sightengine-image", flags)
      : approvedResult("sightengine-image");
  } catch (error) {
    console.error("[Sightengine Image Check Failed]", error);
    return failedResult("sightengine-exception", ["sightengine-unavailable"]);
  }
}

async function moderateVideoUrlWithSightengine(videoUrl) {
  const safeUrl = String(videoUrl || "").trim();

  if (!safeUrl || !/^https?:\/\//i.test(safeUrl)) {
    return failedResult("sightengine-invalid-video-url", ["invalid-video-url"]);
  }

  const apiUser = process.env.SIGHTENGINE_USER;
  const apiSecret = process.env.SIGHTENGINE_SECRET;

  if (!apiUser || !apiSecret) {
    return failedResult("sightengine-missing", ["sightengine-keys-missing"]);
  }

  try {
    const form = new FormData();

    form.append("stream_url", safeUrl);
    form.append("models", SIGHTENGINE_VIDEO_MODELS);
    form.append("api_user", apiUser);
    form.append("api_secret", apiSecret);

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 55_000) : null;

    let response;
    try {
      response = await fetch("https://api.sightengine.com/1.0/video/check-sync.json", {
        method: "POST",
        body: form,
        signal: controller?.signal,
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    const data = await response.json().catch(() => null);

    if (!response.ok || !data || data.status === "failure" || data.status === "error") {
      return failedResult("sightengine-video-error", [
        data?.error?.message || data?.error || "sightengine-video-check-failed",
      ]);
    }

    const flags = getSightengineVideoFlags(data);

    return flags.length
      ? blockedResult("sightengine-video", flags)
      : approvedResult("sightengine-video");
  } catch (error) {
    console.error("[Sightengine Video Check Failed]", error);
    return failedResult("sightengine-video-exception", ["sightengine-video-unavailable"]);
  }
}

// The most frames one unsaved video may send for scanning (each frame is a
// paid image scan).
const MAX_LEGACY_VIDEO_FRAMES = 3;

async function authenticateCaller(token) {
  const key = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
  if (!supabaseUrl() || !key) return null;
  const { data, error } = await createClient(supabaseUrl(), key, clientOptions).auth.getUser(token);
  return error ? null : data?.user || null;
}

export const reviewVideoPost = createVideoPostReviewer({
  createAdmin() {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    return supabaseUrl() && key ? createClient(supabaseUrl(), key, clientOptions) : null;
  },
  authenticate: authenticateCaller,
  checkText: moderateTextLocally,
  checkImage: moderateImageWithSightengine,
  checkVideoUrl: moderateVideoUrlWithSightengine,
  moderationEnabled: () => isServerModerationEnabled(),
  supabaseUrl,
});

export default async function handler(req, res) {
  if (handleCors(req, res)) return undefined;
  // Preview deployments only: one Sightengine call with a tiny test picture,
  // to confirm the keys work before a release. Never on production.
  if (req.method === "GET" && process.env.VERCEL_ENV === "preview") {
    const result = await moderateImageWithSightengine("data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzU4LjQyLjEwMAD/2wBDAAgQEBMQExYWFhYWFhoYGhsbGxoaGhobGxsdHR0iIiIdHR0bGx0dICAiIiUmJSMjIiMmJigoKDAwLi44ODpFRVP/xACxAAACAgMBAQAAAAAAAAAAAAAABwYIBAUDAgEBAAIDAQEBAAAAAAAAAAAAAAAGBwQIBQIBEAABAwIDAgcKDwEBAAAAAAABAgARBAMSBSFBMTJRcWEiEwaiFcGB0pKC4UNEs8OjwtHThOPiQqFidCNzkTURAAEDAgMCBwwJBQEAAAAAAAEAAgMEETEhBRMGQUODEmHSgYLiwsOjkcFRROMWQtFx0yIUMvCioSNyUpJjNP/AABEIADAAQAMBEgACEgADEgD/2gAMAwEAAhEDEQA/AK/vcZfRrzCqs0yNDdVE6dFI1UqCUzhSCYmTEBiEITWoqI1Bxr0tju+Yc3GfEGwEITbSEpEAbg6FJSGY852TB+7oHR6z5k7MY1jQ1osBgE17w7wt0xpp6ch1U4dBEAPzOGBeRm1p/udlYHMFRUS1Ur5pnmSR5u5xxPoAAyAGQGQyS8JKjJ1L8tliiZAxscbQ1rRYAfrH1k5kqwtqwwx00bYomhjGCzWjg9JJxJOZOZVpLNja0LP6FcVjwAhNSEst7+tva4tIc0kEG4INiCMCD614UBNc5jg5pLXNIIINiCMCCMwQvCwaKv6w9XdPSPBVoMXMY0B4uPlcFBIIIMEagjY5bpK3aHmSH73yuwv0Hgv6vX9aTgSDcZEcKlfeHdgUjTVUTTsWj+rFcuMduMaSS5zOF1yS3H8uGj3sbI1zXNDmuBa5rgCHA5EEHIgjEK2Lh+RZj3zoLd4mbif67v8AokCTwUjpAhcJEDFGxtSFAiEjOxaEqzK4SkEpp1qSSASk47aZHEYJEjYSH07Ff+je/ir+FtMQhCabG1oWf0JasbShbrQlmxtaFn9CuKx4AQmpCWbG2IWf0JasbShbqQpv2GWoprU4jhBsKCZMAq6wEgbpISJO2A/HYX3/AOz/ABra0KAEKNZLQqpauzUpugm2T0SgwQpJSoSF6GCYOsHYXE7OdVNjgosnlCvAsNck1DZ8Xfuu9Vh9BFJiX9hHVTdNpWy42/cW8JVJNTmlxbH2B3WVkup6OKf09bhdNnKlnBeCEg7lAEQf3So6c+x1fiTO34byvu1y4NOpXPtK+Vt8CHNsD03YcungUQzaBsfaL8nbxhUza1pdQ2nMtGNq5ly+J4u5zf8Anzeb94f42JdwZ5HiuhwHhz6PrfBdZcUdUpHiP0t2ZvPz/Zbct7pdOPd2isHNlncCAQQ+Mgg4EER5hcGbevZH/wAl+Wt4pdR27VBUAPEs5DgCC18ZBBwIOzNwVoRkE+8fJ/ePXDPakfks+avy21wa/tvZ7cpfxYXRi0KmhwfN2uZ1FDB1a3E/v71XDpcB+aTzt6qcNRm3UeyxenHzS8y9ldi/wlXByFPhSXC8e6W09rtyPvVxmb1V0eEdN2tk+1XWh1ra8TblL+Ar8ej08WDpe0t6iUnffpYep7v8Dze9VjFOK7/1PkuRfhLK/wCL8j71cb4qrrW2dN/rJ9qlqHSdtx1u4v4QVOLVJ4sGx9od1lokIxjfDlFFQKUkm7iQNwG5XKZ3DxatgfoPM9ovyffrpw1tVMCZWRsHAA1wd9Zu42C1fDVbUflt239Ch3Vd44dPc2GgMdQ4ZvkcefEARk1pjLec7hJBs3DM3t1yjME5NSmwLRvFVxVxSjcCRJAGicBgQkbydZPM2CezlIfaX/OR9W1qdux6f4+lfJXGbH+P0U6jRL8f5Pv1QGs1A+SLzO66/9k=", "health.jpg");
    return json(res, 200, { ok: result.status === "approved", moderationEnabled: isServerModerationEnabled(), sightengine: result });
  }
  if (req.method !== "POST") {
    return json(res, 405, {
      ok: false,
      decision: "failed",
      reason: "Method not allowed.",
    });
  }

  // A posted video (by id): the server reads the stored file and writes the
  // decision itself. See server/explore/videoPostReview.js.
  if (req.body && typeof req.body === "object" && req.body.postId) {
    return reviewVideoPost(req, res);
  }

  if (!isServerModerationEnabled()) {
    return json(res, 200, {
      ok: true,
      decision: "approved",
      reason: "Automated moderation is currently disabled.",
      flags: ["moderation-disabled"],
      results: [],
    });
  }

  // Every scan below is a paid Sightengine call, so the caller must be a
  // signed-in person (not a guest) and is limited per person and per IP.
  const legacyToken = String(req.body?.accessToken || "").trim()
    || (String(req.headers?.authorization || "").toLowerCase().startsWith("bearer ") ? String(req.headers.authorization).slice(7).trim() : "");
  const legacyUser = legacyToken ? await authenticateCaller(legacyToken).catch(() => null) : null;
  if (!legacyUser || legacyUser.is_anonymous) {
    return json(res, 401, { ok: false, decision: "failed", reason: "Sign in to publish." });
  }
  const legacyLimit = await checkRateLimits([
    { bucket: "moderate:user:min", subject: legacyUser.id, windowSeconds: 60, max: 10 },
    { bucket: "moderate:user:day", subject: legacyUser.id, windowSeconds: 86400, max: 150 },
    { bucket: "moderate:ip:min", subject: requestIp(req), windowSeconds: 60, max: 30 },
  ]);
  if (!legacyLimit.ok) return sendRateLimited(res, legacyLimit.retryAfterSeconds);

  try {
    const { body = "", media = {} } = req.body || {};
    const results = [];

    const textResult = moderateTextLocally(body);
    results.push(textResult);

    if (!textResult.ok) {
      return json(res, 200, {
        ok: false,
        decision: "blocked",
        reason: "This post cannot be published because the text may violate KunThai safety rules.",
        flags: textResult.flags,
        results,
      });
    }

    if (media?.imageDataUrl) {
      const imageResult = await moderateImageWithSightengine(media.imageDataUrl, "image.jpg");
      results.push(imageResult);

      if (imageResult.status === "blocked") {
        return json(res, 200, {
          ok: false,
          decision: "blocked",
          reason: "This image cannot be published because it may violate KunThai safety rules.",
          flags: imageResult.flags,
          results,
        });
      }

      if (imageResult.status === "failed") {
        return json(res, 200, {
          ok: false,
          decision: "failed",
          reason: "KunThai could not complete the image safety scan. Please try again.",
          flags: imageResult.flags,
          results,
        });
      }
    }

    const videoFrames = Array.isArray(media?.videoFrameDataUrls)
      ? media.videoFrameDataUrls.filter(isDataUrl).slice(0, MAX_LEGACY_VIDEO_FRAMES)
      : [];

    if (media?.videoReviewRequired) {
      if (!videoFrames.length) {
        if (media?.videoUrl) {
          const videoResult = await moderateVideoUrlWithSightengine(media.videoUrl);
          results.push(videoResult);

          if (videoResult.status === "blocked") {
            return json(res, 200, {
              ok: false,
              decision: "blocked",
              reason: "This video cannot be published because it may violate KunThai safety rules.",
              flags: videoResult.flags,
              results,
            });
          }

          if (videoResult.status === "approved") {
            return json(res, 200, {
              ok: true,
              decision: "approved",
              reason: "Video approved.",
              flags: [],
              results,
            });
          }
        }

        return json(res, 200, {
          ok: false,
          decision: "failed",
          reason: "KunThai could not finish the video safety scan immediately. The video can continue in background review.",
          flags: ["video-review-needs-background-check"],
          results,
        });
      }

      for (let index = 0; index < videoFrames.length; index += 1) {
        const frameResult = await moderateImageWithSightengine(
          videoFrames[index],
          `video-frame-${index + 1}.jpg`
        );

        results.push({
          ...frameResult,
          provider: `${frameResult.provider}-frame-${index + 1}`,
        });

        if (frameResult.status === "blocked") {
          return json(res, 200, {
            ok: false,
            decision: "blocked",
            reason: "This video cannot be published because it may violate KunThai safety rules.",
            flags: frameResult.flags,
            results,
          });
        }

        if (frameResult.status === "failed") {
          return json(res, 200, {
            ok: false,
            decision: "failed",
            reason: "KunThai could not complete the video safety scan. Please try again.",
            flags: frameResult.flags,
            results,
          });
        }
      }
    }

    return json(res, 200, {
      ok: true,
      decision: "approved",
      reason: "Post approved.",
      flags: [],
      results,
    });
  } catch (error) {
    console.error("[KunThai Moderation Fatal Error]", error);

    return json(res, 200, {
      ok: false,
      decision: "failed",
      reason: "KunThai could not complete the safety scan. Please try again.",
      flags: ["moderation-server-error"],
      results: [],
    });
  }
}
