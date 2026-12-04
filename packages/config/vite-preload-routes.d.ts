import type { Plugin } from "vite";

/**
 * Vite plugin: <link rel="modulepreload"> for the lazy route chunks of the first screen
 * (see vite-preload-routes.js).
 * @param modules Source paths of lazily imported modules, relative to the app root.
 */
export function preloadRoutes(modules: string[]): Plugin;
