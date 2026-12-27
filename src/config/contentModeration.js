// Automated content moderation is OFF unless a build turns it on with
// VITE_CONTENT_MODERATION_ENABLED=true. KunThai shows a caution card before
// every post instead (decided 2026-12-27); posts and videos publish at once.
export function isModerationFlagEnabled(value) {
  return ["1", "true", "yes", "on"].includes(String(value ?? "").trim().toLowerCase());
}

// The member expression must stay exactly `import.meta.env.VITE_…` so Vite
// substitutes the value at build time; the try only lets Node tests (where
// import.meta.env is undefined) load this file.
function readFlag() {
  try {
    return import.meta.env.VITE_CONTENT_MODERATION_ENABLED;
  } catch {
    return "";
  }
}

export const CONTENT_MODERATION_ENABLED = isModerationFlagEnabled(readFlag());
