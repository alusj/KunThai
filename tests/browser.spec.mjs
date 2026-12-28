import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { MONIME_WALLETS } from "../server/monimeVisibilityCredits.js";
import { existsSync, readdirSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";

// Run the built app in an empty browser context. No production request,
// analytics event, geolocation or sign-in can leave the test browser.
const origin = "http://localhost:4189";
const dist = resolve("dist");
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
test.setTimeout(90000);
test.use({
  launchOptions: existsSync(chrome) ? { executablePath: chrome } : {},
  serviceWorkers: "block",
  reducedMotion: "reduce",
  viewport: { width: 360, height: 640 },
});
test.beforeEach(async ({ page }) => {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== "GET") return route.abort();
    const path = resolve(dist, url.pathname.slice(1) || "index.html");
    if (!path.startsWith(dist + sep) || !existsSync(path) || !statSync(path).isFile()) return route.abort();
    return route.fulfill({ path });
  });
  await page.addInitScript(() => localStorage.setItem("kunthai.welcomeSeen.v1", "1"));
});

test("the production bundle reaches sign-in and opens guest confirmation on a small screen", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(origin);
  await expect(page.locator("#kt-signin-phone")).toBeVisible({timeout:15000});
  await page.locator(".kt-door__guest").click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy();
  expect(errors).toEqual([]);
});

test("the country picker, password toggle and signup navigation work on a short screen", async ({page}) => {
  await page.setViewportSize({width: 640, height: 360});
  await page.goto(origin);
  const phone = page.locator("#kt-signin-phone");
  await expect(phone).toBeVisible({timeout: 15000});
  await page.locator(".kt-field__country").click();
  await expect(page.getByRole("option")).toHaveCount(252);
  await page.getByRole("searchbox").fill("Iceland");
  await page.getByRole("option", {name:/Iceland/}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await phone.fill("35422222222");
  expect((await phone.inputValue()).replace(/\D/g, "")).toBe("35422222222");
  await page.locator(".kt-field__reveal").click();
  await expect(page.locator("#kt-signin-password")).toHaveAttribute("type", "text");
  await page.locator(".kt-door__foot-link").click();
  await expect(page.locator("#kt-signup-phone")).toBeVisible();
  // Offline tests can show a transient network notice over the top of
  // the form. Dismiss it through its real button before navigating back.
  const dismiss = page.locator(".kt-toast-card button").last();
  if (await dismiss.isVisible()) {
    await dismiss.click({timeout: 4000}).catch(async error => {
      if (await dismiss.isVisible()) throw error;
    });
    await expect(dismiss).toBeHidden();
  }
  await page.locator(".kt-door__back").click();
  await expect(phone).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBeTruthy();
});

// Render the actual components against production CSS, independent of any
// signed-in account. esbuild only writes to memory.
let bundle;
test.beforeAll(async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: "jsx", contents: `
      import {createRoot} from "react-dom/client";
      import {useState} from "react";
      import CartItem from "./src/components/Marketplace/MarketplaceHeader/Cart/CartItem.jsx";
      import {MONIME_WALLETS} from "./src/Backend/services/visibilityCreditService.js";
      window.wallets = MONIME_WALLETS.map(wallet => wallet.id);
      import BottomTabs from "./src/components/BottomTabs.jsx";
      import EmergencySheet from "./src/components/emergency/EmergencySheet.jsx";
      import {setLocaleOverride} from "./src/i18n/index.js";
      import {saveTransportSavedPlace, getTransportSavedPlaces, getActiveTransportPlace} from "./src/components/services/passengerTransportService.js";
      window.bookmark = () => {
        saveTransportSavedPlace({id:"existing",frontPictureUrl:"local-photo"});
        saveTransportSavedPlace({id:"pin",coordinates:{latitude:6,longitude:2}}, {bookmarkOnly:true});
        return [getActiveTransportPlace()?.id, getTransportSavedPlaces().map(item => [item.id,item.frontPictureUrl || ""])];
      };
      window.language = setLocaleOverride;
      function App() {
        const [page, setPage] = useState("explore");
        const [country, setCountry] = useState("");
        const [qty, setQty] = useState(2);
        const [stock, setStock] = useState(3);
        window.soldOut = () => setStock(0);
        window.chooseCountry = setCountry;
        return <><BottomTabs page={page} setPage={setPage}/>
          <section id="cart">
            <CartItem item={{qty, name:"Sample", price:5, product:{stock, currency:"EUR"}}}
              onUpdateQty={(_, value)=>setQty(value)} onViewProduct={()=>window.openedProduct=true} />
          </section>
          <EmergencySheet open={Boolean(country)} countryCode={country} onClose={()=>setCountry("")}/></>;
      }
      createRoot(document.getElementById("root")).render(<App/>);
    ` },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify({VITE_SUPABASE_URL:"https://test.invalid",VITE_SUPABASE_ANON_KEY:"test-key"}) },
    bundle: true, write: false, jsx: "automatic", platform: "browser", minify: true, outdir: "dist",
  });
  bundle = result.outputFiles.find(file=>file.path.endsWith(".js")).text;
});

async function mount(page, platform) {
  const css = readdirSync(resolve(dist, "assets")).find(name=>/^main-.*\.css$/.test(name));
  await page.route(origin + "/controls", route=>route.fulfill({contentType:"text/html",body:
    `<!doctype html><html><head><link rel="stylesheet" href="/assets/${css}"></head><body><div id="root"></div></body></html>`}));
  await page.goto(origin + "/controls");
  if (platform) await page.evaluate(platform => {
    document.documentElement.dataset.ktPlatform = platform;
    document.documentElement.dataset.ktGlass = platform === "ios" ? "liquid" : "solid";
  }, platform);
  await page.addScriptTag({content:bundle});
  await expect(page.locator("nav button")).toHaveCount(3);
}

test("both phones show bare home tabs and a distinct selected tab at rest", async ({page}) => {
  await mount(page);
  for (const platform of ["ios", "android"]) {
    for (const dark of [false, true]) {
      await page.evaluate(({ platform, dark }) => {
        const root = document.documentElement;
        root.dataset.ktPlatform = platform;
        root.dataset.ktGlass = platform === "ios" ? "liquid" : "solid";
        root.classList.toggle("dark", dark);
      }, {platform, dark});
      for (const selector of [".kt-glass-bar", ".kt-glass-drop", ".kt-glass-tab"]) {
        const control = page.locator(selector).first();
        await expect(control).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
        await expect(control).toHaveCSS("background-image", "none");
        await expect(control).toHaveCSS("box-shadow", "none");
        await expect(control).toHaveCSS("border-top-width", "0px");
        await expect(control).toHaveCSS("backdrop-filter", "none");
      }
      const colors = await page.locator("nav button").evaluateAll(tabs => tabs.map(tab => getComputedStyle(tab).color));
      expect(colors[0]).not.toEqual(colors[1]);
    }
  }
});

for (const platform of ["ios", "android"]) {
  test(`${platform} slides the visible tab marker immediately and can reverse mid-slide`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await mount(page, platform);
    const tabs = page.locator("nav button");
    const drop = page.locator(".kt-glass-drop");
    const first = await tabs.first().boundingBox();
    const last = await tabs.last().boundingBox();
    const center = box => box.x + box.width / 2;
    const marker = await drop.evaluate(el => {
      const style = getComputedStyle(el, "::before");
      return { width: parseFloat(style.width), height: parseFloat(style.height), color: style.backgroundColor };
    });
    expect(marker.width).toBeGreaterThan(15);
    expect(marker.height).toBeGreaterThanOrEqual(3);
    expect(marker.color).not.toBe("rgba(0, 0, 0, 0)");
    // Inspect the actual interpolated transform at a known point without
    // depending on how quickly the test runner takes its next screenshot.
    const samples = await page.evaluate(async () => {
      const buttons = document.querySelectorAll("nav button");
      const drop = document.querySelector(".kt-glass-drop");
      const x = () => drop.getBoundingClientRect().x + drop.getBoundingClientRect().width / 2;
      const sample = async () => {
        const slide = drop.getAnimations().find(a => a.transitionProperty === "transform");
        slide.pause();
        await slide.ready;
        const duration = slide.effect.getTiming().duration;
        slide.currentTime = 0;
        const start = x();
        slide.currentTime = duration * 0.45;
        return { start, duration, mid: x() };
      };
      buttons[2].click();
      await Promise.resolve();
      const forward = await sample();
      buttons[0].click();
      await Promise.resolve();
      const reverse = await sample();
      drop.getAnimations().forEach(a => a.finish());
      return { forward, reverse, end: x() };
    });
    expect(samples.forward.duration).toBeLessThanOrEqual(180);
    expect(Math.abs(samples.forward.start - center(first))).toBeLessThan(2);
    expect(samples.forward.mid).toBeGreaterThan(center(first) + 10);
    expect(samples.forward.mid).toBeLessThan(center(last) - 10);
    expect(Math.abs(samples.reverse.start - samples.forward.mid)).toBeLessThan(2);
    expect(samples.reverse.mid).toBeLessThan(samples.reverse.start);
    expect(Math.abs(samples.end - center(first))).toBeLessThan(2);
    await page.mouse.move(center(last), last.y + last.height / 2);
    await page.mouse.down();
    await expect.poll(async () => Math.abs(center(await drop.boundingBox()) - center(last))).toBeLessThan(2);
    await expect(tabs.first()).toHaveAttribute("aria-current", "page");
    await page.mouse.up();
    await expect(tabs.last()).toHaveAttribute("aria-current", "page");
  });

  test(`${platform} tab glass follows a drag, selects only on release and cancels outside the bar`, async ({page}) => {
    await mount(page, platform);
    const tabs = page.locator("nav button");
    const highlight = page.locator(".kt-glass-drop");
    for (const lang of ["en", "ar"]) {
      await page.evaluate(code => window.language(code), lang);
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      await tabs.first().click();
      const first = await tabs.first().boundingBox();
      const last = await tabs.last().boundingBox();
      const y = first.y + first.height / 2;
      await page.mouse.move(first.x + first.width / 2, y);
      await page.mouse.down();
      await page.mouse.move(last.x + last.width / 2, y, {steps:8});
      await expect(tabs.first()).toHaveAttribute("aria-current", "page");
      expect(Math.abs((await highlight.boundingBox()).x - last.x)).toBeLessThan(2);
      await page.mouse.up();
      await expect(tabs.last()).toHaveAttribute("aria-current", "page");
      await page.mouse.down();
      await page.mouse.move(first.x + first.width / 2, y, {steps:5});
      await page.mouse.move(first.x + first.width / 2, y - 110);
      await page.mouse.up();
      await expect(tabs.last()).toHaveAttribute("aria-current", "page");
      await expect.poll(async () => Math.abs((await highlight.boundingBox()).x - last.x)).toBeLessThan(2);
      await tabs.first().press("Enter");
      await expect(tabs.first()).toHaveAttribute("aria-current", "page");
    }
  });
}

for (const languages of [["en","fr","es","zh","hi"], ["bn","pt","id","ru","de"], ["ja","mr","vi","ar","ur"]]) {
  test("all main tabs and their highlight follow the selection in " + languages.join(", "), async ({page}) => {
    await mount(page);
    for (const language of languages) {
      await page.evaluate(code => window.language(code), language);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.locator("html")).toHaveAttribute("dir", ["ar","ur"].includes(language) ? "rtl" : "ltr");
      for (const tab of await page.locator("nav button").all()) {
        await tab.click();
        await expect(tab).toHaveAttribute("aria-current", "page");
        const target = await tab.boundingBox();
        expect(target.height).toBeGreaterThanOrEqual(44);
        await expect.poll(async () => Math.abs((await page.locator(".kt-glass-drop").boundingBox()).x - target.x)).toBeLessThan(2);
      }
    }
  });
}

test("bookmarks preserve the selected address and emergency links only use listed local numbers", async ({ page }) => {
  await mount(page);
  expect(await page.evaluate(()=>window.bookmark())).toEqual(["existing",[["pin",""],["existing","local-photo"]]]);
  await page.evaluate(()=>window.chooseCountry("DZ"));
  await expect(page.locator('a[href="tel:1021"]')).toBeVisible();
  await page.evaluate(()=>window.chooseCountry("SS"));
  await expect(page.locator('a[href^="tel:"]')).toHaveCount(0);
});

test("cart keyboard controls change quantity without opening the product", async ({ page }) => {
  await mount(page);
  const row = page.locator("#cart [role=button]");
  const plus = row.locator("button").last();
  await plus.press("Enter");
  await expect(plus).toBeDisabled();
  await row.locator("button").nth(1).press("Space");
  await expect(plus).toBeEnabled();
  expect(await page.evaluate(()=>Boolean(window.openedProduct))).toBe(false);
  await row.press("Enter");
  expect(await page.evaluate(()=>window.openedProduct)).toBe(true);
  await page.evaluate(()=>window.soldOut());
  await expect(plus).toBeDisabled();
});

test("the mobile wallet list matches the accepted payment providers", async ({ page }) => {
  await mount(page);
  expect(await page.evaluate(()=>window.wallets)).toEqual(Object.keys(MONIME_WALLETS));
});
