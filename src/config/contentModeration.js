const OFF_VALUES = ["0", "false", "no", "off"];

// Automated content moderation is ON unless a build explicitly turns it off
// with VITE_CONTENT_MODERATION_ENABLED=false (local development only). An
// unset flag must never mean "approve everything": store builds and the web
// app screen posts by default, and the server makes the final decision.
export function isModerationFlagEnabled(value) {
  return !OFF_VALUES.includes(String(value ?? "").trim().toLowerCase());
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
