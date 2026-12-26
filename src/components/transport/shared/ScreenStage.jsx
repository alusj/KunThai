import { Component, createRef } from "react";

import { launchScreenStillLoading, waitForLaunchContent } from "../../../Backend/services/launchContentWait";
import { fingerPulls, swipedAway } from "../../Marketplace/useBuyerScreenBehind";
import { captureMainScreen, mountMainSnapshot } from "../../shared/mainScreenSnapshot";
import { NAV_TRANSITION_MS, navMotionClass } from "../../shared/navigationMotion";

// UrRide draws one screen at a time (several whole screens alive at once get
// the app closed by iOS), so there was nothing behind a screen that slid away:
// an empty screen, until the one before was built again. Each screen now
// leaves a still copy of itself behind, as UrMall does for its seller's
// dashboard. A screen that is left uncovers the copy of the one before it; the
// real one is then built under that copy, at the same place, and the copy
// lifts.
const COVER_MAX_MS = 900;
const COVER_FADE_MS = 140;
// A back swipe starts this near the left edge (useBackSwipe.js).
const EDGE_PX = 190;
// A swipe that was let go leaves the copy a moment, while the screen settles.
const SWIPE_REST_MS = 700;
// More screens in a row than this, and one in the middle comes back without a
// copy; the home always has one.
const TRAIL_MAX = 5;

const ENTRANCE = { forward: navMotionClass.push, backward: navMotionClass.backIn };

function entranceOf({ entrance, home }) {
  // The home is where everything starts: it only ever comes back.
  if (home && entrance === "forward") return "";
  return ENTRANCE[entrance] || "";
}

/**
 * `screenKey` names the screen in `children`, `behindKey` the one Back leads
 * to, `entrance` how a new screen comes in ("forward", "backward" or "").
 * `leave(change)` slides the screen away and then makes the change.
 */
export default class ScreenStage extends Component {
  state = { screenKey: null, entrance: "", leaving: false };

  static getDerivedStateFromProps(props, state) {
    if (props.screenKey === state.screenKey) return null;
    // Chosen once, as the screen comes in: a class that changed later would
    // play the entrance again.
    return { screenKey: props.screenKey, entrance: entranceOf(props), leaving: false };
  }

  screen = createRef();
  copy = createRef();
  host = createRef();

  // The screens under the current one, the home first: { key, snapshot, scrollY }.
  trail = [];
  mounted = null;
  timer = 0;
  leaveTimer = 0;
  finishing = false;
  covering = null;
  pull = null;
  pulling = false;

  componentDidMount() {
    window.addEventListener("pointerdown", this.used, { capture: true, passive: true });
  }

  getSnapshotBeforeUpdate(previous) {
    if (previous.screenKey === this.props.screenKey) return null;
    // Still the old screen on the page: the moment to copy it.
    if (this.trail.some((entry) => entry.key === this.props.screenKey)) return { back: true };
    return {
      left: {
        key: previous.screenKey,
        scrollY: window.scrollY || 0,
        snapshot: captureMainScreen(this.screen.current, { always: true }),
      },
    };
  }

  componentDidUpdate(previous, previousState, change) {
    if (!change) {
      // Told to leave, yet still here.
      if (this.finishing) this.rest();
      return;
    }
    const left = this.finishing;
    this.stopLeaving();
    this.uncover();
    if (change.left) {
      const [home, ...others] = [...this.trail, change.left];
      this.trail = [home, ...others.slice(1 - TRAIL_MAX)];
      // A screen starts at its top, however far down the one before was.
      window.scrollTo(0, 0);
      this.mount(change.left);
      this.show("behind");
      // Ready for the way back, so nothing has to be put up at the tap.
      this.later(() => {
        this.hide();
        this.mountBehind();
      }, NAV_TRANSITION_MS + 60);
      return;
    }
    const index = this.trail.findIndex((entry) => entry.key === this.props.screenKey);
    const entry = this.trail[index];
    this.trail = this.trail.slice(0, index);
    window.scrollTo(0, entry.scrollY);
    if (left && entry.snapshot) this.cover(entry);
    else this.rest();
  }

  componentWillUnmount() {
    window.removeEventListener("pointerdown", this.used, { capture: true });
    window.clearTimeout(this.timer);
    window.clearTimeout(this.leaveTimer);
    this.covering = null;
    this.trail = [];
  }

  // --- The copy ------------------------------------------------------------

  mount(entry) {
    if (this.mounted === entry) return;
    this.mounted = entry?.snapshot ? entry : null;
    if (this.mounted) mountMainSnapshot(this.host.current, entry.snapshot);
    else this.host.current?.replaceChildren();
  }

  // The copy of the screen Back leads to, if there is one.
  mountBehind() {
    this.mount(this.trail.find((entry) => entry.key === this.props.behindKey));
    return Boolean(this.mounted);
  }

  show = (level) => {
    const node = this.copy.current;
    if (!node) return;
    node.style.transition = "none";
    node.style.opacity = "1";
    node.style.zIndex = level === "cover" ? "45" : "0";
    node.style.visibility = "visible";
  };

  hide = () => {
    if (this.copy.current) this.copy.current.style.visibility = "hidden";
  };

  later(callback, ms) {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(callback, ms);
  }

  uncover() {
    window.clearTimeout(this.timer);
    this.covering = null;
    if (this.copy.current) this.copy.current.style.cssText = "";
  }

  rest = () => {
    this.stopLeaving();
    this.uncover();
    this.mountBehind();
  };

  cover(entry) {
    this.mount(entry);
    this.show("cover");
    const cover = {};
    this.covering = cover;
    waitForLaunchContent({
      isLoading: () => {
        const screen = this.screen.current;
        if (this.covering !== cover || !screen) return false;
        return launchScreenStillLoading({
          images: screen.querySelectorAll("img"),
          querySelectorAll: (selector) => screen.querySelectorAll(selector),
        }, window);
      },
      intervalMs: 50,
      latestAt: Infinity,
      maxWaitMs: COVER_MAX_MS,
    }).then(() => {
      if (this.covering !== cover) return;
      // Rows that arrived meanwhile made the page tall enough again.
      if (Math.abs((window.scrollY || 0) - entry.scrollY) > 1) window.scrollTo(0, entry.scrollY);
      const node = this.copy.current;
      if (node) {
        node.style.transition = `opacity ${COVER_FADE_MS}ms linear`;
        node.style.opacity = "0";
      }
      this.later(this.rest, COVER_FADE_MS + 20);
    });
  }

  // The real screen is in use: nothing may stand over it.
  used = () => {
    if (this.covering) this.rest();
  };

  // --- Leaving -------------------------------------------------------------

  leave(change) {
    // A double tap on the arrow counts once.
    if (this.leaveTimer) return;
    const finish = () => {
      this.leaveTimer = 0;
      this.finishing = true;
      this.setState({ leaving: false });
      change();
    };
    window.clearTimeout(this.timer);
    this.covering = null;
    // Nothing to uncover: the screen stays until the next one is there.
    if (!this.mountBehind()) {
      finish();
      return;
    }
    this.show("behind");
    // A finger already pulled it off the screen: nothing left to slide.
    if (swipedAway(this.screen.current?.querySelector("[data-swipe-follow]")?.parentElement)) {
      finish();
      return;
    }
    this.setState({ leaving: true });
    this.leaveTimer = window.setTimeout(finish, NAV_TRANSITION_MS);
  }

  // Something else opened meanwhile: the screen no longer leaves.
  stay() {
    if (!this.leaveTimer) return;
    this.rest();
    this.setState({ leaving: false });
  }

  stopLeaving() {
    window.clearTimeout(this.leaveTimer);
    this.leaveTimer = 0;
    this.finishing = false;
  }

  // Nothing may come into view on a touch alone: the iPhone takes that for a
  // menu opening under the finger and drops the tap, so the back arrow and
  // every button near the left edge would do nothing.
  touched = (event) => {
    const touch = event.touches?.[0];
    this.pull = touch && event.touches.length === 1 && touch.clientX <= EDGE_PX && event.currentTarget.contains(event.target)
      ? { x: touch.clientX, y: touch.clientY }
      : null;
  };

  // The finger is pulling the screen aside.
  pulled = (event) => {
    const touch = event.touches?.[0];
    if (!this.pull || !touch || this.leaveTimer || this.covering) return;
    if (!fingerPulls(this.pull, touch)) return;
    this.pull = null;
    if (!this.mountBehind()) return;
    this.pulling = true;
    window.clearTimeout(this.timer);
    this.show("behind");
  };

  released = () => {
    this.pull = null;
    if (!this.pulling) return;
    this.pulling = false;
    if (!this.leaveTimer) this.later(this.hide, SWIPE_REST_MS);
  };

  render() {
    const { children, home, screenKey } = this.props;
    const { entrance, leaving } = this.state;
    return (
      <>
        <div key="screen-behind" ref={this.copy} className="kt-buyer-screen-behind" aria-hidden="true" inert="true">
          <div ref={this.host} className="kt-main-slide-copy" />
        </div>
        <div
          key={screenKey}
          ref={this.screen}
          onTouchStart={home ? undefined : this.touched}
          onTouchMove={home ? undefined : this.pulled}
          onTouchEnd={home ? undefined : this.released}
          onTouchCancel={home ? undefined : this.released}
          className={`${leaving ? navMotionClass.pop : entrance}${home ? "" : " relative z-[1]"}`}
        >
          {children}
        </div>
      </>
    );
  }
}
