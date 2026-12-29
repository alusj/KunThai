import { useCallback, useEffect, useState } from "react";

import MessageActionMenu from "./MessageActionMenu";
import { ReportSheet } from "./MessageActionParts";
import { prepareImageForActions, runImageAction, submitReport } from "./messageActionDom.js";
import { useMessageLongPress } from "./useMessageLongPress";
import { haptics } from "../../../Backend/services/feedbackService";
import { parsePublicMediaUrl } from "../../../Backend/lib/publicMediaUrl.js";

const PUBLIC_STORAGE = "/storage/v1/object/public/";

// Long-press on a photo shown full screen: Save image, Copy image and (for a
// public photo) Report, in the same card as chat messages, opening where the
// finger is, or from a "⋯" button (openFromButton). Returns { handlers,
// openFromButton, layer }: spread or combine the handlers on the photo, put
// openFromButton on the button, and render the layer once.
// photo: { url, reportedUserId, context }.
// allowSave false (a post whose owner turned downloads off) leaves out Save
// image and Copy image; Report stays.
// onHold runs the moment a hold opens the card: a viewer stops moving the
// photo under the finger then (useImageViewerGestures' releaseGesture). Give
// cancelHold to the viewer's onDragStart, so dragging the photo is never also
// a hold.
export function usePhotoActions({ url, reportedUserId = null, context = "photo", allowSave = true, onHold } = {}) {
  const [menu, setMenu] = useState(null);
  const [reportOpen, setReportOpen] = useState(false);
  // Supabase or R2 address of a public photo (the report check in the
  // database accepts both once the R2 migration has run).
  const reportable = /^https:\/\//i.test(String(url || ""))
    && (String(url).includes(PUBLIC_STORAGE) || parsePublicMediaUrl(url)?.provider === "r2");
  const closeMenu = useCallback(() => setMenu(null), []);
  // Back (Android's button, a finger swipe) closes the card, not the photo
  // under it: the card has its own step (MessageActionMenu).

  // The photo closed or changed: its card and Report sheet go with it, so
  // they never come back the next time a photo opens.
  useEffect(() => {
    setMenu(null);
    setReportOpen(false);
  }, [url]);

  const keys = [...(allowSave ? ["saveImage", "copyImage"] : []), ...(reportable ? ["report"] : [])];

  // The card drops down under the button that was tapped.
  function openFromButton(event) {
    event?.stopPropagation?.();
    if (!url || !keys.length) return;
    haptics.light("messages");
    prepareImageForActions(url);
    const rect = event.currentTarget.getBoundingClientRect();
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    setMenu({
      anchor: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
      bounds: { top: 0, bottom: viewportHeight, left: 0, right: window.innerWidth },
      align: "end",
      keys,
    });
  }

  const press = useMessageLongPress((element, point) => {
    onHold?.();
    prepareImageForActions(url);
    const x = point?.x ?? window.innerWidth / 2;
    const y = point?.y ?? window.innerHeight / 2;
    const viewportHeight = window.visualViewport?.height || window.innerHeight;
    setMenu({
      anchor: { top: y, bottom: y, left: x, right: x },
      bounds: { top: 0, bottom: viewportHeight, left: 0, right: window.innerWidth },
      align: x > window.innerWidth / 2 ? "end" : "start",
      keys,
    });
  }, { disabled: !url || !keys.length });

  function select(key) {
    if (key === "report") setReportOpen(true);
    else runImageAction(key, url);
  }

  const layer = (
    <>
      <MessageActionMenu state={menu} onClose={closeMenu} onSelect={select} />
      <ReportSheet
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        onSubmit={async (answer) => {
          const target = { targetType: "image", targetId: String(url).split(/[?#]/)[0], reportedUserId, context };
          if (await submitReport(target, answer)) setReportOpen(false);
        }}
      />
    </>
  );
  return { handlers: press.handlers, cancelHold: press.cancel, openFromButton, layer, hasActions: keys.length > 0 };
}
