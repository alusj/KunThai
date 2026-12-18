// The UrMall listing being added right now (a product, meal, hotel media or
// property), kept outside any screen.
//
// Adding can take a while (photos, then the video). "Hide progress" on the
// adding card closes the form and leaves a small progress pill on screen
// (ListingUploadPill), so the seller can carry on anywhere in KunThai while
// the listing finishes. The upload itself reports here from its own code, not
// from a screen, so it keeps reporting after its form is gone.

// The adding steps, in order (ListingUploadProgressCard names them).
const STAGE_ORDER = ["prepare", "cover", "gallery", "video", "save"];

// How far through the steps a stage is, as a percentage.
export function listingUploadPercent(stage) {
  const index = STAGE_ORDER.indexOf(stage);
  return index < 0 ? 0 : Math.round(((index + 1) / STAGE_ORDER.length) * 100);
}

const DONE_SHOWN_MS = 3500;
const FAILED_SHOWN_MS = 7000;

let current = null; // { id, title, stage, status, hidden, message }
let sequence = 0;
let clearTimer = null;
const listeners = new Set();

function publish(next) {
  current = next;
  listeners.forEach((listener) => {
    try {
      listener(current);
    } catch {
      // A listener's own trouble must not stop the upload.
    }
  });
}

export function readListingUpload() {
  return current;
}

export function subscribeListingUpload(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function finish(id, status, message, shownMs) {
  if (!current || current.id !== id) return;
  // Never hidden: nothing was left on screen, the form itself says how it went.
  if (!current.hidden) {
    publish(null);
    return;
  }
  publish({ ...current, status, message: message || "" });
  clearTimeout(clearTimer);
  clearTimer = setTimeout(() => {
    if (current?.id === id) publish(null);
  }, shownMs);
}

/**
 * A listing starts being added. Returns what its upload calls as it goes:
 * stage(name), done(), fail(message), and isHidden().
 */
export function beginListingUpload(title = "") {
  sequence += 1;
  const id = sequence;
  clearTimeout(clearTimer);
  publish({ id, title, stage: "prepare", status: "running", hidden: false, message: "" });
  return {
    stage(stage) {
      if (current?.id === id && stage) publish({ ...current, stage });
    },
    done() {
      finish(id, "done", "", DONE_SHOWN_MS);
    },
    fail(message) {
      finish(id, "failed", message, FAILED_SHOWN_MS);
    },
    isHidden() {
      return current?.id === id && current.hidden;
    },
  };
}

// "Hide progress": the form closes, the pill takes over.
export function hideListingUpload() {
  if (current?.status === "running") publish({ ...current, hidden: true });
}

export function dismissListingUpload() {
  if (current && current.status !== "running") publish(null);
}
