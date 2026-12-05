import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: ".",
  globalSetup: "./global-setup.ts",
  fullyParallel: true,
  ...(process.env.CI ? { workers: 4 } : {}),
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    trace: "retain-on-failure",
    // A Chromium already on the machine, such as a cloud sandbox's, in place of the one Playwright downloads.
    ...(process.env.ARUVI_E2E_CHROMIUM ? { launchOptions: { executablePath: process.env.ARUVI_E2E_CHROMIUM } } : {})
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, testIgnore: /phone\.spec\.ts/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /phone\.spec\.ts/ }
  ]
})
