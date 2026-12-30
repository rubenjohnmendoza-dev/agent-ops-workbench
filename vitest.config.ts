import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

/** Only for these tests. The deployed code is a Worker secret. */
const DEMO_ACCESS_CODE = "test-only-access-code";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "node", environment: "node", include: ["test/node/*.test.ts"] } },
      {
        // The whole Worker, with a real D1, KV and Durable Object on this computer.
        plugins: [
          cloudflareTest(async () => ({
            remoteBindings: false,
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: { bindings: { DEMO_ACCESS_CODE, TEST_MIGRATIONS: await readD1Migrations("migrations") } },
          })),
        ],
        test: { name: "worker", include: ["test/worker/*.test.ts"], setupFiles: ["test/worker/setup.ts"] },
      },
    ],
  },
});
