import { useEffect, useRef, useState } from "react";

import { fractionAt, holdsKnob, knobX, readFinger } from "./voiceSlider";

// A chat message held this long is opening its menu, not about to slide.
const MENU_HOLD_MS = 430;

// The finger on a voice note's bars. A tap jumps there; a sideways slide moves
// the handle and the time with the finger, and the note goes on from where the
// finger lets go (while it slides, the sound carries on as it was). Up or down
// still scrolls the page (touch-action: pan-y), which gives the slide up.
//
// Nothing is drawn differently until the finger has really moved: on iPhone
// something that appears under a touch swallows the tap.
export function useVoiceSlider({ progress = 0, duration = 0, onSeek }) {
  const [slidTo, setSlidTo] = useState(null); // 0 to 1 while sliding
  const fingerRef = useRef(null);
  const justSlidRef = useRef(false);
  const trackRef = useRef(null);

  // While it slides, the movement is the note's alone: at the top of a list it
  // must not pull the feed down to refresh, or the comments sheet closed. A
  // listener on the element itself, before theirs hear it.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return undefined;
    const keep = (event) => {
      if (fingerRef.current?.sliding) event.stopPropagation();
    };
    track.addEventListener("touchmove", keep, { passive: true });
    return () => track.removeEventListener("touchmove", keep);
  }, []);

  function targetOf(event, finger) {
    return fractionAt(event.clientX - finger.grip, event.currentTarget.getBoundingClientRect());
  }

  function letGo() {
    fingerRef.current = null;
    setSlidTo(null);
  }

  const handlers = {
    onPointerDown(event) {
      justSlidRef.current = false;
      if (!duration || event.isPrimary === false || (event.pointerType === "mouse" && event.button !== 0)) return;
      const box = event.currentTarget.getBoundingClientRect();
      const onKnob = holdsKnob(event.clientX, progress, box);
      fingerRef.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        at: event.timeStamp,
        // Holding a chat message still opens its menu (useMessageLongPress);
        // the handle is only for sliding, so resting on it never does.
        holdable: !onKnob && Boolean(event.currentTarget.closest(".kt-message-pressable")),
        // Taken by its handle, the handle stays under the same part of the
        // finger; anywhere else on the bars it comes to the finger.
        grip: onKnob ? event.clientX - knobX(progress, box) : 0,
        sliding: false,
      };
      if (onKnob) event.stopPropagation();
    },
    onPointerMove(event) {
      const finger = fingerRef.current;
      if (!finger || finger.id !== event.pointerId) return;
      if (!finger.sliding) {
        const doing = readFinger(event.clientX - finger.x, event.clientY - finger.y);
        if (!doing) return;
        if (doing === "scroll" || (finger.holdable && event.timeStamp - finger.at > MENU_HOLD_MS)) {
          fingerRef.current = null;
          return;
        }
        finger.sliding = true;
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      event.nativeEvent.ktVoiceSlide = true;
      setSlidTo(targetOf(event, finger));
    },
    onPointerUp(event) {
      const finger = fingerRef.current;
      if (!finger || finger.id !== event.pointerId) return;
      if (finger.sliding) {
        justSlidRef.current = true;
        onSeek?.(targetOf(event, finger) * duration);
      }
      letGo();
    },
    // A call, a second app, the page scrolling after all: as if never touched.
    onPointerCancel: letGo,
    onLostPointerCapture(event) {
      if (fingerRef.current?.id === event.pointerId) letGo();
    },
    onClick(event) {
      event.stopPropagation();
      // The click some browsers send after a slide is not a tap.
      if (justSlidRef.current) {
        justSlidRef.current = false;
        return;
      }
      if (duration) onSeek?.(fractionAt(event.clientX, event.currentTarget.getBoundingClientRect()) * duration);
    },
  };

  return { trackRef, sliding: slidTo !== null, shown: slidTo ?? progress, handlers };
}
