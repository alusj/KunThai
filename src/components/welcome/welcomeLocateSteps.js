import { useEffect, useState } from "react";

// Timing and map points for the UrMall welcome slide's Locate me scene
// (WelcomeLocateShop.jsx).
// Times count from when the shop art has played (LOCATE_START_MS after the
// slide comes in). The slide stays up LOCATE_START_MS + LOCATE_MS in all.
export const LOCATE_START_MS = 2600;
export const LOCATE_MS = 5600;

// [step, ms from the scene's start]
const STEPS = [
  [1, 0], // scene fades in over the shop art
  [2, 650], // Locate me pressed
  [3, 900], // released: the map zooms to the area, the blue dot shows
  [4, 1900], // shop pins drop in
  [5, 2600], // the nearest shop is picked
  [6, 2800], // the route draws to it
  [7, 4300], // the shop's distance shows
];

// Shop pins on a 150 x 150 map; the third is the one the route reaches.
export const LOCATE_PINS = [
  { x: 36, y: 116, delay: 0 },
  { x: 106, y: 104, delay: 150 },
  { x: 100, y: 58, delay: 300, target: true },
];
export const LOCATE_ME = { x: 70, y: 94 };
// Kept inside the card once the map zooms 1.55x around the blue dot.
export const LOCATE_ROUTE = "M70 94 C70 82 68 76 78 72 S94 68 96 64 S99 60 100 58";

// Steps run only while `run` is on; turning it off puts the shop art back.
export function useLocateSteps(run) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!run) {
      setStep(0);
      return undefined;
    }
    const timers = [window.setTimeout(() => {
      for (const [next, at] of STEPS) timers.push(window.setTimeout(() => setStep(next), at));
    }, LOCATE_START_MS)];
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [run]);
  return step;
}

