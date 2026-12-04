import { defineConfig } from "blume"

export default defineConfig({
  title: "Aruvi",
  description: "A self-hosted bookmarking app where people and AI agents share one library.",
  content: {
    root: "content"
  },
  github: {
    owner: "praveenjuge",
    repo: "aruvi"
  },
  deployment: {
    site: "https://aruvi.praveenjuge.com"
  },
  footer: {
    copyright: "MIT licensed. No telemetry, ever."
  }
})
