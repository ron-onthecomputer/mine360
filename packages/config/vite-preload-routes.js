// Vite plugin: <link rel="modulepreload"> for the lazy route chunks of the first screen.
//
// Routes are lazy (claude.md §4), so the browser only learns about the sign-in or shell chunk
// after the entry bundle has run — one extra round trip on a slow mobile network. Preloading the
// first screen's chunks (and the chunks they import) lets them download alongside the entry.
// They still run only when the router needs them. Preloaded files count as initial JS
// (scripts/bundle-size.mjs), so keep the list to what every first visit needs.

/**
 * The parts of Rollup's output this plugin reads (kept local so this package needs no Vite types).
 * @typedef {{ type: "chunk"; fileName: string; isDynamicEntry: boolean; facadeModuleId: string | null; imports: string[] }} OutputChunk
 * @typedef {{ type: "asset"; fileName: string }} OutputAsset
 * @typedef {Record<string, OutputChunk | OutputAsset>} OutputBundle
 * @typedef {{ tag: string; attrs: Record<string, string | boolean>; injectTo: "head" }} HtmlTag
 * @typedef {{ bundle?: OutputBundle }} IndexHtmlContext
 */

/** @param {string | null} id */
const normalise = (id) => (id ?? "").replace(/\\/g, "/");

/**
 * @param {string[]} modules Source paths of lazily imported modules, relative to the app root,
 *   e.g. ["src/routes/login.tsx", "src/app/app-layout.tsx"].
 */
export function preloadRoutes(modules) {
  const wanted = modules.map(normalise);
  // The app's public base ("/" or "/employee/" for one-link hosting, scripts/build-portal.mjs).
  let base = "/";
  return {
    name: "mine360-preload-routes",
    /** @type {"build"} */
    apply: "build",
    /** @param {{ base: string }} config */
    configResolved(config) {
      base = config.base.endsWith("/") ? config.base : `${config.base}/`;
    },
    transformIndexHtml: {
      /** @type {"post"} */
      order: "post",
      /**
       * @param {string} html
       * @param {IndexHtmlContext} ctx
       * @returns {HtmlTag[] | string}
       */
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return html;
        /** @type {OutputChunk[]} */
        const chunks = [];
        for (const item of Object.values(bundle)) if (item.type === "chunk") chunks.push(item);
        const roots = chunks.filter((c) => c.isDynamicEntry && wanted.some((m) => normalise(c.facadeModuleId).endsWith(m)));
        const missing = wanted.filter((m) => !roots.some((c) => normalise(c.facadeModuleId).endsWith(m)));
        if (missing.length > 0) console.warn(`[preloadRoutes] no lazy chunk for ${missing.join(", ")}`);

        /** @type {Set<string>} */
        const files = new Set();
        /** @param {string} fileName */
        const visit = (fileName) => {
          if (files.has(fileName)) return;
          files.add(fileName);
          const chunk = bundle[fileName];
          if (chunk?.type === "chunk") chunk.imports.forEach(visit);
        };
        roots.forEach((c) => visit(c.fileName));

        return [...files]
          .filter((f) => !html.includes(f)) // the entry and its static imports are already in the page
          .map((f) => ({ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `${base}${f}` }, injectTo: /** @type {const} */ ("head") }));
      },
    },
  };
}
