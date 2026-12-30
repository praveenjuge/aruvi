import { defineConfig } from "blume"

export default defineConfig({
  title: "Aruvi",
  description: "A self-hosted bookmarking app where you and your AI agents share one library.",
  logo: { image: "/logo.svg", text: "Aruvi" },
  content: {
    root: "content"
  },
  theme: {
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
  redirects: [
    { from: "/https", to: "/email#give-aruvi-its-own-address" },
    { from: "/domain", to: "/email#give-aruvi-its-own-address" },
    { from: "/configuration", to: "/admin" },
    { from: "/ai", to: "/organize#ai" },
    { from: "/agent-recipes", to: "/agents#things-to-ask" }
  ],
  footer: {
    copyright: "MIT licensed"
  }
})
