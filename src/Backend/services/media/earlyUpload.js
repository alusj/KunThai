// Early uploads for the app (the rules are in earlyUploadCore.js): what was
// uploaded but not used is kept on a small list on this device, so it can
// still be deleted after KunThai was closed in the middle of a form.
import supabase from "../../lib/supabaseClient";
import { removePublicFiles } from "../../lib/publicMediaStore.js";
import { createEarlyUploads, SWEEP_AFTER_MS } from "./earlyUploadCore.js";

const LEDGER_KEY = "kunthai.earlyUploads.v1";
const LEDGER_MAX = 60;

function readLedger() {
  try {
    const list = JSON.parse(localStorage.getItem(LEDGER_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeLedger(list) {
  try {
    if (list.length) localStorage.setItem(LEDGER_KEY, JSON.stringify(list.slice(-LEDGER_MAX)));
    else localStorage.removeItem(LEDGER_KEY);
  } catch {
    // Storage unavailable: only the clean-up after a restart is lost.
  }
}

// Where an upload went: a public address, or a path in a private folder.
function placeOf(result) {
  if (typeof result === "string") return result ? { url: result } : null;
  if (result?.path && result?.bucket) return { bucket: result.bucket, path: result.path };
  const url = result?.publicUrl || result?.url || "";
  return url ? { url } : null;
}

const samePlace = (a, b) => (a.url || "") === (b.url || "") && (a.path || "") === (b.path || "");

async function removePlace(place) {
  if (!place) return;
  if (place.path) {
    const { error } = await supabase.storage.from(place.bucket).remove([place.path]);
    if (error) throw error;
    return;
  }
  await removePublicFiles([place.url], { withSmallCopies: true, throwOnError: true });
}

const uploads = createEarlyUploads({
  remove: (result) => removePlace(placeOf(result)),
  ledger: {
    add(result) {
      const place = placeOf(result);
      if (place) writeLedger([...readLedger(), { ...place, at: Date.now() }]);
    },
    drop(result) {
      const place = placeOf(result);
      if (place) writeLedger(readLedger().filter((item) => !samePlace(item, place)));
    },
  },
  isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
});

export const startEarlyUpload = uploads.start;
export const dropEarlyUpload = uploads.drop;
export const holdEarlyUploads = uploads.hold;
export const uploadOnce = uploads.uploadOnce;

// Uploads left behind when KunThai was closed in the middle of a form. Only
// ones hours old, so a form open in another window keeps its files.
export async function sweepEarlyUploads(now = Date.now()) {
  const old = readLedger().filter((item) => now - Number(item?.at || 0) > SWEEP_AFTER_MS);
  if (!old.length) return;
  const { data } = await supabase.auth.getSession();
  const userId = data?.session?.user?.id;
  if (!userId) return;
  for (const item of old) {
    // Another account's file on this phone: that account deletes it.
    const own = String(item.path || item.url || "").includes(userId);
    if (own) await removePlace(item).catch(() => {});
    if (own || now - item.at > 30 * 24 * 60 * 60 * 1000) {
      writeLedger(readLedger().filter((other) => !samePlace(other, item)));
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => uploads.pump());
  window.setTimeout(() => sweepEarlyUploads().catch(() => {}), 30 * 1000);
}
