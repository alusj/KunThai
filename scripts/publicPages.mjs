// Production build (vite.config.js): writes dist/about.html, dist/privacy.html
// and dist/terms.html from src/publicPages/publicPagesHtml.js. vercel.json
// serves them at /about, /privacy and /terms. The dev server answers /about
// too; /privacy and /terms are drawn by the app there, as before.

import { resolve } from "node:path";

const POLICY_PAGES = ["privacy", "terms"];

// Run through esbuild so legalConfig.js reads the same VITE_ values as the app.
export async function loadPublicPages(root, env = {}) {
  const { build } = await import("esbuild");
  const bundle = await build({
    entryPoints: [resolve(root, "src/publicPages/publicPagesHtml.js")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    define: { "import.meta.env": JSON.stringify(env) },
  });
  return import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
}

export function publicPages() {
  let config;
  return {
    name: "kunthai-public-pages",
    enforce: "post",
    configResolved(resolved) {
      config = resolved;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!/^\/about\/?(\?|$)/.test(req.url || "")) return next();
        try {
          const { aboutPageHtml } = await loadPublicPages(config.root, config.env);
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          return res.end(aboutPageHtml());
        } catch (error) {
          return next(error);
        }
      });
    },
    generateBundle: {
      order: "post",
      async handler(_options, output) {
        const app = output["index.html"];
        if (!app) this.error("Public pages: index.html is not in the build");
        const pages = await loadPublicPages(config.root, config.env);
        const appHtml = String(app.source);
        this.emitFile({ type: "asset", fileName: "about.html", source: pages.aboutPageHtml() });
        for (const id of POLICY_PAGES) {
          this.emitFile({ type: "asset", fileName: `${id}.html`, source: pages.policyPageHtml(appHtml, id) });
        }
      },
    },
  };
}
