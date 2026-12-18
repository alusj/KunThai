import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, LoaderCircle } from "lucide-react";

import { useI18n, t } from "../../../i18n";
import {
  dismissListingUpload,
  listingUploadPercent,
  readListingUpload,
  subscribeListingUpload,
} from "../../../Backend/services/marketplace/listingUploadActivity";
import ListingUploadProgressCard from "./ListingUploadProgressCard";

// The small progress pill left on screen after "Hide progress" on an UrMall
// adding card. It stays on every screen until the listing has been added
// (or could not be). A tap opens the full progress card; another closes it.
export default function ListingUploadPill() {
  useI18n();
  const [upload, setUpload] = useState(() => readListingUpload());
  const [expanded, setExpanded] = useState(false);

  useEffect(() => subscribeListingUpload(setUpload), []);
  useEffect(() => {
    if (!upload?.hidden || upload.status !== "running") setExpanded(false);
  }, [upload?.hidden, upload?.status]);

  if (!upload?.hidden || typeof document === "undefined") return null;

  const running = upload.status === "running";
  const failed = upload.status === "failed";
  const percent = listingUploadPercent(upload.stage);
  const tone = failed ? "border-rose-200 bg-rose-600 text-white" : running ? "border-emerald-200 bg-white text-gray-950" : "border-emerald-600 bg-emerald-600 text-white";

  return createPortal(
    <div
      className="pointer-events-none fixed right-3 z-[1190] flex max-w-[calc(100vw-1.5rem)] flex-col items-end gap-2"
      style={{ bottom: "calc(max(0.75rem, var(--kt-safe-area-bottom, 0px)) + 5.25rem)" }}
    >
      {running && expanded ? (
        <div className="pointer-events-auto w-72 max-w-full">
          <ListingUploadProgressCard stage={upload.stage} title={upload.title} />
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => (running ? setExpanded((open) => !open) : dismissListingUpload())}
        className={`kt-pressable pointer-events-auto inline-flex h-11 max-w-full items-center gap-2 rounded-full border px-3.5 text-xs font-black shadow-xl ${tone}`}
        role="status"
        aria-live="polite"
        aria-label={running ? `${upload.title || t("listingUpload.stillAdding")} ${percent}%` : undefined}
      >
        {failed ? <AlertTriangle size={16} className="flex-none" /> : running ? <LoaderCircle size={16} className="flex-none animate-spin text-emerald-600" /> : <Check size={16} className="flex-none" />}
        <span className="min-w-0 truncate">
          {failed ? upload.message || t("listingUpload.failed") : running ? upload.title || t("listingUpload.stillAdding") : t("listingUpload.added")}
        </span>
        {running ? <span className="flex-none tabular-nums text-emerald-700">{percent}%</span> : null}
      </button>
    </div>,
    document.body,
  );
}
