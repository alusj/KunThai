import { useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { launchScreenStillLoading, waitForLaunchContent } from "../../Backend/services/launchContentWait";
import { captureMainScreen } from "./mainScreenSnapshot";
import { MAIN_SLIDE_SETTLE_MS, mainSlideCommits, mainSlideFade, mainSlideOffsets, mainSlideTarget } from "./mainSlideModel";

// The preview stays over the new screen until that shows its content, but
// never longer than this, and never once the person touches the screen.
const COVER_MAX_MS = 900;
const COVER_FADE_MS = 140;

function clearPanel(node) {
  if (!node) return;
  node.style.transition = "";
  node.style.transform = "";
  node.style.opacity = "";
  node.style.willChange = "";
}

// Moves the main screens with the finger: the current one, and beside it the
// preview of its neighbour (MainSlidePreview). When the slide is let go past
// the middle the neighbour's preview takes the whole screen, the real screen
// is built under it, and the preview then lifts. As they travel, the screen
// leaving fades out and the one coming in fades in.
export function useMainScreenSlide({ contextKey = "", onChoose, onSwitch, page, panelRefs }) {
  const previewRef = useRef(null);
  const latestRef = useRef({});
  latestRef.current = { onChoose, onSwitch, page };

  const slide = useMemo(() => {
    const copies = new Map();
    // { from, target, sign, width, phase: "drag"|"back"|"settle"|"landing"|"cover", timer }
    let current = null;

    const panelOf = (name) => panelRefs.current[name];

    function finish() {
      const ended = current;
      current = null;
      if (!ended) return;
      window.clearTimeout(ended.timer);
      Object.values(panelRefs.current).forEach(clearPanel);
      const node = previewRef.current?.node;
      if (node) node.style.cssText = "";
      previewRef.current?.clear();
    }

    function place(deltaX, transition = "none") {
      const { current: offset, incoming } = mainSlideOffsets(current.sign, deltaX, current.width);
      const fade = mainSlideFade(offset, current.width);
      const panel = panelOf(current.from);
      const node = previewRef.current?.node;
      if (panel) {
        panel.style.transition = transition;
        panel.style.transform = `translate3d(${offset}px, 0, 0)`;
        panel.style.opacity = String(fade.current);
      }
      if (node) {
        node.style.visibility = "visible";
        node.style.transition = transition;
        node.style.transform = `translate3d(${incoming}px, 0, 0)`;
        node.style.opacity = String(fade.incoming);
      }
    }

    function settle(deltaX, phase, done) {
      const moving = current;
      moving.phase = phase;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      const duration = reduced ? 1 : MAIN_SLIDE_SETTLE_MS;
      place(deltaX, `transform ${duration}ms cubic-bezier(0.22, 0.8, 0.3, 1), opacity ${duration}ms cubic-bezier(0.22, 0.8, 0.3, 1)`);
      moving.timer = window.setTimeout(() => {
        if (current === moving) done();
      }, duration + 20);
    }

    const api = {
      // Letting go has decided it: a tab tapped now waits for the landing.
      settlingTo: () => (current?.phase === "settle" ? current.target : ""),
      begin(deltaX) {
        const from = latestRef.current.page;
        const target = mainSlideTarget(from, deltaX);
        if (current?.phase === "settle" || current?.phase === "landing") return false;
        finish();
        if (!target || !panelOf(from) || !previewRef.current?.node) return false;
        current = { from, target, sign: deltaX < 0 ? -1 : 1, width: window.innerWidth || 1, phase: "drag", timer: 0 };
        previewRef.current.show(target, copies.get(target));
        panelOf(from).style.willChange = "transform, opacity";
        place(deltaX);
        return true;
      },
      move(deltaX) {
        if (current?.phase === "drag") place(deltaX);
      },
      end(deltaX, velocity = 0) {
        if (current?.phase !== "drag") return;
        const { sign, target, width } = current;
        if (!mainSlideCommits(sign, deltaX, velocity, width)) {
          api.cancel();
          return;
        }
        latestRef.current.onChoose(target);
        settle(sign * width, "settle", () => {
          current.phase = "landing";
          latestRef.current.onSwitch(target);
        });
      },
      cancel() {
        if (current?.phase === "drag") settle(0, "back", finish);
      },
      // Drops whatever is moving at once (a tab tapped, a finger down on the
      // screen that has just landed).
      reset: finish,
      touched() {
        if (current?.phase === "cover") finish();
      },
      // Called as a main screen is left, while it still stands.
      remember(name, keep = true) {
        const copy = keep ? captureMainScreen(panelOf(name)) : null;
        if (copy) copies.set(name, copy);
        else copies.delete(name);
      },
      forget() {
        copies.clear();
      },
      landed(name) {
        copies.delete(name);
        if (!current || current.phase === "cover") return;
        if (current.phase !== "landing" || current.target !== name) {
          finish();
          return;
        }
        const covering = current;
        covering.phase = "cover";
        clearPanel(panelOf(covering.from));
        const lift = () => {
          if (current !== covering) return;
          const node = previewRef.current?.node;
          if (node) {
            node.style.transition = `opacity ${COVER_FADE_MS}ms linear`;
            node.style.opacity = "0";
          }
          covering.timer = window.setTimeout(() => {
            if (current === covering) finish();
          }, COVER_FADE_MS + 20);
        };
        waitForLaunchContent({
          isLoading: () => {
            const panel = panelOf(name);
            if (current !== covering || !panel) return false;
            return launchScreenStillLoading({
              images: panel.querySelectorAll("img"),
              querySelectorAll: (selector) => panel.querySelectorAll(selector),
            }, window);
          },
          intervalMs: 50,
          latestAt: Infinity,
          maxWaitMs: COVER_MAX_MS,
        }).then(lift);
      },
    };
    return api;
  }, [panelRefs]);

  useLayoutEffect(() => {
    slide.landed(page);
  }, [page, slide]);

  // Another account, or the app opened again after a long time away: the
  // copies show someone else's screens, or old ones.
  useEffect(() => {
    slide.forget();
  }, [contextKey, slide]);

  useEffect(() => () => slide.reset(), [slide]);

  return { previewRef, slide };
}
