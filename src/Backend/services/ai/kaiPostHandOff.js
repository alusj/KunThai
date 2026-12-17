import { getAiSurface } from "./aiSurfaceService";

// KAI — handing a post KAI wrote to Explore's real composer.
//
// Explore opens on UrFeed and its composer (FeedComposer) opens full screen,
// filled in with the caption, title, topic and the person's own photo or
// video. Nothing is posted here: the person checks it and taps Post there,
// where the caution card still shows.

export const KAI_POST_EVENT = "kunthai-kai-post";
const RETRY_MS = 350;
const MAX_TRIES = 16;

export function openKaiPostComposer(post) {
  if (typeof window === "undefined" || !post?.body) return;

  let tabOpened = false;
  const openFeed = () => {
    const detail = { tab: "UrFeed", closeMenus: true };
    window.dispatchEvent(new CustomEvent("explore-open-tab", { detail }));
    tabOpened = detail.handled === true;
  };
  const send = () => {
    const detail = { post };
    window.dispatchEvent(new CustomEvent(KAI_POST_EVENT, { detail }));
    return detail.handled === true;
  };

  if (getAiSurface().surface !== "explore") {
    window.dispatchEvent(new CustomEvent("kuntai-return-main-page", { detail: { page: "explore" } }));
  }
  openFeed();
  if (send()) return;

  // Explore and UrFeed mount lazily: keep asking until the composer answers.
  let tries = 0;
  const timer = window.setInterval(() => {
    tries += 1;
    if (!tabOpened) openFeed();
    if (send() || tries >= MAX_TRIES) window.clearInterval(timer);
  }, RETRY_MS);
}
