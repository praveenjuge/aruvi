import { defineConfig } from "cf/config"

/**
 * The docs site as a Worker that only serves static files. Blume writes each
 * page as `<route>/index.html` and links without a trailing slash.
 */
export default defineConfig({
  worker: {
    name: "aruvi-docs",
    compatibilityDate: "2026-12-01",
    assets: {
      htmlHandling: "drop-trailing-slash",
      notFoundHandling: "404-page"
    },
    domains: ["aruvi.praveenjuge.com"],
    workersDev: false
  }
})
