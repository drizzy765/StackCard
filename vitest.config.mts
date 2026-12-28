import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Next uses `jsx: preserve`; Vite/Vitest needs an explicit React JSX runtime
  // transform to render TSX components in page tests.
  oxc: {
    jsx: {
      runtime: "automatic",
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Tests exercise MemoryWebhookStore unless they explicitly stub DATABASE_URL.
    env: {
      DATABASE_URL: "",
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});

