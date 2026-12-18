import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { GROW_MAX_LINES, growingFieldHeight, isAtEnd } from "./growingFieldSize.js";
import "./growingMessageField.css";

// The glide matches the UrFeed post card growing (360 ms, --kt-ease-standard).
const GROW_MS = 360;

// A computer keyboard: Enter sends and Shift+Enter starts a new line. A phone
// keyboard: Return starts a new line and the send button sends.
function sendsOnEnter() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return !window.matchMedia("(pointer: coarse)").matches;
}

function reducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/**
 * A message box that starts as one line and grows a line at a time as the
 * message gets longer, up to five lines, then scrolls inside. It glides to each
 * new height, and the conversation in `followRef` moves up with it when the
 * newest message was in view. Takes the same props as a <textarea>.
 */
const GrowingMessageField = forwardRef(function GrowingMessageField(
  { value, className = "", wrapperClassName = "", followRef = null, maxLines = GROW_MAX_LINES, onKeyDown, ...fieldProps },
  ref,
) {
  const fieldRef = useRef(null);
  const twinRef = useRef(null);
  const wrapRef = useRef(null);
  const heightRef = useRef(0);
  const followFrameRef = useRef(0);
  const [enterSends] = useState(sendsOnEnter);

  useImperativeHandle(ref, () => fieldRef.current, []);

  // Keeps the newest message in view while the box glides to its new height.
  const followGrowth = useCallback(() => {
    const list = followRef?.current;
    if (!list) return;
    window.cancelAnimationFrame(followFrameRef.current);
    const until = performance.now() + (reducedMotion() ? 0 : GROW_MS + 60);
    const step = () => {
      list.scrollTop = list.scrollHeight;
      if (performance.now() < until) followFrameRef.current = window.requestAnimationFrame(step);
    };
    step();
  }, [followRef]);

  const resize = useCallback(() => {
    const field = fieldRef.current;
    const twin = twinRef.current;
    if (!field || !twin) return;
    // The twin is never seen: it has the box's width and padding and no
    // height, so its scroll height is the height the text needs.
    twin.value = field.value;
    const style = window.getComputedStyle(field);
    const { height, scrolls } = growingFieldHeight({
      contentHeight: twin.scrollHeight,
      lineHeight: parseFloat(style.lineHeight),
      padding: parseFloat(style.paddingTop) + parseFloat(style.paddingBottom),
      border: parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth),
      minHeight: parseFloat(style.minHeight) || 0,
      maxLines,
    });
    field.style.overflowY = scrolls ? "auto" : "hidden";
    if (height === heightRef.current) return;
    const first = !heightRef.current;
    const list = followRef?.current;
    const keepNewest = Boolean(!first && list && isAtEnd(list));
    heightRef.current = height;
    field.style.height = `${height}px`;
    if (first) {
      // The first size is not animated; every change after it glides.
      void field.offsetHeight;
      field.dataset.ktGrowReady = "true";
    }
    if (keepNewest) followGrowth();
  }, [followGrowth, followRef, maxLines]);

  useLayoutEffect(() => {
    resize();
  }, [value, resize]);

  // A wider or narrower box (turning the phone, buttons appearing) rewraps.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === "undefined") return undefined;
    let width = wrap.clientWidth;
    const observer = new ResizeObserver(() => {
      if (Math.abs(wrap.clientWidth - width) < 1) return;
      width = wrap.clientWidth;
      resize();
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [resize]);

  useEffect(() => () => window.cancelAnimationFrame(followFrameRef.current), []);

  // The chat screen never scrolls (CSS overflow: clip). Where a WebView is too
  // old for clip, undo the browser scrolling it to keep the cursor in view.
  useEffect(() => {
    const screen = wrapRef.current?.closest(".kt-conversation-screen");
    if (!screen) return undefined;
    const unscroll = () => {
      if (screen.scrollTop || screen.scrollLeft) screen.scrollTo(0, 0);
    };
    screen.addEventListener("scroll", unscroll, { passive: true });
    return () => screen.removeEventListener("scroll", unscroll);
  }, []);

  function handleKeyDown(event) {
    onKeyDown?.(event);
    if (event.defaultPrevented || !enterSends) return;
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    if (event.nativeEvent?.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  return (
    <div ref={wrapRef} className={`kt-grow-field-wrap relative flex min-w-0 flex-1 ${wrapperClassName}`}>
      <textarea
        {...fieldProps}
        ref={fieldRef}
        value={value}
        rows={1}
        enterKeyHint={enterSends ? "send" : "enter"}
        onKeyDown={handleKeyDown}
        className={`kt-grow-field block w-full resize-none ${className}`}
      />
      <textarea
        ref={twinRef}
        aria-hidden="true"
        tabIndex={-1}
        readOnly
        rows={1}
        className={`${className} kt-grow-field__twin`}
      />
    </div>
  );
});

export default GrowingMessageField;
