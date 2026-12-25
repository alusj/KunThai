import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  CarFront,
  Check,
  Heart,
  MapPin,
  Package,
  Play,
  ShoppingBag,
  Star,
  Store,
  Tag,
  Truck,
  UserPlus,
} from "lucide-react";

import { markWelcomeSeen } from "../../Backend/services/welcomeSlidesService";
import WelcomeLocateShop from "./WelcomeLocateShop";
import { LOCATE_MS, LOCATE_START_MS, useLocateSteps } from "./welcomeLocateSteps";
import { useI18n } from "../../i18n";
import {
  claimBootIntro,
  fitIntroGlobal,
  holdBootIntro,
  introMarkup,
  leaveBootIntro,
  letGoBootIntro,
  playBootIntro,
  removeBootIntro,
  setIntroStatusStrip,
} from "./welcomeIntroBoot";
import "./WelcomeIntro.css";
import "./WelcomeSlides.css";

// Welcome slides shown once per install before sign-in: Explore, UrMall and
// UrRide, each with a gently looping illustration. They advance every few
// seconds (the bars along the top fill as each one runs), can be swiped, and
// Skip / Get started lead to the sign-in screen: this screen moves off to the
// side while sign-in comes in from the other (onLeave, then onDone).
// The KunThai opening comes first: the logo zooms in, the greeting and lines
// arrive one after another, it holds, then zooms out as the slides settle in.
// Slide movement uses CSS transitions only (WebKit backdates keyframes, so a
// keyframed slide jumps on iOS); keyframes are kept to the looping art.

const SLIDES = ["explore", "urmall", "urride"];
const AUTO_ADVANCE_MS = 4000;
// UrMall stays up longer: after its shop art, the Locate me scene plays
// (WelcomeLocateShop.jsx), then it moves on.
const SLIDE_MS = { urmall: LOCATE_START_MS + LOCATE_MS };
const slideMs = (sector) => SLIDE_MS[sector] || AUTO_ADVANCE_MS;
// Same as the sign-in screens moving (AuthDoor.css --door-nav-ms).
const LEAVE_MS = 380;
// From the opening starting to play to zooming out: everything has settled
// by about 7.2 s (the last "Get assisted with AI" letter lands at 5.7 s +
// 0.5 s, then the "anywhere in the world" line rises in from 6.3 s to
// 7.2 s), then it stays still for 3 s before the slides come in.
const INTRO_HOLD_MS = 10200;
const INTRO_HOLD_REDUCED_MS = 5000;
// Longest wait for the phone to say its launch screen has left.
const INTRO_SHOWN_WAIT_MS = 10000;
const INTRO_LEAVE_MS = 700;

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
}

// One illustration element: `layer` glides in when the slide becomes active
// (transition), `float` loops inside it (keyframes), so the two never fight.
function Layer({ className = "", delay = 0, from = "0px, 14px", children }) {
  return (
    <div className={`kt-w-layer ${className}`} style={{ "--kt-w-delay": `${delay}ms`, "--kt-w-from": from }}>
      {children}
    </div>
  );
}

function ExploreArt() {
  return (
    <div className="kt-w-stage" aria-hidden="true">
      <div className="kt-w-halo"><span /><span /></div>
      <Layer className="kt-w-main" delay={0} from="0px, 18px">
        <div className="kt-w-float kt-w-float--slow">
          <div className="kt-w-card kt-w-post">
            <div className="kt-w-post__head">
              <span className="kt-w-avatar kt-w-avatar--sky" />
              <span className="kt-w-lines"><i /><i /></span>
            </div>
            <div className="kt-w-post__media">
              <span className="kt-w-post__sun" />
              <span className="kt-w-post__hill kt-w-post__hill--back" />
              <span className="kt-w-post__hill" />
            </div>
            <div className="kt-w-post__foot">
              <span className="kt-w-like">
                <Heart className="kt-w-like__icon" fill="currentColor" strokeWidth={0} />
                <span className="kt-w-rise kt-w-rise--a"><Heart fill="currentColor" strokeWidth={0} /></span>
                <span className="kt-w-rise kt-w-rise--b"><Heart fill="currentColor" strokeWidth={0} /></span>
              </span>
              <span className="kt-w-lines kt-w-lines--short"><i /></span>
            </div>
          </div>
        </div>
      </Layer>
      <Layer className="kt-w-chip-pos kt-w-pos-swip" delay={140} from="18px, 0px">
        <div className="kt-w-float kt-w-float--b">
          <div className="kt-w-swip">
            <span className="kt-w-swip__play"><Play fill="currentColor" strokeWidth={0} /></span>
            <span className="kt-w-swip__bar"><i /></span>
          </div>
        </div>
      </Layer>
      <Layer className="kt-w-chip-pos kt-w-pos-connect" delay={260} from="-18px, 0px">
        <div className="kt-w-float kt-w-float--c">
          <div className="kt-w-chip">
            <span className="kt-w-faces">
              <span className="kt-w-avatar kt-w-avatar--sm kt-w-avatar--rose" />
              <span className="kt-w-avatar kt-w-avatar--sm kt-w-avatar--amber" />
              <span className="kt-w-avatar kt-w-avatar--sm kt-w-avatar--violet" />
            </span>
            <span className="kt-w-chip__icon kt-w-tone-sky">
              <span className="kt-w-ping" />
              <UserPlus />
            </span>
          </div>
        </div>
      </Layer>
    </div>
  );
}

// `playing`: the slide is on screen, moving on by itself (not reduced
// motion), so the Locate me scene follows the shop art.
function UrMallArt({ playing = false }) {
  const step = useLocateSteps(playing);
  return (
    <div className="kt-w-stage" aria-hidden="true">
      <div className="kt-w-halo"><span /><span /></div>
      <div className={`kt-w-shopscene${step >= 1 ? " is-away" : ""}`}>
      <Layer className="kt-w-main" delay={0} from="0px, 18px">
        <div className="kt-w-float kt-w-float--slow">
          <div className="kt-w-card kt-w-shop">
            <div className="kt-w-shop__awning" />
            <div className="kt-w-shop__sign"><Store /></div>
            <div className="kt-w-shop__grid">
              <span className="kt-w-tile kt-w-tile--a" />
              <span className="kt-w-tile kt-w-tile--b" />
              <span className="kt-w-tile kt-w-tile--c" />
              <span className="kt-w-tile kt-w-tile--d" />
            </div>
          </div>
        </div>
      </Layer>
      <Layer className="kt-w-chip-pos kt-w-pos-bag" delay={140} from="-18px, 0px">
        <div className="kt-w-float kt-w-float--b">
          <div className="kt-w-bubble kt-w-tone-orange"><ShoppingBag /></div>
        </div>
      </Layer>
      <Layer className="kt-w-chip-pos kt-w-pos-tag" delay={220} from="18px, 0px">
        <div className="kt-w-swing">
          <div className="kt-w-bubble kt-w-bubble--sm kt-w-tone-rose"><Tag /></div>
        </div>
      </Layer>
      <Layer className="kt-w-chip-pos kt-w-pos-order" delay={300} from="18px, 0px">
        <div className="kt-w-float kt-w-float--c">
          <div className="kt-w-chip">
            <span className="kt-w-chip__icon kt-w-tone-orange"><Package /></span>
            <span className="kt-w-lines"><i /><i /></span>
            <span className="kt-w-check"><Check strokeWidth={3} /></span>
          </div>
        </div>
      </Layer>
      </div>
      {playing ? <WelcomeLocateShop step={step} /> : null}
    </div>
  );
}

function UrRideArt() {
  return (
    <div className="kt-w-stage" aria-hidden="true">
      <div className="kt-w-halo"><span /><span /></div>
      <Layer className="kt-w-main" delay={0} from="0px, 18px">
        <div className="kt-w-float kt-w-float--slow">
          <div className="kt-w-card kt-w-map">
            <span className="kt-w-map__block kt-w-map__block--a" />
            <span className="kt-w-map__block kt-w-map__block--b" />
            <span className="kt-w-map__block kt-w-map__block--c" />
            <div className="kt-w-road"><span className="kt-w-road__dash" /></div>
            <span className="kt-w-pin">
              <span className="kt-w-pin__shadow" />
              <span className="kt-w-pin__icon"><MapPin fill="currentColor" stroke="#fff" strokeWidth={1.8} /></span>
            </span>
            <span className="kt-w-car"><CarFront /></span>
          </div>
        </div>
      </Layer>
      <Layer className="kt-w-chip-pos kt-w-pos-truck" delay={140} from="-18px, 0px">
        <div className="kt-w-float kt-w-float--b">
          <div className="kt-w-bubble kt-w-tone-emerald"><Truck /></div>
        </div>
      </Layer>
      <Layer className="kt-w-chip-pos kt-w-pos-operator" delay={280} from="18px, 0px">
        <div className="kt-w-float kt-w-float--c">
          <div className="kt-w-chip">
            <span className="kt-w-operator">
              <span className="kt-w-avatar kt-w-avatar--sm kt-w-avatar--emerald" />
              <BadgeCheck className="kt-w-operator__badge" />
            </span>
            <span className="kt-w-stars">
              <Star fill="currentColor" strokeWidth={0} />
              <Star fill="currentColor" strokeWidth={0} />
              <Star fill="currentColor" strokeWidth={0} />
              <Star fill="currentColor" strokeWidth={0} />
              <Star fill="currentColor" strokeWidth={0} />
            </span>
          </div>
        </div>
      </Layer>
    </div>
  );
}

const ART = { explore: ExploreArt, urmall: UrMallArt, urride: UrRideArt };

// Takes over the opening the start page already drew (welcomeIntroBoot.js),
// mid-animation, or draws its own. "start" is the first paint, "in" plays
// the opening, "out" zooms it away; every step is a CSS transition.
function WelcomeIntro({ reducedMotion, onLeave, onGone }) {
  const { t, locale } = useI18n();
  const [boot] = useState(() => (typeof window === "undefined" ? null : claimBootIntro(window, locale)));
  const [phase, setPhase] = useState("start");
  const aiLine = t("welcomeSlides.introAi");
  const welcomeLine = t("welcomeSlides.introWelcome");
  const globalLine = t("welcomeSlides.introGlobal");
  const markup = useMemo(
    () => (boot ? "" : introMarkup({ locale, welcomeLine, aiLine, globalLine })),
    [aiLine, boot, globalLine, locale, welcomeLine],
  );
  const leftRef = useRef(false);
  const introRef = useRef(null);

  // "Goes with you anywhere in the world" is measured once drawn, so it stays
  // on one line (welcomeIntroBoot.js does the same for the start page's copy).
  useLayoutEffect(() => {
    if (introRef.current) fitIntroGlobal(introRef.current);
  }, [markup]);

  const leave = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    setPhase("out");
    if (boot) leaveBootIntro(boot);
    onLeave();
    setIntroStatusStrip(window, false);
    window.setTimeout(() => {
      if (boot) removeBootIntro(window, boot);
      onGone();
    }, reducedMotion ? 0 : INTRO_LEAVE_MS);
  }, [boot, onGone, onLeave, reducedMotion]);

  // The hold counts from when the opening starts to play: on a slow phone
  // start the start page draws it under the launch screen, where it waits.
  useEffect(() => {
    const hold = reducedMotion ? INTRO_HOLD_REDUCED_MS : INTRO_HOLD_MS;
    let timer = 0;
    let frame = 0;
    let live = true;
    if (!boot) {
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => setPhase((current) => (current === "start" ? "in" : current)));
      });
      timer = window.setTimeout(leave, hold);
    } else {
      // The phone's launch screen times out on its own, so this never waits forever.
      const waitAtMost = new Promise((resolve) => { timer = window.setTimeout(resolve, INTRO_SHOWN_WAIT_MS); });
      Promise.race([boot.shown, waitAtMost]).then(() => {
        if (!live) return;
        window.clearTimeout(timer);
        playBootIntro(window, boot);
        const elapsed = window.performance.now() - boot.startedAt;
        timer = window.setTimeout(leave, Math.max(0, hold - elapsed));
      });
    }
    return () => {
      live = false;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [boot, leave, reducedMotion]);

  // The iPhone's status bar strip matches the opening while it is up (the
  // start page's copy already set it).
  useEffect(() => {
    setIntroStatusStrip(window, true);
    return () => setIntroStatusStrip(window, false);
  }, []);

  // The welcome screen closing early (a sign-in) takes the start page's copy
  // with it.
  useEffect(() => {
    if (!boot) return undefined;
    holdBootIntro(boot);
    return () => letGoBootIntro(window, boot);
  }, [boot]);

  if (boot) return null;
  return (
    <div
      ref={introRef}
      className={`kt-intro is-${phase}`}
      lang={locale}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

export default function WelcomeSlides({ onLeave, onDone }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const [dragging, setDragging] = useState(false);
  // Bumped by a swipe that lands on the same slide, so the timer restarts.
  const [timerKey, setTimerKey] = useState(0);
  const [pageHidden, setPageHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  const [leaving, setLeaving] = useState(false);
  const [reducedMotion] = useState(prefersReducedMotion);
  // "on": the logo covers the slides; "leaving": it zooms away as they settle in.
  const [intro, setIntro] = useState("on");
  const introDone = intro === "off";
  const introLeave = useCallback(() => setIntro("leaving"), []);
  const introGone = useCallback(() => setIntro("off"), []);
  const viewportRef = useRef(null);
  const trackRef = useRef(null);
  const dragRef = useRef(null);
  const last = SLIDES.length - 1;

  const placeTrack = useCallback((offsetPx, animate) => {
    const track = trackRef.current;
    if (!track) return;
    track.style.transition = animate ? "" : "none";
    track.style.transform = `translate3d(calc(${-index * 100}% + ${offsetPx}px), 0, 0)`;
  }, [index]);

  useLayoutEffect(() => {
    placeTrack(0, true);
  }, [placeTrack]);

  useEffect(() => {
    const onVisibility = () => setPageHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Advance every few seconds, stopping on the last slide. Reduced motion
  // keeps the slides still until the user moves them.
  useEffect(() => {
    if (reducedMotion || dragging || pageHidden || leaving || !introDone || index >= last) return undefined;
    const timer = window.setTimeout(() => setIndex((current) => Math.min(current + 1, last)), slideMs(SLIDES[index]));
    return () => window.clearTimeout(timer);
  }, [dragging, index, introDone, last, leaving, pageHidden, reducedMotion, timerKey]);

  const finish = useCallback(() => {
    if (leaving) return;
    markWelcomeSeen(typeof window !== "undefined" ? window.localStorage : null);
    setLeaving(true);
    onLeave?.();
    window.setTimeout(() => onDone?.(), reducedMotion ? 0 : LEAVE_MS);
  }, [leaving, onDone, onLeave, reducedMotion]);

  const goTo = useCallback((next) => {
    setIndex(Math.max(0, Math.min(last, next)));
    setTimerKey((key) => key + 1);
  }, [last]);

  function handlePointerDown(event) {
    if (leaving || !introDone || (event.pointerType === "mouse" && event.button !== 0)) return;
    dragRef.current = {
      id: event.pointerId,
      x0: event.clientX,
      y0: event.clientY,
      t0: performance.now(),
      dx: 0,
      axis: "",
      width: viewportRef.current?.clientWidth || window.innerWidth,
    };
  }

  function handlePointerMove(event) {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x0;
    const dy = event.clientY - drag.y0;
    if (!drag.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      drag.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      if (drag.axis === "x") {
        viewportRef.current?.setPointerCapture?.(event.pointerId);
        setDragging(true);
      }
    }
    if (drag.axis !== "x") return;
    // Past the first or last slide the page resists, like a native pager.
    const atEdge = (index === 0 && dx > 0) || (index === last && dx < 0);
    drag.dx = atEdge ? dx * 0.3 : dx;
    placeTrack(drag.dx, false);
  }

  function handlePointerEnd(event) {
    const drag = dragRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    dragRef.current = null;
    if (drag.axis !== "x") return;
    setDragging(false);
    const elapsed = Math.max(1, performance.now() - drag.t0);
    const velocity = drag.dx / elapsed;
    let next = index;
    if (event.type !== "pointercancel" && (Math.abs(drag.dx) > drag.width * 0.18 || Math.abs(velocity) > 0.35)) {
      next = drag.dx < 0 ? index + 1 : index - 1;
    }
    next = Math.max(0, Math.min(last, next));
    if (next === index) placeTrack(0, true);
    goTo(next);
  }

  function handleKeyDown(event) {
    if (event.key === "ArrowRight") goTo(index + 1);
    else if (event.key === "ArrowLeft") goTo(index - 1);
  }

  const onLast = index === last;
  // The bar of the slide on screen fills while its timer runs.
  const running = !reducedMotion && !dragging && !pageHidden && !leaving && introDone && index < last;

  return (
    <div
      className={`kt-welcome${leaving ? " is-leaving" : ""}${intro === "on" ? " is-intro" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-roledescription="carousel"
      aria-label="KunThai"
      onKeyDown={handleKeyDown}
    >
      <div className="kt-welcome__wash" aria-hidden="true">
        {SLIDES.map((sector, slideIndex) => (
          <span key={sector} className={`kt-welcome__wash-${sector}${slideIndex === index ? " is-active" : ""}`} />
        ))}
      </div>

      <div className="kt-welcome__top">
        <div className="kt-welcome__progress">
          {SLIDES.map((sector, slideIndex) => {
            const current = slideIndex === index;
            const filled = slideIndex < index || (current && (onLast || reducedMotion));
            return (
              <button
                key={sector}
                type="button"
                className={`kt-welcome__seg${filled ? " is-filled" : ""}`}
                aria-label={t("welcomeSlides.slideLabel", { n: slideIndex + 1, total: SLIDES.length })}
                aria-current={current ? "true" : undefined}
                onClick={() => goTo(slideIndex)}
              >
                <span className="kt-welcome__seg-track">
                  <i
                    key={current && running ? `run-${index}-${timerKey}` : "still"}
                    className={current && running ? "is-running" : undefined}
                    style={current && running ? { animationDuration: `${slideMs(sector)}ms` } : undefined}
                  />
                </span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className={`kt-welcome__skip${onLast ? " is-hidden" : ""}`}
          onClick={finish}
          tabIndex={onLast ? -1 : 0}
          aria-hidden={onLast ? "true" : undefined}
        >
          {t("welcomeSlides.skip")}
        </button>
      </div>

      <div
        ref={viewportRef}
        className="kt-welcome__viewport"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        <div ref={trackRef} className={`kt-welcome__track${dragging ? " is-dragging" : ""}`}>
          {SLIDES.map((sector, slideIndex) => {
            const Art = ART[sector];
            // The first slide's art glides in only once the logo leaves.
            const active = slideIndex === index && intro !== "on";
            return (
              <section
                key={sector}
                className={`kt-welcome__slide kt-w-${sector}${active ? " is-active" : ""}`}
                aria-roledescription="slide"
                aria-label={t("welcomeSlides.slideLabel", { n: slideIndex + 1, total: SLIDES.length })}
                aria-hidden={active ? undefined : "true"}
              >
                <div className="kt-welcome__art">
                  <Art playing={active && !reducedMotion && !pageHidden && !leaving} />
                </div>
                <div className="kt-welcome__copy">
                  <h2 className="kt-welcome__title">{t(`welcomeSlides.${sector}Title`)}</h2>
                  <p className="kt-welcome__tagline">{t(`welcomeSlides.${sector}Tagline`)}</p>
                  <p className="kt-welcome__body">{t(`welcomeSlides.${sector}Body`)}</p>
                  {sector === "urmall" ? (
                    <p className="kt-welcome__body kt-welcome__body--more">{t("welcomeSlides.urmallBusiness")}</p>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <div className="kt-welcome__bottom">
        <button
          type="button"
          className="kt-welcome__cta"
          onClick={onLast ? finish : () => goTo(index + 1)}
        >
          <span className={`kt-welcome__cta-label${onLast ? "" : " is-active"}`} aria-hidden={onLast ? "true" : undefined}>
            {t("welcomeSlides.next")}
          </span>
          <span className={`kt-welcome__cta-label${onLast ? " is-active" : ""}`} aria-hidden={onLast ? undefined : "true"}>
            {t("welcomeSlides.getStarted")}
          </span>
        </button>
      </div>

      {intro !== "off" ? (
        <WelcomeIntro reducedMotion={reducedMotion} onLeave={introLeave} onGone={introGone} />
      ) : null}
    </div>
  );
}
