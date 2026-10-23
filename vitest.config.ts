import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    // Many tests build real git repositories from the fixtures; under a full parallel run that takes seconds.
    testTimeout: 30_000,
    // Cleaning up those repositories after a file's tests takes as long on a busy machine.
    hookTimeout: 60_000,
  },
});
