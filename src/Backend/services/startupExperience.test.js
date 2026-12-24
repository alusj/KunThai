import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const indexSource = readFileSync(new URL("../../../index.html", import.meta.url), "utf8");
const appSource = readFileSync(new URL("../../App.jsx", import.meta.url), "utf8");
const workerSource = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8");
const sessionSource = readFileSync(new URL("./sessionService.js", import.meta.url), "utf8");
const skeletonSource = readFileSync(new URL("../../components/shared/AppStartupSkeleton.jsx", import.meta.url), "utf8");
const sellerDashboardSource = readFileSync(new URL("../../components/Marketplace/MarketplaceHeader/Business/Business.jsx", import.meta.url), "utf8");
const sellerInfoSource = readFileSync(new URL("../../components/Marketplace/MarketplaceHeader/Business/MyBizDashboardHeader/MyBizDashboardHeader.jsx", import.meta.url), "utf8");
const sellerLogoSource = readFileSync(new URL("../../components/Marketplace/MarketplaceHeader/Business/MyBizDashboardHeader/BusinessLogo.jsx", import.meta.url), "utf8");
const sellerSkeletonSource = readFileSync(new URL("../../components/Marketplace/MarketplaceHeader/Business/SellerDashboardSkeleton.jsx", import.meta.url), "utf8");
const sellerCatalogSource = readFileSync(new URL("../../components/Marketplace/MarketplaceHeader/Business/BusinessCatalog/BusinessCatalog.jsx", import.meta.url), "utf8");
const verticalSellerSource = readFileSync(new URL("../../components/Marketplace/MarketplaceHeader/Business/VerticalSellerDashboard.jsx", import.meta.url), "utf8");
const transportHeaderSource = readFileSync(new URL("../../components/transport/header/Header.jsx", import.meta.url), "utf8");

test("the launch logo is a small local asset with an offline cache path", () => {
  assert.match(workerSource, /STARTUP_ASSETS[\s\S]*\/brand\/kunthai-launch-logo\.webp/);
  assert.match(workerSource, /cache\.match\(event\.request/);
});

test("first paint includes the bundled logo before React and its stylesheet load", () => {
  assert.match(indexSource, /--kt-launch-image:[^;]+kunthai-launch-logo\.webp\?inline/);
  assert.match(indexSource, /<div id="root">\s*<div class="kt-launch"/);
  assert.match(indexSource, /import\("\/src\/main\.jsx"\)/);
});

test("a first visit opens on the welcome intro, drawn by the start page, with the KAFT credit", () => {
  const introSource = readFileSync(new URL("../../components/welcome/welcomeIntroBoot.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../../components/welcome/WelcomeIntro.css", import.meta.url), "utf8");
  assert.doesNotMatch(indexSource, /\.kt-launch::before\s*\{\s*content:\s*none/);
  assert.match(css, /\.kt-intro__logo\s*\{[^}]*var\(--kt-launch-image\)/);
  assert.match(introSource, />FROM KAFT</);
  assert.match(indexSource, /<!-- kunthai-welcome -->/);
});

test("returning to the open web app resumes the current screen", () => {
  assert.doesNotMatch(appSource, /ReturningUserIntro|setReturningIntroOpen|startupIntroOpen/);
  assert.doesNotMatch(appSource, /hasStoredAuthSession/);
});

test("native resume behavior tracks sign-in, sign-out and Add account", () => {
  assert.match(appSource, /setNativeSignedIn\(Boolean\(user && !guestSession\)\)/);
  // Both reload or sign out before React re-renders, so they clear it first.
  assert.equal((sessionSource.match(/await setNativeSignedIn\(false\)/g) || []).length, 2);
});

test("Explore and UrMall receive layout-matched startup skeletons", () => {
  assert.match(skeletonSource, /function ExploreSkeleton/);
  assert.match(skeletonSource, /function MarketplaceBuyerSkeleton/);
  assert.match(skeletonSource, /function MarketplaceSellerSkeleton/);
  assert.match(skeletonSource, /data-startup-skeleton/);
});

test("startup loading keeps stable chrome and actions out of the shimmer", () => {
  assert.match(skeletonSource, /data-static-shell="explore-header"/);
  assert.match(skeletonSource, /data-static-shell="explore-tabs"/);
  assert.match(skeletonSource, /data-static-shell="explore-composer"/);
  assert.match(skeletonSource, /data-static-shell="bottom-navigation"/);
  assert.match(skeletonSource, /data-loading-region="explore-posts"/);
  assert.doesNotMatch(skeletonSource, /function BottomShellSkeleton/);
});

test("the seller dashboard loads as an outline of itself, for every business type", () => {
  // User request 2026-12-24: the loading screen must look like the dashboard.
  // One outline serves the dashboard, its product list and the first screen.
  assert.match(sellerDashboardSource, /<SellerDashboardSkeleton onBack=\{onBack\} shape=\{sellerDashboardShape\(/);
  assert.match(sellerCatalogSource, /return <SellerStoreSkeleton mode=\{mode\} \/>/);
  assert.match(skeletonSource, /<SellerDashboardSkeleton shape=\{storedSellerDashboardShape\(\)\} \/>/);
  // Known controls and labels are real; the seller's own details shimmer.
  assert.match(sellerSkeletonSource, /data-static-shell="seller-business-switcher"/);
  assert.match(sellerSkeletonSource, /data-static-shell="seller-tabs"/);
  assert.match(sellerSkeletonSource, /data-loading-region="seller-profile"/);
  assert.match(sellerSkeletonSource, /data-loading-region="seller-items"/);
  for (const kind of ["restaurant", "hotel", "property_agent"]) assert.match(sellerSkeletonSource, new RegExp(`  ${kind}: \\{`));
  // It is in the first screen's bundle: no data services, no full dashboard.
  assert.doesNotMatch(sellerSkeletonSource, /from "[^"]*(?:Service|BusinessProfileCard|VerticalSellerDashboard|supabase[^"]*)"/);
  // Real cards never shimmer themselves.
  assert.match(sellerInfoSource, /return null/);
  assert.doesNotMatch(sellerLogoSource, /animate-pulse|kt-startup-shimmer/);
  assert.match(verticalSellerSource, /VerticalListingsSkeleton variant="meal"/);
  assert.match(verticalSellerSource, /VerticalListingsSkeleton variant="property"/);
});

test("UrRide has no startup pre-screen or header placeholders", () => {
  // Nothing at first; only the slow-network notice (with Refresh) after a
  // long wait, so an offline launch is never an empty screen (2026-10-14).
  assert.match(skeletonSource, /if \(page === "transport"\) \{\s*if \(!notice\) return null;/);
  assert.doesNotMatch(skeletonSource, /function TransportShell|function TransportHeaderShell|transport-actions/);
  // One exception (user request 2026-09-26): the operator entry shimmers,
  // like UrMall's seller entry, until the operator/company accounts are known,
  // instead of showing a guessed icon. Nothing else in the header may.
  assert.doesNotMatch(transportHeaderSource, /animate-pulse/);
  assert.equal((transportHeaderSource.match(/kt-startup-shimmer/g) || []).length, 1);
  assert.match(transportHeaderSource, /kt-startup-shimmer[^"]*"\s+data-loading-region="operator-entry"/);
  assert.match(appSource, /<Suspense[\s\S]*<BottomTabs[\s\S]*<\/Suspense>/);
});
