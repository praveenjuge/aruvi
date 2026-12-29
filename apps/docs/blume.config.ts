import { defineConfig } from "blume"

export default defineConfig({
  title: "Aruvi",
  description: "A self-hosted bookmarking app where you and your AI agents share one library.",
  logo: { image: "/logo.svg", text: "Aruvi" },
  content: {
    root: "content"
  },
  theme: {
    // The web app's own accent, so the docs and the app look like one product.
    accent: { light: "#2b7a3b", dark: "#5fbf72" },
    radius: "md",
    mode: "system"
  },
  github: {
    owner: "praveenjuge",
    repo: "aruvi"
  },
  seo: {
    og: { enabled: true },
    sitemap: true,
    robots: true,
    structuredData: true
  },
  agents: {
    llmsTxt: true,
    catalog: true,
    skillMd: true
  },
  deployment: {
    site: "https://aruvi.praveenjuge.com"
  },
  // Where these pages were before Aruvi moved to Cloudflare.
  redirects: [
    { from: "/https", to: "/domain" },
    { from: "/configuration", to: "/admin" }
  ],
  footer: {
    copyright: "MIT licensed"
  }
})
