import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    restoreMocks: true,
    clearMocks: true,
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary", "lcov"],
      include: ["lib/**/*.ts", "api/**/*.ts"],
      thresholds: {
        lines: 90,
        functions: 95,
        branches: 65,
        statements: 90,
      },
    },
  },
});
