import { defineConfig, devices } from "@playwright/test"

const port = 4110

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "retain-on-failure"
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: /phone\.spec\.ts/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /phone\.spec\.ts/ }
  ],
  webServer: {
    command: `bun e2e/server.ts`,
    url: `http://localhost:${port}/api/v1/session`,
    reuseExistingServer: false,
    env: { PORT: String(port), ARUVI_PUBLIC_URL: `http://localhost:${port}` },
    timeout: 120_000
  }
})
