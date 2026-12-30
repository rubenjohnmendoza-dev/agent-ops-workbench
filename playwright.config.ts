import { defineConfig } from "@playwright/test";

const state = ".wrangler/e2e";
export const URL_LOCAL = "http://localhost:8791";

export default defineConfig({
  testDir: "e2e",
  // The tests share one database, so each one logs its own cases.
  workers: 4,
  fullyParallel: true,
  timeout: 45_000,
  reporter: "list",
  use: { baseURL: URL_LOCAL, ...(process.env["CI"] ? {} : { channel: "chrome" }) },
  webServer: {
    // Its own database, separate from the one of "npm run dev".
    command: `npm run build && npx wrangler d1 migrations apply DB --local --persist-to ${state} && npx wrangler dev --port 8791 --persist-to ${state}`,
    url: URL_LOCAL,
    reuseExistingServer: false,
    timeout: 90_000,
    env: { WRANGLER_HIDE_BANNER: "true" },
  },
});
