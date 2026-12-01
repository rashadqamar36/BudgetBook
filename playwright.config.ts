import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against the production build (pnpm build) served from out/,
 * with a local Supabase (pnpm db:start) whose URL and key are in .env.local.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "off",
  },
  webServer: {
    command: "pnpm exec http-server out -p 3000 -a 127.0.0.1 -c-1 -s",
    url: "http://127.0.0.1:3000/sign-in/",
    reuseExistingServer: true,
  },
  projects: [
    { name: "iphone-webkit", use: { ...devices["iPhone 15"] } },
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
  ],
});
