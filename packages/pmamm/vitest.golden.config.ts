import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["scripts/golden.test.ts"], testTimeout: 120000 } });
