import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Steps still on their way: settle() waits for all of them, so a busy
// computer cannot make a check come too early.
const onTheWay = new Set();
function soon(run, wait = 0) {
  const timer = setTimeout(() => { onTheWay.delete(timer); run(); }, wait);
  if (wait <= 100) onTheWay.add(timer);
  return timer;
}

// A small browser history: back() arrives a moment later, like the real one.
function fakeWindow() {
  const listeners = new Set();
  const entries = [null];
  let index = 0;
  let leftTheApp = 0;
  const arrive = () => listeners.forEach((listener) => listener({ state: entries[index] }));
  return {
    history: {
      get state() { return entries[index]; },
      pushState(state) { entries.splice(index + 1); entries.push(state); index += 1; },
      replaceState(state) { entries[index] = state; },
      back() {
        soon(() => {
          if (index === 0) { leftTheApp += 1; return; }
          index -= 1;
          arrive();
        }, 5);
      },
    },
    location: { href: "https://kunthai.test/" },
    addEventListener: (_name, listener) => listeners.add(listener),
    removeEventListener: (_name, listener) => listeners.delete(listener),
    setTimeout: soon,
    clearTimeout: (timer) => { onTheWay.delete(timer); clearTimeout(timer); },
    steps: () => index,
    leftTheApp: () => leftTheApp,
  };
}

globalThis.window = fakeWindow();
const { openBackLayer, topBackBox } = await import("./useBrowserBack.js");
const settle = async () => {
  do await new Promise((resolve) => setTimeout(resolve, 40));
  while (onTheWay.size);
};

// A screen or box that closes itself when Back reaches it.
function open(key, options = {}) {
  const item = { closed: 0, layer: null };
  const onBackRef = { current: () => { item.closed += 1; item.layer.close(); } };
  item.layer = openBackLayer({ key, onBackRef, transient: true, ...options });
  return item;
}

test("Back closes the box on top, then the screen, and leaves the app only from the first page", async () => {
  const browser = globalThis.window = fakeWindow();
  const screen = open("screen", { transient: false });
  const box = open("box");
  assert.equal(browser.steps(), 2);

  browser.history.back();
  await settle();
  assert.deepEqual([screen.closed, box.closed, browser.steps()], [0, 1, 1]);

  browser.history.back();
  await settle();
  assert.deepEqual([screen.closed, box.closed, browser.steps()], [1, 1, 0]);
  assert.equal(browser.leftTheApp(), 0);
});

test("a box closed with its X leaves no dead Back press behind", async () => {
  const browser = globalThis.window = fakeWindow();
  const screen = open("screen", { transient: false });
  const box = open("box");
  box.layer.close();
  await settle();
  assert.equal(browser.steps(), 1);
  assert.equal(screen.closed, 0);
  screen.layer.close();
});

test("a box opened in the same tap that closed a menu stays open", async () => {
  const browser = globalThis.window = fakeWindow();
  const screen = open("screen", { transient: false });
  const menu = open("menu");
  // The menu goes back one step; the box opens before that has arrived.
  menu.layer.goBack();
  const box = open("box");
  await settle();
  assert.deepEqual([menu.closed, box.closed, browser.steps()], [1, 0, 2]);

  browser.history.back();
  await settle();
  assert.deepEqual([screen.closed, box.closed, browser.steps()], [0, 1, 1]);
  screen.layer.close();
});

test("a screen opened from a box takes over its step", async () => {
  const browser = globalThis.window = fakeWindow();
  const box = open("box");
  box.layer.close();
  const screen = open("screen", { transient: false });
  await settle();
  assert.equal(browser.steps(), 1);
  browser.history.back();
  await settle();
  assert.deepEqual([screen.closed, browser.steps()], [1, 0]);
});

test("a swipe asks the box on top first, and a locked map before all", async () => {
  const browser = globalThis.window = fakeWindow();
  assert.equal(topBackBox(), null);
  const screen = open("screen", { transient: false });
  assert.equal(topBackBox(), null);
  const box = open("box", { swipe: "back" });
  assert.equal(topBackBox().swipe, "back");

  topBackBox().goBack();
  await settle();
  assert.deepEqual([screen.closed, box.closed, browser.steps()], [0, 1, 1]);
  assert.equal(topBackBox(), null);

  browser.history.pushState({ ...browser.history.state, kuntaiAreaLock: true });
  assert.equal(topBackBox().swipe, "back");
  screen.layer.close();
});

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a box that refuses to close keeps its step", () => {
  const hook = read("./useBrowserBack.js");
  assert.match(hook, /if \(openRef\.current\) setRound\(\(count\) => count \+ 1\)/);
  assert.match(hook, /`\$\{key\}-\$\{round\}`, \{ transient: true, swipe \}/);
});

test("every UrRide box and shared box answers Back and a swipe", () => {
  for (const path of [
    "shared/CenteredModal.jsx",
    "shared/share/ShareProfileSheet.jsx",
    "shared/liveLocation/LiveShareDurationSheet.jsx",
    "shared/liveLocation/LiveLocationViewer.jsx",
    "emergency/EmergencySheet.jsx",
    "transport/verification/VerificationDetailsModal.jsx",
    "transport/booking/LateHourBookingWarning.jsx",
    "transport/OperatorBackgroundLocationSheet.jsx",
    "transport/TransportGroupSwitcher.jsx",
    "transport/rentals/RentalActions.jsx",
    "transport/rentals/CompanyRentals.jsx",
    "transport/area/NetworkSignal.jsx",
    "transport/ActiveTripsScreen.jsx",
    "transport/live/PassengerLiveTripHeaderCard.jsx",
    "transport/FleetProfileScreen.jsx",
    "transport/header/SearchButton.jsx",
    "transport/header/Radar.jsx",
    "transport/header/NotificationButton.jsx",
    "transport/header/TransportMenuDrawer.jsx",
    "transport/OperatorDashboardScreen.jsx",
    "transport/CompanyWorkspaceScreen.jsx",
    "transport/NearbyAreaScreen.jsx",
    "transport/Transport.jsx",
  ]) {
    assert.match(read(`../../components/${path}`), /useBackToClose\(/, path);
  }
});

test("the area map is linked each time it opens, not only the first time", () => {
  const map = read("../../components/transport/NearbyAreaScreen.jsx");
  assert.match(map, /useBackToClose\(active, onBack, `area-\$\{mode\}`\)/);
});

test("the driver dashboard, edit page and every registration step have their own step", () => {
  const transport = "../../components/transport/";
  assert.match(read(`${transport}OperatorDashboardScreen.jsx`), /transientLayer/);
  assert.doesNotMatch(read(`${transport}registration/FleetEditDrawer.jsx`), /useHistoryLayer=\{false\}/);
  for (const form of ["FleetRegistrationDrawer", "CompanyRegistrationScreen"]) {
    assert.match(read(`${transport}registration/${form}.jsx`), /historyKey=\{`[^`]*\$\{step\}`\}/, form);
  }
});

test("the first page of a form leaves the form with one Back", async () => {
  const browser = globalThis.window = fakeWindow();
  const under = open("under", { transient: false });
  const screen = open("screen", { transient: false });
  // The form's first page answers Back by closing the screen it stands on.
  const form = { closed: 0, layer: null };
  form.layer = openBackLayer({
    key: "form",
    transient: true,
    onBackRef: { current: () => { form.closed += 1; form.layer.close(); screen.layer.goBack(); } },
  });

  form.layer.goBack();
  await settle();
  assert.deepEqual([under.closed, screen.closed, form.closed, browser.steps()], [0, 1, 1, 1]);
  under.layer.close();
});

test("a double tap on the arrow goes back once", async () => {
  const browser = globalThis.window = fakeWindow();
  const under = open("under", { transient: false });
  const screen = open("screen", { transient: false });
  screen.layer.goBack();
  screen.layer.goBack();
  await settle();
  assert.deepEqual([under.closed, screen.closed, browser.steps()], [0, 1, 1]);
  under.layer.close();
});

test("the arrow closes its screen at once, even when the phone's history is slow or silent", async () => {
  const browser = globalThis.window = fakeWindow();
  const menu = open("menu");
  const screen = open("screen");
  screen.layer.goBack();
  assert.equal(screen.closed, 1);
  await settle();
  assert.deepEqual([menu.closed, screen.closed, browser.steps()], [0, 1, 1]);

  // One answer lost altogether: the step is taken off a moment later.
  const back = browser.history.back;
  browser.history.back = () => { browser.history.back = back; };
  const other = open("other");
  other.layer.goBack();
  assert.deepEqual([menu.closed, other.closed], [0, 1]);
  await new Promise((resolve) => setTimeout(resolve, 1_100));
  await settle();
  assert.equal(browser.steps(), 1);
  menu.layer.goBack();
  await settle();
  assert.deepEqual([menu.closed, browser.steps()], [1, 0]);
});

test("every open menu screen has its own step, and none is left behind", async () => {
  const explore = readFileSync(new URL("../../components/Explore/Explore.jsx", import.meta.url), "utf8");
  assert.match(explore, /<MenuBackSteps stack=\{exploreNav\.isFullScreen \? menuStack : \[\]\}/);
  const browser = globalThis.window = fakeWindow();
  const menu = open("menu");
  for (let round = 0; round < 5; round += 1) {
    const screen = open(`screen-${round}`);
    screen.layer.goBack();
    await settle();
    assert.equal(browser.steps(), 1);
  }
  menu.layer.goBack();
  await settle();
  assert.deepEqual([menu.closed, browser.steps()], [1, 0]);
});

const urMall = "../../components/Marketplace/";
const seller = `${urMall}MarketplaceHeader/Business/`;

test("every UrMall box, sheet and menu answers Back and a swipe", () => {
  for (const path of [
    "Orders.jsx",
    "Browse/BuyerDiscoveryBar.jsx",
    "Browse/MarketplaceSearchOverlay.jsx",
    "Browse/ProductDetailDrawer.jsx",
    "Browse/SellerProfileDrawer.jsx",
    "people/peopleUi.jsx",
    "shared/ListingCautionDialog.jsx",
    "shared/MarketplaceVerification.jsx",
    "shared/AdminRolesPanel.jsx",
    "MarketplaceHeader/BuyerNotifications.jsx",
    "MarketplaceHeader/Cart/CartDrawer.jsx",
    "MarketplaceHeader/Cart/CartItem.jsx",
    "MarketplaceHeader/Menu/MenuDrawer.jsx",
  ]) {
    assert.match(read(`${urMall}${path}`), /useBackToClose\(/, path);
  }
  for (const path of [
    "BusinessHeader/MyBizMenu/MyBizMenu.jsx",
    "BusinessHeader/MyBizMenu/MyBizPages/BusinessAdmins/BusinessAdmins.jsx",
    "BusinessStats/BusinessStats.jsx",
    "BusinessCatalog/ProductManagementRow.jsx",
    "BusinessRegistration/CategorySelector.jsx",
    "MyBizDashboardHeader/BusinessProfileCard.jsx",
    "VerticalSellerDashboard.jsx",
  ]) {
    assert.match(read(`${seller}${path}`), /useBackToClose\(/, path);
  }
  for (const path of [
    "ai/AiAssistantSheet.jsx",
    "ai/AiConsentPrompt.jsx",
    "ai/chat/AiChatPanel.jsx",
    "shared/BusinessPlanScreen.jsx",
    "shared/MessagePrivacyNotice.jsx",
    "shared/TrustedTag.jsx",
    "shared/VideoTrimmerScreen.jsx",
    "shared/frontPicture/FrontPictureView.jsx",
    "shared/messageActions/MessageActionMenu.jsx",
    "shared/notifications/NotificationSettingsScreen.jsx",
    "shared/savedAddresses/SavedAddressBook.jsx",
  ]) {
    assert.match(read(`../../components/${path}`), /useBackToClose\(/, path);
  }
});

test("UrMall's messages and orders have a step only while they are open", () => {
  const shell = read(`${urMall}Marketplace.jsx`);
  assert.match(shell, /<Messages[^>]*active=\{activeUtility === "messages"\}/s);
  assert.match(shell, /<Orders[^>]*active=\{activeUtility === "orders"\}/s);
  assert.match(read(`${urMall}Messages.jsx`), /useBrowserBack\(active, onBack, "urmall-messages", \{ transient: true \}\);\s+useBrowserBack\(Boolean\(active && activeMessage\), closeConversation/);
  assert.match(read(`${urMall}Orders.jsx`), /useBrowserBack\(Boolean\(active && !compact\), onBack, "urmall-orders", \{ transient: true \}\)/);
});

test("the seller dashboard, its chats, forms and sub-pages go back one at a time", () => {
  assert.match(read(`${seller}Business.jsx`), /useBrowserBack\(Boolean\(onBack\), onBack, "marketplace-seller-dashboard", \{ transient: true \}\);\s+const goBackSellerScreen = useBrowserBack\(/);
  assert.match(read(`${seller}CustomerCare/CustomerCare.jsx`), /useBrowserBack\(Boolean\(activeConversation\), closeConversation/);
  assert.match(read(`${seller}ProductForm/AddProductForm.jsx`), /useBrowserBack\(productForm\.step > 0, productForm\.back, `[^`]*\$\{productForm\.step\}`/);
  assert.match(read(`${seller}BusinessRegistration/BusinessRegistration.jsx`), /`seller-registration-form-\$\{registration\.step\}`/);
  // The order sheet used to listen for the swipe on the list behind it.
  assert.doesNotMatch(read(`${seller}BusinessStats/BusinessStats.jsx`), /useBackSwipe|swipe: "own"/);
  for (const page of ["Security/Security.jsx", "HelpSupport/Legal/Privacy.jsx"]) {
    assert.match(read(`${seller}BusinessHeader/MyBizMenu/MyBizPages/${page}`), /useBrowserBack\(currentView !== "menu"/, page);
  }
});

test("coming back after the phone closed KunThai shows the logo, a normal opening is as before", () => {
  const android = read("../../../android/app/src/main/java/app/kunthai/mobile/MainActivity.java");
  assert.match(android, /comingBack = savedInstanceState != null;/);
  assert.match(android, /systemLogo = logo && !comingBack\s+&& KunThaiLaunchPlugin\.launchedWithReturningTheme\(this\)/);
  assert.match(android, /shownLogo = !comingBack && \(seen != null \? seen : systemLogo\)/);
  const ios = read("../../../ios/App/App/KunThaiBridgeViewController.swift");
  assert.match(ios, /noteNative\("webcontent-terminated"\)\s+self\.showSplash\(\)\s+self\.scheduleLaunchRecovery\(\)/);
});
