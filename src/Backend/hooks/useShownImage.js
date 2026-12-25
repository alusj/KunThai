import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { rememberShownImage, wasImageShown } from "../lib/imageMemory";
import { originalOfSmallCopy } from "../lib/smallImageCopyModel";

// For a photo hidden behind a placeholder until it has loaded. A photo this
// session has already shown, or one the phone still holds in memory, counts
// as loaded from its very first frame: screens are rebuilt on every move
// between Explore, UrMall and UrRide (App.jsx), and starting each rebuilt
// photo at "loading" hid photos the phone already had (the blank boxes seen
// on coming back to a screen).
//
// Returns { ref, loaded, shownBefore, settled, onLoad }: put ref and onLoad on the
// <img> whose src is `url` (or pass the component's own ref as `imageRef`).
// `shownBefore` stays as it was when this photo was first drawn here (draw
// it at once, without a fade). `settled`: its fade is over, so its tiny copy
// (photoPreviewModel.js) can go, or a see-through picture would show it.
const FADE_OVER_MS = 450;

export function useShownImage(url, imageRef = null) {
  const ownRef = useRef(null);
  const ref = imageRef || ownRef;
  const [loadedUrl, setLoadedUrl] = useState(() => (wasImageShown(url) ? url : ""));
  const shownBefore = useMemo(() => wasImageShown(url), [url]);

  // Already complete as it is put on the page (in memory): shown before the
  // first paint instead of one frame later.
  useLayoutEffect(() => {
    const image = ref.current;
    if (!url || loadedUrl === url || !image?.complete || !image.naturalWidth) return;
    rememberShownImage(url);
    setLoadedUrl(url);
  }, [url, loadedUrl, ref]);

  const onLoad = useCallback((event) => {
    // The address that actually loaded: a missing small copy is swapped for
    // its original in place (smallImageCopy.js) before the screen redraws.
    const loaded = event?.currentTarget?.getAttribute("src") || url;
    rememberShownImage(loaded);
    setLoadedUrl(loaded);
  }, [url]);

  // The original in place of a missing small copy is this photo too: the
  // address may be a parent's, which is not redrawn by the swap.
  const loaded = Boolean(url) && Boolean(loadedUrl) && (loadedUrl === url || loadedUrl === originalOfSmallCopy(url));
  const [settledUrl, setSettledUrl] = useState("");
  useEffect(() => {
    if (!loaded || shownBefore) return undefined;
    const timer = window.setTimeout(() => setSettledUrl(url), FADE_OVER_MS);
    return () => window.clearTimeout(timer);
  }, [loaded, shownBefore, url]);

  return { ref, loaded, shownBefore, settled: shownBefore || (loaded && settledUrl === url), onLoad };
}
