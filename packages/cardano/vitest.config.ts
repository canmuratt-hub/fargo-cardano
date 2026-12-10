import { defineConfig } from "vitest/config";

export default defineConfig({
  css: {
    postcss: {},
  },
  test: {
    testTimeout: 30_000,
  },
});
