import assert from "node:assert/strict";
import test from "node:test";

import {
  getAreaLocationMotionDuration,
  isImplausibleAreaLocationJump,
  isPointOutsideSafeBox,
  normalizeBearing,
  shouldAllowTravellerCameraRecovery,
  shouldAutoCenterInitialAreaLocation,
  shortestBearingDelta,
  shouldAcceptAreaLocationAccuracy,
  smoothBearing,
  displayedRouteStatus,
  isSustainedMovement,
  nextMovingStreak,
  shouldReleaseRoutePreview,
} from "./areaLocationTracking.js";

test("the first live GPS fix is never rejected as a jump from a fallback marker", () => {
  assert.equal(
    isImplausibleAreaLocationJump(
      { lat: 8.4657, lng: -13.2317, accuracy: 0 },
      { lat: 8.4901, lng: -13.2103, accuracy: 24 },
      { hasLiveFix: false, elapsedMs: 500 },
    ),
    false,
  );
});

test("an impossible jump between established precise fixes is rejected", () => {
  assert.equal(
    isImplausibleAreaLocationJump(
      { lat: 8.4657, lng: -13.2317, accuracy: 12 },
      { lat: 8.4901, lng: -13.2103, accuracy: 18 },
      { hasLiveFix: true, elapsedMs: 1_000 },
    ),
    true,
  );
});

test("a quick coarse fix is accepted initially but not during established tracking", () => {
  assert.equal(shouldAcceptAreaLocationAccuracy(1_200, { hasLiveFix: false }), true);
  assert.equal(shouldAcceptAreaLocationAccuracy(1_200, { hasLiveFix: true }), false);
  assert.equal(shouldAcceptAreaLocationAccuracy(80, { hasLiveFix: true }), true);
});

test("GPS uncertainty does not turn a legitimate accuracy refinement into a jump", () => {
  assert.equal(
    isImplausibleAreaLocationJump(
      { lat: 8.4657, lng: -13.2317, accuracy: 1_500 },
      { lat: 8.4702, lng: -13.2273, accuracy: 35 },
      { hasLiveFix: true, elapsedMs: 1_000 },
    ),
    false,
  );
});

test("live movement fills the whole time between GPS fixes instead of teleporting early", () => {
  assert.equal(getAreaLocationMotionDuration(1_000, 8), 1_000);
  assert.equal(getAreaLocationMotionDuration(500, 18), 600);
});

test("live movement duration stays bounded after rapid or delayed GPS fixes", () => {
  assert.equal(getAreaLocationMotionDuration(100, 0.5), 360);
  assert.equal(getAreaLocationMotionDuration(12_000, 120), 1_400);
});

test("bearing smoothing takes the short way round when the heading crosses north", () => {
  // Turning from 350° to 010° is a 20° right turn, not a 340° left one.
  assert.equal(shortestBearingDelta(350, 10), 20);
  assert.equal(shortestBearingDelta(10, 350), -20);
  assert.equal(smoothBearing(350, 10, 0.5), 0);
});

test("the first heading is adopted outright, then eased toward later ones", () => {
  assert.equal(smoothBearing(null, 120, 0.4), 120);
  assert.equal(smoothBearing(100, 140, 0.5), 120);
  assert.equal(smoothBearing(100, null, 0.5), 100);
});

test("a bearing is always reported inside 0-360", () => {
  assert.equal(normalizeBearing(-90), 270);
  assert.equal(normalizeBearing(450), 90);
  assert.equal(normalizeBearing(null), null);
  assert.equal(smoothBearing(10, -10, 1), 350);
});

test("the traveller icon is only pulled back once it reaches the edge of the screen", () => {
  const viewport = { width: 400, height: 800 };
  // Centre and comfortably inside the safe box: leave the camera alone.
  assert.equal(isPointOutsideSafeBox({ x: 200, y: 400 }, viewport, 0.2), false);
  assert.equal(isPointOutsideSafeBox({ x: 120, y: 300 }, viewport, 0.2), false);
  // Past the 20% inset on any side, or off screen entirely: re-centre.
  assert.equal(isPointOutsideSafeBox({ x: 60, y: 400 }, viewport, 0.2), true);
  assert.equal(isPointOutsideSafeBox({ x: 200, y: 700 }, viewport, 0.2), true);
  assert.equal(isPointOutsideSafeBox({ x: -40, y: 400 }, viewport, 0.2), true);
  assert.equal(isPointOutsideSafeBox({ x: 200, y: 1200 }, viewport, 0.2), true);
});

test("a viewport that has not been measured yet never triggers a re-centre", () => {
  assert.equal(isPointOutsideSafeBox({ x: 0, y: 0 }, { width: 0, height: 0 }, 0.2), false);
  assert.equal(isPointOutsideSafeBox(null, { width: 400, height: 800 }, 0.2), false);
});

test("a manually positioned drop pin keeps the camera instead of yielding to GPS", () => {
  assert.equal(shouldAllowTravellerCameraRecovery(), true);
  assert.equal(
    shouldAllowTravellerCameraRecovery({ pinSelectionActive: true }),
    false,
  );
});

test("camera recovery remains disabled for other camera owners and active gestures", () => {
  assert.equal(shouldAllowTravellerCameraRecovery({ viewTargetActive: true }), false);
  assert.equal(shouldAllowTravellerCameraRecovery({ hasOperatorRoutePlan: true }), false);
  assert.equal(shouldAllowTravellerCameraRecovery({ smartCameraEnabled: false }), false);
  assert.equal(shouldAllowTravellerCameraRecovery({ userInteracting: true }), false);
});

test("a late first GPS fix does not replace a map centre the user already moved", () => {
  assert.equal(shouldAutoCenterInitialAreaLocation(), true);
  assert.equal(shouldAutoCenterInitialAreaLocation({ followLockActive: false }), false);
  assert.equal(shouldAutoCenterInitialAreaLocation({ viewTargetActive: true }), false);
});

test("a standing traveller is not pulled back to their position", () => {
  assert.equal(shouldAllowTravellerCameraRecovery({ travellerMoving: false }), false);
  assert.equal(shouldAllowTravellerCameraRecovery({ travellerMoving: true }), true);
});

test("one noisy moving fix is not movement; consecutive ones are", () => {
  let streak = 0;
  streak = nextMovingStreak(streak, true);
  assert.equal(isSustainedMovement(streak), false);
  streak = nextMovingStreak(streak, true);
  assert.equal(isSustainedMovement(streak), true);
  streak = nextMovingStreak(streak, false);
  assert.equal(isSustainedMovement(streak), false);
});

test("a route preview stays until the traveller really leaves the spot", () => {
  const anchor = { lat: 8.48, lng: -13.23 };
  const near = { lat: 8.4801, lng: -13.23 }; // ~11 m
  const far = { lat: 8.4805, lng: -13.23 }; // ~55 m
  assert.equal(shouldReleaseRoutePreview({ anchor, position: far, sustainedMoving: false }), false);
  assert.equal(shouldReleaseRoutePreview({ anchor, position: near, sustainedMoving: true }), false);
  assert.equal(shouldReleaseRoutePreview({ anchor, position: far, sustainedMoving: true }), true);
});

test("off the drawn route reads as checking until no other route exists", () => {
  assert.equal(displayedRouteStatus("correct"), "correct");
  assert.equal(displayedRouteStatus("warning"), "warning");
  assert.equal(displayedRouteStatus("wrong"), "checking");
  assert.equal(displayedRouteStatus("wrong", { rerouteFailed: true }), "wrong");
});

test("a moving traveller is led to where they are now, never when slow, and never far", async () => {
  const { motionLeadMeters, AREA_MOTION_LEAD } = await import("./areaLocationTracking.js");
  assert.equal(motionLeadMeters({ speedMps: 1, fixAgeMs: 300, glideMs: 1000 }), 0);
  // 10 m/s, a fix 300 ms old, a 1 s glide: 13 m on from the fix.
  assert.ok(Math.abs(motionLeadMeters({ speedMps: 10, fixAgeMs: 300, glideMs: 1000 }) - 13) < 1e-9);
  assert.equal(motionLeadMeters({ speedMps: 40, fixAgeMs: 1000, glideMs: 1400, onRoute: true }), AREA_MOTION_LEAD.maxRouteLeadMeters);
  assert.equal(motionLeadMeters({ speedMps: 40, fixAgeMs: 1000, glideMs: 1400 }), AREA_MOTION_LEAD.maxFreeLeadMeters);
});

test("a fix's age is only trusted when it makes sense", async () => {
  const { fixAgeMs, AREA_MOTION_LEAD } = await import("./areaLocationTracking.js");
  assert.equal(fixAgeMs(9_700, 10_000), 300);
  assert.equal(fixAgeMs(8_000, 10_000), AREA_MOTION_LEAD.maxFixAgeMs);
  // A phone clock that is off: from the future, or minutes old.
  assert.equal(fixAgeMs(10_400, 10_000), 0);
  assert.equal(fixAgeMs(-120_000, 10_000), 0);
  assert.equal(fixAgeMs(undefined, 10_000), 0);
});

test("the point ahead is the given distance along the bearing", async () => {
  const { pointAhead, areaLocationDistanceMeters } = await import("./areaLocationTracking.js");
  const start = { lat: 8.45, lng: -13.27, accuracy: 5 };
  const north = pointAhead(start, 0, 20);
  assert.ok(Math.abs(areaLocationDistanceMeters(start, north) - 20) < 0.05);
  assert.ok(north.lat > start.lat && Math.abs(north.lng - start.lng) < 1e-9);
  const east = pointAhead(start, 90, 20);
  assert.ok(Math.abs(areaLocationDistanceMeters(start, east) - 20) < 0.05);
  assert.ok(east.lng > start.lng);
  assert.equal(east.accuracy, 5);
  assert.equal(pointAhead(start, null, 20), start);
  assert.equal(pointAhead(start, 90, 0), start);
});

test("a fix without a speed reading is not taken for standing still", async () => {
  const { fixSpeedMps, pointAhead } = await import("./areaLocationTracking.js");
  const previous = { lat: 8.45, lng: -13.27, accuracy: 8 };
  // The phone's own reading wins, 0 included.
  assert.equal(fixSpeedMps({ reportedSpeed: 3.2, previous, next: pointAhead(previous, 0, 50) }), 3.2);
  assert.equal(fixSpeedMps({ reportedSpeed: 0, previous, next: pointAhead(previous, 0, 50) }), 0);
  // No reading (null): 12 m in 1 s on 8 m fixes is real movement.
  assert.ok(Math.abs(fixSpeedMps({ reportedSpeed: null, previous, next: pointAhead(previous, 0, 12), elapsedMs: 1000 }) - 12) < 0.05);
  // ...but 3 m on 8 m fixes is within their uncertainty.
  assert.equal(fixSpeedMps({ reportedSpeed: null, previous, next: pointAhead(previous, 0, 3), elapsedMs: 1000 }), 0);
  // Rough network fixes jumping 60 m are noise too.
  const rough = { ...previous, accuracy: 400 };
  assert.equal(fixSpeedMps({ reportedSpeed: null, previous: rough, next: { ...pointAhead(rough, 0, 60), accuracy: 400 }, elapsedMs: 5000 }), 0);
});

test("the icon glides along the route's corners instead of cutting across", async () => {
  const { routePathBetween, pointAlongPath, advanceAlongRoute, areaLocationDistanceMeters } = await import("./areaLocationTracking.js");
  // An L-shaped route: east, then north.
  const route = [[-13.27, 8.45], [-13.269, 8.45], [-13.269, 8.451]];
  const from = { point: { lat: 8.45, lng: -13.2695 }, segmentIndex: 0 };
  const to = { point: { lat: 8.4505, lng: -13.269 }, segmentIndex: 1 };
  const path = routePathBetween(route, from, to);
  assert.equal(path.length, 3);
  assert.deepEqual(path[1], { lng: -13.269, lat: 8.45 });
  // Halfway along the path is the corner itself, not the diagonal's middle.
  const middle = pointAlongPath(path, 0.5);
  assert.ok(areaLocationDistanceMeters(middle, { lat: 8.45, lng: -13.269 }) < 1);
  // Going backwards on the route is not a path.
  assert.equal(routePathBetween(route, to, from), null);
  // Advancing past the corner turns north.
  const ahead = advanceAlongRoute(route, from, 80);
  assert.equal(ahead.segmentIndex, 1);
  assert.ok(ahead.point.lat > 8.45);
});
