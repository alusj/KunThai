import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Every KunThai gallery opens the same full-screen viewer, so a fleet photo
// behaves exactly like an UrMall product photo: it zooms open, double-tap or
// pinch to zoom, drag while zoomed, swipe or tap the arrows to slide on.

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const viewer = read("./MediaGalleryViewer.jsx");
const gestures = read("./useImageViewerGestures.js");
const product = read("../Marketplace/Browse/ProductDetailDrawer.jsx");
const fleetProfile = read("../transport/FleetProfileScreen.jsx");
const companyProfile = read("../transport/PublicCompanyProfileScreen.jsx");
const rentalGallery = read("../transport/rentals/RentalGallery.jsx");

test("the shared viewer slides between photos and zooms the active one", () => {
  // A sliding track, not a swapped <img>: it follows a sideways finger and
  // glides to the photo.
  assert.match(viewer, /translate3d\(calc\(\$\{activeIndex \* -100\}% \+ \$\{gestures\.swipeX\}px\), 0, 0\)/);
  assert.match(viewer, /transition: dragging \? "none" : "transform 260ms/);
  // Zoom and pan come from the shared gesture hook, swipe changes photo.
  assert.match(viewer, /useImageViewerGestures\(\{[\s\S]*?onSwipe: hasMultiple \? move : undefined/);
  assert.match(viewer, /scale\(\$\{gestures\.scale \* \(1 - dismiss \* 0\.12\)\}\)/);
  assert.match(viewer, /combineHandlers\(gestures\.stageHandlers/);
  // Opening and closing animate, and the phone back button closes it.
  assert.match(viewer, /kt-photo-viewer-exit.*kt-photo-viewer-enter/);
  assert.match(viewer, /useBrowserBack\(open, requestClose, backKey\)/);
});

test("the gesture hook still provides pinch, double-tap zoom and swipe", () => {
  assert.match(gestures, /pinchRef\.current && pointersRef\.current\.size >= 2/);
  assert.match(gestures, /toggleZoomAt\(event\.clientX, event\.clientY\)/);
  assert.match(gestures, /onSwipeRef\.current\(deltaX > 0 \? -1 : 1\)/);
});

test("UrMall products and every UrRide photo surface use that one viewer", () => {
  for (const [name, source] of [
    ["UrMall product", product],
    ["UrRide fleet profile", fleetProfile],
    ["UrRide company profile", companyProfile],
    ["UrRide rentals", rentalGallery],
  ]) {
    assert.match(source, /import MediaGalleryViewer from ".*MediaGalleryViewer"/, name);
    assert.match(source, /<MediaGalleryViewer/, name);
  }
  // The old one-off viewers are gone, so the behaviour cannot drift again.
  assert.doesNotMatch(product, /function ImageViewer\(/);
  assert.doesNotMatch(fleetProfile, /function ProfileMediaViewer\(/);
  assert.doesNotMatch(rentalGallery, /rentalPhotoGestures/);
});

test("company fleet and rental covers open the viewer instead of sitting flat", () => {
  assert.match(companyProfile, /function CardCover\(\{ photos = \[\], title, onOpenPhotos \}\)/);
  assert.match(companyProfile, /onClick=\{\(\) => onOpenPhotos\?\.\(0\)\}/);
  assert.match(companyProfile, /onOpenPhotos=\{\(index\) => setPhotoViewer\(\{ index, images: fleet\.photos/);
  assert.match(companyProfile, /onOpenPhotos=\{\(index\) => setPhotoViewer\(\{ index, images: rental\.photos/);
});

const read2 = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a photo is on screen at once: the copy already drawn, then the full one over it", () => {
  assert.match(viewer, /src=\{image\.previewUrl\}/);
  assert.match(viewer, /opacity: fullShown \? 1 : 0/);
  // Only the photo on screen and its neighbours are drawn.
  assert.match(viewer, /const near = distance <= 1/);
  // A quick fade, not a 240 ms zoom.
  assert.match(read2("../../index.css"), /\.kt-photo-viewer-enter \{\n  animation: kt-photo-viewer-enter 140ms/);
  // Pull down to close everywhere; a plain tap leaves the photo up.
  assert.match(viewer, /tapToClose: false,\n    dismissible: true,/);
  assert.match(gestures, /gesture\.axis === "x" && onSwipeRef\.current/);
});

test("Explore, messages, shared UrMall cards and profiles use that one viewer too", () => {
  for (const [name, path] of [
    ["Explore photo", "../Explore/shared/ZoomableImage.jsx"],
    ["message photo", "./MessageImage.jsx"],
    ["shared UrMall card", "../Marketplace/people/UrMallChatCard.jsx"],
    ["From people item", "../Marketplace/people/PeopleListingDetail.jsx"],
    ["profile and cover photo", "../Explore/SocialMenu/profile/ProfileHeaderCard.jsx"],
  ]) {
    const source = read2(path);
    assert.match(source, /import MediaGalleryViewer from ".*MediaGalleryViewer"/, name);
    assert.match(source, /<MediaGalleryViewer/, name);
  }
  const zoomable = read2("../Explore/shared/ZoomableImage.jsx");
  // It opens on the tap, not after waiting for a possible second tap.
  assert.doesNotMatch(zoomable, /DOUBLE_TAP_MS/);
  assert.match(zoomable, /onQuickSecondTap=\{onDoubleTap\}/);
});

test("a shared UrMall card opens UrMall from what it fetched while on screen", () => {
  const card = read2("../Marketplace/people/UrMallChatCard.jsx");
  const prefetch = read2("../Marketplace/people/urmallCardPrefetch.js");
  const hub = read2("../Marketplace/people/PeopleHub.jsx");
  const events = read2("../Marketplace/people/peopleEvents.js");
  const feedPost = read2("../Explore/ExploreTabs/urfeed/feed/components/FeedPost.jsx");
  assert.match(card, /new IntersectionObserver/);
  assert.match(card, /onClick=\{\(event\) => openPhoto\(event, index\)\}/);
  assert.match(prefetch, /provider: ready/);
  assert.match(events, /request\.provider \? \{ provider: request\.provider \}/);
  assert.match(hub, /await pendingUrMallCard\("service", detail\.providerId\)/);
  // The post's own text opens UrMall too.
  assert.match(feedPost, /openUrMallCard\(sharedUrMallCard\)/);
});

test("only a profile's owner can change its photos from the viewer", () => {
  const header = read2("../Explore/SocialMenu/profile/ProfileHeaderCard.jsx");
  assert.match(header, /action=\{editable && !saving \? \{/);
  assert.match(header, /if \(isPhoto\(values\.avatarUrl\)\) setPhotoViewer\("avatarUrl"\)/);
  const editScreen = read2("../Explore/SocialMenu/profile/ProfileEditScreen.jsx");
  assert.match(editScreen, /onSaved\?\.\(updated\)/);
  assert.match(read2("../Explore/Explore.jsx"), /onSaved=\{\(\) => exploreNav\.closeMenuScreens\(\)\}/);
});

test("the Explore caution card opens on the tap", () => {
  const composer = read2("../Explore/ExploreTabs/urfeed/feed/components/FeedComposer.jsx");
  assert.match(composer, /setCautionOpen\(true\);\n    \/\/ A deactivated account/);
  assert.doesNotMatch(read2("../Explore/shared/PostCautionDialog.jsx"), /type: "spring"/);
});

test("phones number each photo picked, in order", () => {
  assert.match(read2("../../../ios/App/App/KunThaiBridgeViewController.swift"), /configuration\.selection = \.ordered/);
  assert.match(read2("../../../android/app/src/main/java/app/kunthai/mobile/KunThaiChromeClient.java"), /putExtra\(PICK_IMAGES_IN_ORDER, true\)/);
});
