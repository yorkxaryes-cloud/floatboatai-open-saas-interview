import { defineConfig } from "vitest/config";

/**
 * Lightweight vitest config for pure unit tests that do not need the Wasp
 * Vite plugin / generated SDK (those require `wasp start` / compile first).
 */
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
